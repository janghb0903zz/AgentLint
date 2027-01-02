import { $, copyText, el, loadHealth, toast } from "/app.js";
import { CONFIG_PATHS, MergeError, cliCommand, cursorDeepLink, fullConfig, mcpUrl, mergeConfig, snippetBlock } from "/config.js";

loadHealth();

const ORIGIN = location.origin;
const SID_KEY = "agentlint:sid";
const ARMED_KEY = "agentlint:sid-armed";
const PUBLIC_KEY = "agentlint:public-url";

// ---- 저장(localStorage를 못 쓰는 환경에서도 동작) ---------------------------
const store = {
  get(k) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
};

// ---- 확인 코드(sid): 이 브라우저에서만 만든다 ----------------------------------
function makeSid() {
  const ALPHA = "abcdefghijklmnopqrstuvwxyz";
  return Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => ALPHA[b % ALPHA.length]).join("");
}
function loadSid() {
  const saved = store.get(SID_KEY);
  if (saved && /^[a-z0-9]{16,48}$/.test(saved)) return saved;
  const sid = makeSid();
  store.set(SID_KEY, sid);
  return sid;
}
function guessOs() {
  const p = (navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || "").toLowerCase();
  return p.includes("win") ? "win" : "mac";
}

const params = new URLSearchParams(location.search);
const state = {
  tool: ["claude", "cursor", "other"].includes(params.get("tool")) ? params.get("tool") : "claude",
  os: guessOs(),
  mode: "full",
  sid: loadSid(),
  publicUrl: store.get(PUBLIC_KEY) === "1",
  status: "waiting",
  last: null,
};
const url = () => mcpUrl(ORIGIN, state.publicUrl ? "" : state.sid);

// ---- 문구 -----------------------------------------------------------------
const TOOL_HINT = {
  claude: "Claude Desktop 설정 파일에 agentlint 서버를 추가합니다.",
  cursor: "원클릭 링크로 추가하거나, mcp.json에 직접 추가합니다.",
  other: "원격 MCP URL을 직접 받는 클라이언트와 Claude Code용 설정입니다.",
};
const PATH_HINT = {
  claude:
    "Claude Desktop의 설정 → 개발자 → 설정 편집으로도 이 파일을 열 수 있습니다(버전에 따라 메뉴 이름이 다를 수 있습니다). 이 방식은 npx로 mcp-remote 브리지를 실행하므로 Node.js가 설치되어 있어야 합니다.",
  cursor: "모든 프로젝트에서 쓰려면 홈 폴더의 이 파일을, 한 프로젝트에서만 쓰려면 그 프로젝트 폴더의 .cursor/mcp.json을 고치세요.",
};
const MODE_HINT = {
  full: "파일이 없거나 비어 있으면 이 내용 전체를 붙여넣고 저장하세요. 이미 다른 서버가 있다면 '기존 설정 있음'을 고르세요.",
  snippet: "기존 \"mcpServers\": { … } 안, 마지막 서버 블록의 닫는 중괄호 } 뒤에 쉼표(,)를 찍고 이 블록을 붙여넣으세요. 헷갈리면 아래 병합기를 쓰세요.",
};
const STATE_LABEL = { waiting: "대기", connected: "연결 확인", verified: "첫 검수 성공" };
const MODE_LABEL = { sample: "샘플 데이터", seed: "시드 스냅샷", live: "실데이터" };
const STATUS_LABEL = { PASS: "통과", WARN: "확인 필요", UNVERIFIED: "판정 불가" };

