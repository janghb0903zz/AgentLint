// AgentLint — 단일 Cloudflare Worker + 정적 자산 + D1 영속 워크스페이스.
// GENRANK_API_KEY는 Worker secret(배포) 또는 .dev.vars(로컬)로만 주입한다.
import { createGenRankAdapter } from "./adapters/genrank.js";
import { CASES } from "./content/cases.js";
import { SAMPLES, isSampleId } from "./data/samples.js";
import { inspectBrand, listCategories, searchBrands } from "./lib/brands.js";
import { buildAgentBriefMarkdown, buildAgentReportHtml, buildPingDoneHtml } from "./lib/brief.js";
import { getConnectStatus, isValidSid } from "./lib/connect.js";
import { LIMITS, SOURCE } from "./lib/constants.js";
import { InputError, budgetState, rateLimit, validateAnswerText, validatePlanText } from "./lib/guard.js";
import { runLint, toSharedSummary } from "./lib/lint.js";
import { handleRpc } from "./lib/mcp.js";
import { buildDecisionSummary } from "./lib/ranking.js";
import { isValidId, loadResult, saveResult } from "./lib/store.js";
import {
  appendBrandToPlan,
  authorizeWorkspace,
  claimTask,
  completeTask,
  createAgentRequest,
  createOrUpdatePlan,
  createTask,
  createWebhook,
  createWorkspace,
  deletePlan,
  deleteTask,
  deleteWebhook,
  findExistingSamplePlan,
  getWebhookRaw,
  getWorkspaceSnapshot,
  isValidAgentKey,
  isValidWorkspaceCode,
  listTasks,
  listWebhooksPublic,
  markAgentVerified,
  pollInbox,
  portalUrl,
  rotateWorkspaceKey,
  updatePlanStatus,
  updateWebhookDelivery,
  updateWorkspace,
} from "./lib/workspace.js";
import { deliverWebhook, detectWebhookKind, dispatchWorkspaceWebhooks, validateWebhookUrl } from "./lib/webhook.js";

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
};
const HTML_CSP =
  "default-src 'self'; img-src 'self' data:; style-src 'self' https://cdn.jsdelivr.net; font-src 'self' https://cdn.jsdelivr.net; script-src 'self'; connect-src 'self'; manifest-src 'self' data:; frame-ancestors 'none'; base-uri 'self'";
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, GET, PATCH, DELETE, OPTIONS",
  "access-control-allow-headers": "content-type, accept, mcp-protocol-version, x-agent-key",
};

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...SECURITY_HEADERS, ...extra },
  });
}
function errorJson(code, message, status = 400, extra) {
  return json({ error: { code, message }, source: SOURCE }, status, extra);
}

function clientIp(request) {
  return request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
}

function extractAgentKey(request) {
  const header = request.headers.get("x-agent-key");
  if (header) return header.trim();
  const auth = request.headers.get("authorization") || "";
  if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  return new URL(request.url).searchParams.get("key") ?? "";
}

async function readJson(request) {
  const len = Number(request.headers.get("content-length") || 0);
  if (len > LIMITS.MAX_BODY_BYTES) throw new InputError("BODY_TOO_LARGE", "요청 본문이 너무 큽니다.", 413);
  const raw = await request.text();
  if (raw.length > LIMITS.MAX_BODY_BYTES) throw new InputError("BODY_TOO_LARGE", "요청 본문이 너무 큽니다.", 413);
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new InputError("INVALID_JSON", "JSON 형식이 아닙니다.");
  }
}

function originAllowed(request, env) {
  const origin = request.headers.get("origin");
  if (!origin || !env.ALLOWED_ORIGINS) return true;
  const self = new URL(request.url).origin;
  return origin === self || env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).includes(origin);
}

