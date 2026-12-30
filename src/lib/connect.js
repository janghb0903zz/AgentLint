// 연동 확인 세션(sid).
// 홈의 연동 시트가 브라우저에서 임시 sid를 만들고 MCP URL에 ?sid= 로 붙여 준다.
// 그 URL로 들어온 MCP 호출(연결 신호, verify_plan 호출 영수증)을 짧게 기록하고
// GET /api/connect-status?sid= 로 돌려준다.
//
// 저장소(과장 없이):
// - isolate 메모리: 항상 쓴다. 같은 Worker 인스턴스 안에서만 보인다.
// - Cache API(caches.default): 런타임에 있을 때만 함께 쓴다. 같은 데이터센터 안에서만 공유된다.
// 둘 다 영속 저장소가 아니며 TTL이 짧다. 신호가 안 보일 수 있다는 점은 화면에도 그대로 안내한다.
//
// 원문은 저장하지 않는다. 영수증에는 결과 요약(next_action, 이슈 건수, 브랜드별 상태, report_url)만 담는다.
import { SOURCE } from "./constants.js";

export const CONNECT_TTL_SEC = 30 * 60;
const TTL_MS = CONNECT_TTL_SEC * 1000;
const MAX_SESSIONS = 1000;
const MAX_RECEIPTS = 3;
const SID_RE = /^[a-z0-9]{16,48}$/;
const CACHE_PATH = "/__agentlint/connect/";

const mem = new Map();

export function isValidSid(sid) {
  return typeof sid === "string" && SID_RE.test(sid);
}

/** 테스트용: 메모리 저장소 비우기 */
export function resetConnectSessions() {
  mem.clear();
}

// 테스트에서 가짜 캐시를 주입할 수 있게 env.CONNECT_CACHE를 먼저 본다.
function getCache(env) {
  if (env?.CONNECT_CACHE) return env.CONNECT_CACHE;
  try {
    return globalThis.caches?.default ?? null;
  } catch {
    return null;
  }
}

export function storageKind(env) {
  return getCache(env) ? "memory+cache" : "memory";
}

function sanitizeClient(name) {
  if (typeof name !== "string") return null;
  const s = name.replace(/[^\w .@/+-]/g, "").trim().slice(0, 40);
  return s || null;
}

function alive(session, now) {
  return session && now - (session.updated_at ?? 0) <= TTL_MS;
}

function memGet(sid, now) {
  const s = mem.get(sid);
  if (!s) return null;
  if (!alive(s, now)) {
    mem.delete(sid);
    return null;
  }
  return s;
}

function memSet(sid, session) {
  mem.delete(sid);
  mem.set(sid, session);
  while (mem.size > MAX_SESSIONS) mem.delete(mem.keys().next().value);
}

function cacheRequest(origin, sid) {
  return new Request(`${origin}${CACHE_PATH}${sid}`);
}

async function cacheGet(env, origin, sid, now) {
  const cache = getCache(env);
  if (!cache || !origin) return null;
  try {
    const res = await cache.match(cacheRequest(origin, sid));
    if (!res) return null;
    const s = await res.json();
    return alive(s, now) ? s : null;
  } catch {
    return null;
  }
}

async function cachePut(env, origin, sid, session) {
  const cache = getCache(env);
  if (!cache || !origin) return;
  try {
    await cache.put(
      cacheRequest(origin, sid),
      new Response(JSON.stringify(session), {
        headers: { "content-type": "application/json", "cache-control": `max-age=${CONNECT_TTL_SEC}` },
      })
    );
  } catch {
    // 캐시 쓰기 실패는 무시한다(메모리 기록은 남아 있다).
  }
}

function minTime(a, b) {
  if (a == null) return b ?? null;
  if (b == null) return a;
  return Math.min(a, b);
}

