import { test } from "node:test";
import assert from "node:assert/strict";
import { handleRpc, VERIFY_PLAN_TOOL, LATEST_PROTOCOL_VERSION } from "../src/lib/mcp.js";
import { handleRequest } from "../src/worker.js";
import { resetRateLimit } from "../src/lib/guard.js";
import { runLint } from "../src/lib/lint.js";
import { findNumberLeaks } from "../src/lib/numbers.js";
import { SAMPLES } from "../src/data/samples.js";

const post = (body, headers = {}) =>
  handleRequest(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );

test("initialize negotiates protocol version and advertises tools", async () => {
  const r = await handleRpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "0" } } });
  assert.equal(r.result.protocolVersion, "2025-03-26");
  assert.ok(r.result.capabilities.tools);
  assert.equal(r.result.serverInfo.name, "agentlint");
  assert.match(r.result.instructions, /출처: GenRank\.com/);
  const unknown = await handleRpc({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } });
  assert.equal(unknown.result.protocolVersion, LATEST_PROTOCOL_VERSION);
});

test("tools/list exposes verify_plan and bidirectional workspace tools with valid JSON Schemas", async () => {
  const r = await handleRpc({ jsonrpc: "2.0", id: 3, method: "tools/list" });
  const names = r.result.tools.map((t) => t.name);
  assert.deepEqual(names, ["verify_plan", "get_workspace", "list_tasks", "claim_next_task", "submit_plan", "complete_task"]);
  const tool = r.result.tools[0];
  assert.equal(tool.name, "verify_plan");
  assert.equal(tool.inputSchema.type, "object");
  assert.ok(tool.inputSchema.properties.plan_text);
  assert.ok(tool.inputSchema.properties.items);
  assert.equal(tool.inputSchema.properties.items.maxItems, 5 /* LIMITS.MAX_CANDIDATES */);
  assert.equal(tool.outputSchema.type, "object");
  assert.ok(tool.outputSchema.required.includes("source"));
  assert.equal(tool.outputSchema.properties.source.const, "출처: GenRank.com");
  assert.deepEqual(tool.outputSchema.properties.checks.items.properties.status.enum, ["PASS", "WARN", "UNVERIFIED"]);
  assert.match(tool.description, /출처: GenRank\.com/);
});

test("outputSchema: the only numeric fields are AgentLint issue counts", () => {
  const numericPaths = [];
  const walk = (s, path) => {
    if (!s || typeof s !== "object") return;
    if (s.type === "number" || s.type === "integer") numericPaths.push(path);
    for (const [k, v] of Object.entries(s.properties ?? {})) walk(v, `${path}.${k}`);
    if (s.items) walk(s.items, `${path}[]`);
  };
  walk(VERIFY_PLAN_TOOL.outputSchema, "$");
  assert.deepEqual(numericPaths.sort(), ["$.issue_count.unverified", "$.issue_count.warn"]);
  const names = JSON.stringify(VERIFY_PLAN_TOOL.outputSchema);
  for (const banned of ["rank", "score", "delta", "grade", "count_ai", "ai_count"]) assert.ok(!names.includes(`"${banned}"`), banned);
});

test("tools/call verify_plan returns structuredContent matching the schema", async () => {
  const r = await handleRpc(
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "verify_plan", arguments: { plan_text: SAMPLES["sample-seongsu-date"].text, purpose: "date", region: "seongsu", author_ai: "chatgpt" } } },
    { origin: "https://agentlint.example" }
  );
  const res = r.result;
  assert.equal(res.isError, false);
  assert.equal(res.content[0].type, "text");
  assert.deepEqual(JSON.parse(res.content[0].text), res.structuredContent);
  const sc = res.structuredContent;
  for (const k of VERIFY_PLAN_TOOL.outputSchema.required) assert.ok(k in sc, `missing ${k}`);
  assert.equal(sc.next_action, "ASK_USER"); // 실데이터 사전에 없는 가상 브랜드
  assert.equal(sc.data_mode, "seed");
  assert.match(sc.report_url, /^https:\/\/agentlint\.example\/lint\/[a-z]+$/);
  assert.equal("segments" in sc, false, "raw text is not echoed over MCP");
  for (const c of sc.checks) {
    assert.ok(["PASS", "WARN", "UNVERIFIED"].includes(c.status));
    assert.ok(["OBSERVATION_SCOPE", "INTENT_EVIDENCE", "WEEKLY_TREND", "LOCAL_MATCH"].includes(c.axis));
  }
});

test("tools/call with items[] only", async () => {
  const r = await handleRpc({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "verify_plan", arguments: { items: [{ brand: "컴포즈커피" }, { brand: "모르는집" }], purpose: "team", region: "gangnam" } } });
  const sc = r.result.structuredContent;
  assert.equal(sc.brands.length, 2);
  assert.equal(sc.brands[0].matched, true); // 실데이터 사전 매칭
  assert.equal(sc.brands[1].status, "UNVERIFIED");
});