// ---- 기존 API (/api/lint, /api/health, /api/connect-status) --------------
async function apiLint(request, env, origin) {
  const rl = rateLimit(clientIp(request));
  if (!rl.ok) return errorJson("RATE_LIMITED", "요청이 많습니다. 잠시 후 다시 시도해 주세요.", 429, { "retry-after": String(rl.retryAfterSec) });
  const body = await readJson(request);
  if (body && typeof body.sample === "string") {
    if (!isSampleId(body.sample)) return errorJson("UNKNOWN_SAMPLE", "없는 샘플입니다.", 404);
    return json(await sampleResult(body.sample, env, origin));
  }
  const text = validatePlanText(body?.text);
  const result = await runLint({ text, purpose: body.purpose, author_ai: body.author_ai, region: body.region }, { env, origin });
  await saveResult(env, result.id, toSharedSummary(result));
  return json(result);
}

/** 가상 샘플은 샘플 스냅샷으로, 실제 브랜드 샘플(real)은 실데이터(시드 또는 GenRank API)로 판정한다. */
async function sampleResult(id, env, origin) {
  const s = SAMPLES[id];
  const result = await runLint({ text: s.text, purpose: s.purpose, author_ai: s.author_ai, region: s.region }, { env, origin, id, forceSample: !s.real });
  return s.real ? { ...result, real_sample: true } : result;
}

/** 공유 화면도 내 결과 화면과 같은 계산을 쓰도록 순서·개수 요약을 함께 보낸다. */
function withDecision(result) {
  return { ...result, decision: result.brands?.length ? buildDecisionSummary(result) : null };
}

async function apiLintGet(id, env, origin) {
  if (isSampleId(id)) return json(withDecision(await sampleResult(id, env, origin)));
  if (!isValidId(id)) return errorJson("NOT_FOUND", "결과를 찾을 수 없습니다.", 404);
  const saved = await loadResult(env, id);
  if (!saved) return errorJson("NOT_FOUND", "결과를 찾을 수 없습니다. 만료되었거나 다른 서버 인스턴스에서 만들어졌을 수 있습니다. 다시 검수해 주세요.", 404);
  return json(withDecision(saved));
}

function apiHealth(env) {
  const adapter = createGenRankAdapter(env);
  return json(
    {
      ok: true,
      service: "agentlint",
      data_mode: adapter.mode,
      data_notice: adapter.notice,
      data_week: adapter.week,
      capabilities: adapter.capabilities,
      storage_mode: env?.DB ? "d1" : "memory",
      budget_state: budgetState(),
      mcp: { transport: "streamable-http", stateless: true, endpoint_path: "/mcp" },
      source: SOURCE,
    },
    200,
    CORS
  );
}

const CONNECT_STATUS_PER_MIN = 90;
async function apiConnectStatus(request, env, origin) {
  const rl = rateLimit(`connect-status:${clientIp(request)}`, { limit: CONNECT_STATUS_PER_MIN });
  if (!rl.ok) return errorJson("RATE_LIMITED", "상태 확인 요청이 많습니다. 잠시 후 다시 시도해 주세요.", 429, { "retry-after": String(rl.retryAfterSec) });
  const sid = new URL(request.url).searchParams.get("sid") ?? "";
  if (!isValidSid(sid)) return errorJson("INVALID_SID", "확인 코드(sid) 형식이 올바르지 않습니다.", 400);
  return json(await getConnectStatus({ env, origin, sid }));
}

