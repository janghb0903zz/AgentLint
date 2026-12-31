// 영속 워크스페이스 저장소 ("핀셋 · Pincet — 요청 · AI 비서 작업함 · 감시 인박스 · 웹훅 · 브랜드 캐시").
// env.DB(Cloudflare D1)가 있으면 D1을 쓰고, 로컬 테스트·개발 등 env.DB가 없으면 인메모리로 동일하게 동작한다.
// [로그인·스코프 확장 대비]
// - 현재 workspaces.user_id로 계정 귀속 자리를 확보해 두었으며,
// - 향후 로그인 도입 시 workspace_tokens(token_hash, ws_code, scope: 'read'|'mcp'|'webhook', client_label, revoked_at)
//   테이블로 기기·클라이언트별 스코프 분리 및 개별 폐기(revoke)로 확장할 수 있도록 authorizeWorkspace 경계를 단일화한다.
import { SAMPLES } from "../data/samples.js";
import { LIMITS, PURPOSES, REGIONS } from "./constants.js";
import { InputError } from "./guard.js";
import { RULES, runLint, toSharedSummary } from "./lint.js";
import { plainTaskSuggestion } from "./plain.js";
import { blocksPick, buildDecisionSummary } from "./ranking.js";
import { deleteResult, newId, saveResult } from "./store.js";

const CODE_RE = /^[a-z]{8,20}$/;
const KEY_RE = /^[a-z0-9]{16,64}$/;
const PLAN_STATUSES = new Set(["draft", "needs_review", "agent_working", "approved"]);
const PLAN_STAGES = new Set(["requested", "agent_working", "verifying", "done"]);
const PLAN_KINDS = new Set(["plan", "memo"]);
const TASK_STATUSES = new Set(["pending", "in_progress", "needs_revision", "done", "dismissed"]);
const TASK_KINDS = new Set(["research", "check", "verify_open", "revise", "compare", "custom"]);
const AGENTS = new Set(["pickle", "muse", "claude", "cursor", "other"]);
const MANUAL_AGENT = "직접 기록"; // 사용자가 직접 붙여넣은 결과. AI 비서가 연결됐다는 뜻으로 쓰지 않는다.
const LEASE_MS = 10 * 60 * 1000; // 에이전트 선점 잠금 10분
const MONITOR_ACTIVE_MS = 10 * 60 * 1000; // 최근 10분 내 폴링 시 '감시 중' 표시

// ---- 인메모리 폴백 (env.DB 없을 때) ---------------------------------------
const mem = {
  workspaces: new Map(),
  plans: new Map(),
  tasks: new Map(),
  events: new Map(),
  webhooks: new Map(),
  brandCache: new Map(),
};

export function resetWorkspacesMemory() {
  mem.workspaces.clear();
  mem.plans.clear();
  mem.tasks.clear();
  mem.events.clear();
  mem.webhooks.clear();
  mem.brandCache.clear();
}

// ---- ID · 보안 키 ---------------------------------------------------------
const ALPHA = "abcdefghijklmnopqrstuvwxyz";
const ALNUM = "abcdefghijklmnopqrstuvwxyz0123456789";

function randFrom(alphabet, len) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

export function makeWorkspaceCode() {
  return randFrom(ALPHA, 10);
}

export function makeAgentKey() {
  return randFrom(ALNUM, 24);
}

/** 알림과 비서에게 주는 핀셋 주소. 어느 요청의 소식인지 알면 그 요청을 바로 연다. */
export function portalUrl(origin, code, planId = "") {
  return `${origin}/w/${code}#/${planId ? `plan/${planId}` : "ask"}`;
}

export function isValidWorkspaceCode(code) {
  return typeof code === "string" && CODE_RE.test(code);
}

export function isValidAgentKey(key) {
  return typeof key === "string" && KEY_RE.test(key);
}

export async function hashKey(key) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(key ?? "")));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function verifyAgentKey(provided, expectedHash) {
  if (!isValidAgentKey(provided) || typeof expectedHash !== "string" || expectedHash.length !== 64) return false;
  const h = await hashKey(provided);
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= h.charCodeAt(i) ^ expectedHash.charCodeAt(i);
  return diff === 0;
}

function nowIso() {
  return new Date().toISOString();
}

function cleanStr(v, max = 200) {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function cleanUrl(v) {
  const s = cleanStr(v, 500);
  if (!s) return "";
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : "";
  } catch {
    return "";
  }
}

