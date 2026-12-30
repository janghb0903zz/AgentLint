// Remote MCP — Stateless Streamable HTTP, JSON 응답 모드, 단일 POST /mcp.
// MCP 세션·SSE·Durable Objects 없음. 지원 메서드: initialize, ping, tools/list, tools/call(verify_plan).
// 선택: URL에 ?sid= 가 있으면 연동 시트의 연결 확인용으로 호출 사건만 짧게 기록한다(./connect.js).
import { recordConnectEvent, toReceipt } from "./connect.js";
import { AUTHOR_AIS, LIMITS, PURPOSES, REGIONS, SERVER_NAME, SERVER_VERSION, SOURCE } from "./constants.js";
import { InputError } from "./guard.js";
import { runLint, toSharedSummary } from "./lint.js";
import { saveResult } from "./store.js";

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
export const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

const STATUS_ENUM = ["PASS", "WARN", "UNVERIFIED"];
const AXIS_ENUM = ["OBSERVATION_SCOPE", "INTENT_EVIDENCE", "WEEKLY_TREND", "LOCAL_MATCH"];

export const VERIFY_PLAN_TOOL = {
  name: "verify_plan",
  title: "AgentLint 계획 검수",
  description:
    "개인 AI 에이전트가 짠 구매·방문·일정 계획을 실행 직전에 검수합니다. 계획 속 브랜드마다 관측 범위·목적 근거·주간 추세·지역 데이터 매칭을 PASS/WARN/UNVERIFIED로 판정하고, 재질문 조건만 담은 교정 패치를 돌려줍니다. 원천 순위·점수는 반환하지 않으며 대체 브랜드도 제안하지 않습니다. " +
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
      data_mode: { type: "string", enum: ["sample", "live"] },
      data_notice: { type: "string" },
      data_week: { type: "string" },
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
    required: ["schema_version", "source", "data_mode", "data_week", "next_action", "issue_count", "checks", "patch"],
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
};

function rpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}
function rpcError(id, code, message, data) {
  return { jsonrpc: "2.0", id: id ?? null, error: data ? { code, message, data } : { code, message } };
}

function validateArgs(args) {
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

async function callVerifyPlan(args, { env, origin }) {
  validateArgs(args);
  const result = await runLint(
    { text: args.plan_text ?? "", items: args.items, purpose: args.purpose, author_ai: args.author_ai, region: args.region },
    { env, origin, includeSegments: false }
  );
  await saveResult(env, result.id, toSharedSummary(result));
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

/**
 * JSON-RPC 메시지 하나를 처리한다. 알림(id 없음)이면 null을 돌려준다(HTTP 202).
 * sid가 유효하면 연결 확인용 사건(연결 신호, verify_plan 영수증)을 기록한다. 응답 내용은 sid와 무관하게 같다.
 */
export async function handleRpc(msg, { env = {}, origin = "", sid = "" } = {}) {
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
      await track("initialize", { client: params?.clientInfo?.name });
      return rpcResult(id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, title: "AgentLint", version: SERVER_VERSION },
        instructions: `구매·방문·일정 계획을 실행하기 전에 verify_plan을 호출하세요. 확인 필요 항목은 한 번만 수정하고, 남으면 사용자에게 확인을 요청하세요. 대체 브랜드를 GenRank 데이터에서 찾지 마세요. ${SOURCE}`,
      });
    }
    case "ping":
      await track("ping");
      return rpcResult(id, {});
    case "tools/list":
      await track("tools_list");
      return rpcResult(id, { tools: [VERIFY_PLAN_TOOL] });
    case "tools/call": {
      if (params?.name !== VERIFY_PLAN_TOOL.name) return rpcError(id, -32602, `Unknown tool: ${params?.name}`);
      try {
        const { result, response } = await callVerifyPlan(params.arguments, { env, origin });
        if (sid) await track("verify_plan", { receipt: toReceipt(result) });
        return rpcResult(id, response);
      } catch (e) {
        if (e instanceof InputError) {
          await track("verify_plan_error", { error: e.message });
          return rpcResult(id, { content: [{ type: "text", text: `${e.message} ${SOURCE}` }], isError: true });
        }
        return rpcError(id, -32603, "Internal error");
      }
    }
    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}