// ---- 워크스페이스 API (/api/workspaces, /api/w/:code/*) -------------------
async function handleWorkspaceApi(request, env, origin, path, ctx) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

  if (path === "/api/workspaces") {
    if (request.method !== "POST") return errorJson("METHOD_NOT_ALLOWED", "POST만 허용합니다.", 405, CORS);
    const rl = rateLimit(`ws-create:${clientIp(request)}`, { limit: 20 });
    if (!rl.ok) return errorJson("RATE_LIMITED", "잠시 후 다시 시도해 주세요.", 429, CORS);
    const body = await readJson(request);
    const created = await createWorkspace(env, {
      title: body?.title,
      preferred_agent: body?.preferred_agent,
      seedDemo: body?.seed_demo !== false,
      origin,
    });
    return json({ ...created, source: SOURCE }, 201, CORS);
  }

  const m = path.match(/^\/api\/w\/([^/]+)(?:\/(.*))?$/);
  if (!m) return errorJson("NOT_FOUND", "없는 API입니다.", 404, CORS);
  const code = m[1];
  const rest = m[2] || "";
  if (!isValidWorkspaceCode(code)) return errorJson("INVALID_WORKSPACE", "주소가 올바르지 않아요. 전용 링크를 다시 확인해 주세요.", 400, CORS);

  const ip = clientIp(request);
  if (request.method === "GET") {
    const rl = rateLimit(`ws-read:${ip}`, { limit: 120 });
    if (!rl.ok) return errorJson("RATE_LIMITED", "잠시 후 다시 시도해 주세요.", 429, CORS);
  } else {
    const rl = rateLimit(`ws-write:${ip}`, { limit: 60 });
    if (!rl.ok) return errorJson("RATE_LIMITED", "요청이 몰리고 있어요. 잠시 뒤 다시 시도해 주세요.", 429, CORS);
  }

  // GET /api/w/:code
  if (!rest && request.method === "GET") {
    const snap = await getWorkspaceSnapshot(env, code);
    if (!snap) return errorJson("WORKSPACE_NOT_FOUND", "기록을 찾을 수 없어요. 주소를 다시 확인해 주세요.", 404, CORS);
    return json({ ...snap, source: SOURCE }, 200, CORS);
  }

  // PATCH /api/w/:code
  if (!rest && request.method === "PATCH") {
    await authorizeWorkspace(env, code, extractAgentKey(request));
    const body = await readJson(request);
    const updated = await updateWorkspace(env, code, body);
    return json({ workspace: updated, source: SOURCE }, 200, CORS);
  }

  // POST /api/w/:code/rotate-key (기존 비공개 주소 폐기 + 새 열쇠 발급)
  if (rest === "rotate-key" && request.method === "POST") {
    await authorizeWorkspace(env, code, extractAgentKey(request));
    const rotated = await rotateWorkspaceKey(env, code);
    return json({ ...rotated, source: SOURCE }, 200, CORS);
  }

  // GET / POST /api/w/:code/ping (비서가 주소를 열 수 있는지 확인)
  if (rest === "ping" && (request.method === "GET" || request.method === "POST")) {
    await authorizeWorkspace(env, code, extractAgentKey(request));
    const sp = new URL(request.url).searchParams;
    let body = {};
    if (request.method === "POST") body = await readJson(request);
    const agentName = sp.get("agent") || sp.get("agent_name") || body?.agent_name || "연결된 AI 비서";
    const result = await markAgentVerified(env, code, {
      agent_name: agentName,
      summary: `${agentName} 연결 테스트를 완료했어요.`,
    });
    const accept = request.headers.get("accept") || "";
    if (request.method === "GET" && accept.includes("text/html")) {
      return new Response(buildPingDoneHtml({ code, agentName: result.agent_name }), {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": HTML_CSP, ...SECURITY_HEADERS },
      });
    }
    return json({ ...result, message: "연결을 확인했어요. 핀셋으로 돌아가 요청할 수 있어요.", source: SOURCE }, 200, CORS);
  }

  // POST /api/w/:code/requests (3단계 전용 요청 생성 → AI 비서 조사 작업 큐 + 웹훅 깨우기)
  if (rest === "requests" && request.method === "POST") {
    await authorizeWorkspace(env, code, extractAgentKey(request));
    const body = await readJson(request);
    const created = await createAgentRequest(env, code, {
      prompt: body?.prompt || body?.text || "",
      purpose: body?.purpose || "",
      region: body?.region || "",
    });
    const fire = dispatchWorkspaceWebhooks(env, code, "task.created", {
      task: created.task,
      portal_url: portalUrl(origin, code, created.plan.id),
      inbox_url: `${origin}/api/w/${code}/inbox`,
    });
    if (ctx?.waitUntil) ctx.waitUntil(fire);
    else await fire;
    return json({ ...created, source: SOURCE }, 201, CORS);
  }

  // POST /api/w/:code/plans
  if (rest === "plans" && request.method === "POST") {
    await authorizeWorkspace(env, code, extractAgentKey(request));
    const body = await readJson(request);
    if (body?.sample) {
      if (!isSampleId(body.sample)) return errorJson("UNKNOWN_SAMPLE", "없는 샘플입니다.", 404, CORS);
      const existing = await findExistingSamplePlan(env, code, body.sample);
      if (existing) return json({ plan: existing, existed: true, source: SOURCE }, 200, CORS);
      const s = SAMPLES[body.sample];
      const plan = await createOrUpdatePlan(
        env,
        code,
        {
          title: `예시 · ${s.title}`,
          text: s.text,
          purpose: s.purpose,
          region: s.region,
          author_ai: s.author_ai,
          forceSample: !s.real,
          isSample: true,
          sampleKey: body.sample,
        },
        { origin }
      );
      return json({ plan, existed: false, source: SOURCE }, 201, CORS);
    }
    const hasItems = Array.isArray(body?.items) && body.items.length > 0;
    const validate = body?.id ? validateAnswerText : validatePlanText;
    const text = hasItems ? (typeof body?.text === "string" ? body.text.trim() : "") : validate(body?.text);
    const plan = await createOrUpdatePlan(
      env,
      code,
      {
        id: body?.id,
        title: body?.title,
        kind: body?.kind,
        text,
        items: body?.items,
        purpose: body?.purpose,
        region: body?.region,
        author_ai: body?.author_ai,
        agent_name: body?.agent_name,
        manual: body?.manual === true,
      },
      { origin }
    );
    return json({ plan, source: SOURCE }, 201, CORS);
  }

  // POST /api/w/:code/plans/:planId/brands (기존 계획에 브랜드 1곳 편입)
  const pbm = rest.match(/^plans\/([^/]+)\/brands$/);
  if (pbm && request.method === "POST") {
    await authorizeWorkspace(env, code, extractAgentKey(request));
    const body = await readJson(request);
    const res = await appendBrandToPlan(env, code, pbm[1], body, { origin });
    return json({ ...res, source: SOURCE }, 200, CORS);
  }

  // PATCH / DELETE /api/w/:code/plans/:planId
  const pm = rest.match(/^plans\/([^/]+)$/);
  if (pm) {
    await authorizeWorkspace(env, code, extractAgentKey(request));
    if (request.method === "PATCH") {
      const body = await readJson(request);
      const plan = await updatePlanStatus(env, code, pm[1], body?.status);
      return json({ plan, source: SOURCE }, 200, CORS);
    }
    if (request.method === "DELETE") {
      await deletePlan(env, code, pm[1]);
      return json({ ok: true, source: SOURCE }, 200, CORS);
    }
  }

  // GET /api/w/:code/inbox (에이전트 주기 모니터링 하트비트 + 다음 작업 선점)
  if (rest === "inbox" && request.method === "GET") {
    const key = extractAgentKey(request);
    await authorizeWorkspace(env, code, key);
    const sp = new URL(request.url).searchParams;
    const inbox = await pollInbox(env, code, {
      agent_name: sp.get("agent") || sp.get("agent_name") || "모니터링 AI",
      auto_claim: sp.get("claim") === "1" || sp.get("claim") === "true",
      origin,
    });
    return json({ ...inbox, source: SOURCE }, 200, CORS);
  }

  // GET / POST /api/w/:code/webhooks
  if (rest === "webhooks") {
    await authorizeWorkspace(env, code, extractAgentKey(request));
    if (request.method === "GET") {
      const webhooks = await listWebhooksPublic(env, code);
      return json({ webhooks, source: SOURCE }, 200, CORS);
    }
    if (request.method === "POST") {
      const body = await readJson(request);
      const url = validateWebhookUrl(body?.url);
      const kind = detectWebhookKind(url, body?.kind || "auto");
      const webhook = await createWebhook(env, code, { label: body?.label, url, kind });
      return json({ webhook, source: SOURCE }, 201, CORS);
    }
  }

  // POST /api/w/:code/webhooks/:whId/test
  const whTest = rest.match(/^webhooks\/([^/]+)\/test$/);
  if (whTest && request.method === "POST") {
    await authorizeWorkspace(env, code, extractAgentKey(request));
    const hook = await getWebhookRaw(env, code, whTest[1]);
    if (!hook) return errorJson("NOT_FOUND", "등록한 주소를 찾지 못했어요.", 404, CORS);
    const delivery = await deliverWebhook(hook, "webhook.test", {
      workspace_code: code,
      portal_url: portalUrl(origin, code),
      inbox_url: `${origin}/api/w/${code}/inbox`,
    });
    await updateWebhookDelivery(env, code, hook.id, delivery);
    if (delivery.ok && hook.kind === "generic") {
      // 디스코드·슬랙은 알림만 받는 곳이라 'AI 비서가 연결됐다'고 표시하지 않는다.
      await markAgentVerified(env, code, { agent_name: hook.label || "웹훅 알림", summary: `'${hook.label}' 웹훅 연결 테스트를 완료했어요.` });
    }
    return json({ delivery, source: SOURCE }, 200, CORS);
  }

  // DELETE /api/w/:code/webhooks/:whId
  const whDel = rest.match(/^webhooks\/([^/]+)$/);
  if (whDel && request.method === "DELETE") {
    await authorizeWorkspace(env, code, extractAgentKey(request));
    await deleteWebhook(env, code, whDel[1]);
    return json({ ok: true, source: SOURCE }, 200, CORS);
  }

  // GET / POST /api/w/:code/tasks
  if (rest === "tasks") {
    if (request.method === "GET") {
      const status = new URL(request.url).searchParams.get("status") ?? "all";
      const tasks = await listTasks(env, code, { status });
      return json({ tasks, source: SOURCE }, 200, CORS);
    }
    if (request.method === "POST") {
      await authorizeWorkspace(env, code, extractAgentKey(request));
      const body = await readJson(request);
      const task = await createTask(env, code, body);
      const fire = dispatchWorkspaceWebhooks(env, code, "task.created", {
        task,
        portal_url: portalUrl(origin, code, task.plan_id),
        inbox_url: `${origin}/api/w/${code}/inbox`,
      });
      if (ctx?.waitUntil) ctx.waitUntil(fire);
      else await fire;
      return json({ task, source: SOURCE }, 201, CORS);
    }
  }

  // POST /api/w/:code/tasks/:taskId/claim
  const tcm = rest.match(/^tasks\/([^/]+)\/claim$/);
  if (tcm && request.method === "POST") {
    await authorizeWorkspace(env, code, extractAgentKey(request));
    const body = await readJson(request);
    const task = await claimTask(env, code, tcm[1], { agent_name: body?.agent_name });
    return json({ task, source: SOURCE }, 200, CORS);
  }

  // POST /api/w/:code/tasks/:taskId/report (제출 + GenRank 기록으로 확인 + 필요하면 한 번 더 부탁)
  const trm = rest.match(/^tasks\/([^/]+)\/report$/);
  if (trm && request.method === "POST") {
    await authorizeWorkspace(env, code, extractAgentKey(request));
    const body = await readJson(request);
    const outcome = await completeTask(env, code, trm[1], body, { origin });
    const evType = outcome.needs_revision ? "task.revision_requested" : "task.verified";
    const fire = dispatchWorkspaceWebhooks(env, code, evType, {
      task: outcome.task,
      verification: outcome.verification,
      revision_note: outcome.revision_prompt,
      portal_url: portalUrl(origin, code, outcome.task.plan_id),
      inbox_url: `${origin}/api/w/${code}/inbox`,
    });
    if (ctx?.waitUntil) ctx.waitUntil(fire);
    else await fire;
    return json({ ...outcome, source: SOURCE }, 200, CORS);
  }

  // DELETE /api/w/:code/tasks/:taskId
  const tm = rest.match(/^tasks\/([^/]+)$/);
  if (tm && request.method === "DELETE") {
    await authorizeWorkspace(env, code, extractAgentKey(request));
    await deleteTask(env, code, tm[1]);
    return json({ ok: true, source: SOURCE }, 200, CORS);
  }

  return errorJson("NOT_FOUND", "없는 워크스페이스 API입니다.", 404, CORS);
}