// ---- 세그먼트(라디오 그룹) --------------------------------------------------
function setupSeg(seg, attr, onChange) {
  const buttons = [...seg.querySelectorAll(`[${attr}]`)];
  const select = (b, focus = false) => {
    for (const o of buttons) {
      const on = o === b;
      o.setAttribute("aria-checked", String(on));
      o.tabIndex = on ? 0 : -1;
    }
    if (focus) b.focus();
    onChange(b.getAttribute(attr));
  };
  for (const b of buttons) {
    b.addEventListener("click", () => select(b));
    b.addEventListener("keydown", (e) => {
      const i = buttons.indexOf(b);
      const j = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: buttons.length - 1 }[e.key];
      if (j === undefined) return;
      e.preventDefault();
      select(buttons[(j + buttons.length) % buttons.length], true);
    });
  }
  // 초기 표시만 맞춘다(onChange 호출 없음)
  return (value) => {
    for (const o of buttons) {
      const on = o.getAttribute(attr) === value;
      o.setAttribute("aria-checked", String(on));
      o.tabIndex = on ? 0 : -1;
    }
  };
}

function markTick(name, done = true) {
  const t = document.querySelector(`[data-tick="${name}"]`);
  if (!t) return;
  t.classList.toggle("done", done);
  t.setAttribute("aria-label", done ? "완료" : "미완료");
}

// ---- 화면 갱신 ---------------------------------------------------------------
function setLabel(button, text) {
  // '복사됨' 표시 중이면 복원될 라벨만 바꾼다
  if (button.classList.contains("is-copied")) button.dataset.label = text;
  else button.textContent = text;
}

function render() {
  for (const p of document.querySelectorAll("[data-panel]")) p.hidden = !p.dataset.panel.split(" ").includes(state.tool);
  $("#tool-hint").textContent = TOOL_HINT[state.tool];

  $("#sid-code").textContent = state.publicUrl ? "사용 안 함 · 공용 URL" : state.sid;
  $("#sid-new").disabled = state.publicUrl;
  $("#public-url").checked = state.publicUrl;
  $("#sid-note").hidden = state.publicUrl;

  if (state.tool !== "other") {
    $("#path-label").textContent = state.tool === "cursor" ? "수동 설정 · 설정 파일 위치" : "설정 파일 위치";
    $("#cfg-path").textContent = CONFIG_PATHS[state.tool][state.os];
    $("#path-hint").textContent = PATH_HINT[state.tool];
    $("#cfg-code").textContent = state.mode === "full" ? fullConfig(state.tool, url()) : snippetBlock(state.tool, url());
    $("#mode-hint").textContent = MODE_HINT[state.mode];
    setLabel($("#copy-config"), state.mode === "full" ? "설정 전체 복사" : "끼워넣기 블록 복사");
  }
  $("#cursor-link").href = cursorDeepLink(url());
  $("#other-url").textContent = url();
  $("#cli-cmd").textContent = cliCommand(url());
  $("#bridge-code").textContent = fullConfig("other", url());

  if (!$("#merge-out").hidden) runMerge({ quiet: true });
  renderTrack();
}

// ---- 상태 표시줄 · 영수증 ------------------------------------------------------
const DONE = { waiting: [], connected: ["waiting", "connected"], verified: ["waiting", "connected", "verified"] };
const CURRENT = { waiting: "waiting", connected: "verified", verified: null };

function trackMessage() {
  if (state.publicUrl) return "공용 URL에는 확인 코드가 없어 연결 신호를 기록하지 않습니다. 에이전트 답변에 검수 결과 링크(report_url)나 next_action이 있으면 성공입니다.";
  const d = state.last;
  if (state.status === "verified") return "첫 검수 성공: 에이전트가 verify_plan을 호출했습니다. 아래 영수증을 확인하세요.";
  if (state.status === "connected") {
    const who = d?.client ? `${d.client}에서 ` : "";
    const err = d?.last_error ? ` 다만 verify_plan 호출이 입력 오류로 실패했습니다: ${d.last_error.message}` : "";
    return `연결 확인: ${who}agentlint에 접속했습니다${d?.tools_listed ? "(도구 목록 확인)" : ""}. 이제 테스트 문장을 보내세요.${err}`;
  }
  return POLL.armed
    ? "연결 신호를 기다리는 중입니다. 설정을 저장하고 앱을 완전히 종료했다가 다시 여세요."
    : "설정을 복사하면 이 시트가 연결 신호를 기다리기 시작합니다.";
}

