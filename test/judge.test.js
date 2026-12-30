import { test } from "node:test";
import assert from "node:assert/strict";
import { judgeAll, judgeIntentEvidence, judgeLocalMatch, judgeObservationScope, judgeWeeklyTrend } from "../src/lib/judge.js";
import { toSignal, createGenRankAdapter } from "../src/adapters/genrank.js";
import { SAMPLE_SNAPSHOT } from "../src/data/sample-snapshot.js";
import { decideNextAction, buildPatch } from "../src/lib/patch.js";
import { runLint } from "../src/lib/lint.js";
import { SAMPLES } from "../src/data/samples.js";

const week = "2026-W52";
const sig = (over = {}) => ({
  id: "x",
  name: "X",
  categoryLabel: "카페",
  intentGroups: ["date", "value"],
  intents: ["date"],
  scope: "BROAD",
  observedAis: ["chatgpt", "naver", "claude"],
  trend: "FLAT",
  localStores: ["seongsu"],
  national: true,
  ...over,
});
const ctx = (over = {}) => ({ week, purpose: "date", region: "seongsu", authorAi: "unknown", ...over });

test("only PASS / WARN / UNVERIFIED statuses exist", async () => {
  const all = [];
  for (const [id, s] of Object.entries(SAMPLES)) {
    const r = await runLint({ text: s.text, purpose: s.purpose, author_ai: s.author_ai, region: s.region }, { id, forceSample: true });
    all.push(...r.checks.map((c) => c.status), ...r.brands.map((b) => b.status));
    assert.equal("grade" in r, false);
    assert.equal(JSON.stringify(r).includes("FAIL"), false);
  }
  assert.deepEqual(new Set(all), new Set(["PASS", "WARN", "UNVERIFIED"]));
});

test("OBSERVATION_SCOPE: broad PASS, narrow WARN, author inside narrow group, missing field UNVERIFIED", () => {
  assert.equal(judgeObservationScope(sig(), ctx()).status, "PASS");
  const narrow = sig({ scope: "NARROW", observedAis: ["gemini"] });
  assert.equal(judgeObservationScope(narrow, ctx()).reason_code, "NARROW_OBSERVATION");
  const inside = judgeObservationScope(narrow, ctx({ authorAi: "gemini" }));
  assert.equal(inside.status, "WARN");
  assert.equal(inside.reason_code, "NARROW_INCLUDES_AUTHOR");
  assert.ok(!/gemini/i.test(inside.message), "AI names are never listed");
  assert.equal(judgeObservationScope(sig({ scope: null }), ctx()).reason_code, "FIELD_UNAVAILABLE");
  assert.equal(judgeObservationScope(null, ctx()).status, "UNVERIFIED");
});

test("INTENT_EVIDENCE: observed PASS, other context WARN, no question group UNVERIFIED, no FAIL", () => {
  assert.equal(judgeIntentEvidence(sig(), ctx()).status, "PASS");
  assert.equal(judgeIntentEvidence(sig({ intents: ["value"] }), ctx()).reason_code, "OTHER_CONTEXT_ONLY");
  assert.equal(judgeIntentEvidence(sig(), ctx({ purpose: "team" })).reason_code, "NO_INTENT_QUESTIONS");
  assert.equal(judgeIntentEvidence(sig(), ctx({ purpose: "" })).reason_code, "PURPOSE_UNSPECIFIED");
  assert.equal(judgeIntentEvidence(sig({ intents: null }), ctx()).reason_code, "FIELD_UNAVAILABLE");
});

test("WEEKLY_TREND: up/flat PASS, down WARN, no previous week UNVERIFIED, limitation text present", () => {
  assert.equal(judgeWeeklyTrend(sig({ trend: "UP" }), ctx()).status, "PASS");
  assert.equal(judgeWeeklyTrend(sig({ trend: "FLAT" }), ctx()).status, "PASS");
  const down = judgeWeeklyTrend(sig({ trend: "DOWN" }), ctx());
  assert.equal(down.status, "WARN");
  assert.match(down.message, /장기 추세로 해석하지/);
  assert.equal(judgeWeeklyTrend(sig({ trend: null }), ctx()).reason_code, "NO_PREV_WEEK");
});

test("LOCAL_MATCH: store PASS, national-only WARN, out of region UNVERIFIED, no region → axis skipped", () => {
  assert.equal(judgeLocalMatch(sig(), ctx()).status, "PASS");
  assert.equal(judgeLocalMatch(sig({ localStores: [] }), ctx()).reason_code, "NATIONAL_ONLY");
  assert.equal(judgeLocalMatch(sig({ localStores: ["hongdae"], national: false }), ctx()).reason_code, "OUT_OF_REGION");
  assert.equal(judgeLocalMatch(sig(), ctx({ region: "" })), null);
  const { axes, checks } = judgeAll([{ key: "brand-a", id: "x", name: "X" }], new Map([["x", sig()]]), ctx({ region: "" }));
  assert.equal(axes.find((a) => a.axis === "LOCAL_MATCH").skipped, true);
  assert.equal(checks.some((c) => c.axis === "LOCAL_MATCH"), false);
});

