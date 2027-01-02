// AgentLint — 단일 Cloudflare Worker + 정적 자산.
// GENRANK_API_KEY는 Worker secret(배포) 또는 .dev.vars(로컬)로만 주입한다. 코드에 키 값을 넣지 않는다.
// 키가 없으면 샘플 스냅샷으로 동작하고 모든 응답에 data_mode="sample"을 표기한다.
import { createGenRankAdapter } from "./adapters/genrank.js";
import { CASES } from "./content/cases.js";
import { SAMPLES, isSampleId } from "./data/samples.js";
import { getConnectStatus, isValidSid } from "./lib/connect.js";
import { LIMITS, SOURCE } from "./lib/constants.js";
import { InputError, budgetState, rateLimit, validatePlanText } from "./lib/guard.js";
import { runLint, toSharedSummary } from "./lib/lint.js";
import { handleRpc } from "./lib/mcp.js";
import { isValidId, loadResult, saveResult } from "./lib/store.js";

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
};
const HTML_CSP =
  "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'";
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, GET, OPTIONS",
  "access-control-allow-headers": "content-type, accept, mcp-protocol-version",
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

async function readJson(request) {
  const len = Number(request.headers.get("content-length") || 0);
  if (len > LIMITS.MAX_BODY_BYTES) throw new InputError("BODY_TOO_LARGE", "요청 본문이 너무 큽니다.", 413);
  const raw = await request.text();
  if (raw.length > LIMITS.MAX_BODY_BYTES) throw new InputError("BODY_TOO_LARGE", "요청 본문이 너무 큽니다.", 413);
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

// ---- API -----------------------------------------------------------------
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
  await saveResult(env, result.id, toSharedSummary(result)); // 원문은 저장하지 않는다
  return json(result);
}

async function sampleResult(id, env, origin) {
  const s = SAMPLES[id];
  return runLint({ text: s.text, purpose: s.purpose, author_ai: s.author_ai, region: s.region }, { env, origin, id, forceSample: true });
}

async function apiLintGet(id, env, origin) {
  if (isSampleId(id)) return json(await sampleResult(id, env, origin));
  if (!isValidId(id)) return errorJson("NOT_FOUND", "결과를 찾을 수 없습니다.", 404);
  const saved = await loadResult(env, id);
  if (!saved) return errorJson("NOT_FOUND", "결과를 찾을 수 없습니다. 만료되었거나 다른 서버 인스턴스에서 만들어졌을 수 있습니다. 다시 검수해 주세요.", 404);
  return json(saved);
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

async function mcpEndpoint(request, env, origin) {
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
  // ?sid= 는 연동 시트의 연결 확인용 선택 값이다. 형식이 틀리면 조용히 무시하고 MCP는 그대로 동작한다.
  const sidParam = new URL(request.url).searchParams.get("sid") ?? "";
  const sid = isValidSid(sidParam) ? sidParam : "";
  const reply = await handleRpc(msg, { env, origin, sid });
  if (reply === null) return new Response(null, { status: 202, headers: CORS });
  return json(reply, 200, CORS);
}

// 연동 시트 폴링용. 검수·MCP와 rate limit 창을 나눠, 폴링이 에이전트 호출 한도를 깎지 않게 한다.
const CONNECT_STATUS_PER_MIN = 90;
async function apiConnectStatus(request, env, origin) {
  const rl = rateLimit(`connect-status:${clientIp(request)}`, { limit: CONNECT_STATUS_PER_MIN });
  if (!rl.ok) return errorJson("RATE_LIMITED", "상태 확인 요청이 많습니다. 잠시 후 다시 시도해 주세요.", 429, { "retry-after": String(rl.retryAfterSec) });
  const sid = new URL(request.url).searchParams.get("sid") ?? "";
  if (!isValidSid(sid)) return errorJson("INVALID_SID", "확인 코드(sid) 형식이 올바르지 않습니다.", 400);
  return json(await getConnectStatus({ env, origin, sid }));
}

// ---- SEO ---------------------------------------------------------------
function robots(origin) {
  return new Response(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /lint/\n\nSitemap: ${origin}/sitemap.xml\n`, {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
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
  const type = res.headers.get("content-type") || "";
  const textual = type.includes("text/html") || type.includes("markdown") || url.pathname.endsWith(".md");
  if (!textual || res.status !== 200) return res;
  const body = (await res.text()).replaceAll("__ORIGIN__", origin);
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  headers.delete("etag");
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
  if (type.includes("text/html")) headers.set("content-security-policy", HTML_CSP);
  if (url.pathname.endsWith(".md")) {
    headers.set("content-type", "text/markdown; charset=utf-8");
    headers.set("content-disposition", 'attachment; filename="SKILL.md"');
  }
  return new Response(body, { status: res.status, headers });
}

export async function handleRequest(request, env = {}) {
  const url = new URL(request.url);
  const origin = url.origin;
  const path = url.pathname;
  try {
    if (path === "/mcp") return await mcpEndpoint(request, env, origin);
    if (path === "/api/health" && request.method === "GET") return apiHealth(env);
    if (path === "/api/connect-status") {
      if (request.method !== "GET") return errorJson("METHOD_NOT_ALLOWED", "GET만 허용합니다.", 405);
      return await apiConnectStatus(request, env, origin);
    }
    if (path === "/api/lint") {
      if (request.method !== "POST") return errorJson("METHOD_NOT_ALLOWED", "POST만 허용합니다.", 405);
      return await apiLint(request, env, origin);
    }
    const m = path.match(/^\/api\/lint\/([^/]+)$/);
    if (m && request.method === "GET") return await apiLintGet(m[1], env, origin);
    if (path.startsWith("/api/")) return errorJson("NOT_FOUND", "없는 API입니다.", 404);
    if (path === "/robots.txt") return robots(origin);
    if (path === "/sitemap.xml") return sitemap(origin);
    if (/^\/lint\/[^/]+\/?$/.test(path)) return await serveAsset(request, env, origin, "/lint.html");
    if (path === "/lint" || path === "/lint/") return Response.redirect(`${origin}/`, 302);
    return await serveAsset(request, env, origin);
  } catch (e) {
    if (e instanceof InputError) return errorJson(e.code, e.message, e.status);
    console.error(e);
    return errorJson("INTERNAL", "처리 중 오류가 발생했습니다.", 500);
  }
}

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  },
};
