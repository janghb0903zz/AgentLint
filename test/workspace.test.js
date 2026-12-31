// BYOA 워크스페이스 · 작업 큐 · 피클/뮤즈 브리지 · 브랜드 탐색 · 양방향 MCP 통합 테스트.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleRequest } from "../src/worker.js";
import { ASSETS } from "../scripts/dev.mjs";
import { resetRateLimit } from "../src/lib/guard.js";
import { resetWorkspacesMemory } from "../src/lib/workspace.js";
import { findNumberLeaks } from "../src/lib/numbers.js";

const ORIGIN = "https://app.agentlint.workers.dev";
const env = { ASSETS };

async function req(path, { method = "GET", body, key } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (key) headers["x-agent-key"] = key;
  return handleRequest(
    new Request(`${ORIGIN}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
    env
  );
}

test("workspace lifecycle: create with starter demos, auth guard, plan CRUD, task report & events", async () => {
  resetRateLimit();
  resetWorkspacesMemory();

  const createRes = await req("/api/workspaces", { method: "POST", body: { title: "우리 가족 수첩", preferred_agent: "pickle" } });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  const code = created.workspace.code;
  const key = created.agent_key;
  assert.match(code, /^[a-z]{8,20}$/);
  assert.ok(key.length >= 16);
  assert.equal(created.plans.length, 2, "starter demo plans seeded");
  assert.ok(created.tasks.length >= 1, "starter tasks seeded");

  // 열쇠 없이 쓰기 시도 → 401
  const unauth = await req(`/api/w/${code}/tasks`, { method: "POST", body: { title: "테스트", instruction: "영업시간 확인" } });
  assert.equal(unauth.status, 401);

  // 새 계획 등록 (실데이터 브랜드 포함)
  const planRes = await req(`/api/w/${code}/plans`, {
    method: "POST",
    key,
    body: {
      title: "강남 커피 모임",
      text: "주말에 강남에서 만나기로 했어요. 오후에는 스타벅스 들렀다가 저녁에 메가MGC커피에서 가볍게 한잔해요.",
      purpose: "date",
      region: "gangnam",
    },
  });
  assert.equal(planRes.status, 201);
  const { plan } = await planRes.json();
  assert.equal(plan.revision, 1);
  assert.ok(plan.result.brands.some((b) => b.name === "스타벅스"));

  // 작업 추가 → 에이전트 보고 완료
  const taskRes = await req(`/api/w/${code}/tasks`, {
    method: "POST",
    key,
    body: { plan_id: plan.id, brand_name: "스타벅스", title: "강남역 매장 자리 확인", instruction: "주말 오후 좌석 여유 확인해 줘." },
  });
  assert.equal(taskRes.status, 201);
  const { task } = await taskRes.json();
  assert.equal(task.status, "pending");

  const reportRes = await req(`/api/w/${code}/tasks/${task.id}/report`, {
    method: "POST",
    key,
    body: { agent_name: "피클", status: "done", skip_verify: true, agent_report: "주말 오후에는 자리가 조금 붐비지만 2층 좌석이 넓어요.", proof_url: "https://example.com/map" },
  });
  assert.equal(reportRes.status, 200);
  const { task: doneTask } = await reportRes.json();
  assert.equal(doneTask.status, "done");
  assert.equal(doneTask.assigned_agent, "피클");

  // 대시보드 스냅샷에 결과 + 최근 AI 비서 활동 기록 반영
  const snap = await (await req(`/api/w/${code}`)).json();
  assert.equal(snap.workspace.last_agent_name, "피클");
  assert.ok(snap.events.some((e) => e.agent_name === "피클" && e.event_type === "task_done"));
});

test("Pickle & Muse bridge routes: /w/:code/brief.md, /w/:code/report, /w/:code SPA", async () => {
  resetRateLimit();
  resetWorkspacesMemory();
  const created = await (await req("/api/workspaces", { method: "POST", body: {} })).json();
  const { code } = created.workspace;
  const key = created.agent_key;

  const briefRes = await req(`/w/${code}/brief.md?key=${key}`);
  assert.equal(briefRes.status, 200);
  assert.match(briefRes.headers.get("content-type"), /text\/markdown/);
  const md = await briefRes.text();
  assert.ok(md.includes(`/w/${code}/report?key=${key}`));
  assert.ok(md.includes("출처: GenRank.com"));

  const reportRes = await req(`/w/${code}/report?key=${key}`);
  assert.equal(reportRes.status, 200);
  assert.match(reportRes.headers.get("content-security-policy"), /style-src 'self'/);
  const html = await reportRes.text();
  assert.ok(html.includes("확인 결과 올리기"));
  assert.ok(html.includes("/agent-report.js"));

  const spaRes = await req(`/w/${code}`);
  assert.equal(spaRes.status, 200);
  assert.ok((await spaRes.text()).includes("핀셋"));
});

test("brand explorer API: categories, search, inspect with zero source numbers", async () => {
  resetRateLimit();
  const catsRes = await req("/api/brands/categories");
  assert.equal(catsRes.status, 200);
  const { categories } = await catsRes.json();
  assert.ok(categories.length >= 20);
  assert.ok(categories.some((c) => c.label.includes("카페")));

  const searchRes = await req("/api/brands?q=%EC%8A%A4%ED%83%80%EB%B2%85%EC%8A%A4");
  assert.equal(searchRes.status, 200);
  const found = await searchRes.json();
  assert.ok(found.items.length >= 1);
  const first = found.items[0];
  assert.equal(first.name, "스타벅스");
  assert.equal("aliases" in first, false, "server aliases must not be exposed");

  const detailRes = await req(`/api/brands/${encodeURIComponent(first.id)}`);
  assert.equal(detailRes.status, 200);
  const detail = await detailRes.json();
  assert.equal(detail.name, "스타벅스");
  assert.equal(detail.source, "출처: GenRank.com");
  assert.deepEqual(
    findNumberLeaks(detail.summary, { allowStrings: [detail.name] }),
    [],
    "brand plain summary must have zero source numbers"
  );
});

test("bidirectional MCP: Muse/Claude reads tasks, submits revised plan, completes task", async () => {
  resetRateLimit();
  resetWorkspacesMemory();
  const created = await (await req("/api/workspaces", { method: "POST", body: { title: "뮤즈 협업 수첩" } })).json();
  const { code } = created.workspace;
  const key = created.agent_key;

  const mcpCall = async (method, params) => {
    const res = await handleRequest(
      new Request(`${ORIGIN}/mcp?w=${code}&key=${key}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
      env
    );
    assert.equal(res.status, 200);
    return res.json();
  };

  // 1. initialize records connection
  const init = await mcpCall("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "Meta Muse", version: "1.0" } });
  assert.equal(init.result.serverInfo.name, "agentlint");

  // 2. list_tasks returns pending tasks
  const listed = await mcpCall("tools/call", { name: "list_tasks", arguments: { status: "open" } });
  assert.equal(listed.result.isError, false);
  const tasks = listed.result.structuredContent.tasks;
  assert.ok(tasks.length >= 1);

  // 3. complete_task reports back to dashboard
  const done = await mcpCall("tools/call", {
    name: "complete_task",
    arguments: { task_id: tasks[0].id, agent_name: "Meta Muse", agent_report: "직접 확인해 보니 화요일부터 일요일까지 정상 영업 중이에요." },
  });
  assert.equal(done.result.isError, false);
  assert.equal(done.result.structuredContent.task.status, "done");

  // 4. submit_plan pushes a new plan straight onto the user's dashboard
  const sub = await mcpCall("tools/call", {
    name: "submit_plan",
    arguments: {
      title: "뮤즈가 짠 성수 카페 코스",
      plan_text: "오후에 성수에서 쉬기 좋은 코스를 정리했어요. 먼저 스타벅스에서 가볍게 커피를 마시고 산책해 보세요.",
      purpose: "date",
      region: "seongsu",
      agent_name: "Meta Muse",
    },
  });
  assert.equal(sub.result.isError, false);
  assert.equal(sub.result.structuredContent.title, "뮤즈가 짠 성수 카페 코스");

  // 5. get_workspace reflects all changes
  const wsView = await mcpCall("tools/call", { name: "get_workspace", arguments: {} });
  assert.equal(wsView.result.isError, false);
  assert.ok(wsView.result.structuredContent.plans.some((p) => p.title === "뮤즈가 짠 성수 카페 코스"));
});

