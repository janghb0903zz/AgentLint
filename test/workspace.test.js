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
    body: { agent_name: "피클", status: "done", agent_report: "주말 오후에는 자리가 조금 붐비지만 2층 좌석이 넓어요.", proof_url: "https://example.com/map" },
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
  assert.ok((await spaRes.text()).includes("내 계획 수첩"));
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
