import { test } from "node:test";
import assert from "node:assert/strict";
import { handleRequest } from "../src/worker.js";
import { ASSETS } from "../scripts/dev.mjs";
import { resetRateLimit, rateLimit, tryConsume, resetBudget, budgetState, BUDGET_CAPS } from "../src/lib/guard.js";
import { LIMITS } from "../src/lib/constants.js";
import { SAMPLES } from "../src/data/samples.js";

const env = { ASSETS };
const lint = (body, headers = {}) =>
  handleRequest(new Request("http://localhost:8787/api/lint", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }), env);

test("POST /api/lint returns a result with segments and stores a text-free summary", async () => {
  resetRateLimit();
  const res = await lint({ text: SAMPLES["sample-seongsu-date"].text, purpose: "date" });
  assert.equal(res.status, 200);
  const r = await res.json();
  assert.ok(r.segments.length > 0);
  assert.match(r.id, /^[a-z]+$/);
  const shared = await (await handleRequest(new Request(`http://localhost:8787/api/lint/${r.id}`), env)).json();
  assert.equal(shared.shared, true);
  assert.equal("segments" in shared, false, "shared view must not contain the original text");
  assert.equal(shared.issue_summary, r.issue_summary);
});

test("sample ids resolve via GET and via one-click POST", async () => {
  resetRateLimit();
  for (const id of Object.keys(SAMPLES)) {
    const r = await (await handleRequest(new Request(`http://localhost/api/lint/${id}`), env)).json();
    assert.equal(r.id, id);
    // 가상 샘플은 샘플 스냅샷으로, 실제 브랜드 샘플은 실데이터(키가 없으면 시드)로 판정한다
    assert.equal(r.data_mode, SAMPLES[id].real ? "seed" : "sample", id);
    assert.ok(r.segments);
  }
  const one = await (await lint({ sample: "sample-gangnam-dinner" })).json();
  assert.equal(one.id, "sample-gangnam-dinner");
});

test("the real-brand sample uses real records: every name is listed and the verdicts differ", async () => {
  resetRateLimit();
  const real = Object.keys(SAMPLES).filter((id) => SAMPLES[id].real);
  assert.ok(real.length >= 1, "실제 브랜드 예시가 하나 이상 있다");
  for (const id of real) {
    const r = await (await handleRequest(new Request(`http://localhost/api/lint/${id}`), env)).json();
    assert.equal(r.real_sample, true, id);
    assert.ok(r.brands.length >= 3, id);
    assert.ok(r.brands.every((b) => b.matched), `${id}: 실제 브랜드는 모두 GenRank 목록에 있다`);
    assert.ok(new Set(r.brands.map((b) => b.status)).size > 1, `${id}: 가상 가게처럼 모두 기록 없음으로 몰리지 않는다`);
    assert.ok(r.decision.total_candidates > 0 && r.decision.top_picks.length > 0, id);
  }
});

test("input validation: required, brand-only, too long", async () => {
  resetRateLimit();
  assert.equal((await lint({ text: "" })).status, 400);
  const brandOnly = await lint({ text: "카페 오르빗" });
  assert.equal(brandOnly.status, 400);
  assert.equal((await brandOnly.json()).error.code, "PLAN_REQUIRED");
  const long = await lint({ text: "가".repeat(LIMITS.MAX_TEXT_CHARS + 10) + "요." });
  assert.equal(long.status, 413);
  const unknown = await handleRequest(new Request("http://localhost/api/lint/zzzzzzzzzzzz"), env);
  assert.equal(unknown.status, 404);
});

test("IP rate limit returns 429 after the window budget", async () => {
  resetRateLimit();
  for (let i = 0; i < LIMITS.RATE_LIMIT_PER_MIN; i++) assert.equal(rateLimit("1.1.1.1").ok, true);
  assert.equal(rateLimit("1.1.1.1").ok, false);
  resetRateLimit();
  let last;
  for (let i = 0; i <= LIMITS.RATE_LIMIT_PER_MIN; i++) last = await lint({ sample: "sample-seongsu-date" }, { "cf-connecting-ip": "9.9.9.9" });
  assert.equal(last.status, 429);
  assert.ok(last.headers.get("retry-after"));
  resetRateLimit();
});

test("quota guard: per-bucket caps and hard cap → cache_only", () => {
  resetBudget();
  const day = "2026-12-30";
  for (let i = 0; i < BUDGET_CAPS.batch; i++) assert.equal(tryConsume("batch", day), true);
  assert.equal(tryConsume("batch", day), false);
  for (let i = 0; i < BUDGET_CAPS.hardCap - BUDGET_CAPS.batch; i++) assert.equal(tryConsume("ondemand", day), true);
  assert.equal(tryConsume("ondemand", day), false);
  assert.equal(budgetState(day), "cache_only");
  assert.equal(tryConsume("reserve", day), true, "reserve bucket survives the hard cap");
  resetBudget();
});

