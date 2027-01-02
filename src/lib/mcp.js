// Remote MCP — Stateless Streamable HTTP, JSON 응답 모드, 단일 POST /mcp.
// 지원 메서드: initialize, ping, tools/list, tools/call.
// 툴셋:
//   1) verify_plan   — 계획 검수 (기존 호환 + 워크스페이스 연결 시 활동 기록)
//   2) get_workspace — 사용자의 핀셋 기록(현황·계획·대기 부탁) 조회
//   3) list_tasks    — 사용자가 핀셋에서 AI 비서에게 부탁한 일 목록 조회
//   4) submit_plan   — 새 계획 또는 수정안을 핀셋 기록에 올리고 자동 검수
//   5) complete_task — 부탁받은 일의 확인 결과를 핀셋 기록에 보고
// 선택: ?sid= (연결 확인), ?w=<code>&key=<agent_key> (워크스페이스 자동 바인딩)
import { recordConnectEvent, toReceipt } from "./connect.js";
import { AUTHOR_AIS, LIMITS, PURPOSES, REGIONS, SERVER_NAME, SERVER_VERSION, SOURCE } from "./constants.js";
import { InputError } from "./guard.js";
import { AI_AGREEMENT, BRAND_FLAGS, CHECK_FLAGS, OBSERVATION_WINDOWS, STRENGTH_LEVELS } from "./judge.js";
import { runLint, toSharedSummary } from "./lint.js";
import { saveResult } from "./store.js";
import {
  authorizeWorkspace,
  completeTask,
  createOrUpdatePlan,
  getWorkspaceSnapshot,
  listTasks,
  pollInbox,
  portalUrl,
  recordAgentEvent,
  touchWorkspaceTelemetry,
} from "./workspace.js";
import { dispatchWorkspaceWebhooks } from "./webhook.js";

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
export const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

const STATUS_ENUM = ["PASS", "WARN", "UNVERIFIED"];
const AXIS_ENUM = ["OBSERVATION_SCOPE", "INTENT_EVIDENCE", "WEEKLY_TREND", "LOCAL_MATCH"];

