// 교정 패치: 재질문 프롬프트 + 에이전트 지시.
// 대체 브랜드를 절대 제안하지 않는다. 재질문 조건과 검증 절차만 지시한다.
import { NEXT_ACTION, PURPOSES, REGIONS, SOURCE } from "./constants.js";

const ASK = {
  NARROW_OBSERVATION: (n) => `"${n}": 추천 근거가 일부 AI 응답에만 편중되어 관측됐어. 공식 정보나 최근 후기 같은 다른 근거로 교차 확인하고, 근거 출처를 함께 적어 줘.`,
  NARROW_INCLUDES_AUTHOR: (n) =>
    `"${n}": 추천 근거가 일부 AI 응답에만 편중되어 관측됐고, 너도 그 편중 집단에 속할 수 있어. 너의 학습 노출에 기대지 말고 독립된 근거(공식 정보, 최근 후기)로 다시 확인해 줘.`,
  OTHER_CONTEXT_ONLY: (n, ctx) => `"${n}": 이 추천은 '${PURPOSES[ctx.purpose] ?? "지정한"}' 목적이 아닌 다른 목적에서 주로 언급돼. 내 목적에 맞는 이유를 구체적으로 설명하거나, 맞지 않으면 그렇다고 알려 줘.`,
  WEEKLY_DECLINE: (n) => `"${n}": 최근 주간 관측이 줄었어. 최근 영업 상태, 가격·메뉴·제품 변경, 품절이나 이슈가 있는지 확인해 줘.`,
  NATIONAL_ONLY: (n, ctx) => `"${n}": ${REGIONS[ctx.region] ?? "선택한 지역"} 매장 단위로는 확인되지 않았어. 해당 지역에 실제 매장이 있는지 주소와 영업시간을 확인해 줘.`,
};

function unverifiedLine(names) {
  return `${names.map((n) => `"${n}"`).join(", ")}: 데이터로 확인되지 않은 항목이 있어. 근거를 명시하고, 확인할 수 없는 내용은 '확인 불가'라고 표시해 줘.`;
}

export function decideNextAction(issueCount) {
  if (issueCount.warn > 0) return NEXT_ACTION.REVISE;
  if (issueCount.unverified > 0) return NEXT_ACTION.ASK_USER;
  return NEXT_ACTION.PROCEED;
}

export function buildPatch({ brands, checks, ctx, week }) {
  const lines = [];
  const unverifiedNames = new Set();
  for (const b of brands) {
    const mine = checks.filter((c) => c.brand_key === b.key);
    for (const c of mine) {
      if (c.status === "WARN" && ASK[c.reason_code]) lines.push(`- ${ASK[c.reason_code](b.name, ctx)}`);
      if (c.status === "UNVERIFIED") unverifiedNames.add(b.name);
    }
  }
  if (unverifiedNames.size) lines.push(`- ${unverifiedLine([...unverifiedNames])}`);
  if (!lines.length) lines.push("- 각 항목의 최신 영업 상태와 예약 가능 여부만 마지막으로 확인해 줘.");

  const meta = [ctx.purpose ? `목적: ${PURPOSES[ctx.purpose]}` : "", ctx.region ? `지역: ${REGIONS[ctx.region]}` : ""].filter(Boolean).join(" · ");
  const reask_prompt = [
    "방금 짜 준 계획을 실행하기 전에 다시 검토해 줘." + (meta ? ` (${meta})` : ""),
    "",
    "[확인 요청]",
    ...lines,
    "",
    "[규칙]",
    "- 문제가 없던 후보도 빼지 말고, 전체 후보를 번호 목록으로 다시 적어 줘.",
    "- 계획에 없던 브랜드나 매장을 새로 끼워 넣지 마. 바꿔야 한다면 내가 고를 수 있게 선택 기준만 알려 줘.",
    "- 확인할 수 없는 정보는 추측하지 말고 '확인 불가'로 표시해 줘.",
    "- 수정한 부분은 무엇을 왜 바꿨는지 표시해 줘.",
    "",
    `(핀셋 확인 · GenRank ${week} 측정 기준 · ${SOURCE})`,
  ].join("\n");

  const agent_instruction = [
    "확인 필요 항목은 재질문 조건에 따라 한 번만 수정하세요.",
    "수정 후에도 확인 필요 또는 판정 불가 항목이 남으면 사용자에게 확인을 요청하세요.",
    "GenRank 데이터에서 대체 브랜드를 찾거나 순위를 인용하지 마세요.",
    `결과를 사용자에게 전달할 때 '${SOURCE}'를 함께 표기하세요.`,
  ].join(" ");

  return { reask_prompt, agent_instruction };
}