test("evidence message order: fact + week + limitation + source", () => {
  const m = judgeWeeklyTrend(sig({ trend: "DOWN" }), ctx()).message;
  const iFact = m.indexOf("감지");
  const iWeek = m.indexOf(week);
  const iLimit = m.indexOf("한 주 간격");
  const iSource = m.indexOf("출처: GenRank.com");
  assert.ok(iFact < iWeek && iWeek < iLimit && iLimit < iSource, m);
  assert.ok(!/위험|피하세요/.test(m));
});

test("capability flag off → that axis is UNVERIFIED with FIELD_UNAVAILABLE", () => {
  const snap = { ...SAMPLE_SNAPSHOT, capabilities: { ...SAMPLE_SNAPSHOT.capabilities, aiDistribution: false, prevWeek: false } };
  const s = toSignal(SAMPLE_SNAPSHOT.brands[0], snap);
  assert.equal(s.scope, null);
  assert.equal(s.trend, null);
  assert.equal(judgeObservationScope(s, ctx()).reason_code, "FIELD_UNAVAILABLE");
  assert.equal(judgeWeeklyTrend(s, ctx()).reason_code, "NO_PREV_WEEK");
});

test("adapter Signal carries no raw numbers", () => {
  for (const b of SAMPLE_SNAPSHOT.brands) {
    const s = toSignal(b, SAMPLE_SNAPSHOT);
    for (const v of Object.values(s)) assert.notEqual(typeof v, "number");
  }
});

test("no key → sample mode; key present → live mode with field-gate capabilities", async () => {
  assert.equal(createGenRankAdapter({}).mode, "sample");
  const live = createGenRankAdapter({ GENRANK_API_KEY: "test-placeholder" });
  assert.equal(live.mode, "live");
  assert.deepEqual(live.capabilities, { aiDistribution: true, intentQuestions: false, prevWeek: true, localStores: true });
  const r = await runLint({ text: SAMPLES["sample-seongsu-date"].text }, { env: { GENRANK_API_KEY: "test-placeholder" } });
  assert.equal(r.data_mode, "live");
  assert.equal(r.checks.every((c) => c.status === "UNVERIFIED"), true);
  assert.equal(r.next_action, "ASK_USER");
  // 원클릭 샘플은 키가 있어도 샘플 표기를 유지한다
  const s = await runLint({ text: SAMPLES["sample-seongsu-date"].text }, { env: { GENRANK_API_KEY: "test-placeholder" }, forceSample: true });
  assert.equal(s.data_mode, "sample");
  assert.match(s.data_notice, /샘플/);
});

test("next action + patch: no alternative brands, source and week in prompt", async () => {
  assert.equal(decideNextAction({ warn: 1, unverified: 0 }), "REVISE");
  assert.equal(decideNextAction({ warn: 0, unverified: 2 }), "ASK_USER");
  assert.equal(decideNextAction({ warn: 0, unverified: 0 }), "PROCEED");
  const r = await runLint({ text: SAMPLES["sample-seongsu-date"].text, purpose: "date", region: "seongsu", author_ai: "chatgpt" }, { forceSample: true });
  const prompt = r.patch.reask_prompt;
  assert.match(prompt, /출처: GenRank\.com/);
  assert.match(prompt, /2026-W52/);
  // 원문에 없는 사전 브랜드(대체 후보)가 프롬프트에 등장하면 안 된다
  const mentioned = new Set(r.brands.map((b) => b.name));
  for (const b of SAMPLE_SNAPSHOT.brands) if (!mentioned.has(b.name)) assert.ok(!prompt.includes(b.name), `alternative ${b.name} suggested`);
  assert.match(r.patch.agent_instruction, /대체 브랜드/);
});

test("all-unverified plans still get a practical patch", async () => {
  const r = await runLint({ text: "주말 계획입니다.\n1. **가상상점 알파** — 들러 보세요.\n2. **가상상점 베타** — 마무리하세요." }, { forceSample: true });
  assert.equal(r.issue_count.warn, 0);
  assert.ok(r.issue_count.unverified > 0);
  assert.equal(r.next_action, "ASK_USER");
  assert.match(r.patch.reask_prompt, /확인 불가/);
});

test("no brands found → guidance notice and ASK_USER", async () => {
  const r = await runLint({ text: "그냥 집에서 쉬면서 영화 보는 게 어떨까요? 편하게 쉬세요." }, { forceSample: true });
  assert.equal(r.brands.length, 0);
  assert.equal(r.next_action, "ASK_USER");
  assert.match(r.notice, /인식된 브랜드가 없습니다/);
  void buildPatch;
});

test("purpose and region are auto-estimated when not chosen, user choice overrides", async () => {
  const text = SAMPLES["sample-gangnam-dinner"].text;
  const auto = await runLint({ text }, { forceSample: true });
  assert.equal(auto.input.purpose, "team");
  assert.equal(auto.input.purpose_source, "auto");
  assert.equal(auto.input.region, "gangnam");
  const user = await runLint({ text, purpose: "date", region: "hongdae" }, { forceSample: true });
  assert.equal(user.input.purpose, "date");
  assert.equal(user.input.region_source, "user");
});
