import { test } from "node:test";
import assert from "node:assert/strict";
import { PREV_KEY, ViewOnlyError, WS_KEY, createSession, parseUrl } from "../public/session.js";

const err = (status) => Object.assign(new Error(`status ${status}`), { status });

/** 기록 여러 개를 가진 가짜 서버. fail에 상태 코드를 넣으면 읽기가 그 코드로 실패한다. */
function setup({ saved = null, records = {}, fail = null } = {}) {
  const store = new Map(saved ? [[WS_KEY, JSON.stringify(saved)]] : []);
  const calls = [];
  const ctl = { fail, created: 0, delay: 0 };
  const api = async (path, { method = "GET", key = "" } = {}) => {
    calls.push(`${method} ${path}`);
    if (ctl.delay) await new Promise((r) => setTimeout(r, ctl.delay));
    if (ctl.fail !== null) throw err(ctl.fail);
    if (path === "/api/workspaces") {
      ctl.created += 1;
      const code = `newrecord${"abc"[ctl.created - 1]}`;
      records[code] = `key-${code}`;
      return { workspace: { code }, plans: [], tasks: [], webhooks: [], agent_key: records[code] };
    }
    const [, code, rest] = /^\/api\/w\/([a-z]+)\/?(.*)$/.exec(path);
    if (!(code in records)) throw err(404);
    if (rest && key !== records[code]) throw err(401);
    if (rest === "rotate-key") return { agent_key: (records[code] = "rotated") };
    return { workspace: { code, ...ctl.workspace }, plans: [{ id: "p1", kind: "plan" }], tasks: [], webhooks: [] };
  };
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) };
  const session = createSession({ api, storage, now: () => 1000 });
  return { session, ctl, calls, savedNow: () => JSON.parse(store.get(WS_KEY) ?? "null"), previousNow: () => JSON.parse(store.get(PREV_KEY) ?? "[]") };
}

const MINE = { code: "myrecordaa", key: "mykey" };
const RECORDS = () => ({ myrecordaa: "mykey", friendrecord: "friendkey" });

for (const status of [0, 429, 500, 503]) {
  test(`session: a temporary failure (${status || "offline"}) keeps the saved record and never creates a new one`, async () => {
    const { session, ctl, calls, savedNow } = setup({ saved: MINE, records: RECORDS(), fail: status });
    await session.open();
    assert.equal(session.get().state, "error");
    await assert.rejects(session.ensure(), (e) => e.status === status);
    assert.deepEqual(savedNow(), MINE, "saved record untouched");
    assert.ok(!calls.some((c) => c.startsWith("POST")), "nothing was created");

    ctl.fail = null;
    await session.load();
    assert.equal(session.get().state, "ready");
    assert.equal(session.get().code, MINE.code);
    assert.equal(session.get().key, MINE.key);
  });
}

test("session: a failure after loading keeps showing what we have and counts failures", async () => {
  const { session, ctl } = setup({ saved: MINE, records: RECORDS() });
  await session.open();
  ctl.fail = 500;
  await session.load();
  await session.load();
  assert.equal(session.get().state, "ready");
  assert.equal(session.get().failures, 2);
  assert.ok(session.get().snapshot.plans.length);
  ctl.fail = null;
  await session.load();
  assert.equal(session.get().failures, 0);
});

test("session: an action pressed while loading waits for the record instead of failing or creating one", async () => {
  const { session, ctl } = setup({ saved: MINE, records: RECORDS() });
  ctl.delay = 5;
  session.open();
  assert.equal(session.get().state, "loading");
  const s = await session.ensure();
  assert.equal(s.code, MINE.code);
  assert.equal(ctl.created, 0);
});

test("session: opening the page alone creates nothing; the first action creates exactly one record", async () => {
  const { session, ctl, calls, savedNow } = setup();
  await session.open();
  assert.equal(session.get().state, "none");
  assert.deepEqual(calls, []);
  await Promise.all([session.ensure({ agent: "muse" }), session.ensure({ agent: "muse" })]);
  assert.equal(ctl.created, 1);
  assert.equal(savedNow().code, "newrecorda");
});

test("session: a record the server no longer has stays reopenable after starting over", async () => {
  const { session, savedNow, previousNow } = setup({ saved: { code: "goneforever", key: "k" }, records: RECORDS() });
  await session.open();
  assert.equal(session.get().state, "missing");
  assert.equal(savedNow().code, "goneforever", "still saved until the user acts");
  await session.ensure();
  assert.equal(savedNow().code, "newrecorda");
  assert.equal(previousNow()[0].code, "goneforever");
});

