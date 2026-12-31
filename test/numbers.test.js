// 원천 숫자 노출 금지 검증: JSON 응답, MCP 응답, 헬스, 정적 화면(OG 포함), SKILL.md, 패턴 도감.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { findNumberLeaks, assertNoSourceNumbers } from "../src/lib/numbers.js";
import { runLint } from "../src/lib/lint.js";
import { handleRpc } from "../src/lib/mcp.js";
import { handleRequest } from "../src/worker.js";
import { SAMPLES } from "../src/data/samples.js";
import { SAMPLE_SNAPSHOT } from "../src/data/sample-snapshot.js";

const SOURCE = "출처: GenRank.com";

test("guard detects numeric values and digits in strings", () => {
  assert.equal(findNumberLeaks({ rank: 3 }).length, 1);
  assert.equal(findNumberLeaks({ message: "점수 87점" }).length, 1);
  assert.equal(findNumberLeaks({ message: "GenRank 2026-W52 측정" }).length, 0);
  assert.equal(findNumberLeaks({ issue_count: { warn: 2, unverified: 1 } }).length, 0);
  assert.throws(() => assertNoSourceNumbers({ checks: [{ score: 0.5 }] }), /number leak/);
});

test("lint results for every sample contain zero source numbers and carry the source", async () => {
  for (const [id, s] of Object.entries(SAMPLES)) {
    const r = await runLint({ text: s.text, purpose: s.purpose, author_ai: s.author_ai, region: s.region }, { id, forceSample: true, origin: "https://agentlint.example" });
    const allow = r.brands.map((b) => b.name);
    assert.deepEqual(findNumberLeaks(r, { allowStrings: allow }), [], id);
    assert.equal(r.source, SOURCE);
    for (const c of r.checks) assert.ok(c.message.endsWith(SOURCE), c.message);
    assert.ok(r.patch.reask_prompt.includes(SOURCE));
    // 원천 내부 값(변동값 등)이 직렬화 결과에 실리지 않는다
    const json = JSON.stringify({ ...r, segments: undefined });
    for (const k of ["weekly_delta", "ai_observed", "observedAis", "intent_observed", "region_stores"]) assert.ok(!json.includes(k), `${k} leaked`);
  }
});

test("no AI-by-AI comparison: AI names never appear in judgments", async () => {
  const r = await runLint({ text: SAMPLES["sample-gangnam-dinner"].text, author_ai: "gemini" }, { forceSample: true });
  const body = JSON.stringify({ checks: r.checks, patch: r.patch, brands: r.brands });
  for (const ai of ["ChatGPT", "Claude", "Gemini", "chatgpt", "claude", "gemini", "naver", "google_aio", "네이버", "구글"]) assert.ok(!body.includes(ai), `${ai} listed`);
});

test("MCP verify_plan structuredContent contains zero source numbers", async () => {
  const res = await handleRpc(
    { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "verify_plan", arguments: { plan_text: SAMPLES["sample-parents-supplement"].text, purpose: "gift" } } },
    { origin: "https://agentlint.example" }
  );
  const sc = res.result.structuredContent;
  assert.deepEqual(findNumberLeaks(sc, { allowStrings: sc.brands.map((b) => b.name) }), []);
  assert.equal(sc.source, SOURCE);
});

test("health endpoint exposes enums only", async () => {
  const h = await (await handleRequest(new Request("http://localhost/api/health"))).json();
  assert.deepEqual(findNumberLeaks(h), []);
  assert.equal(h.source, SOURCE);
  assert.equal(h.data_mode, "seed");
});

function visibleText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ");
}
function metaContents(html) {
  return [...html.matchAll(/<meta[^>]+content="([^"]*)"/gi)]
    .map((m) => m[1])
    .filter((c) => !c.includes("__ORIGIN__") && !/width=device-width/.test(c) && !/^#[0-9a-f]{3,8}$/i.test(c));
}

test("static screens, OG meta, SKILL.md and cases: source shown, no source numbers, no grades", async () => {
  const root = fileURLToPath(new URL("../public/", import.meta.url));
  const files = [];
  const walk = async (d) => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      if (e.isDirectory()) await walk(join(d, e.name));
      else if (/\.(html|md)$/.test(e.name)) files.push(join(d, e.name));
    }
  };
  await walk(root);
  assert.ok(files.length >= 10);
  for (const f of files) {
    const raw = await readFile(f, "utf8");
    assert.ok(raw.includes(SOURCE), `${f} lacks source`);
    // 마크다운 번호 목록 표식(“1. ”)은 서식이지 데이터가 아니므로 제외한다.
    const text = f.endsWith(".md") ? raw.replace(/```[\s\S]*?```/g, "").replace(/^\s*\d+\.\s/gm, "") : visibleText(raw);
    const textNoCode = text.replace(/__ORIGIN__\S*/g, "");
    // 시연용 사용자 문안(placeholder 등)은 제외하고, 화면 문구에 숫자가 없어야 한다
    assert.ok(!/\d/.test(textNoCode), `${f} has digits in visible text: ${textNoCode.match(/.{0,30}\d.{0,30}/)?.[0]}`);
    for (const c of metaContents(raw)) assert.ok(!/\d/.test(c), `${f} meta has digits: ${c}`);
    assert.ok(!/등급\s*[A-F]\b|\bgrade\b|\bFAIL\b/i.test(text), `${f} mentions grade/FAIL`);
  }
});

test("cases pages are anonymous: no dictionary brand names", async () => {
  const dir = fileURLToPath(new URL("../public/cases/", import.meta.url));
  for (const f of await readdir(dir)) {
    const body = await readFile(join(dir, f), "utf8");
    for (const b of SAMPLE_SNAPSHOT.brands) assert.ok(!body.includes(b.name), `${b.name} in ${f}`);
  }
});
