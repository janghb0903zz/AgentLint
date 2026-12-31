// 실제 데이터베이스 문장으로 확인한다. 명동 횟집 요청에 '네이버 예약' 같은 서비스가 추천으로 나온 일이 다시 생기지 않게 한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { handleRequest } from "../src/worker.js";
import { resetRateLimit } from "../src/lib/guard.js";
import { curatedSeedBrands } from "../src/data/curation.js";
import { checkLabel, findingNote, findingText } from "../public/plain.js";

/** Cloudflare D1과 같은 모양으로 부르는 메모리 데이터베이스 */
function openD1() {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../migrations/", import.meta.url);
  for (const f of readdirSync(dir).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  const prepare = (sql, args = []) => ({
    bind: (...next) => prepare(sql, next),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return { raw: db, prepare, batch: (list) => Promise.all(list.map((s) => s.all())) };
}

async function start(env = {}) {
  resetRateLimit();
  const db = openD1();
  const call = async (path, { method = "GET", body, key } = {}) => {
    const headers = { "content-type": "application/json", ...(key ? { "x-agent-key": key } : {}) };
    const res = await handleRequest(new Request(`https://x.example${path}`, { method, headers, body: body && JSON.stringify(body) }), { ...env, DB: db });
    return { status: res.status, data: await res.json() };
  };
  const made = (await call("/api/workspaces", { method: "POST", body: { seed_demo: false } })).data;
  const w = `/api/w/${made.workspace.code}`;
  return {
    db: db.raw,
    call,
    ask: async (prompt, extra) => (await call(`${w}/requests`, { method: "POST", key: made.agent_key, body: { prompt, ...extra } })).data,
    report: async (task, agent_report) => (await call(`${w}/tasks/${task.id}/report`, { method: "POST", key: made.agent_key, body: { agent_name: "피클", status: "done", agent_report } })).data,
    plan: async () => (await call(w)).data.plans[0],
  };
}

const REQUEST = "명동역 근처 회 맛집 추천해줘";
const ANSWER = `명동역 도보권 회·사시미 맛집 5곳 (데이트)
수정 내용: '네이버 예약'·'네이버 플레이스'는 매장명이 아닌 서비스 이름이라 문구를 지웠습니다.

1) 미도리 (일식·생선회)
· 주소: 서울 중구 퇴계로22길 7 — 명동역 2번 출구 도보 3분(카카오맵 길찾기)
· 영업시간: 월~토 11:30~22:30, 일요일 휴무 (Google Maps 기준)
· 가격: 생선회정식 40,000원 / 회덮밥 15,000원
· 예약: 네이버 예약 가능 여부는 확인 불가
· 출처: https://local.example/restaurant/a1

2) 은행골 명동점 (초밥·회)
· 주소: 서울 중구 명동10길 7, 2층
· 가격: 특선초밥 17,000원
· 출처: https://food.example/p/16

3) 성원일식 (일식·회정식)
· 주소: 서울 중구 명동2길 8, 2층
· 예약: 네이버 플레이스에서 확인
· 출처: https://www.google.com/maps/search/?api=1&query=성원일식+명동

4) 명동가니와 (해산물·게장·모둠회)
· 주소: 서울 중구 명동7길 21
· 출처: https://www.google.com/maps/search/?api=1&query=명동가니와

5) 묵호회집 (숙성회·사시미)
· 주소: 서울 중구 세종대로14길 26, 1층
· 출처: https://station.example/mukho/

※ Google Maps·공개 정리 사이트에서 확인한 값.`;

test("a sushi request in Myeongdong ends with the sushi restaurants, and says plainly what was not checked", async () => {
  const w = await start();
  const { task } = await w.ask(REQUEST);
  const reported = await w.report(task, ANSWER);
  assert.equal(reported.needs_revision, false, "기록이 없는 동네 가게라고 비서에게 되묻지 않는다");
  const { result, decision, id } = await w.plan();
  assert.deepEqual(decision.top_picks.map((b) => b.name), ["미도리", "은행골 명동점", "묵호회집"], "비서가 적은 순서");
  assert.deepEqual(decision.excluded.map((b) => b.name), ["성원일식", "명동가니와"], "지도 검색 링크만 있으면 고르지 않는다");
  assert.ok(decision.top_picks.every((b) => b.basis === "answer" && b.matched === false));
  assert.deepEqual([result.input.purpose, result.input.region], ["", "myeongdong"], "비서의 답에 있는 '데이트'는 사용자가 정한 목적이 아니다");
  assert.equal(findingText(decision), "후보 다섯 곳 중 세 곳을 골랐어요");
  assert.match(findingNote(result, decision), /추천 기록이 없어서.*핀셋이 확인한 내용은 아니니/);

  const shared = JSON.stringify((await w.call(`/api/lint/${id}`)).data);
  assert.ok(!shared.includes("local.example"), "비서가 적은 링크는 공유 화면에 싣지 않는다");
  assert.ok(shared.includes('"basis":"answer"'));
});

test("a result made with the old rules corrects itself the next time the record is opened", async () => {
  const w = await start();
  const { task, plan } = await w.ask(REQUEST, { purpose: "date" });
  await w.report(task, ANSWER);
  const good = await w.plan();
  const brand = (name, key) => ({ key, name, matched: true, status: "PASS" });
  const wrong = { ...good.result, brands: [brand("네이버 예약", "brand-a"), brand("네이버 플레이스", "brand-b")], checks: [] };
  delete wrong.rules;
  const put = (json) => w.db.prepare("UPDATE plans SET result_json = ?1, updated_at = '2026-12-31T07:29:29.000Z' WHERE id = ?2").run(json, plan.id);

  put(JSON.stringify(wrong));
  const fixed = await w.plan();
  assert.deepEqual(fixed.decision.top_picks.map((b) => b.name), ["미도리", "은행골 명동점", "묵호회집"]);
  assert.equal(fixed.result.input.purpose, "date", "사용자가 고른 목적은 지킨다");
  assert.deepEqual([fixed.revision, fixed.updated_at], [good.revision, "2026-12-31T07:29:29.000Z"], "새 답이 온 것처럼 보이지 않는다");
  assert.ok(!w.db.prepare("SELECT result_json AS j FROM plans WHERE id = ?1").get(plan.id).j.includes('"name":"네이버 예약"'), "저장된 결과도 바뀐다");
  assert.ok(!JSON.stringify((await w.call(`/api/lint/${plan.id}`)).data.brands).includes("네이버"), "공유 화면도 바뀐다");
});

test("when GenRank cannot be reached, a known brand is not reported as having no record", async () => {
  const realFetch = globalThis.fetch;
  const realWarn = console.warn;
  console.warn = () => {};
  const w = await start({ GENRANK_API_KEY: "test-placeholder" });
  try {
    for (const broken of [async () => new Response("{}", { status: 429 }), async () => Promise.reject(new TypeError("offline"))]) {
      globalThis.fetch = broken;
      const { task } = await w.ask("강남역 근처 카페 골라 줘");
      await w.report(task, "1. 스타벅스 강남점\n2. 투썸플레이스 강남점");
      const { result } = await w.plan();
      assert.deepEqual(result.brands.map((b) => [b.name, b.matched]), [["스타벅스", true], ["투썸", true]]);
      assert.ok(!result.checks.some((c) => c.reason_code === "NOT_IN_DATA"));
    }
    assert.equal(w.db.prepare("SELECT COUNT(*) AS n FROM brand_cache").get().n, 0, "받지 못한 값을 실제 기록으로 저장하지 않는다");
  } finally {
    globalThis.fetch = realFetch;
    console.warn = realWarn;
  }
});

test("the week and the neighbourhood come from GenRank's own answer", async () => {
  const realFetch = globalThis.fetch;
  const starbucks = curatedSeedBrands().find((b) => b.name === "스타벅스").id;
  globalThis.fetch = async (url) => {
    const id = decodeURIComponent(/entities\/([^/]+)\/overview/.exec(String(url))[1]);
    const rows = ["openai/a", "anthropic/b", "google/gemini-c"].map((model_id) => ({ model_id, mentions: 1 }));
    const regions = id === starbucks ? [{ region_slug: "seoul-gangnam" }] : [{ region_slug: "gg-bundang" }];
    return Response.json({ meta: { week_start: "2027-01-03" }, entity: { id, name: id }, categories: [{ key: "places-cafes", name_ko: "카페" }], regions, questions: [{ text: "추천 카페", models: rows }], trend: [] });
  };
  try {
    const w = await start({ GENRANK_API_KEY: "test-placeholder" });
    const { task } = await w.ask("강남역 근처 카페 골라 줘", { region: "gangnam" });
    await w.report(task, "1. 스타벅스 강남점\n2. 투썸플레이스 강남점");
    const { result } = await w.plan();
    assert.equal(result.data_week, "2027-01-03", "목록을 만든 주가 아니라 받은 기록의 주를 적는다");
    assert.ok(result.checks[0].message.includes("2027-01-03"));
    assert.deepEqual(result.checks.filter((c) => c.axis === "LOCAL_MATCH").map((c) => checkLabel(c, result.input)), ["서울 강남 매장 있음", "서울 강남 매장 기록 없음"]);
  } finally {
    globalThis.fetch = realFetch;
  }
});