test("session: a shared link without a key is view only and does not replace my own record", async () => {
  const { session, savedNow } = setup({ saved: MINE, records: RECORDS() });
  await session.open({ code: "friendrecord" });
  assert.equal(session.canEdit(), false);
  await assert.rejects(session.ensure(), ViewOnlyError);
  assert.deepEqual(savedNow(), MINE);
});

test("session: an old private link with a replaced key does not overwrite the working key", async () => {
  const { session, savedNow } = setup({ saved: MINE, records: RECORDS() });
  await session.open({ code: MINE.code, key: "old-key" });
  assert.equal(session.canEdit(), true);
  assert.equal(savedNow().key, MINE.key);

  const other = setup({ records: RECORDS() });
  await other.session.open({ code: MINE.code, key: "old-key" });
  assert.equal(other.session.canEdit(), false);
  assert.equal(other.session.get().keyRejected, true);
  assert.equal(other.savedNow(), null);
});

test("session: opening another private link keeps the previous record in the list", async () => {
  const { session, savedNow, previousNow } = setup({ saved: MINE, records: RECORDS() });
  await session.open({ code: "friendrecord", key: "friendkey" });
  assert.equal(savedNow().code, "friendrecord");
  assert.deepEqual(previousNow().map((p) => [p.code, p.key]), [[MINE.code, MINE.key]]);
  // 이전 기록의 코드만으로 다시 열어도 저장해 둔 열쇠를 쓴다.
  await session.open({ code: MINE.code });
  assert.equal(session.canEdit(), true);
  assert.deepEqual(session.previous().map((p) => p.code), ["friendrecord"]);
});

test("session: a new key is saved right away", async () => {
  const { session, savedNow } = setup({ saved: MINE, records: RECORDS() });
  await session.open();
  assert.equal(await session.rotateKey(), "rotated");
  assert.equal(savedNow().key, "rotated");
});

test("session: works when the browser blocks storage", async () => {
  const api = async () => ({ workspace: { code: "newrecorda" }, plans: [], agent_key: "k" });
  const storage = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
  };
  const session = createSession({ api, storage });
  await session.open();
  await session.ensure();
  assert.equal(session.canEdit(), true);
});

test("urls: every address that was handed out before still opens the right screen", () => {
  const at = (pathname, hash) => {
    const { params, ...rest } = parseUrl({ pathname, hash });
    return { ...rest, query: params.toString() };
  };
  const W = "/w/abcdefghij";
  assert.deepEqual(at("/", ""), { code: "", key: "", route: "ask", id: "", query: "" });
  assert.deepEqual(at("/", "#/start"), { code: "", key: "", route: "ask", id: "", query: "" });
  assert.deepEqual(at(W, "#/board"), { code: "abcdefghij", key: "", route: "ask", id: "", query: "" });
  assert.deepEqual(at(W, "#k=se%2Bcret"), { code: "abcdefghij", key: "se+cret", route: "ask", id: "", query: "" });
  assert.deepEqual(at(W, "#/plan/p-1?k=s"), { code: "abcdefghij", key: "s", route: "plan", id: "p-1", query: "" });
  assert.equal(at("/", "#/connect-agent").route, "connect");
  assert.equal(at("/", "#/connect").route, "connect");
  assert.equal(at("/", "#/test-agent").route, "test");
  assert.equal(at("/", "#/plan").route, "ask", "a plan address without an id falls back");
  assert.deepEqual(at("/", "#/explore?cat=places-cafes&trend=UP"), { code: "", key: "", route: "explore", id: "", query: "cat=places-cafes&trend=UP" });
  assert.equal(at("/w/BAD", "").code, "");
});

test("session: remembers that an assistant has already come in, so the app does not ask to connect again", async () => {
  const { session, ctl, savedNow } = setup({ saved: MINE, records: RECORDS() });
  await session.open();
  assert.equal(savedNow().linked, false);
  ctl.workspace = { agent_verified: true, last_poll_at: null }; // 요청함을 스스로 확인하지는 않지만 결과를 올린 적이 있는 비서
  await session.load();
  assert.equal(savedNow().linked, true);
  assert.equal(savedNow().live, false, "한 번 들어왔을 뿐이면 메뉴의 점처럼 '연결 안 됨'이다. 첫 그림에서 '연결됐어요'를 보이면 안 된다");
  ctl.workspace = { agent_verified: true, monitoring_active: true, last_poll_at: "2027-01-02T00:00:00.000Z" };
  await session.load();
  assert.equal(savedNow().live, true);
});
