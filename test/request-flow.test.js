// 요청 → 비서의 답 → 확인 결과까지의 약속. 여기 있는 값과 문구가 어긋나면 사용자는 이유를 모른 채 결과 일부를 잃는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleRequest } from "../src/worker.js";
import { ASSETS } from "../scripts/dev.mjs";
import { LIMITS } from "../src/lib/constants.js";
import { resetRateLimit } from "../src/lib/guard.js";
import { resetWorkspacesMemory } from "../src/lib/workspace.js";
import { curatedSeedBrands } from "../src/data/curation.js";
import { checkLabel, findingNote, findingText } from "../public/plain.js";

const ORIGIN = "https://app.agentlint.workers.dev";
const env = { ASSETS };

async function call(path, { method = "GET", body, key, accept } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (key) headers["x-agent-key"] = key;
  if (accept) headers.accept = accept;
  const res = await handleRequest(new Request(`${ORIGIN}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }), env);
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data, text };
}

async function newRecord() {
  resetRateLimit();
  resetWorkspacesMemory();
  const { data } = await call("/api/workspaces", { method: "POST", body: { seed_demo: false } });
  const code = data.workspace.code;
  const key = data.agent_key;
  return {
    code,
    key,
    snapshot: async () => (await call(`/api/w/${code}`)).data,
    ask: async (prompt, extra = {}) => call(`/api/w/${code}/requests`, { method: "POST", key, body: { prompt, ...extra } }),
    report: async (taskId, body) => (await call(`/api/w/${code}/tasks/${taskId}/report`, { method: "POST", key, body: { agent_name: "피클", status: "done", ...body } })).data,
  };
}

test("a re-check stays open for the assistant and on the person's screen until the second answer", async () => {
  const w = await newRecord();
  const { data } = await w.ask("강남역 근처 조용한 카페 골라 줘", { region: "gangnam" });
  // 스타벅스는 시드 기록에서 추천이 줄고 있어 한 번 더 확인할 대상이 된다.
  const first = await w.report(data.task.id, { agent_report: "1. 스타벅스 강남점\n2. 메가커피 강남역점" });
  assert.equal(first.needs_revision, true);

  let snap = await w.snapshot();
  let task = snap.tasks.find((t) => t.id === data.task.id);
  assert.equal(task.status, "needs_revision", "저장된 상태도 '한 번 더 확인'이어야 화면과 요청함에 나타난다");
  assert.equal(snap.plans[0].stage, "done", "기다리는 동안에도 첫 결과는 볼 수 있다");
  assert.match(task.revision_note, /스타벅스/);
  assert.match(task.revision_note, /전체 후보/, "지적받은 곳만 다시 올리면 통과했던 후보가 결과에서 사라진다");

  const inbox = (await call(`/api/w/${w.code}/inbox?claim=true&agent=${encodeURIComponent("피클")}`, { key: w.key })).data;
  assert.equal(inbox.task?.id, data.task.id, "주기적으로 확인하는 비서가 보완 요청을 다시 받는다");

  const second = await w.report(data.task.id, { agent_report: "1. 스타벅스 강남점 — 공식 앱에서 영업 확인\n2. 메가커피 강남역점" });
  assert.equal(second.needs_revision, false, "보완은 한 번만 부탁한다");
  snap = await w.snapshot();
  task = snap.tasks.find((t) => t.id === data.task.id);
  assert.equal(task.status, "done");
});

const FIVE = ["스타벅스", "메가커피", "이디야커피", "투썸플레이스", "빽다방"];
const numbered = (names) => names.map((n, i) => `${i + 1}. ${n} 강남점`).join("\n");

test("a long request is refused with a reason, never cut", async () => {
  const w = await newRecord();
  const longest = "가".repeat(LIMITS.MAX_REQUEST_CHARS);
  const ok = await w.ask(longest);
  assert.equal(ok.status, 201);
  assert.equal(ok.data.plan.request_prompt, longest);
  assert.ok(ok.data.task.instruction.includes(longest), "비서가 받는 글에도 요청 전체가 있다");
  assert.ok(ok.data.task.instruction.includes(`submit_plan(plan_id="${ok.data.plan.id}")`), "올리는 방법이 잘려 나가지 않는다");

  const over = await w.ask(`${longest}가`);
  assert.equal(over.status, 413);
  assert.equal(over.data.error.code, "PROMPT_TOO_LONG");
  assert.equal((await w.snapshot()).plans.length, 1, "거절한 요청은 저장하지 않는다");
});

test("an answer that is too long is refused and the request stays open", async () => {
  const w = await newRecord();
  const { data } = await w.ask("강남역 근처 조용한 카페 골라 줘");
  const res = await call(`/api/w/${w.code}/tasks/${data.task.id}/report`, { method: "POST", key: w.key, body: { agent_report: "가".repeat(LIMITS.MAX_TEXT_CHARS + 1) } });
  assert.equal(res.status, 413);
  assert.equal(res.data.error.code, "REPORT_TOO_LONG");
  assert.equal((await w.snapshot()).tasks[0].status, "pending");
});

test("candidates past the limit are named, on the person's screen and on the shared page", async () => {
  const w = await newRecord();
  const { data } = await w.ask("강남에서 회식 끝나고 갈 카페", { region: "gangnam" });
  await w.report(data.task.id, { agent_report: numbered([...FIVE, "컴포즈커피", "동네커피공방"]) });
  const plan = (await w.snapshot()).plans[0];
  assert.equal(plan.decision.total_candidates, LIMITS.MAX_CANDIDATES);
  assert.deepEqual(
    plan.result.skipped.map((n) => n.replace(/ 강남점$/, "")),
    ["컴포즈커피", "동네커피공방"]
  );
  const shared = (await call(`/api/lint/${plan.id}`)).data;
  assert.deepEqual(shared.skipped, plan.result.skipped);
});

test("the shared page shows the same ranking and none of the private text", async () => {
  const w = await newRecord();
  const { data } = await w.ask("대표님 생신 회식이라 조용한 카페로 골라 줘", { region: "gangnam" });
  await w.report(data.task.id, { agent_report: `${numbered(FIVE)}\n예약자 이름은 홍길동으로 해 뒀어요.`, price_hours: "아메리카노 4,500원", proof_url: "https://example.com/private-note" });
  const plan = (await w.snapshot()).plans[0];
  const { data: shared, text } = await call(`/api/lint/${plan.id}`);
  assert.deepEqual(shared.decision.top_picks.map((b) => b.name), plan.decision.top_picks.map((b) => b.name));
  assert.deepEqual(shared.decision.excluded.map((b) => b.name), plan.decision.excluded.map((b) => b.name));
  for (const secret of ["대표님", "홍길동", "4,500", "private-note", w.key]) assert.ok(!text.includes(secret), `${secret} is on the shared page`);
});

test("deleting a request closes its shared link; another record cannot close it", async () => {
  const w = await newRecord();
  const { data } = await w.ask("강남역 근처 조용한 카페 골라 줘");
  await w.report(data.task.id, { agent_report: numbered(FIVE) });
  const link = `/api/lint/${data.plan.id}`;
  assert.equal((await call(link)).status, 200);

  const other = (await call("/api/workspaces", { method: "POST", body: { seed_demo: false } })).data;
  await call(`/api/w/${other.workspace.code}/plans/${data.plan.id}`, { method: "DELETE", key: other.agent_key });
  assert.equal((await call(link)).status, 200, "다른 기록의 열쇠로는 지울 수 없다");

  await call(`/api/w/${w.code}/plans/${data.plan.id}`, { method: "DELETE", key: w.key });
  assert.equal((await call(link)).status, 404);
});

test("pasting an answer by hand closes the request, keeps its title and does not claim an assistant is connected", async () => {
  const w = await newRecord();
  const { data } = await w.ask("강남역 근처 조용한 카페 골라 줘");
  const res = await call(`/api/w/${w.code}/plans`, { method: "POST", key: w.key, body: { id: data.plan.id, text: numbered(FIVE), manual: true } });
  assert.equal(res.status, 201);
  const snap = await w.snapshot();
  assert.equal(snap.plans.length, 1);
  assert.equal(snap.plans[0].stage, "done");
  assert.equal(snap.plans[0].title, data.plan.title);
  assert.equal(snap.plans[0].request_prompt, data.plan.request_prompt);
  assert.equal(snap.tasks[0].status, "done");
  assert.equal(snap.workspace.agent_verified, false);
  assert.equal(snap.workspace.monitoring_active, false);
});

test("every candidate in a pasted answer stays on the result with a reason, including names with no record", async () => {
  const w = await newRecord();
  const { data } = await w.ask("강남역 근처 조용한 카페 골라 줘");
  const text = "1. 스타벅스 강남점\n2. 메가커피 강남역점\n3. **가나다라동네카페**\n4. **차카타파동네카페**";
  assert.equal((await call(`/api/w/${w.code}/plans`, { method: "POST", key: w.key, body: { id: data.plan.id, text, manual: true } })).status, 201);
  const plan = (await w.snapshot()).plans[0];
  const d = plan.decision;
  const shown = [...d.top_picks, ...d.extra_passed, ...d.excluded]; // 결과 화면(result.js)은 이 세 묶음만 그린다
  const names = (list) => list.map((b) => b.name).sort();
  assert.equal(d.total_candidates, plan.result.brands.length);
  assert.deepEqual(names(shown), names(plan.result.brands), "답에서 읽은 후보가 decision에서 빠지면 화면에서 말없이 사라진다");
  const unlisted = shown.filter((b) => !b.matched);
  for (const name of ["가나다라동네카페", "차카타파동네카페"]) assert.ok(unlisted.some((b) => b.name === name), `기록이 없는 ${name}도 결과에 남는다`);
  for (const b of unlisted) {
    assert.ok(b.short_reason, `${b.name}: 까닭이 비어 있다`);
    assert.ok(b.excluded ? b.exclude_reason.includes("추천 기록 없음") : b.basis === "answer", `${b.name}: ${b.short_reason}`);
  }
  for (const b of d.excluded) assert.ok(b.exclude_reason && b.exclude_hint, `${b.name}: 확인이 더 필요한 까닭과 다시 물어볼 말이 함께 있어야 한다`);
  // 공유 화면도 같은 후보를 모두 보여 준다
  const shared = (await call(`/api/lint/${plan.id}`)).data.decision;
  assert.deepEqual(names([...shared.top_picks, ...shared.extra_passed, ...shared.excluded]), names(shown));
});

// 시드 자료에는 동네 매장 항목이 비어 있어 운영에서만 나타나는 판정이다. GenRank 응답을 흉내 내어 확인한다.
test("a missing neighbourhood-store record is shown but never drops a candidate by itself", async () => {
  const idOf = (name) => curatedSeedBrands().find((b) => b.name === name).id;
  const falling = idOf("이디야");
  const overview = (id) => ({
    entity: { id, name: id },
    categories: [{ key: "places-cafes", name_ko: "카페" }],
    regions: [],
    questions: [{ text: "추천 카페", models: ["openai/a", "anthropic/b", "google/gemini-c", "serpapi/naver"].map((model_id) => ({ model_id, mentions: 1 })) }],
    trend: [{ points: id === falling ? [{ rank: 1 }, { rank: 2 }] : [{ rank: 1 }, { rank: 1 }] }],
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => Response.json(overview(decodeURIComponent(/entities\/([^/]+)\/overview/.exec(String(url))[1])));
  env.GENRANK_API_KEY = "test-placeholder";
  try {
    const w = await newRecord();
    const { data } = await w.ask("강남역 근처 카페 골라 줘", { region: "gangnam" });
    const good = await w.report(data.task.id, { agent_report: "1. 스타벅스 강남점\n2. 투썸플레이스 강남점" });
    assert.equal(good.verification.data_mode, "live");
    assert.equal(good.needs_revision, false, "비서가 다시 답해도 풀리지 않는 이유로 재확인을 부탁하지 않는다");
    let plan = (await w.snapshot()).plans[0];
    assert.equal(plan.decision.top_picks.length, 2);
    assert.equal(plan.decision.excluded.length, 0);
    const store = plan.result.checks.filter((c) => c.axis === "LOCAL_MATCH");
    assert.deepEqual(store.map((c) => c.status), ["WARN", "WARN"], "경고 표시는 그대로 남는다");
    assert.equal(checkLabel(store[0], plan.result.input), "서울 강남 매장은 확인 필요");
    assert.equal(findingText(plan.decision), "후보 두 곳을 모두 골랐어요", "확인하지 못한 것이 있는데 통과했다고 하지 않는다");
    assert.match(findingNote(plan.result, plan.decision), /서울 강남 매장이 있는지는 가기 전에 확인해 주세요/);
    assert.doesNotMatch(findingNote(plan.result, plan.decision), /매장을 확인했어요/);

    const next = await w.ask("강남역 근처 카페 하나 더", { region: "gangnam" });
    const mixed = await w.report(next.data.task.id, { agent_report: "1. 스타벅스 강남점\n2. 이디야커피 강남점\n3. **가나다라동네카페**" });
    assert.equal(mixed.needs_revision, true, "추천이 줄고 있는 곳은 여전히 한 번 더 확인한다");
    plan = (await w.snapshot()).plans.find((p) => p.id === next.data.plan.id);
    assert.deepEqual(plan.decision.top_picks.map((b) => b.name), ["스타벅스"]);
    assert.deepEqual(plan.decision.excluded.map((b) => b.name).sort(), ["가나다라동네카페", "이디야"]);
  } finally {
    globalThis.fetch = realFetch;
    delete env.GENRANK_API_KEY;
  }
});

test("a one-line answer is enough when it answers a request", async () => {
  const w = await newRecord();
  const { data } = await w.ask("강남역 근처 조용한 카페 골라 줘");
  const paste = (body) => call(`/api/w/${w.code}/plans`, { method: "POST", key: w.key, body: { ...body, manual: true } });
  assert.equal((await paste({ id: data.plan.id, text: "투썸플레이스 강남점" })).status, 201);
  assert.equal((await w.snapshot()).plans[0].decision.total_candidates, 1);
  assert.equal((await paste({ id: data.plan.id, text: "  " })).status, 400);
  const long = await paste({ id: data.plan.id, text: "가".repeat(LIMITS.MAX_TEXT_CHARS + 1) });
  assert.equal(long.status, 413);
  assert.match(long.data.error.message, /4,000자까지/);
  assert.equal((await paste({ text: "투썸플레이스 강남점" })).status, 400, "요청 없이 이름만 보내면 무엇을 확인할지 알 수 없다");
});

test("a purpose the person did not pick is guessed from the request and marked as a guess", async () => {
  const w = await newRecord();
  const guess = (await w.ask("부모님께 드릴 영양제 선물 추천해 줘")).data;
  await w.report(guess.task.id, { agent_report: "1. 정관장 에브리타임\n2. 종근당 오메가쓰리" });
  const picked = (await w.ask("부모님께 드릴 영양제 선물 추천해 줘", { purpose: "health" })).data;
  await w.report(picked.task.id, { agent_report: "1. 정관장 에브리타임\n2. 종근당 오메가쓰리" });
  const { plans } = await w.snapshot();
  const input = (id) => plans.find((p) => p.id === id).result.input;
  assert.equal(input(guess.plan.id).purpose_source, "auto");
  assert.equal(input(guess.plan.id).purpose, "gift");
  assert.equal(input(picked.plan.id).purpose, "health", "고른 목적이 먼저다");
  assert.notEqual(input(picked.plan.id).purpose_source, "auto");
});

test("webhooks: the address is private, links open the request, and a chat channel is not an assistant", async (t) => {
  const w = await newRecord();
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    sent.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response("ok");
  });
  const url = "https://discord.com/api/webhooks/1234/very-secret-token";
  const hook = (await call(`/api/w/${w.code}/webhooks`, { method: "POST", key: w.key, body: { label: "우리 집", url } })).data.webhook;
  assert.ok(!(await call(`/api/w/${w.code}`)).text.includes("very-secret-token"), "열쇠 없이 볼 수 있는 화면에 웹훅 주소가 보이면 안 된다");

  const test = (await call(`/api/w/${w.code}/webhooks/${hook.id}/test`, { method: "POST", key: w.key })).data;
  assert.equal(test.delivery.ok, true);
  assert.equal((await w.snapshot()).workspace.agent_verified, false, "디스코드는 알림만 받는다");

  const { data } = await w.ask("강남역 근처 조용한 카페 골라 줘");
  await w.report(data.task.id, { agent_report: numbered(["메가커피", "투썸플레이스"]) });
  const link = `${ORIGIN}/w/${w.code}#/plan/${data.plan.id}`;
  assert.equal(sent.length, 3, "시험, 새 요청, 결과");
  assert.ok(JSON.stringify(sent[1].body).includes(link));
  assert.ok(JSON.stringify(sent[2].body).includes(link));
  for (const s of sent) assert.ok(!JSON.stringify(s.body).includes(w.key), "알림에 열쇠가 실리면 안 된다");
});

test("the assistant's page: every field has a label and the requested task comes first", async () => {
  const w = await newRecord();
  await w.ask("성수에서 브런치 먹을 곳");
  const { data } = await w.ask("강남역 근처 조용한 카페 골라 줘");
  await w.ask("제주 가족 여행 숙소 골라 줘");
  const { text } = await call(`/w/${w.code}/report?key=${w.key}&agent=muse&task=${data.task.id}`);
  assert.match(text, /<main[\s>]/);
  assert.equal(text.match(/<article[^>]+data-task-id="([a-z]+)"/)[1], data.task.id);
  const fields = [...text.matchAll(/<(?:input|textarea|select)\b[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(fields.length >= 10);
  for (const id of fields) assert.ok(text.includes(`<label for="${id}"`), `${id} has no label`);
  assert.equal(new Set(fields).size, fields.length, "같은 id가 두 번 나오면 이름표가 엉뚱한 칸에 붙는다");
  assert.ok(!/<textarea[^>]+maxlength/.test(text), "긴 답이 말없이 잘리면 안 된다");
  assert.ok(text.includes('value="뮤즈"'));
  assert.match(text, /id="ar-key"[^>]* hidden/);
  const noKey = (await call(`/w/${w.code}/report`)).text;
  assert.ok(!/id="ar-key"[^>]* hidden/.test(noKey), "열쇠 없이 열면 올릴 수 없다고 먼저 알린다");
});

test("opening the check address in a browser shows a page, not raw data", async () => {
  const w = await newRecord();
  const url = `/api/w/${w.code}/ping?agent=${encodeURIComponent("피클")}&key=${w.key}`;
  const page = await call(url, { accept: "text/html" });
  assert.match(page.text, /연결을 확인했어요/);
  assert.match(page.text, /<main[\s>]/);
  assert.equal((await call(url)).data.agent_name, "피클", "프로그램으로 부르면 그대로 JSON");
  const ws = (await w.snapshot()).workspace;
  assert.equal(ws.agent_verified, true);
  assert.equal(ws.monitoring_active, false, "한 번 연 것을 두고 '스스로 가져간다'고 알리면 안 된다");
  await call(`/api/w/${w.code}/inbox?agent=${encodeURIComponent("피클")}`, { key: w.key });
  assert.equal((await w.snapshot()).workspace.monitoring_active, true);
});