// ---- 가게·브랜드 탐색 API (/api/brands*) ---------------------------------
async function handleBrandsApi(request, env, path) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "GET") return errorJson("METHOD_NOT_ALLOWED", "GET만 허용합니다.", 405, CORS);
  const rl = rateLimit(`brands:${clientIp(request)}`, { limit: 90 });
  if (!rl.ok) return errorJson("RATE_LIMITED", "잠시 후 다시 시도해 주세요.", 429, CORS);

  if (path === "/api/brands/categories") {
    return json({ categories: listCategories(), source: SOURCE }, 200, CORS);
  }
  if (path === "/api/brands") {
    const sp = new URL(request.url).searchParams;
    const data = await searchBrands(env, {
      query: sp.get("q") || "",
      category: sp.get("category") || "",
      trend: sp.get("trend") || "",
      limit: sp.get("limit") || 24,
      offset: sp.get("offset") || 0,
    });
    return json(data, 200, CORS);
  }
  const bm = path.match(/^\/api\/brands\/([^/]+)$/);
  if (bm) {
    const info = await inspectBrand(env, decodeURIComponent(bm[1]));
    if (!info) return errorJson("NOT_FOUND", "이 브랜드의 정보를 찾지 못했어요.", 404, CORS);
    return json(info, 200, CORS);
  }
  return errorJson("NOT_FOUND", "없는 API입니다.", 404, CORS);
}

