// 영속 워크스페이스 저장소 ("내 계획 수첩 · 브랜드 메모 · AI 비서 작업함 · 브랜드 캐시").
// env.DB(Cloudflare D1)가 있으면 D1을 쓰고, 로컬 테스트·개발 등 env.DB가 없으면 인메모리로 동일하게 동작한다.
import { SAMPLES } from "../data/samples.js";
import { InputError } from "./guard.js";
import { runLint, toSharedSummary } from "./lint.js";
import { plainTaskSuggestion } from "./plain.js";
import { newId, saveResult } from "./store.js";

const CODE_RE = /^[a-z]{8,20}$/;
const KEY_RE = /^[a-z0-9]{16,64}$/;
const PLAN_STATUSES = new Set(["draft", "needs_review", "agent_working", "approved"]);
const PLAN_KINDS = new Set(["plan", "memo"]);
const TASK_STATUSES = new Set(["pending", "in_progress", "done", "dismissed"]);
const TASK_KINDS = new Set(["check", "verify_open", "revise", "compare", "custom"]);
const AGENTS = new Set(["pickle", "muse", "claude", "cursor", "other"]);

// ---- 인메모리 폴백 (env.DB 없을 때) ---------------------------------------
const mem = {
  workspaces: new Map(),
  plans: new Map(),
  tasks: new Map(),
  events: new Map(),
  brandCache: new Map(),
};

export function resetWorkspacesMemory() {
  mem.workspaces.clear();
  mem.plans.clear();
  mem.tasks.clear();
  mem.events.clear();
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

function derivePlanTitle(text, fallback = "새 계획") {
  const line = String(text ?? "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^[#*\-\d.)\s]+/, "").trim())
    .find((l) => l.length >= 4);
  if (!line) return fallback;
  return line.slice(0, 38) + (line.length > 38 ? "…" : "");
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
  if (!ws) throw new InputError("WORKSPACE_NOT_FOUND", "수첩을 찾을 수 없습니다.", 404);
  const ok = await verifyAgentKey(agentKey, ws.agent_key_hash);
  if (!ok) throw new InputError("UNAUTHORIZED", "이 수첩을 수정할 수 있는 전용 키가 맞지 않습니다. 키가 재발급되었거나 잘못된 주소일 수 있어요.", 401);
  return ws;
}

export async function touchWorkspaceTelemetry(env, code, { toolsListed = false, read = false, agentName = "" } = {}) {
  const at = nowIso();
  const safeName = cleanStr(agentName, 40);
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
    if (safeName) {
      sets.push(`last_agent_name = ?${idx++}`, `last_agent_at = ?${idx++}`);
      binds.push(safeName, at);
    }
    binds.push(code);
    await env.DB.prepare(`UPDATE workspaces SET ${sets.join(", ")} WHERE code = ?${idx}`).bind(...binds).run();
    return;
  }
  const ws = mem.workspaces.get(code);
  if (!ws) return;
  ws.updated_at = at;
  if (toolsListed) ws.last_tools_list_at = at;
  if (read) ws.last_read_at = at;
  if (safeName) {
    ws.last_agent_name = safeName;
    ws.last_agent_at = at;
  }
}

export async function recordAgentEvent(env, code, { agent_name = "내 AI 비서", event_type = "connected", summary = "", meta = {} } = {}) {
  const id = newId();
  const at = nowIso();
  const name = cleanStr(agent_name, 40) || "내 AI 비서";
  const text = cleanStr(summary, 200);
  const metaJson = JSON.stringify(meta ?? {});
  if (env?.DB) {
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO agent_events (id, ws_code, agent_name, event_type, summary, meta_json, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)"
      ).bind(id, code, name, cleanStr(event_type, 30), text, metaJson, at),
      env.DB.prepare("UPDATE workspaces SET last_agent_name = ?1, last_agent_at = ?2, updated_at = ?2 WHERE code = ?3").bind(name, at, code),
    ]);
    return { id, ws_code: code, agent_name: name, event_type, summary: text, created_at: at };
  }
  const ev = { id, ws_code: code, agent_name: name, event_type, summary: text, meta_json: metaJson, created_at: at };
  const list = mem.events.get(code) ?? [];
  list.unshift(ev);
  mem.events.set(code, list.slice(0, 30));
  const ws = mem.workspaces.get(code);
  if (ws) {
    ws.last_agent_name = name;
    ws.last_agent_at = at;
    ws.updated_at = at;
  }
  return ev;
}