export const VERIFY_PLAN_TOOL = {
  name: "verify_plan",
  title: "AgentLint 계획 검수",
  description:
    "개인 AI 에이전트가 짠 구매·방문·일정 계획을 실행 직전에 검수합니다. 계획 속 브랜드마다 관측 범위·목적 근거·주간 추세·지역 데이터 매칭을 PASS/WARN/UNVERIFIED로 판정하고, 재질문 조건만 담은 교정 패치를 돌려줍니다. " +
    "같은 '직접 확인'이라도 까닭을 brands[].flag로 나눕니다: NOT_LISTED(GenRank DB 미등록 — 신규·동네 가게 추정, 나쁘다는 뜻 아님), RISK_SIGNAL(데이터상 추천 하락·소수 AI 편향·목적 어긋남 감지), DATA_GAP(등록됐지만 일부 기록 공백), CLEAR. " +
    "brands[].signal_strength는 근거의 양(level)·여러 AI 일치 정도(ai_agreement)·관측 기간(observation_window)을 열거형으로만 알려 줍니다. 데이터는 주간 배치(freshness)이며 실시간이 아닙니다. 원천 순위·점수는 반환하지 않으며 대체 브랜드도 제안하지 않습니다. " +
    SOURCE,
  inputSchema: {
    type: "object",
    properties: {
      plan_text: { type: "string", maxLength: LIMITS.MAX_TEXT_CHARS, description: "에이전트가 작성한 계획 원문. items 대신 또는 함께 보낼 수 있습니다." },
      items: {
        type: "array",
        maxItems: LIMITS.MAX_CANDIDATES,
        description: "검수할 브랜드 목록. plan_text가 있으면 plan_text에서 추출한 결과를 우선합니다.",
        items: {
          type: "object",
          properties: { brand: { type: "string", maxLength: 40 }, category_hint: { type: "string", maxLength: 40 } },
          required: ["brand"],
        },
      },
      purpose: { type: "string", enum: Object.keys(PURPOSES), description: "계획 목적. 생략하면 원문에서 추정합니다." },
      author_ai: { type: "string", enum: Object.keys(AUTHOR_AIS), description: "계획을 작성한 AI(자기 자신)." },
      region: { type: "string", enum: Object.keys(REGIONS), description: "방문 지역. 생략하면 지역 축은 생략됩니다." },
    },
    anyOf: [{ required: ["plan_text"] }, { required: ["items"] }],
  },
  // 출력 스키마: 숫자 타입 필드는 issue_count(AgentLint 이슈 건수)뿐이다. 원천 숫자 필드는 없다.
  outputSchema: {
    type: "object",
    properties: {
      schema_version: { type: "string" },
      source: { type: "string", const: SOURCE },
      data_mode: { type: "string", enum: ["sample", "seed", "live"] },
      data_notice: { type: "string" },
      data_week: { type: "string" },
      freshness: {
        type: "object",
        description: "데이터 신선도. GenRank 기록은 매주 한 번 모으는 주간 배치이며 실시간이 아닙니다.",
        properties: {
          cadence: { type: "string", const: "WEEKLY_BATCH" },
          realtime: { type: "boolean", const: false },
          data_week: { type: "string" },
          notice: { type: "string" },
        },
        required: ["cadence", "realtime", "data_week", "notice"],
      },
      next_action: { type: "string", enum: ["PROCEED", "REVISE", "ASK_USER"] },
      issue_count: {
        type: "object",
        properties: { warn: { type: "integer" }, unverified: { type: "integer" } },
        required: ["warn", "unverified"],
      },
      issue_summary: { type: "string" },
      brands: {
        type: "array",
        items: {
          type: "object",
          properties: {
            key: { type: "string" },
            name: { type: "string" },
            matched: { type: "boolean" },
            status: { type: "string", enum: STATUS_ENUM },
            flag: {
              type: "string",
              enum: BRAND_FLAGS,
              description: "NOT_LISTED: GenRank DB 미등록(신규·동네 가게 추정). RISK_SIGNAL: 데이터상 추천 하락·편향·목적 어긋남 감지. DATA_GAP: 등록됐지만 기록 공백. CLEAR: 확인한 항목에 문제 없음.",
            },
            flag_label: { type: "string" },
            signals: { type: "array", items: { type: "string", enum: CHECK_FLAGS.filter((f) => f !== "NONE") } },
            signal_strength: {
              type: "object",
              description: "판정 근거의 최소 강도 메타데이터. 추천 품질 점수가 아니며 원천 개수·순위를 담지 않습니다.",
              properties: {
                level: { type: "string", enum: STRENGTH_LEVELS },
                ai_agreement: { type: "string", enum: AI_AGREEMENT },
                observation_window: { type: "string", enum: OBSERVATION_WINDOWS },
                summary: { type: "string" },
              },
              required: ["level", "ai_agreement", "observation_window"],
            },
            genrank_link: { type: "string" },
          },
        },
      },
      checks: {
        type: "array",
        items: {
          type: "object",
          properties: {
            brand_key: { type: "string" },
            brand: { type: "string" },
            axis: { type: "string", enum: AXIS_ENUM },
            status: { type: "string", enum: STATUS_ENUM },
            reason_code: { type: "string" },
            flag: { type: "string", enum: CHECK_FLAGS, description: "NONE(통과)·NOT_LISTED(DB 미등록)·DECLINE(추천 하락)·BIAS(소수 AI 편향)·CONTEXT_MISMATCH(다른 목적)·LOCAL_GAP(동네 매장 기록 없음)·DATA_GAP(기록 공백)" },
            message: { type: "string" },
          },
          required: ["brand", "axis", "status", "reason_code", "message"],
        },
      },
      patch: {
        type: "object",
        properties: { reask_prompt: { type: "string" }, agent_instruction: { type: "string" }, skill_md_url: { type: "string" } },
      },
      report_url: { type: "string" },
      genrank_link: { type: "string" },
    },
    required: ["schema_version", "source", "data_mode", "data_week", "freshness", "next_action", "issue_count", "checks", "patch"],
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
};

const WS_AUTH_PROPS = {
  workspace_code: { type: "string", description: "사용자의 핀셋 기록 코드. MCP URL에 ?w= 가 이미 붙어 있으면 생략할 수 있습니다." },
  agent_key: { type: "string", description: "기록 열쇠(키). MCP URL에 &key= 가 이미 붙어 있으면 생략할 수 있습니다." },
};

export const GET_WORKSPACE_TOOL = {
  name: "get_workspace",
  title: "내 기록 전체 보기",
  description:
    "사용자의 핀셋 기록에 담긴 계획 목록, 확인이 필요한 항목, AI 비서에게 부탁한 대기 작업을 한 번에 읽어옵니다. " + SOURCE,
  inputSchema: {
    type: "object",
    properties: { ...WS_AUTH_PROPS },
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
};

export const LIST_TASKS_TOOL = {
  name: "list_tasks",
  title: "부탁받은 일 목록 보기",
  description:
    "사용자가 핀셋에서 내 AI 비서에게 부탁해 둔 확인·재조사·수정 작업 목록을 가져옵니다. " + SOURCE,
  inputSchema: {
    type: "object",
    properties: {
      ...WS_AUTH_PROPS,
      status: { type: "string", enum: ["open", "pending", "in_progress", "done", "all"], description: "기본값은 open(대기·진행 중)." },
    },
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
};

export const SUBMIT_PLAN_TOOL = {
  name: "submit_plan",
  title: "계획 올리고 자동 검수받기",
  description:
    "AI 비서가 새로 짰거나 수정한 계획을 사용자의 핀셋 기록에 바로 올리고 GenRank 4축 검수를 실행합니다. 기존 plan_id를 넣으면 수정본으로 갱신됩니다. " +
    SOURCE,
  inputSchema: {
    type: "object",
    properties: {
      ...WS_AUTH_PROPS,
      plan_id: { type: "string", description: "기존 계획을 수정본으로 덮어쓸 때 넣는 계획 ID(생략하면 새 계획 추가)." },
      title: { type: "string", maxLength: 80, description: "사용자가 이해하기 쉬운 계획 제목." },
      plan_text: { type: "string", maxLength: LIMITS.MAX_TEXT_CHARS, description: "쉬운 우리말로 작성한 계획 원문." },
      purpose: { type: "string", enum: Object.keys(PURPOSES) },
      region: { type: "string", enum: Object.keys(REGIONS) },
      author_ai: { type: "string", enum: Object.keys(AUTHOR_AIS) },
      agent_name: { type: "string", maxLength: 40, description: "작업한 AI 이름 (예: Muse, Pickle, Claude)." },
    },
    required: ["plan_text"],
  },
  annotations: { readOnlyHint: false, openWorldHint: false },
};

export const COMPLETE_TASK_TOOL = {
  name: "complete_task",
  title: "부탁받은 일 결과 보고하기",
  description:
    "사용자가 핀셋에서 부탁한 확인·조사 작업을 마친 뒤, 50대 어른도 편하게 읽을 수 있는 쉬운 우리말 요약과 참고 링크를 핀셋에 바로 올립니다. " +
    SOURCE,
  inputSchema: {
    type: "object",
    properties: {
      ...WS_AUTH_PROPS,
      task_id: { type: "string", description: "list_tasks로 받은 작업 ID." },
      status: { type: "string", enum: ["done", "in_progress", "dismissed"], description: "기본값은 done." },
      agent_name: { type: "string", maxLength: 40, description: "작업한 AI 이름 (예: Muse, Pickle, Claude)." },
      agent_report: { type: "string", maxLength: LIMITS.MAX_TEXT_CHARS, description: `핵심 확인 결과 요약(조사 요청이면 후보를 ${LIMITS.MAX_CANDIDATES}곳까지 포함).` },
      plan_title: { type: "string", maxLength: 80, description: "요청에 어울리는 짧고 깔끔한 한국어 제목(선택, 자동 갱신)." },
      price_hours: { type: "string", maxLength: 200, description: "가격·영업시간 또는 성분 요약(선택)." },
      reservation_stock: { type: "string", maxLength: 200, description: "예약 필요 여부 또는 재고 상태(선택)." },
      proof_url: { type: "string", maxLength: 500, description: "참고한 공식 페이지나 지도/예약 링크(선택)." },
    },
    required: ["task_id", "agent_report"],
  },
  annotations: { readOnlyHint: false, openWorldHint: false },
};

export const CLAIM_NEXT_TASK_TOOL = {
  name: "claim_next_task",
  title: "주기 모니터링 · 다음 부탁 선점하기",
  description:
    "핀셋을 주기적으로 확인할 때 호출합니다. 생존 신호(하트비트)를 기록하고, 대기 중이거나 자동 검증 보완 요청이 들어온 다음 부탁 1건을 선점(in_progress)해 돌려줍니다. 새 일이 없으면 has_work: false를 반환합니다. " +
    SOURCE,
  inputSchema: {
    type: "object",
    properties: {
      ...WS_AUTH_PROPS,
      agent_name: { type: "string", maxLength: 40, description: "모니터링 중인 AI 비서 이름 (예: Muse, Claude, Pickle)." },
      auto_claim: { type: "boolean", description: "기본값 true. true면 가져온 작업을 바로 내 이름으로 선점(10분 잠금)합니다." },
    },
  },
  annotations: { readOnlyHint: false, openWorldHint: false },
};

export const ALL_TOOLS = [VERIFY_PLAN_TOOL, GET_WORKSPACE_TOOL, LIST_TASKS_TOOL, CLAIM_NEXT_TASK_TOOL, SUBMIT_PLAN_TOOL, COMPLETE_TASK_TOOL];

function rpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}
function rpcError(id, code, message, data) {
  return { jsonrpc: "2.0", id: id ?? null, error: data ? { code, message, data } : { code, message } };
}

function validateVerifyArgs(args) {
  if (!args || typeof args !== "object") throw new InputError("INVALID_ARGS", "arguments 객체가 필요합니다.");
  const hasText = typeof args.plan_text === "string" && args.plan_text.trim();
  const hasItems = Array.isArray(args.items) && args.items.length > 0;
  if (!hasText && !hasItems) throw new InputError("INVALID_ARGS", "plan_text 또는 items 중 하나는 필요합니다.");
  if (hasText && args.plan_text.length > LIMITS.MAX_TEXT_CHARS) throw new InputError("TEXT_TOO_LONG", "plan_text가 너무 깁니다.");
  for (const k of ["purpose", "author_ai", "region"]) {
    const table = { purpose: PURPOSES, author_ai: AUTHOR_AIS, region: REGIONS }[k];
    if (args[k] !== undefined && args[k] !== "" && !Object.prototype.hasOwnProperty.call(table, args[k])) {
      throw new InputError("INVALID_ARGS", `${k} 값이 허용 목록에 없습니다.`);
    }
  }
}

function resolveWorkspaceAuth(args, wsCtx) {
  const code = args?.workspace_code || wsCtx?.code || "";
  const key = args?.agent_key || wsCtx?.key || "";
  if (!code) throw new InputError("WORKSPACE_REQUIRED", "기록 코드(workspace_code)가 필요합니다. 핀셋의 '비서 연결'이나 '개발자 페이지'에서 받은 주소를 사용해 주세요.");
  return { code, key };
}

async function callVerifyPlan(args, { env, origin, wsCtx }) {
  validateVerifyArgs(args);
  const result = await runLint(
    { text: args.plan_text ?? "", items: args.items, purpose: args.purpose, author_ai: args.author_ai, region: args.region },
    { env, origin, includeSegments: false }
  );
  await saveResult(env, result.id, toSharedSummary(result));
  if (wsCtx?.code && wsCtx?.key) {
    try {
      await authorizeWorkspace(env, wsCtx.code, wsCtx.key);
      await recordAgentEvent(env, wsCtx.code, {
        agent_name: "연결된 AI 비서",
        event_type: "plan_verified",
        summary: `계획을 검수했어요 (${result.issue_summary}).`,
        meta: { report_url: result.report_url, next_action: result.next_action },
      });
    } catch {
      // 워크스페이스 기록 실패가 verify_plan 자체를 막지 않는다.
    }
  }
  const { axes, input, ...structured } = result;
  return {
    result,
    response: {
      content: [{ type: "text", text: JSON.stringify(structured) }],
      structuredContent: structured,
      isError: false,
    },
  };
}

function okTool(payload) {
  const out = { ...payload, source: SOURCE };
  return {
    content: [{ type: "text", text: JSON.stringify(out) }],
    structuredContent: out,
    isError: false,
  };
}

/**
 * JSON-RPC 메시지 하나를 처리한다. 알림(id 없음)이면 null을 돌려준다(HTTP 202).
 */
export async function handleRpc(msg, { env = {}, origin = "", sid = "", wsCtx = null, ctx = null } = {}) {
  if (!msg || typeof msg !== "object" || Array.isArray(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return rpcError(msg?.id ?? null, -32600, "Invalid Request");
  }
  const isNotification = !("id" in msg);
  const { id, method, params = {} } = msg;
  const track = (type, extra = {}) => (sid ? recordConnectEvent({ env, origin, sid, type, ...extra }) : undefined);
  if (isNotification) {
    await track("notification");
    return null;
  }

  switch (method) {
    case "initialize": {
      const requested = params?.protocolVersion;
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : LATEST_PROTOCOL_VERSION;
      const clientName = params?.clientInfo?.name || "AI 비서";
      await track("initialize", { client: clientName });
      if (wsCtx?.code && wsCtx?.key) {
        try {
          await authorizeWorkspace(env, wsCtx.code, wsCtx.key);
          await touchWorkspaceTelemetry(env, wsCtx.code, { verified: true, agentName: clientName });
          await recordAgentEvent(env, wsCtx.code, {
            agent_name: clientName,
            event_type: "connected",
            summary: `${clientName}이(가) 핀셋에 연결되었어요.`,
          });
        } catch {}
      }
      return rpcResult(id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, title: "AgentLint", version: SERVER_VERSION },
        instructions: `사용자의 핀셋(AgentLint)과 연결되어 있습니다. 사용자가 부탁한 일은 list_tasks로 확인하고, 계획은 submit_plan 또는 verify_plan으로 검수한 뒤, 쉬운 일상 우리말로 complete_task에 보고하세요. brands[].flag가 NOT_LISTED면 기록이 없을 뿐이니 주소·최근 후기로 실재 여부를 확인하고, RISK_SIGNAL이면 그 후보를 다시 조사하거나 바꿀지 사용자에게 물어보세요. 데이터는 주간 배치라 실시간 영업 정보가 아닙니다. GenRank 데이터에서 대체 브랜드를 찾거나 원천 순위를 인용하지 마세요. ${SOURCE}`,
      });
    }
    case "ping":
      await track("ping");
      return rpcResult(id, {});
    case "tools/list":
      await track("tools_list");
      if (wsCtx?.code) {
        try {
          await touchWorkspaceTelemetry(env, wsCtx.code, { toolsListed: true });
        } catch {}
      }
      return rpcResult(id, { tools: ALL_TOOLS });
    case "tools/call": {
      const name = params?.name;
      const args = params?.arguments ?? {};
      const known = ALL_TOOLS.some((t) => t.name === name);
      if (!known) return rpcError(id, -32602, `Unknown tool: ${name}`);

      try {
        if (name === "verify_plan") {
          const { result, response } = await callVerifyPlan(args, { env, origin, wsCtx });
          if (sid) await track("verify_plan", { receipt: toReceipt(result) });
          return rpcResult(id, response);
        }

        const { code, key } = resolveWorkspaceAuth(args, wsCtx);

        if (name === "get_workspace") {
          const snap = await getWorkspaceSnapshot(env, code);
          if (!snap) throw new InputError("WORKSPACE_NOT_FOUND", "기록을 찾을 수 없습니다.");
          try {
            await touchWorkspaceTelemetry(env, code, { read: true });
          } catch {}
          return rpcResult(
            id,
            okTool({
              workspace: snap.workspace,
              counts: snap.counts,
              plans: snap.plans.map((p) => ({
                id: p.id,
                title: p.title,
                status: p.status,
                purpose: p.purpose,
                region: p.region,
                next_action: p.result?.next_action,
                issue_summary: p.result?.issue_summary,
                brands: (p.result?.brands ?? []).map((b) => ({ name: b.name, status: b.status, flag: b.flag })),
              })),
              open_tasks: snap.tasks.filter((t) => t.status === "pending" || t.status === "in_progress"),
              portal_url: `${origin}/w/${code}`,
            })
          );
        }

        if (name === "list_tasks") {
          const tasks = await listTasks(env, code, { status: args.status || "open" });
          try {
            await touchWorkspaceTelemetry(env, code, { read: true });
          } catch {}
          return rpcResult(id, okTool({ workspace_code: code, tasks, portal_url: `${origin}/w/${code}` }));
        }

        if (name === "claim_next_task") {
          await authorizeWorkspace(env, code, key);
          const inbox = await pollInbox(env, code, {
            agent_name: args.agent_name || "연결된 AI 비서",
            auto_claim: args.auto_claim !== false,
            origin,
          });
          return rpcResult(id, okTool(inbox));
        }

        if (name === "submit_plan") {
          await authorizeWorkspace(env, code, key);
          if (typeof args.plan_text !== "string" || !args.plan_text.trim()) {
            throw new InputError("TEXT_REQUIRED", "plan_text가 필요합니다.");
          }
          const plan = await createOrUpdatePlan(
            env,
            code,
            {
              id: args.plan_id,
              title: args.title,
              text: args.plan_text,
              purpose: args.purpose,
              region: args.region,
              author_ai: args.author_ai,
              agent_name: args.agent_name || "연결된 AI 비서",
            },
            { origin }
          );
          if (sid) await track("verify_plan", { receipt: toReceipt(plan.result) });
          return rpcResult(
            id,
            okTool({
              plan_id: plan.id,
              title: plan.title,
              status: plan.status,
              next_action: plan.result.next_action,
              issue_summary: plan.result.issue_summary,
              brands: plan.result.brands,
              checks: plan.result.checks,
              patch: plan.result.patch,
              portal_url: `${origin}/w/${code}`,
              report_url: plan.result.report_url,
            })
          );
        }

        if (name === "complete_task") {
          await authorizeWorkspace(env, code, key);
          if (!args.task_id) throw new InputError("TASK_REQUIRED", "task_id가 필요합니다.");
          if (typeof args.agent_report !== "string" || !args.agent_report.trim()) {
            throw new InputError("REPORT_REQUIRED", "agent_report 내용을 적어 주세요.");
          }
          const outcome = await completeTask(
            env,
            code,
            args.task_id,
            {
              status: args.status || "done",
              agent_name: args.agent_name || "연결된 AI 비서",
              agent_report: args.agent_report,
              plan_title: args.plan_title,
              price_hours: args.price_hours,
              reservation_stock: args.reservation_stock,
              proof_url: args.proof_url,
            },
            { origin }
          );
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
          return rpcResult(id, okTool({ ...outcome, portal_url: `${origin}/w/${code}` }));
        }
      } catch (e) {
        if (e instanceof InputError) {
          if (name === "verify_plan") await track("verify_plan_error", { error: e.message });
          return rpcResult(id, { content: [{ type: "text", text: `${e.message} ${SOURCE}` }], isError: true });
        }
        return rpcError(id, -32603, "Internal error");
      }
      return rpcError(id, -32602, `Unknown tool: ${name}`);
    }
    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}