// ---- Remote MCP ----------------------------------------------------------
async function mcpEndpoint(request, env, origin, ctx) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "POST") {
    return new Response("Method Not Allowed: this MCP server is stateless and accepts POST only.", {
      status: 405,
      headers: { allow: "POST, OPTIONS", ...CORS },
    });
  }
  if (!originAllowed(request, env)) return json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Origin not allowed" } }, 403, CORS);
  const rl = rateLimit(clientIp(request));
  if (!rl.ok) return json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Rate limited" } }, 429, { ...CORS, "retry-after": String(rl.retryAfterSec) });
  let msg;
  try {
    msg = await readJson(request);
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400, CORS);
  }
  if (Array.isArray(msg)) return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batch requests are not supported" } }, 400, CORS);
  const sp = new URL(request.url).searchParams;
  const sidParam = sp.get("sid") ?? "";
  const sid = isValidSid(sidParam) ? sidParam : "";
  const wParam = sp.get("w") ?? "";
  const kParam = sp.get("key") ?? request.headers.get("x-agent-key") ?? "";
  const wsCtx = isValidWorkspaceCode(wParam) ? { code: wParam, key: isValidAgentKey(kParam) ? kParam : "" } : null;

  const reply = await handleRpc(msg, { env, origin, sid, wsCtx, ctx });
  if (reply === null) return new Response(null, { status: 202, headers: CORS });
  return json(reply, 200, CORS);
}