// ---- 워크스페이스 생성 · 조회 · 수정 · 키 재발급 --------------------------
export async function createWorkspace(env, { title = "내 계획 수첩", preferred_agent = "pickle", seedDemo = true, origin = "" } = {}) {
  const code = makeWorkspaceCode();
  const agent_key = makeAgentKey();
  const agent_key_hash = await hashKey(agent_key);
  const at = nowIso();
  const safeTitle = cleanStr(title, 60) || "내 계획 수첩";
  const safeAgent = AGENTS.has(preferred_agent) ? preferred_agent : "pickle";

  const ws = {
    code,
    agent_key_hash,
    title: safeTitle,
    preferred_agent: safeAgent,
    last_agent_name: null,
    last_agent_at: null,
    last_tools_list_at: null,
    last_read_at: null,
    created_at: at,
    updated_at: at,
  };
  if (env?.DB) {
    await env.DB.prepare(
      "INSERT INTO workspaces (code, agent_key_hash, title, preferred_agent, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)"
    )
      .bind(code, agent_key_hash, safeTitle, safeAgent, at, at)
      .run();
  } else {
    mem.workspaces.set(code, ws);
    mem.plans.set(code, []);
    mem.tasks.set(code, []);
    mem.events.set(code, []);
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
  if (!ws) throw new InputError("WORKSPACE_NOT_FOUND", "수첩을 찾을 수 없습니다.", 404);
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

export async function updateWorkspace(env, code, { title, preferred_agent } = {}) {
  const ws = await getWorkspaceRow(env, code);
  if (!ws) throw new InputError("WORKSPACE_NOT_FOUND", "수첩을 찾을 수 없습니다.", 404);
  const nextTitle = title !== undefined ? cleanStr(title, 60) || ws.title : ws.title;
  const nextAgent = preferred_agent && AGENTS.has(preferred_agent) ? preferred_agent : ws.preferred_agent;
  const at = nowIso();
  if (env?.DB) {
    await env.DB.prepare("UPDATE workspaces SET title = ?1, preferred_agent = ?2, updated_at = ?3 WHERE code = ?4")
      .bind(nextTitle, nextAgent, at, code)
      .run();
  } else {
    ws.title = nextTitle;
    ws.preferred_agent = nextAgent;
    ws.updated_at = at;
  }
  return {
    code: ws.code,
    title: nextTitle,
    preferred_agent: nextAgent,
    last_agent_name: ws.last_agent_name,
    last_agent_at: ws.last_agent_at,
    last_tools_list_at: ws.last_tools_list_at ?? null,
    last_read_at: ws.last_read_at ?? null,
    updated_at: at,
  };
}

function serializePlan(row) {
  const result = typeof row.result_json === "string" ? safeParse(row.result_json, {}) : row.result_json;
  return {
    id: row.id,
    ws_code: row.ws_code,
    title: row.title,
    kind: PLAN_KINDS.has(row.kind) ? row.kind : "plan",
    status: row.status,
    purpose: row.purpose,
    region: row.region,
    author_ai: row.author_ai,
    plan_text: row.plan_text,
    revision: Number(row.revision || 1),
    is_sample: Boolean(row.is_sample),
    sample_key: result?.sample_key || "",
    result,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function serializeTask(t) {
  const meta = typeof t.report_meta_json === "string" ? safeParse(t.report_meta_json, {}) : t.report_meta_json ?? {};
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
    agent_report: t.agent_report,
    proof_url: t.proof_url,
    report_meta: meta && typeof meta === "object" ? meta : {},
    created_at: t.created_at,
    updated_at: t.updated_at,
  };
}

export async function getWorkspaceSnapshot(env, code) {
  const ws = await getWorkspaceRow(env, code);
  if (!ws) return null;

  let planRows = [];
  let taskRows = [];
  let eventRows = [];

  if (env?.DB) {
    const [p, t, e] = await env.DB.batch([
      env.DB.prepare("SELECT * FROM plans WHERE ws_code = ?1 ORDER BY updated_at DESC LIMIT 40").bind(code),
      env.DB.prepare("SELECT * FROM tasks WHERE ws_code = ?1 ORDER BY CASE status WHEN 'in_progress' THEN 0 WHEN 'pending' THEN 1 WHEN 'done' THEN 2 ELSE 3 END, updated_at DESC LIMIT 60").bind(code),
      env.DB.prepare("SELECT * FROM agent_events WHERE ws_code = ?1 ORDER BY created_at DESC LIMIT 20").bind(code),
    ]);
    planRows = p.results ?? [];
    taskRows = t.results ?? [];
    eventRows = e.results ?? [];
  } else {
    planRows = [...(mem.plans.get(code) ?? [])].sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
    const order = { in_progress: 0, pending: 1, done: 2, dismissed: 3 };
    taskRows = [...(mem.tasks.get(code) ?? [])].sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || (a.updated_at < b.updated_at ? 1 : -1));
    eventRows = [...(mem.events.get(code) ?? [])].slice(0, 20);
  }

  const plans = planRows.map(serializePlan);
  const tasks = taskRows.map(serializeTask);
  const events = eventRows.map((e) => ({
    id: e.id,
    agent_name: e.agent_name,
    event_type: e.event_type,
    summary: e.summary,
    meta: safeParse(e.meta_json, {}),
    created_at: e.created_at,
  }));

  return {
    workspace: {
      code: ws.code,
      title: ws.title,
      preferred_agent: ws.preferred_agent,
      last_agent_name: ws.last_agent_name,
      last_agent_at: ws.last_agent_at,
      last_tools_list_at: ws.last_tools_list_at ?? null,
      last_read_at: ws.last_read_at ?? null,
      created_at: ws.created_at,
      updated_at: ws.updated_at,
    },
    plans,
    tasks,
    events,
    counts: {
      plans: plans.filter((p) => p.kind !== "memo").length,
      memos: plans.filter((p) => p.kind === "memo").length,
      pending_tasks: tasks.filter((t) => t.status === "pending" || t.status === "in_progress").length,
      done_tasks: tasks.filter((t) => t.status === "done").length,
      needs_review: plans.filter((p) => p.status === "needs_review").length,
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

export async function createOrUpdatePlan(
  env,
  code,
  { id, title, kind = "plan", text = "", items, purpose = "", region = "", author_ai = "unknown", forceSample = false, isSample = false, sampleKey = "", agent_name = "" } = {},
  { origin = "" } = {}
) {
  const ws = await getWorkspaceRow(env, code);
  if (!ws) throw new InputError("WORKSPACE_NOT_FOUND", "수첩을 찾을 수 없습니다.", 404);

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
  const result = await runLint(
    { text: hasText ? text.trim() : "", items, purpose, author_ai, region },
    { env, origin, id: planId, forceSample, includeSegments: hasText }
  );
  if (sampleKey) result.sample_key = sampleKey;
  await saveResult(env, result.id, toSharedSummary(result));

  const at = nowIso();
  const revision = existing ? Number(existing.revision || 1) + 1 : 1;
  const safeKind = PLAN_KINDS.has(kind) ? kind : existing?.kind || "plan";
  const safeTitle = cleanStr(title, 80) || existing?.title || derivePlanTitle(text, result.brands[0]?.name ? `${result.brands[0].name} 확인` : "새 계획");
  const status = result.next_action === "PROCEED" ? "approved" : "needs_review";
  const resultJson = JSON.stringify(result);
  const storedText = hasText ? text.trim().slice(0, 4000) : existing?.plan_text || "";

  const row = {
    id: planId,
    ws_code: code,
    title: safeTitle,
    kind: safeKind,
    status,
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
       (id, ws_code, title, kind, status, purpose, region, author_ai, plan_text, result_json, revision, is_sample, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`
    )
      .bind(
        row.id,
        row.ws_code,
        row.title,
        row.kind,
        row.status,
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
  } else {
    const list = mem.plans.get(code) ?? [];
    const idx = list.findIndex((p) => p.id === planId);
    if (idx >= 0) list[idx] = row;
    else list.unshift(row);
    mem.plans.set(code, list);
  }

  if (agent_name) {
    await recordAgentEvent(env, code, {
      agent_name,
      event_type: existing ? "plan_revised" : "plan_submitted",
      summary: existing ? `'${safeTitle}' 수정본을 올려서 다시 확인했어요.` : `'${safeTitle}' 계획을 올려서 확인했어요.`,
      meta: { plan_id: planId, revision, next_action: result.next_action },
    });
  }

  return serializePlan(row);
}

/** 브랜드 탐색기에서 기존 계획에 브랜드 1곳 추가(비파괴 편입) */
export async function appendBrandToPlan(env, code, planId, { brand_name }, { origin = "" } = {}) {
  const safeBrand = cleanStr(brand_name, 50);
  if (!safeBrand) throw new InputError("BRAND_REQUIRED", "추가할 브랜드 이름을 알려 주세요.");
  let existing = null;
  if (env?.DB) {
    existing = await env.DB.prepare("SELECT * FROM plans WHERE id = ?1 AND ws_code = ?2").bind(planId, code).first();
  } else {
    existing = (mem.plans.get(code) ?? []).find((p) => p.id === planId) ?? null;
  }
  if (!existing) throw new InputError("NOT_FOUND", "계획을 찾을 수 없습니다.", 404);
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
    if (!r.meta?.changes) throw new InputError("NOT_FOUND", "계획을 찾을 수 없습니다.", 404);
    const row = await env.DB.prepare("SELECT * FROM plans WHERE id = ?1 AND ws_code = ?2").bind(planId, code).first();
    return serializePlan(row);
  }
  const list = mem.plans.get(code) ?? [];
  const hit = list.find((p) => p.id === planId);
  if (!hit) throw new InputError("NOT_FOUND", "계획을 찾을 수 없습니다.", 404);
  hit.status = status;
  hit.updated_at = at;
  return serializePlan(hit);
}

export async function deletePlan(env, code, planId) {
  if (env?.DB) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM tasks WHERE plan_id = ?1 AND ws_code = ?2").bind(planId, code),
      env.DB.prepare("DELETE FROM plans WHERE id = ?1 AND ws_code = ?2").bind(planId, code),
    ]);
    return { ok: true };
  }
  mem.plans.set(code, (mem.plans.get(code) ?? []).filter((p) => p.id !== planId));
  mem.tasks.set(code, (mem.tasks.get(code) ?? []).filter((t) => t.plan_id !== planId));
  return { ok: true };
}

// ---- AI 비서 작업 큐 (Tasks + 구조화 보고 필드) ---------------------------
export async function createTask(
  env,
  code,
  { plan_id = null, brand_name = "", kind = "check", title = "", instruction = "", assigned_agent = "" } = {}
) {
  const ws = await getWorkspaceRow(env, code);
  if (!ws) throw new InputError("WORKSPACE_NOT_FOUND", "수첩을 찾을 수 없습니다.", 404);
  const safeInstr = cleanStr(instruction, 800);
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
    agent_report: "",
    proof_url: "",
    report_meta_json: "{}",
    created_at: at,
    updated_at: at,
  };

  if (env?.DB) {
    const stmts = [
      env.DB.prepare(
        `INSERT INTO tasks
         (id, ws_code, plan_id, brand_name, kind, title, instruction, status, assigned_agent, agent_report, proof_url, report_meta_json, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`
      ).bind(
        row.id,
        row.ws_code,
        row.plan_id,
        row.brand_name,
        row.kind,
        row.title,
        row.instruction,
        row.status,
        row.assigned_agent,
        row.agent_report,
        row.proof_url,
        row.report_meta_json,
        row.created_at,
        row.updated_at
      ),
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
  if (!snap) throw new InputError("WORKSPACE_NOT_FOUND", "수첩을 찾을 수 없습니다.", 404);
  if (!status || status === "all") return snap.tasks;
  if (status === "open") return snap.tasks.filter((t) => t.status === "pending" || t.status === "in_progress");
  return snap.tasks.filter((t) => t.status === status);
}

export async function completeTask(
  env,
  code,
  taskId,
  { status = "done", agent_name = "내 AI 비서", agent_report = "", proof_url = "", price_hours = "", reservation_stock = "" } = {}
) {
  const safeStatus = TASK_STATUSES.has(status) ? status : "done";
  const safeReport = cleanStr(agent_report, 2000);
  const safeProof = cleanUrl(proof_url);
  const safeAgent = cleanStr(agent_name, 40) || "내 AI 비서";
  const at = nowIso();
  const reportMeta = {
    price_hours: cleanStr(price_hours, 200),
    reservation_stock: cleanStr(reservation_stock, 200),
    checked_at: at,
  };
  const metaJson = JSON.stringify(reportMeta);

  let row;
  if (env?.DB) {
    const cur = await env.DB.prepare("SELECT * FROM tasks WHERE id = ?1 AND ws_code = ?2").bind(taskId, code).first();
    if (!cur) throw new InputError("TASK_NOT_FOUND", "부탁한 일을 찾을 수 없습니다.", 404);
    await env.DB.prepare(
      "UPDATE tasks SET status = ?1, assigned_agent = ?2, agent_report = ?3, proof_url = ?4, report_meta_json = ?5, updated_at = ?6 WHERE id = ?7 AND ws_code = ?8"
    )
      .bind(safeStatus, safeAgent, safeReport || cur.agent_report, safeProof || cur.proof_url, metaJson, at, taskId, code)
      .run();
    row = await env.DB.prepare("SELECT * FROM tasks WHERE id = ?1 AND ws_code = ?2").bind(taskId, code).first();
  } else {
    const list = mem.tasks.get(code) ?? [];
    row = list.find((t) => t.id === taskId);
    if (!row) throw new InputError("TASK_NOT_FOUND", "부탁한 일을 찾을 수 없습니다.", 404);
    row.status = safeStatus;
    row.assigned_agent = safeAgent;
    if (safeReport) row.agent_report = safeReport;
    if (safeProof) row.proof_url = safeProof;
    row.report_meta_json = metaJson;
    row.updated_at = at;
  }

  if (safeStatus === "done" || safeStatus === "in_progress") {
    await recordAgentEvent(env, code, {
      agent_name: safeAgent,
      event_type: safeStatus === "done" ? "task_done" : "task_started",
      summary: safeStatus === "done" ? `'${row.title}' 확인을 마치고 결과를 올렸어요.` : `'${row.title}' 확인을 시작했어요.`,
      meta: { task_id: taskId, brand_name: row.brand_name },
    });
  }
  return serializeTask(row);
}

export async function deleteTask(env, code, taskId) {
  if (env?.DB) {
    await env.DB.prepare("DELETE FROM tasks WHERE id = ?1 AND ws_code = ?2").bind(taskId, code).run();
    return { ok: true };
  }
  mem.tasks.set(code, (mem.tasks.get(code) ?? []).filter((t) => t.id !== taskId));
  return { ok: true };
}

// ---- GenRank 브랜드 신호 D1 캐시 (쿼터 절약 + 목록/상세 배지 동기화) -----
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
  const ids = [...new Set((entityIds ?? []).filter(Boolean))].slice(0, 60);
  if (!ids.length) return out;
  const now = Date.now();
  if (env?.DB) {
    try {
      const qs = ids.map((_, i) => `?${i + 1}`).join(",");
      const rows = (await env.DB.prepare(`SELECT entity_id, week, signal_json, fetched_at FROM brand_cache WHERE entity_id IN (${qs})`).bind(...ids).all()).results ?? [];
      for (const r of rows) {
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
