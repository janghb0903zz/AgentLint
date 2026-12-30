import { test } from "node:test";
import assert from "node:assert/strict";
import { authorKeyOf, scopeFromMatrixRow, signalFromOverview } from "../src/adapters/genrank.js";

// 2026-12-30 필드 게이트에서 확인한 실제 응답 모양의 합성 픽스처(수치는 가상).
const overview = {
  entity: { id: "e1", name: "예시브랜드" },
  categories: [{ key: "places-cafes", name_ko: "카페" }],
  questions: [
    { models: [
      { model_id: "openai/gpt-x", trials: 4, mentions: 3 },
      { model_id: "anthropic/claude-x", trials: 4, mentions: 0 },
      { model_id: "google/gemini-x", trials: 4, mentions: 2 },
      { model_id: "serpapi/naver-ai-overview", trials: 4, mentions: 1 },
    ]},
  ],
  regions: [],
  trend: [{ points: [{ week_start: "2026-12-20", rank: 5 }, { week_start: "2026-12-27", rank: 8 }] }],
};

test("model_id를 작성 AI 키로 바꾼다", () => {
  assert.equal(authorKeyOf("openai/gpt-6-luna"), "chatgpt");
  assert.equal(authorKeyOf("serpapi/google-ai-overview"), "google_aio");
  assert.equal(authorKeyOf("unknown/x"), null);
});

test("overview를 숫자 없는 신호로 바꾼다", () => {
  const sig = signalFromOverview(overview);
  assert.equal(sig.scope, "BROAD");
  assert.deepEqual(sig.observedAis.sort(), ["chatgpt", "gemini", "naver"]);
  assert.equal(sig.trend, "DOWN");
  assert.equal(sig.national, true);
  assert.deepEqual(sig.intents, []);
  assert.ok(!JSON.stringify(sig).match(/\d+위|점수/));
});

test("matrix cells에서 관측 범위를 뽑는다", () => {
  const row = { cells: [
    { model_id: "openai/gpt-x", trials: 4, mentions: 2 },
    { model_id: "anthropic/claude-x", trials: 4, mentions: 0 },
  ]};
  assert.deepEqual(scopeFromMatrixRow(row), { scope: "NARROW", observedAis: ["chatgpt"] });
});
