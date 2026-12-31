// 연동 시트: ?sid= 연결 확인(서버 기록 + /api/connect-status), 설정 생성기·JSON 병합기, 홈 화면 구성.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleRequest } from "../src/worker.js";
import { isValidSid, resetConnectSessions, recordConnectEvent, getConnectStatus } from "../src/lib/connect.js";
import { resetRateLimit } from "../src/lib/guard.js";
import { findNumberLeaks } from "../src/lib/numbers.js";
import { LIMITS } from "../src/lib/constants.js";
import { SAMPLES } from "../src/data/samples.js";
import { ASSETS } from "../scripts/dev.mjs";
import {
  CONFIG_PATHS,
  MergeError,
  cliCommand,
  cursorDeepLink,
  fullConfig,
  mcpUrl,
  mergeConfig,
  repairJson,
  snippetBlock,
} from "../public/config.js";

const SID = "abcdefghijklmnopqrst";
const ORIGIN = "http://localhost:8787";

const mcp = (body, { sid = SID, env = {}, ip = "10.0.0.1" } = {}) =>
  handleRequest(
    new Request(`${ORIGIN}/mcp${sid === null ? "" : `?sid=${sid}`}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "cf-connecting-ip": ip },
      body: JSON.stringify(body),
    }),
    env
  );
const status = async (sid = SID, env = {}, ip = "10.0.0.1") => {
  const res = await handleRequest(new Request(`${ORIGIN}/api/connect-status?sid=${sid}`, { headers: { "cf-connecting-ip": ip } }), env);
  return { res, body: await res.json() };
};

test("sid format: lowercase letters/digits only, bounded length", () => {
  assert.equal(isValidSid(SID), true);
  assert.equal(isValidSid("short"), false);
  assert.equal(isValidSid("ABCDEFGHIJKLMNOPQRST"), false);
  assert.equal(isValidSid("abc/def/ghi/jkl/mnop"), false);
  assert.equal(isValidSid("a".repeat(49)), false);
  assert.equal(isValidSid(undefined), false);
});

test("connect-status: unknown sid waits, bad sid → 400, POST → 405", async () => {
  resetConnectSessions();
  resetRateLimit();
  const { res, body } = await status("zzzzzzzzzzzzzzzzzzzz");
  assert.equal(res.status, 200);
  assert.equal(body.state, "waiting");
  assert.deepEqual(body.receipts, []);
  assert.equal(body.source, "출처: GenRank.com");
  assert.equal(res.headers.get("cache-control"), "no-store");

  const bad = await status("x");
  assert.equal(bad.res.status, 400);
  assert.equal(bad.body.error.code, "INVALID_SID");

  const post = await handleRequest(new Request(`${ORIGIN}/api/connect-status?sid=${SID}`, { method: "POST" }));
  assert.equal(post.status, 405);
});

test("MCP ?sid=: initialize → connected, tools/list noted, verify_plan → receipt (summary only)", async () => {
  resetConnectSessions();
  resetRateLimit();
  const init = await mcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-ai <script>", version: "0" } } });
  assert.equal(init.status, 200);
  assert.equal((await init.json()).result.serverInfo.name, "agentlint", "MCP reply is unchanged by sid");

  let s = (await status()).body;
  assert.equal(s.state, "connected");
  assert.equal(s.client, "claude-ai script", "client name is sanitized");
  assert.equal(s.tools_listed, false);

  await mcp({ jsonrpc: "2.0", method: "notifications/initialized" });
  await mcp({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  s = (await status()).body;
  assert.equal(s.tools_listed, true);

  const call = await mcp({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "verify_plan", arguments: { plan_text: SAMPLES["sample-seongsu-date"].text, purpose: "date", region: "seongsu", author_ai: "chatgpt" } },
  });
  const sc = (await call.json()).result.structuredContent;

  s = (await status()).body;
  assert.equal(s.state, "verified");
  assert.equal(s.receipts.length, 1);
  const r = s.receipts[0];
  assert.equal(r.id, sc.report_url.split("/").pop());
  assert.equal(r.next_action, sc.next_action);
  assert.equal(r.issue_summary, sc.issue_summary);
  assert.deepEqual(r.issue_count, sc.issue_count);
  assert.equal(r.report_url, sc.report_url);
  assert.equal(r.source, "출처: GenRank.com");
  assert.deepEqual(
    r.brands.map((b) => b.name),
    sc.brands.map((b) => b.name)
  );
  // 원문·조각·근거 문구는 영수증에 없다
  const raw = JSON.stringify(s);
  assert.ok(!raw.includes("브런치"), "plan text must not be stored");
  for (const k of ["segments", "plan_text", "checks", "reask_prompt"]) assert.ok(!raw.includes(`"${k}"`), k);
  // 영수증에도 원천 숫자가 없다(시각 at과 AgentLint 이슈 건수는 제외)
  const { at, issue_count, ...rest } = r;
  assert.deepEqual(findNumberLeaks(rest, { allowStrings: r.brands.map((b) => b.name) }), []);
});

test("MCP without sid or with a malformed sid records nothing and still works", async () => {
  resetConnectSessions();
  resetRateLimit();
  const plain = await mcp({ jsonrpc: "2.0", id: 1, method: "ping" }, { sid: null });
  assert.equal(plain.status, 200);
  const bad = await mcp({ jsonrpc: "2.0", id: 2, method: "ping" }, { sid: "NOT-valid!" });
  assert.equal(bad.status, 200);
  assert.deepEqual((await bad.json()).result, {});
  assert.equal((await status()).body.state, "waiting");
});

test("verify_plan input error is noted as last_error but is not a success", async () => {
  resetConnectSessions();
  resetRateLimit();
  await mcp({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "verify_plan", arguments: {} } });
  const s = (await status()).body;
  assert.equal(s.state, "connected");
  assert.equal(s.receipts.length, 0);
  assert.match(s.last_error.message, /plan_text/);
});

test("connect-status polling has its own rate-limit window (does not starve MCP)", async () => {
  resetConnectSessions();
  resetRateLimit();
  for (let i = 0; i < LIMITS.RATE_LIMIT_PER_MIN + 5; i++) assert.equal((await status(SID, {}, "10.9.9.9")).res.status, 200);
  const res = await mcp({ jsonrpc: "2.0", id: 1, method: "ping" }, { ip: "10.9.9.9" });
  assert.equal(res.status, 200);
  resetRateLimit();
});

test("Cache API path: another isolate (empty memory) sees the same session via the cache", async () => {
  resetConnectSessions();
  const store = new Map();
  const fakeCache = {
    async match(req) {
      const hit = store.get(req.url);
      return hit ? new Response(hit) : undefined;
    },
    async put(req, res) {
      store.set(req.url, await res.text());
    },
  };
  const env = { CONNECT_CACHE: fakeCache };
  await recordConnectEvent({ env, origin: ORIGIN, sid: SID, type: "initialize", client: "cursor" });
  assert.equal(store.size, 1);
  assert.ok([...store.keys()][0].startsWith(`${ORIGIN}/__agentlint/connect/`));
  resetConnectSessions(); // 다른 isolate 흉내
  const s = await getConnectStatus({ env, origin: ORIGIN, sid: SID });
  assert.equal(s.state, "connected");
  assert.equal(s.client, "cursor");
  assert.equal(s.storage, "memory+cache");
  // 캐시가 망가져도 MCP 기록은 throw하지 않는다
  const broken = { CONNECT_CACHE: { match: async () => { throw new Error("x"); }, put: async () => { throw new Error("y"); } } };
  await recordConnectEvent({ env: broken, origin: ORIGIN, sid: SID, type: "ping" });
  assert.equal((await getConnectStatus({ env: {}, origin: ORIGIN, sid: SID })).state, "connected");
  resetConnectSessions();
});

// ---- 설정 생성기 · 병합기 (public/config.js) ---------------------------------
const URL_SID = mcpUrl(ORIGIN, SID);

test("config generators: sid URL, Claude bridge JSON, snippet, Cursor deeplink, quoted CLI", () => {
  assert.equal(URL_SID, `${ORIGIN}/mcp?sid=${SID}`);
  assert.equal(mcpUrl(ORIGIN, ""), `${ORIGIN}/mcp`);

  const claude = JSON.parse(fullConfig("claude", URL_SID));
  assert.deepEqual(claude.mcpServers.agentlint, { command: "npx", args: ["-y", "mcp-remote", URL_SID] });
  assert.match(fullConfig("claude", URL_SID), /"args": \["-y", "mcp-remote", "[^"]+"\]/, "string arrays stay on one line");

  const cursor = JSON.parse(fullConfig("cursor", URL_SID));
  assert.deepEqual(cursor.mcpServers.agentlint, { url: URL_SID });

  const snip = snippetBlock("claude", URL_SID);
  assert.ok(snip.startsWith('"agentlint": {'));
  assert.deepEqual(JSON.parse(`{${snip}}`).agentlint.args[2], URL_SID);

  const link = new URL(cursorDeepLink(URL_SID));
  assert.equal(link.protocol, "cursor:");
  assert.equal(link.searchParams.get("name"), "agentlint");
  assert.deepEqual(JSON.parse(atob(link.searchParams.get("config"))), { url: URL_SID });

  assert.equal(cliCommand(URL_SID), `claude mcp add --transport http agentlint "${URL_SID}"`);
  assert.ok(CONFIG_PATHS.claude.mac.endsWith("claude_desktop_config.json"));
  assert.ok(CONFIG_PATHS.claude.win.startsWith("%APPDATA%"));
});

test("merge: keeps other servers and top-level keys, adds or replaces agentlint", () => {
  const existing = JSON.stringify({
    globalShortcut: "Ctrl+Space",
    mcpServers: { files: { command: "npx", args: ["-y", "server-files", "/Users/me"] }, agentlint: { url: "old" } },
  });
  const r = mergeConfig(existing, "claude", URL_SID);
  const out = JSON.parse(r.json);
  assert.equal(out.globalShortcut, "Ctrl+Space");
  assert.deepEqual(out.mcpServers.files, { command: "npx", args: ["-y", "server-files", "/Users/me"] });
  assert.deepEqual(out.mcpServers.agentlint.args, ["-y", "mcp-remote", URL_SID]);
  assert.equal(r.replaced, true);
  assert.deepEqual(r.kept, ["files"]);
  assert.deepEqual(r.fixes, []);

  const fresh = mergeConfig("   ", "cursor", URL_SID);
  assert.equal(fresh.empty, true);
  assert.deepEqual(JSON.parse(fresh.json), { mcpServers: { agentlint: { url: URL_SID } } });

  const noServers = JSON.parse(mergeConfig('{"theme":"dark"}', "cursor", URL_SID).json);
  assert.equal(noServers.theme, "dark");
  assert.deepEqual(noServers.mcpServers.agentlint, { url: URL_SID });
});

test("merge: repairs trailing commas, comments, smart quotes, missing outer braces — strings untouched", () => {
  const messy = `{
  // my servers
  “mcpServers”: {
    "web": { "url": "https://example.com/a//b", "note": "comma, inside" },
    /* old */
  },
}`;
  const r = mergeConfig(messy, "cursor", URL_SID);
  const out = JSON.parse(r.json);
  assert.equal(out.mcpServers.web.url, "https://example.com/a//b", "// inside strings is kept");
  assert.equal(out.mcpServers.web.note, "comma, inside");
  assert.deepEqual(out.mcpServers.agentlint, { url: URL_SID });
  for (const f of ["주석 제거", "닫는 괄호 앞 쉼표 제거", "둥근 따옴표를 곧은 따옴표로 교체"]) assert.ok(r.fixes.includes(f), f);

  const bare = mergeConfig('"mcpServers": { "a": { "url": "x" } }', "cursor", URL_SID);
  assert.ok(bare.fixes.includes("바깥 중괄호 보충"));
  assert.deepEqual(Object.keys(JSON.parse(bare.json).mcpServers), ["a", "agentlint"]);

  assert.equal(repairJson('{"a": [1, 2,], }').text, '{"a": [1, 2] }');
  assert.equal(repairJson('{"u": "a,}"}').text, '{"u": "a,}"}', "commas inside strings are not touched");
});

test("merge: unrecoverable JSON → MergeError with a line/column hint; bad shapes rejected", () => {
  const broken = '{\n  "mcpServers": {\n    "a": { "url": "x" }\n    "b": { "url": "y" }\n  }\n}';
  assert.throws(
    () => mergeConfig(broken, "claude", URL_SID),
    (e) => e instanceof MergeError && /JSON 형식 오류/.test(e.message) && /줄/.test(e.message) && /쉼표/.test(e.message)
  );
  assert.throws(() => mergeConfig("[]", "claude", URL_SID), MergeError);
  assert.throws(() => mergeConfig('{"mcpServers": []}', "claude", URL_SID), MergeError);
});

// ---- 홈 · /connect 화면 구성 --------------------------------------------------
test("home: Pincet mobile-first 3-step onboarding, test, ask, Top 3 plan view, and zero dev jargon", async () => {
  const home = await (await handleRequest(new Request(`${ORIGIN}/`), { ASSETS })).text();
  const at = (s) => {
    const i = home.indexOf(s);
    assert.ok(i >= 0, `home lacks ${s}`);
    return i;
  };
  at('id="view-connect"');
  at('id="view-test"');
  at('id="view-ask"');
  at('id="view-plan"');
  at('id="view-explore"');
  at('id="explore-cat"');
  at('id="explore-trend"');
  at('id="btn-rotate-key"');
  at('id="dev-advanced"');
  at('rel="manifest"');
  at('rel="apple-touch-icon"');
  for (const id of Object.keys(SAMPLES)) at(`data-open-sample="${id}"`);
  assert.ok(!/linear-gradient|radial-gradient/.test(home));
  assert.ok(!/\bstyle="/.test(home), "no inline style attributes under strict CSP");

  // 일반 사용자 영역에 MCP/JSON/.md/API 노출 0건
  const beforeAdv = home.slice(0, home.indexOf('id="dev-advanced"'));
  assert.ok(!/\bMCP\b|\bJSON\b|\bAPI\b|brief\.md|claude mcp add|has_work/.test(beforeAdv), "no developer jargon in everyday UI");

  const connect = await (await handleRequest(new Request(`${ORIGIN}/connect`), { ASSETS })).text();
  assert.ok(connect.includes("개인 수첩 읽기·쓰기"));
  assert.ok(connect.includes("submit_plan"));
  assert.ok(connect.includes("claim=true"), "/connect must match claim=true spec");
  assert.ok(connect.includes("Authorization: Bearer"), "/connect must document Bearer auth");

  const css = await (await handleRequest(new Request(`${ORIGIN}/style.css`), { ASSETS })).text();
  assert.ok(!/gradient\(/.test(css), "no gradients");
});
