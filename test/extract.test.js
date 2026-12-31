import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSegments, extractBrands, matchDictionary, resolveItems, structuralCandidates } from "../src/lib/extract.js";
import { SAMPLES } from "../src/data/samples.js";
import { SAMPLE_SNAPSHOT } from "../src/data/sample-snapshot.js";
import { createGenRankAdapter } from "../src/adapters/genrank.js";

const dict = SAMPLE_SNAPSHOT.brands; // 추출 로직 단위 테스트는 샘플 사전 기준

test("longest match: '모노키친 성수' wins over '모노키친'", () => {
  const hits = matchDictionary("저녁은 모노키친 성수에서 먹어요.", dict);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, "mono-kitchen");
  assert.equal(hits[0].surface, "모노키친 성수");
});

test("aliases and case-insensitive Latin names normalize to one brand", () => {
  const hits = matchDictionary("Orbit Cafe와 카페오르빗은 같은 곳", dict);
  assert.deepEqual(new Set(hits.map((h) => h.id)), new Set(["orbit-cafe"]));
  assert.equal(hits.length, 2);
});

test("no match inside a longer word (left boundary)", () => {
  assert.equal(matchDictionary("슈퍼모노키친", dict).length, 0);
});

test("Korean particles after a brand still match", () => {
  const hits = matchDictionary("갤러리 뷰에서 만나요", dict);
  assert.equal(hits[0]?.id, "gallery-view");
});

test("structural candidates: bold, quotes, numbered list heads", () => {
  const c = structuralCandidates('1) 노래연습장 별 - 마무리\n- **레코드바 소리** 추천\n- "관절엔 큐": 함께\n2. 저녁 식사 — 아무 데나').map((x) => x.surface);
  assert.ok(c.includes("노래연습장 별"));
  assert.ok(c.includes("레코드바 소리"));
  assert.ok(c.includes("관절엔 큐"));
  assert.ok(!c.includes("저녁 식사"), "generic list heads are not brand candidates");
});

test("unmatched structural candidates are kept as unverified (matched=false)", () => {
  const { brands } = extractBrands(SAMPLES["sample-seongsu-date"].text, dict);
  const record = brands.find((b) => b.name === "레코드바 소리");
  assert.ok(record);
  assert.equal(record.matched, false);
  assert.equal(record.id, null);
  assert.deepEqual(
    brands.filter((b) => b.matched).map((b) => b.id),
    ["orbit-cafe", "gallery-view", "mono-kitchen"]
  );
});

test("candidates are capped at five and flagged as truncated", () => {
  const text = ["**가나 상점**", "**다라 상점**", "**마바 상점**", "**사아 상점**", "**자차 상점**", "**카타 상점**", "카페 오르빗"].join("\n");
  const { brands, truncated } = extractBrands(text, dict);
  assert.equal(brands.length, 5);
  assert.equal(truncated, true);
  assert.deepEqual(brands.map((b) => b.name), ["가나 상점", "다라 상점", "마바 상점", "사아 상점", "자차 상점"], "비서가 적은 순서를 지킨다. 사전에 있는 이름이 뒤에서 끼어들면 비서가 권한 곳이 밀려난다");
  assert.deepEqual(brands.map((b) => b.key), ["brand-a", "brand-b", "brand-c", "brand-d", "brand-e"]);
});

test("segments rebuild the original text exactly", () => {
  const text = SAMPLES["sample-gangnam-dinner"].text;
  const { spans } = extractBrands(text, dict);
  const segs = buildSegments(text, spans);
  assert.equal(segs.map((s) => s.t).join(""), text);
  assert.ok(segs.some((s) => s.k && s.t === "한우명가 소담"));
});

test("resolveItems maps MCP items to dictionary entries or unverified names", () => {
  const { brands } = resolveItems([{ brand: "비타플랜" }, { brand: "없는브랜드" }, { brand: "비타 플랜" }], dict);
  assert.equal(brands.length, 2, "duplicates via alias are merged");
  assert.equal(brands[0].id, "vitaplan");
  assert.equal(brands[1].matched, false);
});

test("dictionary aliases never ship to the client (public/ contains none)", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = fileURLToPath(new URL("../public/", import.meta.url));
  const files = [];
  const walk = async (d) => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      if (e.isDirectory()) await walk(join(d, e.name));
      else if (/\.(js|html|md|css)$/.test(e.name)) files.push(join(d, e.name));
    }
  };
  await walk(root);
  // 사전 전용 별칭(샘플 원문/시연 문안에 등장하지 않는 표기)이 정적 파일에 없어야 한다.
  const dictOnly = SAMPLE_SNAPSHOT.brands.flatMap((b) => b.aliases).filter((a) => /[a-z]/.test(a) || /오르빗 카페|비타 플랜|모노 키친|소담 한우|오메가 케어/.test(a));
  for (const f of files) {
    const body = await readFile(f, "utf8");
    for (const a of dictOnly) assert.ok(!body.toLowerCase().includes(a.toLowerCase()), `${a} leaked in ${f}`);
  }
});