// ---- SEO ---------------------------------------------------------------
// 공개 화면(홈·/connect·/cases)만 연다. 개인 기록(/w/), 공유 결과(/lint/), API와 MCP는 크롤러가 열지 않게 한다.
// AI 학습용 크롤러는 막지 않는 것이 기본이다. GOOGLE_EXTENDED_OPT_OUT=1이면 구글의 AI 학습(Google-Extended)만 뺀다.
// Google-Extended는 검색 색인(Googlebot)과 따로 움직이므로 검색 노출에는 영향이 없다.
const PRIVATE_PATHS = ["/api/", "/mcp", "/lint/", "/w/"];
const isOn = (v) => /^(1|true|yes|on)$/i.test(String(v ?? "").trim());
function robots(origin, env = {}) {
  const lines = ["User-agent: *", "Allow: /", ...PRIVATE_PATHS.map((p) => `Disallow: ${p}`), ""];
  if (isOn(env.GOOGLE_EXTENDED_OPT_OUT)) lines.push("User-agent: Google-Extended", "Disallow: /", "");
  lines.push(`Sitemap: ${origin}/sitemap.xml`, "");
  return new Response(lines.join("\n"), {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
/** 개인 기록과 공유 결과 화면은 주소가 알려져도 검색 결과에 남지 않게 한다. */
function noIndex(res) {
  const headers = new Headers(res.headers);
  headers.set("x-robots-tag", "noindex, nofollow");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
function sitemap(origin) {
  const paths = ["/", "/connect", "/cases", ...CASES.map((c) => `/cases/${c.slug}`)];
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths
    .map((p) => `  <url><loc>${origin}${p}</loc></url>`)
    .join("\n")}\n</urlset>\n`;
  return new Response(body, { headers: { "content-type": "application/xml; charset=utf-8" } });
}

// ---- 정적 자산 -----------------------------------------------------------
async function serveAsset(request, env, origin, pathOverride) {
  if (!env.ASSETS) return new Response("assets binding missing", { status: 500 });
  const url = new URL(request.url);
  if (pathOverride) url.pathname = pathOverride;
  const res = await env.ASSETS.fetch(new Request(url, { method: "GET", headers: request.headers }));
  // 자산 업로드 시 mime이 octet-stream으로 잘못 저장돼도 확장자 기준으로 강제한다.
  // (홈이 폰에서 다운로드 파일로 뜨는 사고 방지)
  const MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".md": "text/markdown; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".xml": "application/xml; charset=utf-8",
  };
  const ext = url.pathname.match(/\.[a-z0-9]+$/i)?.[0].toLowerCase() || ".html";
  const forced = MIME[ext];
  const type = res.headers.get("content-type") || "";
  const textual = ext === ".html" || ext === ".md" || type.includes("text/html") || type.includes("markdown");
  if (res.status !== 200) return res;
  if (!textual) {
    if (!forced || type.startsWith(forced.split(";")[0])) return res;
    const headers = new Headers(res.headers);
    headers.set("content-type", forced);
    return new Response(res.body, { status: res.status, headers });
  }
  const body = (await res.text()).replaceAll("__ORIGIN__", origin);
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  headers.delete("etag");
  if (forced) headers.set("content-type", forced);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
  if (ext === ".html") headers.set("content-security-policy", HTML_CSP);
  if (url.pathname.endsWith(".md")) {
    headers.set("content-type", "text/markdown; charset=utf-8");
    headers.set("content-disposition", 'attachment; filename="SKILL.md"');
  }
  return new Response(body, { status: res.status, headers });
}

export async function handleRequest(request, env = {}, ctx = null) {
  const url = new URL(request.url);
  const origin = url.origin;
  const path = url.pathname;
  try {
    if (path === "/mcp") return await mcpEndpoint(request, env, origin, ctx);
    if (path === "/api/health" && request.method === "GET") return apiHealth(env);
    if (path === "/api/connect-status") {
      if (request.method !== "GET") return errorJson("METHOD_NOT_ALLOWED", "GET만 허용합니다.", 405);
      return await apiConnectStatus(request, env, origin);
    }
    if (path === "/api/workspaces" || path.startsWith("/api/w/")) {
      return await handleWorkspaceApi(request, env, origin, path, ctx);
    }
    if (path === "/api/brands" || path.startsWith("/api/brands/")) {
      return await handleBrandsApi(request, env, path);
    }
    if (path === "/api/lint") {
      if (request.method !== "POST") return errorJson("METHOD_NOT_ALLOWED", "POST만 허용합니다.", 405);
      return await apiLint(request, env, origin);
    }
    const m = path.match(/^\/api\/lint\/([^/]+)$/);
    if (m && request.method === "GET") return await apiLintGet(m[1], env, origin);
    if (path.startsWith("/api/")) return errorJson("NOT_FOUND", "없는 API입니다.", 404);

    if (path === "/robots.txt") return robots(origin, env);
    if (path === "/sitemap.xml") return sitemap(origin);

    // 피클 · 뮤즈용 에이전트 브리프 & 초간단 보고 페이지
    const wmBrief = path.match(/^\/w\/([^/]+)\/brief\.md$/);
    if (wmBrief && request.method === "GET") {
      const snap = await getWorkspaceSnapshot(env, wmBrief[1]);
      if (!snap) return new Response("기록을 찾을 수 없어요. 주소를 다시 확인해 주세요.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
      const key = url.searchParams.get("key") ?? "";
      const md = buildAgentBriefMarkdown(snap, { origin, agentKey: isValidAgentKey(key) ? key : "" });
      return new Response(md, {
        headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow", ...SECURITY_HEADERS },
      });
    }
    const wmReport = path.match(/^\/w\/([^/]+)\/report\/?$/);
    if (wmReport && request.method === "GET") {
      const snap = await getWorkspaceSnapshot(env, wmReport[1]);
      if (!snap) return new Response("기록을 찾을 수 없어요. 주소를 다시 확인해 주세요.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
      const key = url.searchParams.get("key") ?? "";
      const html = buildAgentReportHtml(snap, {
        agentKey: isValidAgentKey(key) ? key : "",
        agent: (url.searchParams.get("agent") ?? "").trim().slice(0, 40),
        focusTask: url.searchParams.get("task") ?? "",
        focusPlan: url.searchParams.get("plan") ?? "",
      });
      return new Response(html, {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "content-security-policy": HTML_CSP,
          "x-robots-tag": "noindex, nofollow",
          ...SECURITY_HEADERS,
        },
      });
    }
    if (/^\/w\/[^/]+\/?$/.test(path)) return noIndex(await serveAsset(request, env, origin, "/index.html"));

    if (/^\/lint\/[^/]+\/?$/.test(path)) return noIndex(await serveAsset(request, env, origin, "/lint.html"));
    if (path === "/lint" || path === "/lint/") return Response.redirect(`${origin}/`, 302);
    const asset = await serveAsset(request, env, origin);
    // 사람이 주소창에 없는 주소를 열었을 때만 안내 화면을 보낸다. 응답은 그대로 404다.
    const missing = asset.status === 404 || /^\/404(\.html)?\/?$/.test(path);
    if (!missing || !request.headers.get("accept")?.includes("text/html")) return asset;
    const page = await serveAsset(request, env, origin, "/404.html");
    return page.status === 200 ? new Response(page.body, { status: 404, headers: page.headers }) : asset;
  } catch (e) {
    if (e instanceof InputError) return errorJson(e.code, e.message, e.status, CORS);
    console.error(e);
    return errorJson("INTERNAL", "처리 중 오류가 발생했습니다.", 500, CORS);
  }
}

export default {
  fetch(request, env, ctx) {
    return handleRequest(request, env, ctx);
  },
};