/** 메모리·캐시 두 사본을 합친다(어느 쪽이 더 최신인지 모르므로 사건 단위로 합친다). */
function merge(a, b) {
  if (!a) return b ?? null;
  if (!b) return a;
  const receipts = [...a.receipts, ...b.receipts]
    .filter((r, i, all) => all.findIndex((x) => x.id === r.id) === i)
    .sort((x, y) => (x.at < y.at ? 1 : -1))
    .slice(0, MAX_RECEIPTS);
  const newer = (a.updated_at ?? 0) >= (b.updated_at ?? 0) ? a : b;
  return {
    created_at: minTime(a.created_at, b.created_at),
    updated_at: Math.max(a.updated_at ?? 0, b.updated_at ?? 0),
    connected_at: minTime(a.connected_at, b.connected_at),
    tools_listed_at: minTime(a.tools_listed_at, b.tools_listed_at),
    client: newer.client ?? a.client ?? b.client ?? null,
    receipts,
    last_error: newer.last_error ?? null,
  };
}

function emptySession(now) {
  return { created_at: now, updated_at: now, connected_at: null, tools_listed_at: null, client: null, receipts: [], last_error: null };
}

/** verify_plan 결과에서 영수증(요약)만 뽑는다. 원문·조각·근거 문구는 담지 않는다. */
export function toReceipt(result, now = Date.now()) {
  return {
    id: result.id,
    at: new Date(now).toISOString(),
    next_action: result.next_action,
    next_action_label: result.next_action_label,
    issue_count: result.issue_count,
    issue_summary: result.issue_summary,
    brands: (result.brands ?? []).map((b) => ({ name: b.name, status: b.status, status_label: b.status_label })),
    data_mode: result.data_mode,
    data_week: result.data_week,
    report_url: result.report_url,
    source: SOURCE,
  };
}

/**
 * MCP 호출 사건을 기록한다. 절대 throw하지 않는다(MCP 응답을 막지 않는다).
 * type: "initialize" | "tools_list" | "ping" | "notification" | "verify_plan" | "verify_plan_error"
 */
export async function recordConnectEvent({ env, origin, sid, type, client, receipt, error }) {
  if (!isValidSid(sid)) return;
  try {
    const now = Date.now();
    const cur = merge(memGet(sid, now), await cacheGet(env, origin, sid, now)) ?? emptySession(now);
    const next = { ...cur, receipts: [...cur.receipts], updated_at: now };
    next.connected_at = next.connected_at ?? now;
    if (type === "initialize") next.client = sanitizeClient(client) ?? next.client;
    if (type === "tools_list") next.tools_listed_at = next.tools_listed_at ?? now;
    if (type === "verify_plan" && receipt) {
      next.receipts = [receipt, ...next.receipts.filter((r) => r.id !== receipt.id)].slice(0, MAX_RECEIPTS);
      next.last_error = null;
    }
    if (type === "verify_plan_error") next.last_error = { at: new Date(now).toISOString(), message: String(error ?? "").slice(0, 200) };
    memSet(sid, next);
    await cachePut(env, origin, sid, next);
  } catch {
    // 기록 실패는 조용히 넘긴다.
  }
}

function iso(t) {
  return t == null ? null : new Date(t).toISOString();
}

/** 상태: waiting(신호 없음) → connected(연결 신호) → verified(verify_plan 영수증 있음) */
export async function getConnectStatus({ env, origin, sid }) {
  const now = Date.now();
  const s = merge(memGet(sid, now), await cacheGet(env, origin, sid, now));
  const state = !s ? "waiting" : s.receipts.length ? "verified" : s.connected_at ? "connected" : "waiting";
  return {
    sid,
    state,
    client: s?.client ?? null,
    connected_at: iso(s?.connected_at),
    tools_listed: Boolean(s?.tools_listed_at),
    last_seen_at: iso(s?.updated_at),
    receipts: s?.receipts ?? [],
    last_error: s?.last_error ?? null,
    storage: storageKind(env),
    retention: "short",
    source: SOURCE,
  };
}