test("v2 audit fixes: natural sentence, sample dedupe, key rotation, append brand, curation, supplement copy", async () => {
  resetRateLimit();
  resetWorkspacesMemory();
  const { plainCheckText } = await import("../src/lib/plain.js");
  const { SAMPLES } = await import("../src/data/samples.js");

  const created = await (await req("/api/workspaces", { method: "POST", body: {} })).json();
  const { code } = created.workspace;
  const oldKey = created.agent_key;

  // 1. 동일 예시 재클릭 시 중복 생성 방지
  const beforeCount = created.plans.length;
  const dupRes = await req(`/api/w/${code}/plans`, { method: "POST", key: oldKey, body: { sample: "sample-parents-supplement" } });
  assert.equal(dupRes.status, 200);
  const dupBody = await dupRes.json();
  assert.equal(dupBody.existed, true);
  const afterSnap = await (await req(`/api/w/${code}`)).json();
  assert.equal(afterSnap.plans.length, beforeCount);

  // 2. 자연어 문장 통과 + 정관장/스타벅스/올리브영 인식 + 명동 지역 매핑
  const natRes = await req(`/api/w/${code}/plans`, {
    method: "POST",
    key: oldKey,
    body: { text: "주말에 아내랑 명동 나가서 정관장에서 선물 사고 스타벅스 가서 커피 마신 뒤 올리브영 들러 핸드크림 살 예정" },
  });
  assert.equal(natRes.status, 201);
  const { plan: natPlan } = await natRes.json();
  assert.equal(natPlan.region, "myeongdong");
  const names = natPlan.result.brands.map((b) => b.name);
  assert.ok(names.some((n) => n.includes("정관장")), `정관장 missing: ${names}`);
  assert.ok(names.includes("스타벅스"), `스타벅스 missing: ${names}`);
  assert.ok(names.includes("올리브영"), `올리브영 missing: ${names}`);
  assert.ok(!names.includes("명동"), "명동 must be region, not false brand");

  // 3. 기존 계획에 브랜드 비파괴 편입
  const appRes = await req(`/api/w/${code}/plans/${natPlan.id}/brands`, {
    method: "POST",
    key: oldKey,
    body: { brand_name: "다이소" },
  });
  assert.equal(appRes.status, 200);
  const appBody = await appRes.json();
  assert.ok(appBody.plan.result.brands.some((b) => b.name === "다이소"));

  // 4. 부모님 영양제 문구에 식당/매장 표현 0건
  const supPlan = dupBody.plan;
  for (const c of supPlan.result.checks) {
    const b = supPlan.result.brands.find((x) => x.key === c.brand_key);
    const txt = plainCheckText(c, { purpose: "gift", domain: b?.domain || "product" });
    assert.ok(!/영업 상태|메뉴|동네 숨은 가게/.test(txt), `wrong domain copy: ${txt}`);
  }

  // 5. 노이즈 필터링(119, 11번가, 5번가) & 다이소 카테고리 교정 & trend=NONE 필터
  const n119 = await (await req("/api/brands?q=119")).json();
  assert.ok(!n119.items.some((x) => x.name === "119"));
  const daiso = await (await req("/api/brands?q=%EB%8B%A4%EC%9D%B4%EC%86%8C")).json();
  assert.equal(daiso.items[0]?.category_label, "생활용품·잡화");
  const noneTrend = await (await req("/api/brands?trend=NONE")).json();
  assert.ok(noneTrend.items.length > 0 && noneTrend.items.every((x) => x.trend_key === "NONE"));

  // 6. 구조화 보고 필드 저장 확인
  const t0 = created.tasks[0];
  const repRes = await req(`/api/w/${code}/tasks/${t0.id}/report`, {
    method: "POST",
    key: oldKey,
    body: {
      agent_name: "피클",
      price_hours: "11:00~22:00 / 아메리카노 5천원",
      reservation_stock: "예약 불필요",
      agent_report: "정상 영업 중이에요.",
    },
  });
  assert.equal(repRes.status, 200);
  const { task: repTask } = await repRes.json();
  assert.equal(repTask.report_meta.price_hours, "11:00~22:00 / 아메리카노 5천원");
  assert.equal(repTask.report_meta.reservation_stock, "예약 불필요");

  // 7. 키 재발급(rotate) 시 기존 키 즉시 무효화 + 새 키 동작
  const rotRes = await req(`/api/w/${code}/rotate-key`, { method: "POST", key: oldKey });
  assert.equal(rotRes.status, 200);
  const { agent_key: newKey } = await rotRes.json();
  assert.notEqual(newKey, oldKey);
  const failOld = await req(`/api/w/${code}/tasks`, { method: "POST", key: oldKey, body: { instruction: "테스트" } });
  assert.equal(failOld.status, 401);
  const okNew = await req(`/api/w/${code}/tasks`, { method: "POST", key: newKey, body: { instruction: "새 키로 부탁" } });
  assert.equal(okNew.status, 201);
  assert.ok(SAMPLES["sample-parents-supplement"]);
});