test("verify_plan tells an unlisted name (new or local shop) apart from a decline or bias in the data", async () => {
  // 스키마: 브랜드 플래그와 확인 항목 플래그, 신호 강도, 신선도
  const props = VERIFY_PLAN_TOOL.outputSchema.properties;
  assert.deepEqual(props.brands.items.properties.flag.enum, ["CLEAR", "NOT_LISTED", "RISK_SIGNAL", "DATA_GAP"]);
  for (const f of ["NONE", "NOT_LISTED", "DECLINE", "BIAS", "CONTEXT_MISMATCH", "LOCAL_GAP", "DATA_GAP"]) assert.ok(props.checks.items.properties.flag.enum.includes(f), f);
  assert.deepEqual(Object.keys(props.brands.items.properties.signal_strength.properties), ["level", "ai_agreement", "observation_window", "summary"]);
  assert.ok(VERIFY_PLAN_TOOL.outputSchema.required.includes("freshness"));
  assert.equal(props.freshness.properties.realtime.const, false);
  assert.match(VERIFY_PLAN_TOOL.description, /NOT_LISTED[\s\S]*RISK_SIGNAL/);

  // MCP로 부른 결과: 목록에 없는 이름은 NOT_LISTED, 근거 없음
  const r = await handleRpc({ jsonrpc: "2.0", id: 20, method: "tools/call", params: { name: "verify_plan", arguments: { items: [{ brand: "컴포즈커피" }, { brand: "모르는집" }], purpose: "value" } } });
  const sc = r.result.structuredContent;
  const [listed, unknown] = sc.brands;
  assert.equal(unknown.flag, "NOT_LISTED");
  assert.match(unknown.flag_label, /미등록/);
  assert.deepEqual(unknown.signals, ["NOT_LISTED"]);
  assert.deepEqual(unknown.signal_strength, { ...unknown.signal_strength, level: "NONE", ai_agreement: "UNKNOWN", observation_window: "NONE" });
  assert.notEqual(listed.flag, "NOT_LISTED");
  assert.ok(sc.checks.filter((c) => c.brand === "모르는집").every((c) => c.flag === "NOT_LISTED"));
  assert.deepEqual(sc.freshness, { cadence: "WEEKLY_BATCH", realtime: false, data_week: sc.data_week, notice: sc.freshness.notice });
  assert.match(sc.freshness.notice, /실시간/);

  // 예시 데이터: 소수 AI·다른 목적(편향) → RISK_SIGNAL, 기록 없음 → NOT_LISTED, 모두 통과 → CLEAR
  const s = SAMPLES["sample-gangnam-dinner"];
  const res = await runLint({ text: s.text, purpose: s.purpose, region: s.region }, { forceSample: true });
  const by = Object.fromEntries(res.brands.map((b) => [b.name, b]));
  assert.equal(by["이자카야 하루"].flag, "RISK_SIGNAL");
  assert.ok(by["이자카야 하루"].signals.includes("BIAS") && by["이자카야 하루"].signals.includes("CONTEXT_MISMATCH"));
  assert.equal(by["이자카야 하루"].signal_strength.ai_agreement, "FEW_AIS");
  assert.equal(by["이자카야 하루"].signal_strength.observation_window, "WEEK_OVER_WEEK");
  assert.equal(by["노래연습장 별"].flag, "NOT_LISTED");
  assert.equal(by["한우명가 소담"].flag, "CLEAR");
  assert.deepEqual([by["한우명가 소담"].signal_strength.level, by["한우명가 소담"].signal_strength.ai_agreement], ["STRONG", "MANY_AIS"]);
  assert.equal(by["포차 빌리지"].flag, "DATA_GAP", "AI별 기록만 빈 곳은 위험 신호가 아니라 기록 공백이다");
  // 새 필드에도 원천 숫자가 없다
  assert.deepEqual(findNumberLeaks(res.brands.map(({ flag, flag_label, signals, signal_strength }) => ({ flag, flag_label, signals, signal_strength }))), []);
});

test("tool input errors are tool results (isError), protocol errors are JSON-RPC errors", async () => {
  const bad = await handleRpc({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "verify_plan", arguments: {} } });
  assert.equal(bad.result.isError, true);
  const badEnum = await handleRpc({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "verify_plan", arguments: { items: [{ brand: "a" }], region: "mars" } } });
  assert.equal(badEnum.result.isError, true);
  const unknownTool = await handleRpc({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "nope" } });
  assert.equal(unknownTool.error.code, -32602);
  const unknownMethod = await handleRpc({ jsonrpc: "2.0", id: 9, method: "resources/list" });
  assert.equal(unknownMethod.error.code, -32601);
  const invalid = await handleRpc({ id: 10, method: "ping" });
  assert.equal(invalid.error.code, -32600);
  const ping = await handleRpc({ jsonrpc: "2.0", id: 11, method: "ping" });
  assert.deepEqual(ping.result, {});
});

test("HTTP transport: POST JSON, notifications 202, GET 405, parse error, batch rejected", async () => {
  resetRateLimit();
  const ok = await post({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("content-type"), /application\/json/);
  assert.equal((await ok.json()).result.tools[0].name, "verify_plan");

  const note = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(note.status, 202);

  const get = await handleRequest(new Request("http://localhost/mcp"));
  assert.equal(get.status, 405);
  assert.match(get.headers.get("allow"), /POST/);

  const parse = await post("{not json");
  assert.equal((await parse.json()).error.code, -32700);

  const batch = await post([{ jsonrpc: "2.0", id: 1, method: "ping" }]);
  assert.equal(batch.status, 400);
});

test("Origin allow-list is enforced when configured", async () => {
  resetRateLimit();
  const req = (origin) =>
    handleRequest(
      new Request("http://localhost/mcp", { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) }),
      { ALLOWED_ORIGINS: "https://ok.example" }
    );
  assert.equal((await req("https://evil.example")).status, 403);
  assert.equal((await req("https://ok.example")).status, 200);
  assert.equal((await req("http://localhost")).status, 200);
});