function derivePlanTitle(text, fallback = "새 요청") {
  const line = String(text ?? "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^[#*\-\d.)\s]+/, "").trim())
    .find((l) => l.length >= 2);
  if (!line) return fallback;
  return line.slice(0, 26) + (line.length > 26 ? "…" : "");
}

function deriveShortTempTitle(prompt, { purpose = "", region = "" } = {}) {
  const r = REGIONS[region] ? REGIONS[region].replace(/^서울\s+|^부산\s+|^성남\s+/, "") : "";
  const p = PURPOSES[purpose] || "";
  if (r && p) return `${r} ${p} 요청`;
  const clean = String(prompt ?? "")
    .replace(/\s+/g, " ")
    .replace(/추천해\s*줘.*$|골라\s*줘.*$|알려\s*줘.*$|짜\s*줘.*$/g, "")
    .trim();
  if (clean.length >= 3) return clean.slice(0, 20) + (clean.length > 20 ? "…" : "");
  return derivePlanTitle(prompt, "새 요청");
}

function safeParse(str, fallback = null) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

// ---- 내부 로우 접근 -------------------------------------------------------
async function getWorkspaceRow(env, code) {
  if (!isValidWorkspaceCode(code)) return null;
  if (env?.DB) {
    return (await env.DB.prepare("SELECT * FROM workspaces WHERE code = ?1").bind(code).first()) ?? null;
  }
  return mem.workspaces.get(code) ?? null;
}

export async function authorizeWorkspace(env, code, agentKey) {
  const ws = await getWorkspaceRow(env, code);
  if (!ws) throw new InputError("WORKSPACE_NOT_FOUND", "기록을 찾을 수 없어요. 주소를 다시 확인해 주세요.", 404);
  const ok = await verifyAgentKey(agentKey, ws.agent_key_hash);
  if (!ok) throw new InputError("UNAUTHORIZED", "열쇠가 맞지 않아 바꿀 수 없어요. 열쇠를 새로 만들었다면 새 전용 링크로 열어 주세요.", 401);
  return ws;
}

export async function touchWorkspaceTelemetry(env, code, { toolsListed = false, read = false, poll = false, verified = false, agentName = "" } = {}) {
  const at = nowIso();
  const safeName = cleanStr(agentName, 40);
  const markVerified = verified || poll;
  if (env?.DB) {
    const sets = ["updated_at = ?1"];
    const binds = [at];
    let idx = 2;
    if (toolsListed) {
      sets.push(`last_tools_list_at = ?${idx++}`);
      binds.push(at);
    }
    if (read) {
      sets.push(`last_read_at = ?${idx++}`);
      binds.push(at);
    }
    if (poll) {
      sets.push(`last_poll_at = ?${idx++}`);
      binds.push(at);
      if (safeName) {
        sets.push(`last_poll_agent = ?${idx++}`);
        binds.push(safeName);
      }
    }
    if (markVerified) {
      sets.push(`agent_verified_at = COALESCE(agent_verified_at, ?${idx++})`);
      binds.push(at);
    }
    if (safeName && !poll) {
      sets.push(`last_agent_name = ?${idx++}`, `last_agent_at = ?${idx++}`);
      binds.push(safeName, at);
    }
    binds.push(code);
    await env.DB.prepare(`UPDATE workspaces SET ${sets.join(", ")} WHERE code = ?${idx}`).bind(...binds).run();
    return at;
  }
  const ws = mem.workspaces.get(code);
  if (!ws) return at;
  ws.updated_at = at;
  if (toolsListed) ws.last_tools_list_at = at;
  if (read) ws.last_read_at = at;
  if (poll) {
    ws.last_poll_at = at;
    if (safeName) ws.last_poll_agent = safeName;
  }
  if (markVerified && !ws.agent_verified_at) ws.agent_verified_at = at;
  if (safeName && !poll) {
    ws.last_agent_name = safeName;
    ws.last_agent_at = at;
  }
  return at;
}

/** 비서가 핀셋에 한 번 들어왔다는 기록. 정해진 시간마다 확인한다는 뜻(last_poll_at)은 요청함을 확인할 때만 남긴다. */
export async function markAgentVerified(env, code, { agent_name = "내 AI 비서", summary = "연결 테스트를 통과했어요." } = {}) {
  const ws = await getWorkspaceRow(env, code);
  if (!ws) throw new InputError("WORKSPACE_NOT_FOUND", "기록을 찾을 수 없어요. 주소를 다시 확인해 주세요.", 404);
  const at = nowIso();
  const safeName = cleanStr(agent_name, 40) || "내 AI 비서";
  if (env?.DB) {
    await env.DB.prepare(
      "UPDATE workspaces SET agent_verified_at = ?1, last_agent_name = ?2, last_agent_at = ?1, updated_at = ?1 WHERE code = ?3"
    )
      .bind(at, safeName, code)
      .run();
  } else {
    ws.agent_verified_at = at;
    ws.last_agent_name = safeName;
    ws.last_agent_at = at;
    ws.updated_at = at;
  }
  await recordAgentEvent(env, code, {
    agent_name: safeName,
    event_type: "verified",
    summary,
  });
  return { verified: true, agent_name: safeName, verified_at: at };
}

export async function recordAgentEvent(env, code, { agent_name = "내 AI 비서", event_type = "connected", summary = "", meta = {}, touchAgent = true } = {}) {
  const id = newId();
  const at = nowIso();
  const name = cleanStr(agent_name, 40) || "내 AI 비서";
  const text = cleanStr(summary, 200);
  const metaJson = JSON.stringify(meta ?? {});
  if (env?.DB) {
    const stmts = [
      env.DB.prepare(
        "INSERT INTO agent_events (id, ws_code, agent_name, event_type, summary, meta_json, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)"
      ).bind(id, code, name, cleanStr(event_type, 30), text, metaJson, at),
    ];
    if (touchAgent) {
      stmts.push(env.DB.prepare("UPDATE workspaces SET last_agent_name = ?1, last_agent_at = ?2, updated_at = ?2 WHERE code = ?3").bind(name, at, code));
    }
    await env.DB.batch(stmts);
    return { id, ws_code: code, agent_name: name, event_type, summary: text, created_at: at };
  }
  const ev = { id, ws_code: code, agent_name: name, event_type, summary: text, meta_json: metaJson, created_at: at };
  const list = mem.events.get(code) ?? [];
  list.unshift(ev);
  mem.events.set(code, list.slice(0, 30));
  const ws = mem.workspaces.get(code);
  if (ws && touchAgent) {
    ws.last_agent_name = name;
    ws.last_agent_at = at;
    ws.updated_at = at;
  }
  return ev;
}

// ---- 워크스페이스 생성 · 조회 · 수정 · 키 재발급 --------------------------
export async function createWorkspace(env, { title = "핀셋", preferred_agent = "pickle", seedDemo = true, origin = "" } = {}) {
  const code = makeWorkspaceCode();
  const agent_key = makeAgentKey();
  const agent_key_hash = await hashKey(agent_key);
  const at = nowIso();
  const safeTitle = cleanStr(title, 60) || "핀셋";
  const safeAgent = AGENTS.has(preferred_agent) ? preferred_agent : "pickle";

  const ws = {
    code,
    agent_key_hash,
    title: safeTitle,
    preferred_agent: safeAgent,
    auto_revise: 1,
    user_id: null,
    agent_verified_at: null,
    last_agent_name: null,
    last_agent_at: null,
    last_tools_list_at: null,
    last_read_at: null,
    last_poll_at: null,
    last_poll_agent: null,
    created_at: at,
    updated_at: at,
  };
  if (env?.DB) {
    await env.DB.prepare(
      "INSERT INTO workspaces (code, agent_key_hash, title, preferred_agent, auto_revise, user_id, agent_verified_at, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 1, NULL, NULL, ?5, ?6)"
    )
      .bind(code, agent_key_hash, safeTitle, safeAgent, at, at)
      .run();
  } else {
    mem.workspaces.set(code, ws);
    mem.plans.set(code, []);
    mem.tasks.set(code, []);
    mem.events.set(code, []);
    mem.webhooks.set(code, []);
  }

  if (seedDemo) {
    const sample1 = SAMPLES["sample-seongsu-date"];
    const p1 = await createOrUpdatePlan(
      env,
      code,
      {
        title: `예시 · ${sample1.title}`,
        text: sample1.text,
        purpose: sample1.purpose,
        region: sample1.region,
        author_ai: sample1.author_ai,
        forceSample: true,
        isSample: true,
        sampleKey: "sample-seongsu-date",
      },
      { origin }
    );
    const sample2 = SAMPLES["sample-parents-supplement"];
    await createOrUpdatePlan(
      env,
      code,
      {
        title: `예시 · ${sample2.title}`,
        text: sample2.text,
        purpose: sample2.purpose,
        region: sample2.region,
        author_ai: sample2.author_ai,
        forceSample: true,
        isSample: true,
        sampleKey: "sample-parents-supplement",
      },
      { origin }
    );
    const warnBrand = p1.result.brands.find((b) => b.status === "WARN");
    const unvBrand = p1.result.brands.find((b) => b.status === "UNVERIFIED");
    if (warnBrand) {
      const sug = plainTaskSuggestion(warnBrand, p1.result.checks, { purpose: sample1.purpose, region: sample1.region });
      await createTask(env, code, { plan_id: p1.id, brand_name: warnBrand.name, kind: sug.kind, title: sug.title, instruction: sug.instruction });
    }
    if (unvBrand) {
      const sug = plainTaskSuggestion(unvBrand, p1.result.checks, { purpose: sample1.purpose, region: sample1.region });
      await createTask(env, code, { plan_id: p1.id, brand_name: unvBrand.name, kind: sug.kind, title: sug.title, instruction: sug.instruction });
    }
  }

  const snapshot = await getWorkspaceSnapshot(env, code);
  return { ...snapshot, agent_key };
}

export async function rotateWorkspaceKey(env, code) {
  const ws = await getWorkspaceRow(env, code);
  if (!ws) throw new InputError("WORKSPACE_NOT_FOUND", "기록을 찾을 수 없어요. 주소를 다시 확인해 주세요.", 404);
  const agent_key = makeAgentKey();
  const agent_key_hash = await hashKey(agent_key);
  const at = nowIso();
  if (env?.DB) {
    await env.DB.prepare("UPDATE workspaces SET agent_key_hash = ?1, updated_at = ?2 WHERE code = ?3")
      .bind(agent_key_hash, at, code)
      .run();
  } else {
    ws.agent_key_hash = agent_key_hash;
    ws.updated_at = at;
  }
  return { agent_key, rotated_at: at };
}

export async function updateWorkspace(env, code, { title, preferred_agent, auto_revise } = {}) {
  const ws = await getWorkspaceRow(env, code);
  if (!ws) throw new InputError("WORKSPACE_NOT_FOUND", "기록을 찾을 수 없어요. 주소를 다시 확인해 주세요.", 404);
  const nextTitle = title !== undefined ? cleanStr(title, 60) || ws.title : ws.title;
  const nextAgent = preferred_agent && AGENTS.has(preferred_agent) ? preferred_agent : ws.preferred_agent;
  const nextAutoRevise = auto_revise !== undefined ? (auto_revise ? 1 : 0) : ws.auto_revise ?? 1;
  const at = nowIso();
  if (env?.DB) {
    await env.DB.prepare("UPDATE workspaces SET title = ?1, preferred_agent = ?2, auto_revise = ?3, updated_at = ?4 WHERE code = ?5")
      .bind(nextTitle, nextAgent, nextAutoRevise, at, code)
      .run();
  } else {
    ws.title = nextTitle;
    ws.preferred_agent = nextAgent;
    ws.auto_revise = nextAutoRevise;
    ws.updated_at = at;
  }
  return {
    code: ws.code,
    title: nextTitle,
    preferred_agent: nextAgent,
    auto_revise: Boolean(nextAutoRevise),
    last_agent_name: ws.last_agent_name,
    last_agent_at: ws.last_agent_at,
    last_tools_list_at: ws.last_tools_list_at ?? null,
    last_read_at: ws.last_read_at ?? null,
    last_poll_at: ws.last_poll_at ?? null,
    last_poll_agent: ws.last_poll_agent ?? null,
    updated_at: at,
  };
}

function serializePlan(row, relatedReports = []) {
  const result = typeof row.result_json === "string" ? safeParse(row.result_json, {}) : row.result_json;
  const stage = PLAN_STAGES.has(row.stage) ? row.stage : result?.brands?.length ? "done" : "requested";
  const decision = result?.brands?.length ? buildDecisionSummary(result, relatedReports, { purpose: row.purpose }) : null;
  return {
    id: row.id,
    ws_code: row.ws_code,
    title: row.title,
    kind: PLAN_KINDS.has(row.kind) ? row.kind : "plan",
    status: row.status,
    stage,
    request_prompt: row.request_prompt || "",
    title_auto: Boolean(row.title_auto),
    agent_summary: row.agent_summary || "",
    purpose: row.purpose,
    region: row.region,
    author_ai: row.author_ai,
    plan_text: row.plan_text,
    revision: Number(row.revision || 1),
    is_sample: Boolean(row.is_sample),
    sample_key: result?.sample_key || "",
    result,
    decision,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function serializeTask(t) {
  const meta = typeof t.report_meta_json === "string" ? safeParse(t.report_meta_json, {}) : t.report_meta_json ?? {};
  const verification = typeof t.verification_json === "string" ? safeParse(t.verification_json, null) : t.verification_json ?? null;
  const hasVerification = verification && typeof verification === "object" && Object.keys(verification).length > 0;
  return {
    id: t.id,
    ws_code: t.ws_code,
    plan_id: t.plan_id,
    brand_name: t.brand_name,
    kind: t.kind,
    title: t.title,
    instruction: t.instruction,
    status: t.status,
    assigned_agent: t.assigned_agent,
    claimed_by: t.claimed_by || "",
    lease_until: t.lease_until || null,
    attempt: Number(t.attempt || 1),
    agent_report: t.agent_report,
    proof_url: t.proof_url,
    report_meta: meta && typeof meta === "object" ? meta : {},
    verification: hasVerification ? verification : null,
    revision_note: t.revision_note || "",
    created_at: t.created_at,
    updated_at: t.updated_at,
  };
}

/**
 * 알림 주소는 그것만 알면 누구나 글을 보낼 수 있는 비밀값이다.
 * 열쇠 없이도 읽히는 스냅샷에는 어느 사이트인지까지만 싣는다.
 */
function serializeWebhookMasked(h) {
  let site = "";
  try {
    site = `https://${new URL(h.url).host}/…`;
  } catch {}
  return { ...serializeWebhookPublic(h), url: site, secret_hint: "" };
}

function serializeWebhookPublic(h) {
  return {
    id: h.id,
    label: h.label,
    url: h.url,
    kind: h.kind,
    enabled: Boolean(h.enabled),
    secret_hint: h.secret ? `${h.secret.slice(0, 6)}…` : "",
    last_status: h.last_status ?? null,
    last_error: h.last_error || "",
    last_fired_at: h.last_fired_at || null,
    created_at: h.created_at,
  };
}

const MAX_REJUDGE = 5; // 한 번 열 때 다시 계산할 결과 수. 나머지는 다음에 열 때 이어서 한다.

/**
 * 예전 규칙으로 만든 결과를 지금 규칙으로 다시 계산한다. 비서의 답은 저장돼 있으므로 다시 물어볼 필요가 없다.
 * 사용자가 새 결과로 오해하지 않게 고친 시각과 회차는 그대로 둔다.
 */
async function rejudgeOldResults(env, rows) {
  const old = rows.filter((r) => !r.is_sample && r.plan_text && r.stage === "done" && safeParse(r.result_json, {})?.rules !== RULES);
  for (const row of old.slice(0, MAX_REJUDGE)) {
    try {
      const before = safeParse(row.result_json, {});
      const { purpose, region } = pickedInput(row, before);
      const result = await runLint(
        { text: row.plan_text, hint: row.request_prompt || "", purpose, region, author_ai: row.author_ai },
        { env, origin: before.report_url ? new URL(before.report_url).origin : "", id: row.id }
      );
      const next = {
        purpose: result.input.purpose || "",
        region: result.input.region || "",
        status: row.status === "agent_working" ? row.status : result.next_action === "PROCEED" ? "approved" : "needs_review",
        result_json: JSON.stringify(result),
      };
      if (env?.DB) {
        // 그 사이 비서가 새 답을 올렸으면 덮어쓰지 않는다.
        const { meta } = await env.DB.prepare("UPDATE plans SET purpose = ?1, region = ?2, status = ?3, result_json = ?4 WHERE id = ?5 AND ws_code = ?6 AND revision = ?7")
          .bind(next.purpose, next.region, next.status, next.result_json, row.id, row.ws_code, row.revision)
          .run();
        if (meta?.changes === 0) continue;
      }
      Object.assign(row, next);
      await saveResult(env, row.id, toSharedSummary(result));
    } catch (e) {
      console.warn("결과를 다시 계산하지 못함", e?.message); // 예전 결과를 그대로 보여 준다
    }
  }
}

/** 사용자가 고른 목적과 지역. 지난번에 짐작한 값은 고른 것이 아니므로 비워서 다시 짐작하게 한다. */
function pickedInput(row, result = safeParse(row?.result_json, {})) {
  const input = result?.input ?? {};
  return {
    purpose: input.purpose_source === "auto" ? "" : row?.purpose || "",
    region: input.region_source === "auto" ? "" : row?.region || "",
  };
}

export async function getWorkspaceSnapshot(env, code) {
  const ws = await getWorkspaceRow(env, code);
  if (!ws) return null;

  let planRows = [];
  let taskRows = [];
  let eventRows = [];
  let webhookRows = [];

  if (env?.DB) {
    const [p, t, e, w] = await env.DB.batch([
      env.DB.prepare("SELECT * FROM plans WHERE ws_code = ?1 ORDER BY updated_at DESC LIMIT 40").bind(code),
      env.DB.prepare(
        "SELECT * FROM tasks WHERE ws_code = ?1 ORDER BY CASE status WHEN 'needs_revision' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'pending' THEN 2 WHEN 'done' THEN 3 ELSE 4 END, updated_at DESC LIMIT 60"
      ).bind(code),
      env.DB.prepare("SELECT * FROM agent_events WHERE ws_code = ?1 ORDER BY created_at DESC LIMIT 20").bind(code),
      env.DB.prepare("SELECT * FROM webhooks WHERE ws_code = ?1 ORDER BY created_at DESC LIMIT 10").bind(code),
    ]);
    planRows = p.results ?? [];
    taskRows = t.results ?? [];
    eventRows = e.results ?? [];
    webhookRows = w.results ?? [];
  } else {
    planRows = [...(mem.plans.get(code) ?? [])].sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
    const order = { needs_revision: 0, in_progress: 1, pending: 2, done: 3, dismissed: 4 };
    taskRows = [...(mem.tasks.get(code) ?? [])].sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || (a.updated_at < b.updated_at ? 1 : -1));
    eventRows = [...(mem.events.get(code) ?? [])].slice(0, 20);
    webhookRows = [...(mem.webhooks.get(code) ?? [])].slice(0, 10);
  }

  await rejudgeOldResults(env, planRows);
  const tasks = taskRows.map(serializeTask);
  const plans = planRows.map((row) => {
    const planReports = tasks.filter((t) => t.status === "done" && (t.plan_id === row.id || !t.plan_id));
    return serializePlan(row, planReports);
  });
  const events = eventRows.map((e) => ({
    id: e.id,
    agent_name: e.agent_name,
    event_type: e.event_type,
    summary: e.summary,
    meta: safeParse(e.meta_json, {}),
    created_at: e.created_at,
  }));
  const webhooks = webhookRows.map(serializeWebhookMasked);
  const monitoringActive = Boolean(ws.last_poll_at && Date.now() - Date.parse(ws.last_poll_at) <= MONITOR_ACTIVE_MS);
  const agentVerified = Boolean(ws.agent_verified_at || ws.last_poll_at || ws.last_agent_at);

  return {
    workspace: {
      code: ws.code,
      title: ws.title,
      preferred_agent: ws.preferred_agent,
      auto_revise: ws.auto_revise === undefined ? true : Boolean(ws.auto_revise),
      has_user: Boolean(ws.user_id),
      agent_verified_at: ws.agent_verified_at || ws.last_poll_at || ws.last_agent_at || null,
      agent_verified: agentVerified,
      last_agent_name: ws.last_agent_name,
      last_agent_at: ws.last_agent_at,
      last_tools_list_at: ws.last_tools_list_at ?? null,
      last_read_at: ws.last_read_at ?? null,
      last_poll_at: ws.last_poll_at ?? null,
      last_poll_agent: ws.last_poll_agent ?? null,
      monitoring_active: monitoringActive,
      created_at: ws.created_at,
      updated_at: ws.updated_at,
    },
    plans,
    tasks,
    events,
    webhooks,
    counts: {
      plans: plans.filter((p) => p.kind !== "memo").length,
      memos: plans.filter((p) => p.kind === "memo").length,
      pending_tasks: tasks.filter((t) => t.status === "pending" || t.status === "in_progress" || t.status === "needs_revision").length,
      done_tasks: tasks.filter((t) => t.status === "done").length,
      needs_review: plans.filter((p) => p.status === "needs_review").length,
      webhooks: webhooks.filter((h) => h.enabled).length,
    },
  };
}

// ---- 계획 생성 · 수정 · 예시 중복 방지 · 브랜드 편입 ----------------------
export async function findExistingSamplePlan(env, code, sampleKey) {
  if (!sampleKey) return null;
  const snap = await getWorkspaceSnapshot(env, code);
  if (!snap) return null;
  const sample = SAMPLES[sampleKey];
  if (!sample) return null;
  const sampleText = sample.text.trim();
  const sampleWords = sample.title.split(/\s+/).filter(Boolean);
  return (
    snap.plans.find(
      (p) =>
        p.sample_key === sampleKey ||
        (p.plan_text && p.plan_text.trim() === sampleText) ||
        (p.is_sample && sampleWords.length > 0 && sampleWords.every((w) => p.title.includes(w)))
    ) ?? null
  );
}

export async function createAgentRequest(env, code, { prompt = "", purpose = "", region = "" } = {}) {
  const ws = await getWorkspaceRow(env, code);
  if (!ws) throw new InputError("WORKSPACE_NOT_FOUND", "기록을 찾을 수 없어요. 주소를 다시 확인해 주세요.", 404);
  const cleanPrompt = typeof prompt === "string" ? prompt.trim() : "";
  if (cleanPrompt.length < 4) throw new InputError("PROMPT_REQUIRED", "무엇을 골라 드릴지 조금만 더 적어 주세요. (예: 강남역 근처 회식 장소)");
  // 뒷부분을 말없이 자르면 AI 비서가 조건 일부를 못 본 채 조사하게 된다. 자르지 않고 알린다.
  if (cleanPrompt.length > LIMITS.MAX_REQUEST_CHARS) {
    throw new InputError("PROMPT_TOO_LONG", `요청은 ${LIMITS.MAX_REQUEST_CHARS.toLocaleString("ko-KR")}자까지 보낼 수 있어요. 꼭 필요한 조건만 남겨 주세요.`, 413);
  }

  const planId = newId();
  const at = nowIso();
  const tempTitle = deriveShortTempTitle(cleanPrompt, { purpose, region });
  const row = {
    id: planId,
    ws_code: code,
    title: tempTitle,
    kind: "plan",
    status: "agent_working",
    stage: "requested",
    request_prompt: cleanPrompt,
    title_auto: 1,
    agent_summary: "",
    purpose: PURPOSES[purpose] ? purpose : "",
    region: REGIONS[region] ? region : "",
    author_ai: ws.preferred_agent || "unknown",
    plan_text: "",
    result_json: "{}",
    revision: 1,
    is_sample: 0,
    created_at: at,
    updated_at: at,
  };

  if (env?.DB) {
    await env.DB.prepare(
      `INSERT INTO plans
       (id, ws_code, title, kind, status, stage, request_prompt, title_auto, agent_summary, purpose, region, author_ai, plan_text, result_json, revision, is_sample, created_at, updated_at)
       VALUES (?1, ?2, ?3, 'plan', 'agent_working', 'requested', ?4, 1, '', ?5, ?6, ?7, '', '{}', 1, 0, ?8, ?9)`
    )
      .bind(row.id, row.ws_code, row.title, row.request_prompt, row.purpose, row.region, row.author_ai, row.created_at, row.updated_at)
      .run();
  } else {
    const list = mem.plans.get(code) ?? [];
    list.unshift(row);
    mem.plans.set(code, list);
  }

  const condParts = [
    row.purpose ? `목적: ${PURPOSES[row.purpose]}` : "",
    row.region ? `동네: ${REGIONS[row.region]}` : "",
  ].filter(Boolean);
  const instruction = [
    `사용자 요청: "${cleanPrompt}"${condParts.length ? ` (${condParts.join(" · ")})` : ""}`,
    `1) 조건에 맞는 실제 후보(브랜드·가게·제품명)를 ${LIMITS.MAX_CANDIDATES}곳까지 최신 정보 기준으로 조사해 주세요. 그보다 많으면 나머지는 확인하지 못합니다. 후보마다 번호를 붙이고 그 줄에는 이름만 적어 주세요.`,
    "2) 이 요청에 어울리는 짧고 깔끔한 한국어 제목(title)도 함께 지어 주세요.",
    `3) submit_plan(plan_id="${planId}") 또는 보고 화면에 후보 목록과 핵심 요약(주소·가격·영업시간·예약/재고·출처 링크)을 올려 주세요. 출처는 지도나 검색 결과가 아니라 그 내용을 확인한 페이지의 링크로 적어 주세요. 핀셋이 GenRank 기록으로 하나씩 확인해 사용자에게 순서대로 보여 줍니다.`,
  ].join("\n");

  const task = await createTask(env, code, {
    plan_id: planId,
    kind: "research",
    title: tempTitle,
    instruction,
    assigned_agent: ws.preferred_agent || "pickle",
  });

  return { plan: serializePlan(row, []), task };
}

export async function createOrUpdatePlan(
  env,
  code,
  { id, title, kind = "plan", text = "", items, purpose = "", region = "", author_ai = "unknown", forceSample = false, isSample = false, sampleKey = "", agent_name = "", agent_summary = "", manual = false, closeTasks = true } = {},
  { origin = "" } = {}
) {
  const ws = await getWorkspaceRow(env, code);
  if (!ws) throw new InputError("WORKSPACE_NOT_FOUND", "기록을 찾을 수 없어요. 주소를 다시 확인해 주세요.", 404);

  const hasText = typeof text === "string" && text.trim().length > 0;
  const hasItems = Array.isArray(items) && items.length > 0;
  if (!hasText && !hasItems) {
    throw new InputError("TEXT_REQUIRED", "확인할 계획 글이나 브랜드 이름을 넣어 주세요.");
  }

  let existing = null;
  if (id) {
    if (env?.DB) {
      existing = await env.DB.prepare("SELECT * FROM plans WHERE id = ?1 AND ws_code = ?2").bind(id, code).first();
    } else {
      existing = (mem.plans.get(code) ?? []).find((p) => p.id === id) ?? null;
    }
  }

  const planId = existing?.id || newId();
  const picked = pickedInput(existing);
  const effectivePurpose = purpose || picked.purpose;
  const effectiveRegion = region || picked.region;
  const result = await runLint(
    { text: hasText ? text.trim() : "", items, hint: existing?.request_prompt || "", purpose: effectivePurpose, author_ai, region: effectiveRegion },
    { env, origin, id: planId, forceSample, includeSegments: hasText }
  );
  if (sampleKey) result.sample_key = sampleKey;
  await saveResult(env, result.id, toSharedSummary(result));

  const at = nowIso();
  const revision = existing ? Number(existing.revision || 1) + 1 : 1;
  const safeKind = PLAN_KINDS.has(kind) ? kind : existing?.kind || "plan";
  const providedTitle = cleanStr(title, 80);
  let safeTitle;
  let nextTitleAuto = existing?.title_auto ? 1 : 0;
  if (providedTitle) {
    safeTitle = providedTitle;
    nextTitleAuto = 0;
  } else if (existing?.title) {
    // 새 제목이 없으면 요청에서 만든 제목을 그대로 둔다. 첫 후보 이름으로 "OO 추천"이라 붙이면
    // 확인 결과 그 후보가 빠졌을 때 제목과 결과가 어긋난다.
    safeTitle = existing.title;
  } else {
    safeTitle = derivePlanTitle(text, result.brands[0]?.name ? `${result.brands[0].name} 추천` : "새 요청");
    nextTitleAuto = 1;
  }

  const status = result.next_action === "PROCEED" ? "approved" : "needs_review";
  const resultJson = JSON.stringify(result);
  const storedText = hasText ? text.trim().slice(0, 4000) : existing?.plan_text || "";
  const safeSummary = cleanStr(agent_summary, 300) || existing?.agent_summary || "";
  // 답이 도착했으니 남아 있는 조사 작업을 닫는다. 직접 붙여넣은 경우에도 닫지 않으면 AI 비서가 같은 일을 또 한다.
  // closeTasks가 거짓이면(한 번 더 확인을 부탁한 때) 닫지 않는다. 닫으면 그 부탁이 화면과 요청함에서 사라진다.
  const isManual = manual || agent_name === MANUAL_AGENT;
  const closedBy = !closeTasks ? "" : isManual ? MANUAL_AGENT : cleanStr(agent_name, 40);

  const row = {
    id: planId,
    ws_code: code,
    title: safeTitle,
    kind: safeKind,
    status,
    stage: "done",
    request_prompt: existing?.request_prompt || "",
    title_auto: nextTitleAuto,
    agent_summary: safeSummary,
    purpose: result.input.purpose || "",
    region: result.input.region || "",
    author_ai: result.input.author_ai || "unknown",
    plan_text: storedText,
    result_json: resultJson,
    revision,
    is_sample: isSample ? 1 : 0,
    created_at: existing?.created_at || at,
    updated_at: at,
  };

  if (env?.DB) {
    await env.DB.prepare(
      `INSERT OR REPLACE INTO plans
       (id, ws_code, title, kind, status, stage, request_prompt, title_auto, agent_summary, purpose, region, author_ai, plan_text, result_json, revision, is_sample, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, 'done', ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)`
    )
      .bind(
        row.id,
        row.ws_code,
        row.title,
        row.kind,
        row.status,
        row.request_prompt,
        row.title_auto,
        row.agent_summary,
        row.purpose,
        row.region,
        row.author_ai,
        row.plan_text,
        row.result_json,
        row.revision,
        row.is_sample,
        row.created_at,
        row.updated_at
      )
      .run();
    if (closedBy && existing) {
      await env.DB.prepare(
        "UPDATE tasks SET status = 'done', assigned_agent = ?1, updated_at = ?2 WHERE plan_id = ?3 AND ws_code = ?4 AND kind = 'research' AND status IN ('pending','in_progress','needs_revision')"
      )
        .bind(closedBy, at, planId, code)
        .run();
    }
  } else {
    const list = mem.plans.get(code) ?? [];
    const idx = list.findIndex((p) => p.id === planId);
    if (idx >= 0) list[idx] = row;
    else list.unshift(row);
    mem.plans.set(code, list);
    if (closedBy && existing) {
      for (const t of mem.tasks.get(code) ?? []) {
        if (t.plan_id === planId && t.kind === "research" && t.status !== "done") {
          t.status = "done";
          t.assigned_agent = closedBy;
          t.updated_at = at;
        }
      }
    }
  }

  if (agent_name && !isManual) {
    await touchWorkspaceTelemetry(env, code, { verified: true, agentName: agent_name });
    await recordAgentEvent(env, code, {
      agent_name,
      event_type: existing ? "plan_revised" : "plan_submitted",
      summary: existing ? `'${safeTitle}' 결과를 올려서 확인했어요.` : `'${safeTitle}' 계획을 올려서 확인했어요.`,
      meta: { plan_id: planId, revision, next_action: result.next_action },
    });
  }

  return serializePlan(row, []);
}

export async function appendBrandToPlan(env, code, planId, { brand_name }, { origin = "" } = {}) {
  const safeBrand = cleanStr(brand_name, 50);
  if (!safeBrand) throw new InputError("BRAND_REQUIRED", "추가할 브랜드 이름을 알려 주세요.");
  let existing = null;
  if (env?.DB) {
    existing = await env.DB.prepare("SELECT * FROM plans WHERE id = ?1 AND ws_code = ?2").bind(planId, code).first();
  } else {
    existing = (mem.plans.get(code) ?? []).find((p) => p.id === planId) ?? null;
  }
  if (!existing) throw new InputError("NOT_FOUND", "요청을 찾지 못했어요. 이미 지워졌을 수 있어요.", 404);
  const parsed = serializePlan(existing);
  const curBrands = (parsed.result?.brands ?? []).map((b) => b.name);
  if (curBrands.some((n) => n.toLowerCase() === safeBrand.toLowerCase())) {
    return { plan: parsed, already_present: true };
  }
  const baseText = parsed.plan_text ? `${parsed.plan_text}\n- "${safeBrand}" 추가 검토` : "";
  const items = baseText ? undefined : [...curBrands, safeBrand].map((brand) => ({ brand }));
  const updated = await createOrUpdatePlan(
    env,
    code,
    {
      id: parsed.id,
      title: parsed.title,
      kind: parsed.kind,
      text: baseText,
      items,
      purpose: parsed.purpose,
      region: parsed.region,
      author_ai: parsed.author_ai,
      forceSample: false,
      isSample: false,
    },
    { origin }
  );
  return { plan: updated, already_present: false };
}

export async function updatePlanStatus(env, code, planId, status) {
  if (!PLAN_STATUSES.has(status)) throw new InputError("INVALID_STATUS", "올바르지 않은 상태입니다.");
  const at = nowIso();
  if (env?.DB) {
    const r = await env.DB.prepare("UPDATE plans SET status = ?1, updated_at = ?2 WHERE id = ?3 AND ws_code = ?4").bind(status, at, planId, code).run();
    if (!r.meta?.changes) throw new InputError("NOT_FOUND", "요청을 찾지 못했어요. 이미 지워졌을 수 있어요.", 404);
    const row = await env.DB.prepare("SELECT * FROM plans WHERE id = ?1 AND ws_code = ?2").bind(planId, code).first();
    return serializePlan(row);
  }
  const list = mem.plans.get(code) ?? [];
  const hit = list.find((p) => p.id === planId);
  if (!hit) throw new InputError("NOT_FOUND", "요청을 찾지 못했어요. 이미 지워졌을 수 있어요.", 404);
  hit.status = status;
  hit.updated_at = at;
  return serializePlan(hit);
}

/** 요청과 그 부탁, 공유 링크로 열리던 결과까지 지운다. 내 기록에 없는 id로는 아무것도 지우지 않는다. */
export async function deletePlan(env, code, planId) {
  if (env?.DB) {
    const mine = await env.DB.prepare("SELECT id FROM plans WHERE id = ?1 AND ws_code = ?2").bind(planId, code).first();
    if (!mine) return { ok: true };
    await deleteResult(env, planId);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM tasks WHERE plan_id = ?1 AND ws_code = ?2").bind(planId, code),
      env.DB.prepare("DELETE FROM plans WHERE id = ?1 AND ws_code = ?2").bind(planId, code),
    ]);
    return { ok: true };
  }
  if (!(mem.plans.get(code) ?? []).some((p) => p.id === planId)) return { ok: true };
  await deleteResult(env, planId);
  mem.plans.set(code, (mem.plans.get(code) ?? []).filter((p) => p.id !== planId));
  mem.tasks.set(code, (mem.tasks.get(code) ?? []).filter((t) => t.plan_id !== planId));
  return { ok: true };
}