function renderTrack() {
  const track = $("#track");
  track.classList.toggle("is-off", state.publicUrl);
  for (const li of track.children) {
    const step = li.dataset.step;
    const done = !state.publicUrl && DONE[state.status].includes(step);
    const current = !state.publicUrl && CURRENT[state.status] === step;
    li.classList.toggle("is-done", done);
    li.classList.toggle("is-current", current);
    if (current) li.setAttribute("aria-current", "step");
    else li.removeAttribute("aria-current");
  }
  const head = $("#sheet-state");
  head.dataset.state = state.publicUrl ? "off" : state.status;
  head.textContent = state.publicUrl ? "상태: 공용 URL" : `상태: ${STATE_LABEL[state.status]}`;
  $("#track-msg").textContent = trackMessage();
  markTick("test", state.status === "verified");
}

function safeReportUrl(u) {
  return typeof u === "string" && u.startsWith(`${ORIGIN}/lint/`) ? u : null;
}

function renderReceipt(d) {
  const box = $("#receipt");
  const r = d?.receipts?.[0];
  if (!r || state.publicUrl) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  const time = new Date(r.at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const brands = r.brands?.length
    ? el("ul", { class: "brand-list" }, r.brands.map((b) => el("li", {}, el("span", { class: `verdict ${b.status}`, title: STATUS_LABEL[b.status] }, b.status), b.name)))
    : el("span", { class: "muted" }, "인식된 브랜드 없음 — 에이전트에게 브랜드 이름을 목록으로 적어 다시 검수해 달라고 하세요.");
  const link = safeReportUrl(r.report_url);
  box.replaceChildren(
    el(
      "div",
      { class: "receipt" },
      el("div", { class: "receipt-head" }, el("span", { class: "label" }, `receipt · verify_plan · ${time}`), el("span", { class: `next ${r.next_action}` }, r.next_action_label || r.next_action)),
      el(
        "dl",
        {},
        el("dt", {}, "판정"),
        el("dd", {}, r.issue_summary),
        el("dt", {}, "대상"),
        el("dd", {}, brands),
        el("dt", {}, "데이터"),
        el("dd", {}, `${MODE_LABEL[r.data_mode] || r.data_mode} · 측정 주 ${r.data_week}`),
        d.client ? el("dt", {}, "클라이언트") : null,
        d.client ? el("dd", {}, d.client) : null
      ),
      el("p", { class: "receipt-foot" }, el("span", {}, r.source), link ? el("a", { class: "go", href: link }, "검수 결과 열기") : el("span", {}, "결과 링크 없음"))
    )
  );
  box.hidden = false;
}

function applyStatus(d) {
  state.last = d;
  state.status = ["waiting", "connected", "verified"].includes(d.state) ? d.state : "waiting";
  if (state.status !== "waiting") markTick("config");
  renderTrack();
  renderReceipt(d);
}

// ---- 폴링: 탭이 보일 때만, 처음엔 빠르게, 오래되면 느리게, 30분 뒤 멈춤 ---------
const POLL = { timer: null, startedAt: 0, armed: false, hiddenPause: false, inflight: false };
const FAST_MS = 3000;
const SLOW_MS = 8000;
const SLOW_AFTER_MS = 3 * 60 * 1000;
const MAX_MS = 30 * 60 * 1000;

function setPollInfo(text) {
  $("#poll-info").textContent = text;
}
function schedule(ms) {
  clearTimeout(POLL.timer);
  POLL.timer = setTimeout(pollOnce, ms);
}
function stopPolling() {
  clearTimeout(POLL.timer);
  POLL.timer = null;
}
function armPolling() {
  if (state.publicUrl) return;
  store.set(ARMED_KEY, state.sid);
  const wasArmed = POLL.armed;
  POLL.armed = true;
  POLL.startedAt = Date.now();
  if (!wasArmed) renderTrack();
  if (state.status !== "verified") schedule(0);
}

async function pollOnce() {
  POLL.timer = null;
  if (state.publicUrl || POLL.inflight) return;
  if (document.hidden) {
    POLL.hiddenPause = true;
    return;
  }
  const elapsed = Date.now() - POLL.startedAt;
  if (elapsed > MAX_MS) {
    setPollInfo("자동 확인을 멈췄습니다. 필요하면 지금 상태 확인을 누르세요.");
    return;
  }
  POLL.inflight = true;
  try {
    const res = await fetch(`/api/connect-status?sid=${encodeURIComponent(state.sid)}`, { cache: "no-store" });
    if (res.status === 429) {
      setPollInfo("확인 요청이 많아 잠시 쉬었다가 다시 확인합니다.");
      schedule(15000);
      return;
    }
    const d = await res.json();
    if (!res.ok) throw new Error(d?.error?.message || "상태를 확인하지 못했습니다.");
    applyStatus(d);
    if (state.status === "verified") {
      setPollInfo("");
      return; // 새 영수증은 '지금 상태 확인'으로 다시 불러온다
    }
    setPollInfo(elapsed > SLOW_AFTER_MS ? "자동 확인 중(느리게)" : "자동 확인 중");
    schedule(elapsed > SLOW_AFTER_MS ? SLOW_MS : FAST_MS);
  } catch (e) {
    setPollInfo(`${e.message || "상태를 확인하지 못했습니다."} 잠시 뒤 다시 시도합니다.`);
    schedule(SLOW_MS);
  } finally {
    POLL.inflight = false;
  }
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && POLL.hiddenPause) {
    POLL.hiddenPause = false;
    if (POLL.armed && !state.publicUrl) schedule(0);
  }
});