test("pages: home, connect, cases, /lint/:id fallback, __ORIGIN__ replaced, CSP set", async () => {
  for (const [path, needle] of [
    ["/", "AI한테 받은 추천, 진짜 맞는지 검증해 드릴게요"],
    ["/connect", "JSON-RPC 인스펙터"],
    ["/cases", "패턴 도감"],
    ["/cases/narrow-observation", "소수 AI"],
    ["/lint/sample-seongsu-date", "계획 검수 결과"],
    ["/lint/anything", "계획 검수 결과"],
  ]) {
    const res = await handleRequest(new Request(`http://localhost:8787${path}`), env);
    assert.equal(res.status, 200, path);
    const html = await res.text();
    assert.ok(html.includes(needle), `${path} lacks ${needle}`);
    assert.ok(!html.includes("__ORIGIN__"), `${path} has unreplaced origin`);
    assert.ok(html.includes("출처: GenRank.com"));
    assert.match(res.headers.get("content-security-policy"), /default-src 'self'/);
  }
});

test("an address that does not exist shows a page with somewhere to go, and is still a 404", async () => {
  const open = (path, accept) => handleRequest(new Request(`http://localhost:8787${path}`, { headers: { accept } }), env);
  for (const path of ["/nothing-here", "/cases/no-such-case", "/old/deep/link.html", "/404"]) {
    const res = await open(path, "text/html,application/xhtml+xml");
    assert.equal(res.status, 404, path);
    const html = await res.text();
    assert.ok(html.includes("주소를 찾지 못했어요") && html.includes('href="/#/ask"') && html.includes("noindex"), path);
    assert.ok(!html.includes("__ORIGIN__"));
    assert.match(res.headers.get("content-security-policy"), /default-src 'self'/);
  }
  const file = await open("/no-such.js", "*/*");
  assert.equal(file.status, 404);
  assert.ok(!(await file.text()).includes("<html"), "스크립트나 그림을 찾는 요청에는 화면을 보내지 않는다");
});

test("SKILL.md downloads with endpoint and source", async () => {
  const res = await handleRequest(new Request("http://localhost:8787/SKILL.md"), env);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition"), /attachment/);
  const body = await res.text();
  assert.ok(body.includes("http://localhost:8787/mcp"));
  assert.ok(body.includes("출처: GenRank.com"));
  assert.ok(/대체 브랜드를 찾거나 고르지 않는다/.test(body));
});

test("robots.txt and sitemap.xml list public pages only", async () => {
  const robots = await (await handleRequest(new Request("https://al.example/robots.txt"), env)).text();
  assert.match(robots, /Sitemap: https:\/\/al\.example\/sitemap\.xml/);
  for (const p of ["/api/", "/mcp", "/lint/", "/w/"]) assert.ok(robots.includes(`Disallow: ${p}\n`), p);
  assert.ok(!robots.includes("Google-Extended"), "AI 학습 크롤러는 기본으로 막지 않는다");
  const optOut = await (await handleRequest(new Request("https://al.example/robots.txt"), { ...env, GOOGLE_EXTENDED_OPT_OUT: "1" })).text();
  assert.match(optOut, /User-agent: Google-Extended\nDisallow: \/\n/);
  assert.match(optOut, /User-agent: \*\nAllow: \/\n/, "검색 크롤러의 허용 범위는 그대로다");
  // 개인 기록과 공유 결과는 주소가 알려져도 색인하지 않는다. 공개 화면은 막지 않는다.
  for (const p of ["/w/abcdefghij", "/lint/sample-seongsu-date"]) {
    assert.equal((await handleRequest(new Request(`https://al.example${p}`), env)).headers.get("x-robots-tag"), "noindex, nofollow", p);
  }
  for (const p of ["/", "/connect", "/cases"]) assert.equal((await handleRequest(new Request(`https://al.example${p}`), env)).headers.get("x-robots-tag"), null, p);
  const sm = await (await handleRequest(new Request("https://al.example/sitemap.xml"), env)).text();
  const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.equal(locs.length, 3 + 5);
  assert.ok(locs.includes("https://al.example/cases/unlisted-confident"));
  assert.ok(!locs.some((l) => l.includes("/lint/")));
});

test("unknown API path → 404 JSON with source", async () => {
  const res = await handleRequest(new Request("http://localhost/api/nope"), env);
  assert.equal(res.status, 404);
  assert.equal((await res.json()).source, "출처: GenRank.com");
});