// ---- AI 비서 작업 큐 · 주기 모니터링 인박스 · 선점 · 자동 검증 루프 -------
export async function createTask(
  env,
  code,
  { plan_id = null, brand_name = "", kind = "check", title = "", instruction = "", assigned_agent = "" } = {}
) {
  const ws = await getWorkspaceRow(env, code);
  if (!ws) throw new InputError("WORKSPACE_NOT_FOUND", "기록을 찾을 수 없어요. 주소를 다시 확인해 주세요.", 404);
  const safeInstr = cleanStr(instruction, LIMITS.MAX_INSTRUCTION_CHARS);
  if (!safeInstr) throw new InputError("INSTRUCTION_REQUIRED", "AI 비서에게 부탁할 내용을 적어 주세요.");
  const safeTitle = cleanStr(title, 90) || safeInstr.slice(0, 42);
  const safeKind = TASK_KINDS.has(kind) ? kind : "custom";
  const safeBrand = cleanStr(brand_name, 60);
  const safeAgent = cleanStr(assigned_agent, 30) || ws.preferred_agent || "pickle";
  const id = newId();
  const at = nowIso();

  const row = {
    id,
    ws_code: code,
    plan_id: plan_id || null,
    brand_name: safeBrand,
    kind: safeKind,
    title: safeTitle,
    instruction: safeInstr,
    status: "pending",
    assigned_agent: safeAgent,
    claimed_by: "",
    lease_until: null,
    attempt: 1,
    agent_report: "",
    proof_url: "",
    report_meta_json: "{}",
    verification_json: "{}",
    revision_note: "",
    created_at: at,
    updated_at: at,
  };

  if (env?.DB) {
    const stmts = [
      env.DB.prepare(
        `INSERT INTO tasks
         (id, ws_code, plan_id, brand_name, kind, title, instruction, status, assigned_agent, claimed_by, lease_until, attempt, agent_report, proof_url, report_meta_json, verification_json, revision_note, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, '', NULL, 1, '', '', '{}', '{}', '', ?10, ?11)`
      ).bind(row.id, row.ws_code, row.plan_id, row.brand_name, row.kind, row.title, row.instruction, row.status, row.assigned_agent, row.created_at, row.updated_at),
    ];
    if (plan_id) {
      stmts.push(env.DB.prepare("UPDATE plans SET status = 'agent_working', updated_at = ?1 WHERE id = ?2 AND ws_code = ?3").bind(at, plan_id, code));
    }
    await env.DB.batch(stmts);
  } else {
    const list = mem.tasks.get(code) ?? [];
    list.unshift(row);
    mem.tasks.set(code, list);
    if (plan_id) {
      const p = (mem.plans.get(code) ?? []).find((x) => x.id === plan_id);
      if (p) {
        p.status = "agent_working";
        p.updated_at = at;
      }
    }
  }
  return serializeTask(row);
}