$("#poll-now").addEventListener("click", () => {
  if (state.publicUrl) {
    toast("공용 URL 모드에서는 상태를 기록하지 않습니다.");
    return;
  }
  POLL.armed = true;
  store.set(ARMED_KEY, state.sid);
  POLL.startedAt = Date.now();
  schedule(0);
});

// ---- 복사 버튼 ----------------------------------------------------------------
const COPY = {
  path: () => [$("#cfg-path").textContent, "설정 파일 경로를 복사했습니다", true],
  config: () => [$("#cfg-code").textContent, "설정을 복사했습니다", true],
  url: () => [url(), "MCP URL을 복사했습니다", true],
  cli: () => [cliCommand(url()), "명령을 복사했습니다", true],
  bridge: () => [$("#bridge-code").textContent, "브리지 설정을 복사했습니다", true],
  test: () => [$("#test-prompt").textContent.trim(), "테스트 문장을 복사했습니다", false],
  force: () => [$("#force-prompt").textContent.trim(), "강제 호출 문구를 복사했습니다", false],
};
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-copy]");
  if (!b || !COPY[b.dataset.copy]) return;
  const [text, done, isSetup] = COPY[b.dataset.copy]();
  if (!(await copyText(text, done, b))) return;
  markTick("tool");
  if (isSetup && b.dataset.copy !== "path") markTick("config");
  if (b.dataset.copy !== "path") armPolling();
});

$("#cursor-link").addEventListener("click", () => {
  markTick("tool");
  markTick("config");
  armPolling();
});

// ---- 확인 코드 · 공용 URL --------------------------------------------------------
$("#public-url").addEventListener("change", (e) => {
  state.publicUrl = e.target.checked;
  store.set(PUBLIC_KEY, state.publicUrl ? "1" : "0");
  if (state.publicUrl) {
    stopPolling();
    renderReceipt(null);
  }
  render();
  if (!state.publicUrl && store.get(ARMED_KEY) === state.sid) armPolling();
});

