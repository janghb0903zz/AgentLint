// 내 기록(워크스페이스) 상태. DOM을 쓰지 않으며 서버 요청과 저장소를 밖에서 받아 node 테스트로 확인한다.
// 지키는 원칙: 서버가 "그런 기록이 없다"(404)고 답한 때가 아니면 저장해 둔 기록을 바꾸지 않는다.
// 잠깐 끊긴 연결 때문에 새 기록을 만들면 사용자는 이전 요청을 모두 잃은 것으로 보게 된다.

export const WS_KEY = "agentlint:workspace:v2";
export const PREV_KEY = "agentlint:workspace:previous";
const MAX_PREVIOUS = 5;

const ROUTES = {
  ask: "ask",
  start: "ask", // 예전 주소
  board: "ask", // 예전 주소
  plan: "plan",
  example: "example",
  explore: "explore",
  "connect-agent": "connect",
  connect: "connect",
  "test-agent": "test",
  test: "test",
};

/** 주소에서 기록 코드·열쇠·화면을 읽는다. #k=열쇠, #/ask?k=열쇠 두 형식을 모두 받는다. */
export function parseUrl({ pathname = "/", hash = "" }) {
  const code = /^\/w\/([a-z]{8,20})\/?$/.exec(pathname)?.[1] ?? "";
  const raw = hash.replace(/^#/, "");
  if (/^k=/.test(raw)) return { code, key: new URLSearchParams(raw).get("k") ?? "", route: "ask", id: "", params: new URLSearchParams() };
  const [path, query = ""] = raw.split("?");
  const [name = "", id = ""] = path.split("/").filter(Boolean);
  const params = new URLSearchParams(query);
  const key = params.get("k") ?? "";
  params.delete("k");
  let route = ROUTES[name] ?? "ask";
  if ((route === "plan" || route === "example") && !id) route = "ask";
  return { code, key, route, id: safeDecode(id), params };
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export class ViewOnlyError extends Error {
  constructor() {
    super("보기 전용으로 연 기록이라 바꿀 수 없어요.");
    this.code = "VIEW_ONLY";
  }
}

/**
 * state: none(아직 없음) · loading · ready · error(서버에 닿지 못함, 다시 시도 가능) · missing(서버에 없음)
 */
export function createSession({ api, storage, now = () => Date.now(), onChange = () => {} }) {
  const s = { state: "none", code: "", key: "", snapshot: null, error: null, failures: 0, checkedAt: 0, keyRejected: false };
  let inflight = null;
  let creating = null;
  let unverifiedKey = ""; // 주소로 받은 열쇠. 맞는지 확인하기 전에는 저장하지 않는다.

  const read = (name, fallback) => {
    try {
      return JSON.parse(storage.getItem(name)) ?? fallback;
    } catch {
      return fallback;
    }
  };
  const write = (name, value) => {
    try {
      storage.setItem(name, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  };

  const saved = () => {
    const v = read(WS_KEY, null);
    return v?.code ? v : null;
  };
  const previous = () => {
    const list = read(PREV_KEY, []);
    return Array.isArray(list) ? list.filter((p) => p?.code && p.key && p.code !== s.code) : [];
  };

  /** 지금 기록을 이 기기에 저장한다. 다른 기록이 저장돼 있었다면 '이전 기록'으로 옮겨 다시 열 수 있게 한다. */
  function remember() {
    if (!s.code || !s.key) return false;
    const old = saved();
    if (old && old.code !== s.code && old.key) {
      const rest = read(PREV_KEY, []).filter?.((p) => p?.code && p.code !== old.code && p.code !== s.code) ?? [];
      write(PREV_KEY, [{ code: old.code, key: old.key, at: now() }, ...rest].slice(0, MAX_PREVIOUS));
    }
    const rows = (s.snapshot?.plans ?? []).filter(isRequest).length;
    // linked: 비서가 이 기록에 들어온 적이 있는지. 다음에 앱을 켤 때 연결 화면부터 열지 정한다(boot.js).
    // live: 비서가 지금 새 요청을 스스로 확인하고 있는지. 메뉴의 점과 같은 기준이고, 첫 그림 전에 연결 안내를 숨길지 정한다(boot.js).
    const ws = s.snapshot?.workspace;
    return write(WS_KEY, { code: s.code, key: s.key, rows, linked: Boolean(ws?.agent_verified), live: Boolean(ws?.monitoring_active) });
  }

  /** 주소에 적힌 기록이 먼저, 없으면 저장해 둔 기록 */
  function open({ code = "", key = "" } = {}) {
    const mine = saved();
    unverifiedKey = "";
    if (code) {
      s.code = code;
      s.key = (mine?.code === code ? mine.key : read(PREV_KEY, []).find?.((p) => p?.code === code)?.key) || "";
      if (key && key !== s.key) unverifiedKey = key;
    } else {
      s.code = mine?.code ?? "";
      s.key = mine?.key ?? "";
    }
    s.snapshot = null;
    s.state = s.code ? "loading" : "none";
    return load();
  }

  function load() {
    if (!s.code) return Promise.resolve(s);
    if (inflight?.code === s.code) return inflight.done;
    const code = s.code;
    if (!s.snapshot) s.state = "loading";
    onChange(s);
    const run = async () => {
      try {
        const snapshot = await api(`/api/w/${encodeURIComponent(code)}`);
        if (unverifiedKey) await checkKey(code);
        if (s.code !== code) return s; // 그 사이 다른 기록으로 바뀌었다
        Object.assign(s, { snapshot, state: "ready", error: null, failures: 0, checkedAt: now() });
        remember();
      } catch (e) {
        if (s.code !== code) return s;
        s.failures += 1;
        s.error = e;
        if (e.status === 404) Object.assign(s, { state: "missing", snapshot: null });
        else if (!s.snapshot) s.state = "error"; // 보여 줄 것이 있으면 그대로 두고 다음 차례에 다시 받는다
      } finally {
        if (inflight?.code === code) inflight = null;
        onChange(s);
      }
      return s;
    };
    inflight = { code, done: null };
    inflight.done = run();
    return inflight.done;
  }

  /** 예전 비공개 링크에는 이미 바꾼 열쇠가 들어 있을 수 있다. 맞지 않으면 저장해 둔 열쇠를 지킨다. */
  async function checkKey(code) {
    try {
      await api(`/api/w/${encodeURIComponent(code)}/webhooks`, { key: unverifiedKey }); // 열쇠가 있어야만 읽을 수 있는 주소
      s.key = unverifiedKey;
    } catch (e) {
      if (e.status !== 401 && e.status !== 403) throw e;
      s.keyRejected = !s.key;
    }
    unverifiedKey = "";
  }

  /** 쓸 수 있는 기록을 보장한다. 불러오는 중이면 기다리고, 끊겼으면 다시 받고, 아예 없을 때만 새로 만든다. */
  async function ensure({ agent = "" } = {}) {
    if (s.state === "loading" || s.state === "error") await load();
    if (s.state === "error") throw s.error;
    if (s.state === "ready") {
      if (!s.key) throw new ViewOnlyError();
      return s;
    }
    return create({ agent });
  }

  function create({ agent = "" } = {}) {
    creating ??= (async () => {
      try {
        const made = await api("/api/workspaces", { method: "POST", body: { title: "핀셋", preferred_agent: agent || "pickle", seed_demo: false } });
        const { agent_key, ...snapshot } = made;
        Object.assign(s, { code: made.workspace.code, key: agent_key, snapshot, state: "ready", error: null, failures: 0, checkedAt: now(), keyRejected: false });
        remember();
        return s;
      } finally {
        creating = null;
        onChange(s);
      }
    })();
    return creating;
  }

  async function rotateKey() {
    const res = await api(`/api/w/${encodeURIComponent(s.code)}/rotate-key`, { method: "POST", key: s.key });
    s.key = res.agent_key;
    remember();
    onChange(s);
    return s.key;
  }

  return {
    get: () => s,
    open,
    load,
    ensure,
    create,
    rotateKey,
    previous,
    saved,
    canEdit: () => s.state === "ready" && Boolean(s.key),
    /** 열쇠 없이 연 기록. 불러오는 중에도 알 수 있어, 쓸 수 없는 입력칸을 처음부터 보이지 않게 한다. */
    viewOnly: () => Boolean(s.code) && !s.key && !unverifiedKey && s.state !== "missing",
  };
}

/** 요청 목록에 보일 항목인지. 메모와 예시는 뺀다. */
export function isRequest(plan) {
  return plan.kind !== "memo" && !plan.is_sample;
}