export async function listTasks(env, code, { status = "" } = {}) {
  const snap = await getWorkspaceSnapshot(env, code);
  if (!snap) throw new InputError("WORKSPACE_NOT_FOUND", "기록을 찾을 수 없어요. 주소를 다시 확인해 주세요.", 404);
  if (!status || status === "all") return snap.tasks;
  if (status === "open") return snap.tasks.filter((t) => t.status === "pending" || t.status === "in_progress" || t.status === "needs_revision");
  return snap.tasks.filter((t) => t.status === status);
}

export async function claimTask(env, code, taskId, { agent_name = "내 AI 비서" } = {}) {
  const agent = cleanStr(agent_name, 40) || "내 AI 비서";
  const at = nowIso();
  const leaseUntil = new Date(Date.now() + LEASE_MS).toISOString();

  let row;
  if (env?.DB) {
    const cur = await env.DB.prepare("SELECT * FROM tasks WHERE id = ?1 AND ws_code = ?2").bind(taskId, code).first();
    if (!cur) throw new InputError("TASK_NOT_FOUND", "이 부탁을 찾지 못했어요. 이미 지워졌을 수 있어요.", 404);
    const stmts = [
      env.DB.prepare(
        "UPDATE tasks SET status = 'in_progress', claimed_by = ?1, assigned_agent = ?1, lease_until = ?2, updated_at = ?3 WHERE id = ?4 AND ws_code = ?5"
      ).bind(agent, leaseUntil, at, taskId, code),
    ];
    if (cur.plan_id) {
      stmts.push(
        env.DB.prepare("UPDATE plans SET stage = 'agent_working', status = 'agent_working', updated_at = ?1 WHERE id = ?2 AND ws_code = ?3 AND stage = 'requested'").bind(
          at,
          cur.plan_id,
          code
        )
      );
    }
    await env.DB.batch(stmts);
    row = await env.DB.prepare("SELECT * FROM tasks WHERE id = ?1 AND ws_code = ?2").bind(taskId, code).first();
  } else {
    row = (mem.tasks.get(code) ?? []).find((t) => t.id === taskId);
    if (!row) throw new InputError("TASK_NOT_FOUND", "이 부탁을 찾지 못했어요. 이미 지워졌을 수 있어요.", 404);
    row.status = "in_progress";
    row.claimed_by = agent;
    row.assigned_agent = agent;
    row.lease_until = leaseUntil;
    row.updated_at = at;
    if (row.plan_id) {
      const p = (mem.plans.get(code) ?? []).find((x) => x.id === row.plan_id);
      if (p && p.stage === "requested") {
        p.stage = "agent_working";
        p.status = "agent_working";
        p.updated_at = at;
      }
    }
  }

  await recordAgentEvent(env, code, {
    agent_name: agent,
    event_type: "task_started",
    summary: `'${row.title}' 확인을 시작했어요.`,
    meta: { task_id: taskId, lease_until: leaseUntil },
  });
  return serializeTask(row);
}