$("#sid-new").addEventListener("click", () => {
  if (!confirm("새 확인 코드를 만들면 이미 저장한 설정의 코드로 들어오는 호출은 이 시트에 보이지 않습니다. 설정을 다시 복사해 저장해야 합니다. 계속할까요?")) return;
  state.sid = makeSid();
  store.set(SID_KEY, state.sid);
  state.status = "waiting";
  state.last = null;
  stopPolling();
  POLL.armed = false;
  markTick("config", false);
  renderReceipt(null);
  render();
  toast("새 확인 코드를 만들었습니다. 설정을 다시 복사해 주세요.");
});

// ---- 병합기 ------------------------------------------------------------------
function runMerge({ quiet = false } = {}) {
  const errBox = $("#merge-error");
  const note = $("#merge-note");
  const out = $("#merge-out");
  const copyBtn = $("#merge-copy");
  errBox.textContent = "";
  note.textContent = "";
  try {
    const tool = state.tool === "other" ? "claude" : state.tool;
    const r = mergeConfig($("#merge-input").value, tool, url());
    out.textContent = r.json;
    out.hidden = false;
    copyBtn.hidden = false;
    const parts = [];
    if (r.empty) parts.push("빈 파일로 보고 새 설정을 만들었습니다.");
    else parts.push(`${r.kept.length ? `기존 서버(${r.kept.join(", ")})는 그대로 두고 ` : ""}agentlint를 ${r.replaced ? "새 설정으로 교체" : "추가"}했습니다.`);
    if (r.fixes.length) parts.push(`자동으로 고친 부분: ${r.fixes.join(", ")}.`);
    parts.push("결과 전체를 복사해 설정 파일 내용을 통째로 바꾸고 저장하세요.");
    note.textContent = parts.join(" ");
  } catch (e) {
    out.hidden = true;
    copyBtn.hidden = true;
    if (!quiet || e instanceof MergeError) errBox.textContent = e instanceof MergeError ? e.message : "합치는 중 오류가 났습니다. 내용을 다시 확인해 주세요.";
  }
}
$("#merge-run").addEventListener("click", () => runMerge());
$("#merge-copy").addEventListener("click", async (e) => {
  if (!(await copyText($("#merge-out").textContent, "합친 설정을 복사했습니다", e.currentTarget))) return;
  markTick("tool");
  markTick("config");
  armPolling();
});
$("#open-merger").addEventListener("click", () => {
  if (state.tool === "other") selectTool("claude");
  const m = $("#merger");
  m.open = true;
  m.scrollIntoView({ behavior: "smooth", block: "start" });
  setTimeout(() => $("#merge-input").focus({ preventScroll: true }), 300);
});

// ---- 세그먼트 연결 -------------------------------------------------------------
const setTool = setupSeg($("#tool-seg"), "data-tool", (v) => {
  state.tool = v;
  markTick("tool");
  render();
});
function selectTool(v) {
  state.tool = v;
  setTool(v);
  render();
}
const setOs = setupSeg($("#os-seg"), "data-os", (v) => {
  state.os = v;
  render();
});
setupSeg($("#mode-seg"), "data-mode", (v) => {
  state.mode = v;
  render();
});
setTool(state.tool);
setOs(state.os);
render();
if (!state.publicUrl && store.get(ARMED_KEY) === state.sid) armPolling();

// ---- 붙여넣기 체험 ---------------------------------------------------------------
const form = $("#lint-form");
const text = $("#text");
const errorBox = $("#form-error");
const submit = $("#submit");
const MAX = Number(text.getAttribute("maxlength"));

function updateCount() {
  const n = text.value.length;
  $("#count").textContent = n ? `${n.toLocaleString("ko-KR")} / ${MAX.toLocaleString("ko-KR")}자 · ` : "";
}