test("closed-loop monitoring: inbox heartbeat, claim, auto GenRank verification + 1-time auto-revise, webhooks", async () => {
  resetRateLimit();
  resetWorkspacesMemory();
  const { validateWebhookUrl, detectWebhookKind, formatWebhookPayload, signWebhookPayload, deliverWebhook } = await import("../src/lib/webhook.js");

  // 1. 웹훅 SSRF 가드 & 포맷 자동 감지
  assert.throws(() => validateWebhookUrl("http://example.com/hook"));
  assert.throws(() => validateWebhookUrl("https://localhost:3000/hook"));
  assert.throws(() => validateWebhookUrl("https://192.168.0.1/hook"));
  assert.equal(detectWebhookKind("https://discord.com/api/webhooks/123/abc"), "discord");
  assert.equal(detectWebhookKind("https://hooks.slack.com/services/T0/B0/XX"), "slack");
  assert.equal(detectWebhookKind("https://my-agent.example.com/wakeup"), "generic");

  const sig = await signWebhookPayload("whsec_test", "1700000000", '{"ok":true}');
  assert.match(sig, /^sha256=[a-f0-9]{64}$/);

  const disc = formatWebhookPayload("discord", "task.created", { task: { title: "매장 확인", instruction: "영업시간 확인" }, portal_url: ORIGIN });
  assert.ok(Array.isArray(disc.embeds) && disc.embeds.length === 1);
  const slk = formatWebhookPayload("slack", "task.created", { task: { title: "매장 확인", instruction: "영업시간 확인" }, portal_url: ORIGIN });
  assert.match(slk.text, /매장 확인/);

  // 2. 워크스페이스 생성 + 웹훅 등록 + 주기 인박스 폴링(Heartbeat & Claim)
  const created = await (await req("/api/workspaces", { method: "POST", body: { seed_demo: false } })).json();
  const { code } = created.workspace;
  const key = created.agent_key;
  assert.equal(created.workspace.auto_revise, true);

  const whRes = await req(`/api/w/${code}/webhooks`, {
    method: "POST",
    key,
    body: { label: "내 디스코드", url: "https://discord.com/api/webhooks/999/fake" },
  });
  assert.equal(whRes.status, 201);
  const { webhook } = await whRes.json();
  assert.equal(webhook.kind, "discord");

  // 모킹 fetch로 deliverWebhook 정상 검증
  let captured = null;
  const mockFetch = async (url, init) => {
    captured = { url, headers: init.headers, body: JSON.parse(init.body) };
    return new Response("ok", { status: 200 });
  };
  const deliv = await deliverWebhook({ url: "https://agent.example.com/hook", kind: "generic", secret: "whsec_abc" }, "task.created", { workspace_code: code, task: { title: "테스트" } }, { fetchImpl: mockFetch });
  assert.equal(deliv.ok, true);
  assert.match(captured.headers["x-agentlint-signature"], /^sha256=/);

  // 인박스 비어있을 때 폴링 → has_work: false + monitoring_active: true
  const emptyInbox = await (await req(`/api/w/${code}/inbox?agent=Muse&claim=1`, { key })).json();
  assert.equal(emptyInbox.has_work, false);
  const snapMon = await (await req(`/api/w/${code}`)).json();
  assert.equal(snapMon.workspace.monitoring_active, true);
  assert.equal(snapMon.workspace.last_poll_agent, "Muse");

  // 3. 새 부탁 등록(스타벅스 — 시드 모드에서 DOWN=WARN 발생!) → MCP claim_next_task 선점
  const taskRes = await req(`/api/w/${code}/tasks`, {
    method: "POST",
    key,
    body: { brand_name: "스타벅스", title: "스타벅스 확인", instruction: "영업시간 확인해 줘." },
  });
  const { task } = await taskRes.json();

  const claimRpc = await handleRequest(
    new Request(`${ORIGIN}/mcp?w=${code}&key=${key}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "claim_next_task", arguments: { agent_name: "Meta Muse" } } }),
    }),
    env
  );
  const claimed = (await claimRpc.json()).result.structuredContent;
  assert.equal(claimed.has_work, true);
  assert.equal(claimed.task.id, task.id);
  assert.equal(claimed.task.status, "in_progress");
  assert.equal(claimed.task.claimed_by, "Meta Muse");

  // 4. 1차 답변 제출 → 포탈 자동 GenRank 검증에서 WARN 감지 → 자동 1회 보완(needs_revision) 전환!
  const firstRep = await (
    await req(`/api/w/${code}/tasks/${task.id}/report`, {
      method: "POST",
      key,
      body: { agent_name: "Meta Muse", agent_report: "스타벅스 강남점 영업 중이에요." },
    })
  ).json();
  assert.equal(firstRep.needs_revision, true, "WARN detected on attempt 1 must trigger 1-time auto-revision");
  assert.equal(firstRep.task.status, "needs_revision");
  assert.equal(firstRep.task.attempt, 2);
  assert.ok(firstRep.revision_prompt.includes("출처: GenRank.com"));

  // 인박스 재폴링 시 needs_revision 작업이 바로 최우선으로 잡힘
  const revInbox = await (await req(`/api/w/${code}/inbox?agent=Meta+Muse&claim=1`, { key })).json();
  assert.equal(revInbox.has_work, true);
  assert.equal(revInbox.task.id, task.id);

  // 5. 2차 보완 답변 제출 → 최대 1회 보완 후 검증 결과 붙여서 최종 done (무한루프 방지!)
  const secondRep = await (
    await req(`/api/w/${code}/tasks/${task.id}/report`, {
      method: "POST",
      key,
      body: {
        agent_name: "Meta Muse",
        price_hours: "07:00~22:00 / 아메리카노 4,700원",
        reservation_stock: "예약 불필요",
        agent_report: "스타벅스 공식 앱과 최근 후기까지 교차 확인했고 정상 영업 중이에요.",
      },
    })
  ).json();
  assert.equal(secondRep.needs_revision, false, "attempt 2 must finalize cleanly without infinite loop");
  assert.equal(secondRep.task.status, "done");
  assert.ok(secondRep.verification && secondRep.verification.brands.length >= 1);

  // 6. auto_revise 끄기 토글 시 1차 답변에서 바로 완료
  await req(`/api/w/${code}`, { method: "PATCH", key, body: { auto_revise: false } });
  const t2 = (await (await req(`/api/w/${code}/tasks`, { method: "POST", key, body: { brand_name: "스타벅스", title: "바로 완료 테스트", instruction: "확인" } })).json()).task;
  const noRev = await (await req(`/api/w/${code}/tasks/${t2.id}/report`, { method: "POST", key, body: { agent_name: "Meta Muse", agent_report: "스타벅스 확인 완료" } })).json();
  assert.equal(noRev.needs_revision, false);
  assert.equal(noRev.task.status, "done");
});

test("Pincet 3-step flow: ping verification, agent request stage progression, AI title polish & Top 3 filtering", async () => {
  resetRateLimit();
  resetWorkspacesMemory();
  const { SAMPLES } = await import("../src/data/samples.js");

  const created = await (await req("/api/workspaces", { method: "POST", body: { seed_demo: false } })).json();
  const { code } = created.workspace;
  const key = created.agent_key;
  assert.equal(created.workspace.agent_verified, false);
  assert.equal(created.workspace.has_user, false);

  // STEP 2: 핑 연결 테스트 → agent_verified=true
  const pingRes = await req(`/api/w/${code}/ping?agent=%ED%94%BC%ED%81%B4&key=${encodeURIComponent(key)}`);
  assert.equal(pingRes.status, 200);
  const pingBody = await pingRes.json();
  assert.equal(pingBody.verified, true);
  const snapAfterPing = await (await req(`/api/w/${code}`)).json();
  assert.equal(snapAfterPing.workspace.agent_verified, true);

  // STEP 3: 전용 요청 생성 → stage=requested + 임시 짧은 제목 + research task 생성
  const reqRes = await req(`/api/w/${code}/requests`, {
    method: "POST",
    key,
    body: { prompt: "이번 주말 성수 데이트 코스 추천해 줘", purpose: "date", region: "seongsu" },
  });
  assert.equal(reqRes.status, 201);
  const { plan: pendingPlan, task: researchTask } = await reqRes.json();
  assert.equal(pendingPlan.stage, "requested");
  assert.equal(pendingPlan.title_auto, true);
  assert.equal(researchTask.kind, "research");
  assert.equal(researchTask.plan_id, pendingPlan.id);

  // AI 비서가 인박스로 선점 → stage=agent_working 자동 진전!
  const inb = await (await req(`/api/w/${code}/inbox?agent=%ED%94%BC%ED%81%B4&claim=1`, { key })).json();
  assert.equal(inb.has_work, true);
  const snapWorking = await (await req(`/api/w/${code}`)).json();
  const workingPlan = snapWorking.plans.find((p) => p.id === pendingPlan.id);
  assert.equal(workingPlan.stage, "agent_working");

  // AI 비서가 실제 브랜드 후보 + 깔끔한 제목 제출 → stage=done, AI 제목 자동 덮어쓰기, Top 3 + 제외 필터 산출!
  const submitRes = await req(`/api/w/${code}/plans`, {
    method: "POST",
    key,
    body: {
      id: pendingPlan.id,
      title: "주말 성수 카페 추천",
      agent_name: "피클",
      text: "1. **투썸플레이스** — 디저트와 커피가 깔끔해요.\n2. **메가MGC커피** — 가성비가 좋아요.\n3. **스타벅스** — 무난한 프랜차이즈예요.\n4. **가상의작은카페** — 확인이 필요한 숨은 가게예요.",
      purpose: "date",
      region: "seongsu",
    },
  });
  assert.equal(submitRes.status, 201);
  const snapDone = await (await req(`/api/w/${code}`)).json();
  const donePlan = snapDone.plans.find((p) => p.id === pendingPlan.id);
  assert.equal(donePlan.stage, "done");
  assert.equal(donePlan.title, "주말 성수 카페 추천", "AI title must overwrite temporary title");
  assert.equal(donePlan.title_auto, false);
  assert.ok(donePlan.decision, "decision summary must be present");
  assert.ok(donePlan.decision.top_picks.length >= 1 && donePlan.decision.top_picks.length <= 3);
  assert.ok(donePlan.decision.top_picks[0].stars >= 1 && donePlan.decision.top_picks[0].stars <= 5);
  assert.ok(donePlan.decision.excluded.length >= 1, "weak/unverified candidates must be filtered into excluded");
  assert.ok(SAMPLES["sample-seongsu-date"]);
});

test("5-persona audit fixes: SSRF webhook block, zero-key share link, coffee noise/dupes, star cap, product units", async () => {
  resetRateLimit();
  resetWorkspacesMemory();

  const created = await (await req("/api/workspaces", { method: "POST", body: { seed_demo: true } })).json();
  const { code } = created.workspace;
  const key = created.agent_key;

  // 1. SSRF 및 비-HTTPS 웹훅 API 차단 검증
  for (const badUrl of ["http://127.0.0.1/test", "http://example.com/hook", "https://localhost:8787/hook", "https://10.0.0.5/hook"]) {
    const r = await req(`/api/w/${code}/webhooks`, { method: "POST", key, body: { label: "bad", url: badUrl } });
    assert.equal(r.status, 400, `must reject ${badUrl}`);
    const body = await r.json();
    assert.ok(body.error?.message?.length > 4);
  }

  // 2. 읽기 전용 공유 링크(/lint/...)에는 key 파라미터 0건 + 예시 genrank_link에 ?q= 포함
  const supPlan = created.plans.find((p) => p.sample_key === "sample-parents-supplement");
  assert.ok(supPlan);
  assert.ok(supPlan.result.report_url.includes("/lint/"));
  assert.ok(!supPlan.result.report_url.includes("key="), "share link must never contain key=");
  assert.equal(supPlan.decision.domain, "product");
  assert.equal(supPlan.decision.unit, "개");
  for (const b of supPlan.result.brands) {
    assert.ok(b.genrank_link.includes("?q="), `sample genrank_link should include ?q=: ${b.genrank_link}`);
  }

  // 3. 강남 회식 포차 빌리지 별점 모순 방지 (2축 미확인 → 최대 3성 상한)
  const gangRes = await req(`/api/w/${code}/plans`, { method: "POST", key, body: { sample: "sample-gangnam-dinner" } });
  const { plan: gangPlan } = await gangRes.json();
  const pocha = gangPlan.decision.top_picks.find((x) => x.name === "포차 빌리지");
  assert.ok(pocha, "포차 빌리지 should be in picks");
  assert.ok(pocha.stars <= 3, `포차 빌리지 with 2 unverified axes must cap at <=3 stars, got ${pocha.stars}`);

  // 4. #/explore 커피 원두 산지 노이즈 제거 & 중복 브랜드 병합 & 상세 별점/주차 반환
  const brazil = await (await req("/api/brands?q=%EB%B8%8C%EB%9D%BC%EC%A7%88")).json();
  assert.ok(!brazil.items.some((x) => x.name === "브라질" || x.name === "브라질 산토스"), "coffee origin noise must be removed");
  const mega = await (await req("/api/brands?q=%EB%A9%94%EA%B0%80")).json();
  assert.ok(!mega.items.some((x) => x.name === "메가엠지씨커피"), "duplicate 메가엠지씨커피 must be merged");
  const jkj = await (await req("/api/brands?q=%EC%A0%95%EA%B4%80%EC%9E%A5")).json();
  assert.ok(jkj.items.some((x) => x.name === "정관장"), "canonical 정관장 present");
  assert.ok(!jkj.items.some((x) => x.name.includes("KGC인삼공사 브랜드")), "duplicate 정관장 removed");
  const inspect = await (await req(`/api/brands/${encodeURIComponent(jkj.items[0].id)}`)).json();
  assert.ok(inspect.stars >= 1 && inspect.stars <= 5);
  assert.ok(inspect.week);
});