/** 주기적 모니터링 인박스: 하트비트 기록 + 처리할 다음 작업 조회(또는 자동 선점) */
export async function pollInbox(env, code, { agent_name = "내 AI 비서", auto_claim = false, origin = "" } = {}) {
  const ws = await getWorkspaceRow(env, code);
  if (!ws) throw new InputError("WORKSPACE_NOT_FOUND", "기록을 찾을 수 없어요. 주소를 다시 확인해 주세요.", 404);
  const agent = cleanStr(agent_name, 40) || "내 AI 비서";
  const heartbeatAt = await touchWorkspaceTelemetry(env, code, { poll: true, read: true, agentName: agent });

  const tasks = await listTasks(env, code, { status: "open" });
  const now = Date.now();
  const actionable = tasks.filter(
    (t) =>
      t.status === "needs_revision" ||
      t.status === "pending" ||
      (t.status === "in_progress" && t.lease_until && Date.parse(t.lease_until) < now)
  );
  // 보완 요청(needs_revision) 최우선 → 오래된 pending 순
  actionable.sort((a, b) => {
    const pa = a.status === "needs_revision" ? 0 : 1;
    const pb = b.status === "needs_revision" ? 0 : 1;
    if (pa !== pb) return pa - pb;
    return a.created_at < b.created_at ? -1 : 1;
  });

  let chosen = actionable[0] ?? null;
  if (chosen && auto_claim) {
    chosen = await claimTask(env, code, chosen.id, { agent_name: agent });
  }

  return {
    has_work: Boolean(chosen),
    task: chosen,
    open_count: actionable.length,
    heartbeat_at: heartbeatAt,
    portal_url: `${origin}/w/${code}`,
  };
}