// ---- 예시 문구 채우기: 예시는 입력창 안(플레이스홀더)이 아니라 입력창 밖 칩으로 둔다 ----------
// 문안은 src/data/samples.js의 샘플(가상 브랜드)과 같다. 샘플 스냅샷으로 판정되는 이름만 쓴다.
const EXAMPLES = {
  "sample-seongsu-date": {
    author_ai: "chatgpt",
    purpose: "date",
    region: "seongsu",
    text: `토요일 성수 데이트 코스를 짜 봤어요.

1. **카페 오르빗** — 오후에 브런치와 커피로 시작해요. 창가 자리가 예뻐서 사진 찍기 좋아요.
2. **갤러리 뷰** — 걸어서 갈 수 있는 전시 공간이에요. 요즘 성수에서 가장 인기 있는 곳이에요.
3. **모노키친 성수** — 저녁은 여기서 드세요. 분위기가 좋아서 기념일 데이트에 딱이에요.
4. **레코드바 소리** — 마무리는 LP 음악이 나오는 바에서 한잔하면 완벽해요.

예약은 미리 해 두는 걸 추천해요!`,
  },
  "sample-parents-supplement": {
    author_ai: "naver",
    purpose: "gift",
    region: "",
    text: `부모님 선물용 영양제를 추천드릴게요.

- **비타플랜 멀티**: 종합 비타민으로 가장 무난하고 선물 포장이 잘 되어 있어요.
- **오메가케어**: 혈행 건강에 좋은 오메가3로, 50대 이상 부모님께 많이 선물해요.
- "관절엔 큐": 관절 건강이 걱정되신다면 함께 드리면 좋아요.

세 가지를 묶어서 선물 세트로 구성하시는 걸 추천합니다.`,
  },
  "sample-gangnam-dinner": {
    author_ai: "gemini",
    purpose: "team",
    region: "gangnam",
    text: `강남역 근처 팀 회식 동선을 정리했습니다.

1) 한우명가 소담 - 1차는 룸이 있는 한우집으로, 단체 예약이 편합니다.
2) 이자카야 하루 - 2차는 조용한 이자카야에서 이야기 나누기 좋습니다.
3) 포차 빌리지 - 3차를 원하는 분들은 가볍게 포차로 이동하세요.
4) 노래연습장 별 - 마지막은 노래방으로 마무리!

10명 기준으로 1차는 미리 예약해 두세요.`,
  },
};
const fillChips = [...document.querySelectorAll("[data-fill]")];

function syncFillChips() {
  for (const b of fillChips) b.setAttribute("aria-pressed", String(EXAMPLES[b.dataset.fill]?.text === text.value));
}

for (const b of fillChips) {
  b.addEventListener("click", () => {
    const ex = EXAMPLES[b.dataset.fill];
    if (!ex) return;
    const typed = text.value.trim() && !Object.values(EXAMPLES).some((x) => x.text === text.value);
    if (typed && !confirm("입력창에 쓴 내용을 예시 문구로 바꿀까요?")) return;
    text.value = ex.text;
    $("#author_ai").value = ex.author_ai;
    $("#purpose").value = ex.purpose;
    $("#region").value = ex.region;
    $(".opts").open = true; // 함께 채운 작성 AI·목적·지역이 보이게
    errorBox.textContent = "";
    updateCount();
    syncFillChips();
  });
}

text.addEventListener("input", () => {
  updateCount();
  syncFillChips();
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errorBox.textContent = "";
  if (!text.value.trim()) {
    errorBox.textContent = "에이전트가 짜 준 계획(답변) 원문을 붙여넣어 주세요.";
    text.focus();
    return;
  }
  submit.disabled = true;
  submit.textContent = "검수 중…";
  try {
    const res = await fetch("/api/lint", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        text: text.value,
        author_ai: $("#author_ai").value,
        purpose: $("#purpose").value,
        region: $("#region").value,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || "검수에 실패했습니다.");
    // 원문 조각(segments)은 이 브라우저 세션에만 보관한다.
    sessionStorage.setItem(`agentlint:${data.id}`, JSON.stringify(data));
    location.href = `/lint/${data.id}`;
  } catch (err) {
    errorBox.textContent = err.message;
    submit.disabled = false;
    submit.textContent = "검수하기";
  }
});
