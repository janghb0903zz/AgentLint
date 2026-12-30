import { test } from "node:test";
import assert from "node:assert/strict";
import { createGenRankAdapter } from "../src/adapters/genrank.js";
import { SEED_SNAPSHOT } from "../src/data/seed-snapshot.js";
import { purposesFromQuestionTexts } from "../src/lib/intent.js";
import { runLint } from "../src/lib/lint.js";

test("시드 사전에 원천 순위·점수 숫자가 없다", () => {
  const s = JSON.stringify(SEED_SNAPSHOT);
  assert.ok(!/"rank"|"score"|previous_rank/.test(s));
  assert.ok(SEED_SNAPSHOT.brands.length > 1000);
  const ids = SEED_SNAPSHOT.brands.map((b) => b.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("목적 키워드 매핑", () => {
  assert.deepEqual(purposesFromQuestionTexts(["데이트하기 좋은 레스토랑", "가성비 좋은 뷔페"]), ["date", "value"]);
  assert.deepEqual(purposesFromQuestionTexts(["카페 프랜차이즈 순위"]), []);
});

test("실데이터 사전으로 브랜드 추출·추세 판정", async () => {
  const adapter = createGenRankAdapter({});
  assert.equal(adapter.mode, "seed");
  const result = await runLint(
    { text: "주말 계획입니다.\n1. **컴포즈커피** — 커피를 마셔요.\n2. **스타벅스** — 디저트를 먹어요.\n3. **없는브랜드XYZ** — 가상의 곳이에요.", purpose: "value", author_ai: "chatgpt", region: "gangnam" },
    { env: {}, origin: "https://example.test" }
  );
  assert.equal(result.data_mode, "seed");
  const matched = result.brands.filter((b) => b.matched);
  assert.ok(matched.length >= 2, JSON.stringify(result.brands));
  const trend = result.checks.filter((c) => c.axis === "WEEKLY_TREND" && matched.some((b) => b.key === c.brand_key));
  assert.ok(trend.every((c) => ["PASS", "WARN"].includes(c.status)));
  assert.ok(!JSON.stringify(result).match(/\d+위|점수 \d/));
});