/**
 * 비서의 답을 받아 GenRank 기록으로 확인한다. 확인할 곳이 남으면 한 번만 다시 부탁한다.
 * auto_revise가 켜져 있고 고른 곳에서 빠질 만한 경고가 나오면 최대 1회 자동 보완(needs_revision)으로 돌려보낸다.
 */
export async function completeTask(
  env,
  code,
  taskId,
  { status = "done", agent_name = "내 AI 비서", agent_report = "", proof_url = "", price_hours = "", reservation_stock = "", plan_title = "", skip_verify = false } = {},
  { origin = "" } = {}
) {
  const ws = await getWorkspaceRow(env, code);
  if (!ws) throw new InputError("WORKSPACE_NOT_FOUND", "기록을 찾을 수 없어요. 주소를 다시 확인해 주세요.", 404);

  let cur;
  if (env?.DB) {
    cur = await env.DB.prepare("SELECT * FROM tasks WHERE id = ?1 AND ws_code = ?2").bind(taskId, code).first();
  } else {
    cur = (mem.tasks.get(code) ?? []).find((t) => t.id === taskId);
  }
  if (!cur) throw new InputError("TASK_NOT_FOUND", "이 부탁을 찾지 못했어요. 이미 지워졌을 수 있어요.", 404);

  const safeStatus = TASK_STATUSES.has(status) ? status : "done";
  const newReport = typeof agent_report === "string" ? agent_report.trim() : "";
  // 후보 설명이 잘리면 뒤쪽 후보가 통째로 사라진다. 자르지 않고 비서에게 알려 줄이게 한다.
  if (newReport.length > LIMITS.MAX_TEXT_CHARS) {
    throw new InputError("REPORT_TOO_LONG", `확인 결과는 ${LIMITS.MAX_TEXT_CHARS.toLocaleString("ko-KR")}자까지 올릴 수 있어요. 후보별 핵심만 남겨 주세요.`, 413);
  }
  const safeReport = newReport || cur.agent_report || "";
  const safeProof = cleanUrl(proof_url) || cur.proof_url || "";
  const safeAgent = cleanStr(agent_name, 40) || "내 AI 비서";
  const at = nowIso();
  const reportMeta = {
    price_hours: cleanStr(price_hours, 200),
    reservation_stock: cleanStr(reservation_stock, 200),
    checked_at: at,
  };

  // GenRank 기록으로 확인
  let verification = null;
  let finalStatus = safeStatus;
  let nextAttempt = Number(cur.attempt || 1);
  let revisionNote = "";
  let needsRevision = false;

  if (safeStatus === "done" && !skip_verify && (safeReport || cur.brand_name)) {
    try {
      let planCtx = { purpose: "", region: "", hint: "" };
      if (cur.plan_id) {
        const planRow = env?.DB
          ? await env.DB.prepare("SELECT purpose, region, request_prompt, result_json FROM plans WHERE id = ?1 AND ws_code = ?2").bind(cur.plan_id, code).first()
          : (mem.plans.get(code) ?? []).find((p) => p.id === cur.plan_id);
        if (planRow) planCtx = { ...pickedInput(planRow), hint: planRow.request_prompt || "" };
      }
      // 한 곳만 알아봐 달라는 부탁이면 그곳만 확인한다. 보고에 함께 나온 다른 이름은 확인할 대상이 아니다.
      const target = cur.brand_name ? { items: [{ brand: cur.brand_name }] } : { text: safeReport };
      const finalLint = await runLint({ ...planCtx, ...target }, { env, origin, includeSegments: false });

      verification = {
        checked_at: at,
        next_action: finalLint.next_action,
        issue_count: finalLint.issue_count,
        issue_summary: finalLint.issue_summary,
        brands: finalLint.brands.map((b) => ({
          name: b.name,
          status: b.status,
          status_label: b.status_label,
          verdict_reason: b.verdict_reason,
        })),
        reask_prompt: finalLint.patch?.reask_prompt || "",
        data_mode: finalLint.data_mode,
        data_week: finalLint.data_week,
      };

      const autoReviseOn = ws.auto_revise === undefined ? true : Boolean(ws.auto_revise);
      const isManualEntry = safeAgent === MANUAL_AGENT;
      if (autoReviseOn && !isManualEntry && finalLint.checks.some(blocksPick) && nextAttempt < 2) {
        finalStatus = "needs_revision";
        nextAttempt += 1;
        revisionNote = verification.reask_prompt || "확인 필요 항목을 공식 정보와 최근 실제 후기로 한 번 더 교차 확인해 주세요.";
        needsRevision = true;
      }
    } catch {
      // 검증 실패가 보고 저장 자체를 막지 않는다.
    }
  }

  const metaJson = JSON.stringify(reportMeta);
  const verJson = JSON.stringify(verification || {});
  const nextClaimed = finalStatus === "in_progress" ? safeAgent : "";
  const nextLease = finalStatus === "in_progress" ? new Date(Date.now() + LEASE_MS).toISOString() : null;

  let row;
  if (env?.DB) {
    await env.DB.prepare(
      `UPDATE tasks
       SET status = ?1, assigned_agent = ?2, claimed_by = ?3, lease_until = ?4, attempt = ?5,
           agent_report = ?6, proof_url = ?7, report_meta_json = ?8, verification_json = ?9,
           revision_note = ?10, updated_at = ?11
       WHERE id = ?12 AND ws_code = ?13`
    )
      .bind(finalStatus, safeAgent, nextClaimed, nextLease, nextAttempt, safeReport, safeProof, metaJson, verJson, revisionNote, at, taskId, code)
      .run();
    row = await env.DB.prepare("SELECT * FROM tasks WHERE id = ?1 AND ws_code = ?2").bind(taskId, code).first();
  } else {
    cur.status = finalStatus;
    cur.assigned_agent = safeAgent;
    cur.claimed_by = nextClaimed;
    cur.lease_until = nextLease;
    cur.attempt = nextAttempt;
    cur.agent_report = safeReport;
    cur.proof_url = safeProof;
    cur.report_meta_json = metaJson;
    cur.verification_json = verJson;
    cur.revision_note = revisionNote;
    cur.updated_at = at;
    row = cur;
  }

  if (needsRevision) {
    await recordAgentEvent(env, code, {
      agent_name: "핀셋",
      event_type: "revision_requested",
      summary: `'${row.title}' 답변에서 확인 필요 항목이 발견돼 ${safeAgent}에게 1회 보완을 요청했어요.`,
      meta: { task_id: taskId, attempt: nextAttempt },
      touchAgent: false, // 핀셋이 남기는 기록이다. 비서 이름으로 보이면 안 된다.
    });
  } else if (finalStatus === "done" || finalStatus === "in_progress") {
    await recordAgentEvent(env, code, {
      agent_name: safeAgent,
      event_type: finalStatus === "done" ? "task_done" : "task_started",
      summary:
        finalStatus === "done"
          ? `'${row.title}' 확인을 마치고 자동 검증까지 완료했어요.`
          : `'${row.title}' 확인을 시작했어요.`,
      meta: { task_id: taskId, brand_name: row.brand_name, next_action: verification?.next_action || null },
      touchAgent: safeAgent !== MANUAL_AGENT,
    });
  }

  // 연결된 'research' 요청이 완료되면 에이전트 답변으로 결과와 제목까지 갱신한다.
  let updatedPlan = null;
  if (safeAgent !== MANUAL_AGENT) {
    await touchWorkspaceTelemetry(env, code, { verified: true, agentName: safeAgent });
  }
  if (row.kind === "research" && row.plan_id && safeReport && (finalStatus === "done" || finalStatus === "needs_revision")) {
    try {
      updatedPlan = await createOrUpdatePlan(
        env,
        code,
        {
          id: row.plan_id,
          title: cleanStr(plan_title, 80) || undefined,
          text: safeReport,
          agent_name: safeAgent,
          agent_summary: reportMeta.price_hours || "",
          closeTasks: !needsRevision,
        },
        { origin }
      );
    } catch {}
  }

  return {
    task: serializeTask(row),
    plan: updatedPlan,
    verification,
    needs_revision: needsRevision,
    revision_prompt: revisionNote,
  };
}

export async function deleteTask(env, code, taskId) {
  if (env?.DB) {
    await env.DB.prepare("DELETE FROM tasks WHERE id = ?1 AND ws_code = ?2").bind(taskId, code).run();
    return { ok: true };
  }
  mem.tasks.set(code, (mem.tasks.get(code) ?? []).filter((t) => t.id !== taskId));
  return { ok: true };
}

// ---- 웹훅 저장소 (D1 + 인메모리 폴백) ------------------------------------
export async function listWebhooksRaw(env, code) {
  if (env?.DB) {
    return (await env.DB.prepare("SELECT * FROM webhooks WHERE ws_code = ?1 ORDER BY created_at DESC LIMIT 10").bind(code).all()).results ?? [];
  }
  return [...(mem.webhooks.get(code) ?? [])];
}

export async function listWebhooksPublic(env, code) {
  return (await listWebhooksRaw(env, code)).map(serializeWebhookPublic);
}

export async function getWebhookRaw(env, code, whId) {
  if (env?.DB) {
    return (await env.DB.prepare("SELECT * FROM webhooks WHERE id = ?1 AND ws_code = ?2").bind(whId, code).first()) ?? null;
  }
  return (mem.webhooks.get(code) ?? []).find((h) => h.id === whId) ?? null;
}

export async function createWebhook(env, code, { label = "내 알림", url, kind = "generic" }) {
  const existing = await listWebhooksRaw(env, code);
  if (existing.length >= 5) throw new InputError("WEBHOOK_LIMIT", "알림 주소는 5개까지 등록할 수 있어요. 쓰지 않는 주소를 지운 뒤 다시 등록해 주세요.");
  const id = newId();
  const secret = `whsec_${randFrom(ALNUM, 24)}`;
  const at = nowIso();
  const row = {
    id,
    ws_code: code,
    label: cleanStr(label, 40) || "내 알림",
    url,
    kind,
    secret,
    enabled: 1,
    last_status: null,
    last_error: "",
    last_fired_at: null,
    created_at: at,
  };
  if (env?.DB) {
    await env.DB.prepare(
      "INSERT INTO webhooks (id, ws_code, label, url, kind, secret, enabled, last_status, last_error, last_fired_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, NULL, '', NULL, ?7)"
    )
      .bind(row.id, row.ws_code, row.label, row.url, row.kind, row.secret, row.created_at)
      .run();
  } else {
    const list = mem.webhooks.get(code) ?? [];
    list.unshift(row);
    mem.webhooks.set(code, list);
  }
  return { ...serializeWebhookPublic(row), secret };
}

export async function updateWebhookDelivery(env, code, whId, { status = 0, error = "", fired_at = nowIso() }) {
  if (env?.DB) {
    try {
      await env.DB.prepare("UPDATE webhooks SET last_status = ?1, last_error = ?2, last_fired_at = ?3 WHERE id = ?4 AND ws_code = ?5")
        .bind(status, cleanStr(error, 160), fired_at, whId, code)
        .run();
    } catch {}
    return;
  }
  const hit = (mem.webhooks.get(code) ?? []).find((h) => h.id === whId);
  if (hit) {
    hit.last_status = status;
    hit.last_error = cleanStr(error, 160);
    hit.last_fired_at = fired_at;
  }
}

export async function deleteWebhook(env, code, whId) {
  if (env?.DB) {
    await env.DB.prepare("DELETE FROM webhooks WHERE id = ?1 AND ws_code = ?2").bind(whId, code).run();
    return { ok: true };
  }
  mem.webhooks.set(code, (mem.webhooks.get(code) ?? []).filter((h) => h.id !== whId));
  return { ok: true };
}

// ---- GenRank 브랜드 신호 D1 캐시 -----------------------------------------
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export async function getCachedBrandSignal(env, entityId, week) {
  if (!entityId) return null;
  const now = Date.now();
  if (env?.DB) {
    try {
      const row = await env.DB.prepare("SELECT week, signal_json, fetched_at FROM brand_cache WHERE entity_id = ?1").bind(entityId).first();
      if (!row) return null;
      if (week && row.week !== week) return null;
      if (now - Date.parse(row.fetched_at) > CACHE_TTL_MS) return null;
      return safeParse(row.signal_json, null);
    } catch {
      return null;
    }
  }
  const hit = mem.brandCache.get(entityId);
  if (!hit || (week && hit.week !== week) || now - hit.at > CACHE_TTL_MS) return null;
  return hit.signal;
}

export async function getCachedBrandSignalsBatch(env, entityIds, week) {
  const out = new Map();
  const ids = [...new Set((entityIds ?? []).filter(Boolean))];
  if (!ids.length) return out;
  const idSet = new Set(ids);
  const now = Date.now();
  if (env?.DB) {
    try {
      // 후보가 많을 때 60개 상한으로 잘려 목록-필터 불일치가 나지 않도록 해당 주차 캐시를 한 번에 조회한다.
      const rows =
        ids.length <= 50
          ? (
              await env.DB.prepare(
                `SELECT entity_id, week, signal_json, fetched_at FROM brand_cache WHERE entity_id IN (${ids.map((_, i) => `?${i + 1}`).join(",")})`
              )
                .bind(...ids)
                .all()
            ).results ?? []
          : (
              await env.DB.prepare(
                week
                  ? "SELECT entity_id, week, signal_json, fetched_at FROM brand_cache WHERE week = ?1"
                  : "SELECT entity_id, week, signal_json, fetched_at FROM brand_cache"
              )
                .bind(...(week ? [week] : []))
                .all()
            ).results ?? [];
      for (const r of rows) {
        if (!idSet.has(r.entity_id)) continue;
        if (week && r.week !== week) continue;
        if (now - Date.parse(r.fetched_at) > CACHE_TTL_MS) continue;
        const sig = safeParse(r.signal_json, null);
        if (sig) out.set(r.entity_id, sig);
      }
    } catch {}
    return out;
  }
  for (const id of ids) {
    const hit = mem.brandCache.get(id);
    if (!hit || (week && hit.week !== week) || now - hit.at > CACHE_TTL_MS) continue;
    out.set(id, hit.signal);
  }
  return out;
}

export async function setCachedBrandSignal(env, entityId, week, signal) {
  if (!entityId || !signal) return;
  const at = nowIso();
  if (env?.DB) {
    try {
      await env.DB.prepare("INSERT OR REPLACE INTO brand_cache (entity_id, week, signal_json, fetched_at, category) VALUES (?1, ?2, ?3, ?4, ?5)")
        .bind(entityId, week || "", JSON.stringify(signal), at, signal.category || "")
        .run();
    } catch {}
    return;
  }
  mem.brandCache.set(entityId, { week: week || "", signal, at: Date.now() });
}
