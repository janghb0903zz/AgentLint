// 50대 어른도 한눈에 이해하는 쉬운 우리말 변환 도우미.
// 기술·업무 용어(OBSERVATION_SCOPE, REVISE, MCP, JSON 등) 대신 일상 표현만 쓴다.
// 원천 순위·점수 숫자는 절대 넣지 않는다.
import { PURPOSES, REGIONS, SOURCE } from "./constants.js";

export const PLAIN_STATUS = Object.freeze({
  PASS: { label: "안심", short: "괜찮아요", tone: "pass" },
  WARN: { label: "한 번 더 확인", short: "확인 필요", tone: "warn" },
  UNVERIFIED: { label: "직접 확인", short: "기록 없음", tone: "unv" },
});

export const PLAIN_NEXT_ACTION = Object.freeze({
  PROCEED: {
    headline: "이대로 진행해도 괜찮아 보여요",
    sub: "출발 전에 영업시간과 예약 가능 여부만 가볍게 확인하세요.",
    tone: "pass",
  },
  REVISE: {
    headline: "가기 전에 몇 군데만 다시 확인해 보세요",
    sub: "내 AI 비서에게 아래 확인 부탁을 보내면 대신 알아보고 정리해 줍니다.",
    tone: "warn",
  },
  ASK_USER: {
    headline: "기록이 적은 곳이 있어 직접 확인이 필요해요",
    sub: "기록에 없다고 나쁜 곳은 아니니, 최근 후기나 전화로 한 번 더 확인해 보세요.",
    tone: "unv",
  },
});

export const PLAIN_AXIS_TITLE = Object.freeze({
  OBSERVATION_SCOPE: "여러 AI가 같이 추천하나요?",
  INTENT_EVIDENCE: "내 목적에 잘 맞나요?",
  WEEKLY_TREND: "요즘도 꾸준히 추천되나요?",
  LOCAL_MATCH: "가려는 동네에 실제 매장이 있나요?",
});

export const PLAIN_PLAN_STATUS = Object.freeze({
  draft: { label: "초안", tone: "unv" },
  needs_review: { label: "확인 필요", tone: "warn" },
  agent_working: { label: "AI가 알아보는 중", tone: "info" },
  approved: { label: "준비 완료", tone: "pass" },
});

export const PLAIN_TASK_STATUS = Object.freeze({
  pending: { label: "부탁 대기 중", tone: "warn" },
  in_progress: { label: "AI가 확인 중", tone: "info" },
  done: { label: "확인 끝남", tone: "pass" },
  dismissed: { label: "건너뜀", tone: "unv" },
});

export const PLAIN_TASK_KIND = Object.freeze({
  check: "자세히 확인하기",
  verify_open: "영업·예약 확인",
  revise: "계획 다시 짜기",
  compare: "비교해 보기",
  custom: "직접 부탁하기",
});

export const PLAIN_TREND = Object.freeze({
  UP: { label: "요즘 더 자주 추천돼요", short: "관심 올라가는 중", tone: "pass" },
  FLAT: { label: "지난주와 비슷하게 꾸준해요", short: "꾸준히 추천됨", tone: "pass" },
  DOWN: { label: "지난주보다 추천이 조금 줄었어요", short: "추천 조금 줄어듦", tone: "warn" },
});

export function plainCheckText(check, { purpose = "", region = "" } = {}) {
  const pLabel = PURPOSES[purpose] || "고르신";
  const rLabel = REGIONS[region] || "고르신 동네";
  switch (check.reason_code) {
    case "BROAD_OBSERVATION":
      return "여러 AI에서 골고루 추천하고 있는 곳이에요.";
    case "NARROW_OBSERVATION":
      return "일부 AI에서만 주로 추천하고 있어요. 다른 후기도 함께 찾아보는 게 좋아요.";
    case "NARROW_INCLUDES_AUTHOR":
      return "이 계획을 짜 준 AI 쪽에서만 유독 자주 추천해요. 다른 후기나 공식 정보로 꼭 교차 확인해 보세요.";
    case "INTENT_OBSERVED":
      return `'${pLabel}' 목적에 잘 맞는 곳으로 추천 기록이 확인됐어요.`;
    case "OTHER_CONTEXT_ONLY":
      return `좋은 곳일 수 있지만 '${pLabel}' 목적보다는 다른 용도로 주로 추천돼요.`;
    case "PURPOSE_UNSPECIFIED":
      return "어떤 목적(데이트·회식·선물 등)인지 고르시면 목적에 맞는지까지 봐 드려요.";
    case "NO_INTENT_QUESTIONS":
      return `이 분야에는 '${pLabel}' 목적에 대한 추천 기록이 아직 따로 없어요.`;
    case "NOT_OBSERVED_IN_INTENT":
      return "목적별 추천 기록에서 아직 확인되지 않았어요.";
    case "WEEKLY_RISE":
      return "지난주보다 AI 추천이 더 자주 나오고 있어요.";
    case "WEEKLY_STABLE":
      return "지난주와 비슷하게 꾸준히 추천되고 있어요.";
    case "WEEKLY_DECLINE":
      return "지난주보다 추천이 조금 줄었어요. 최근 영업 상태나 메뉴·가격이 바뀌었는지 확인해 보세요.";
    case "NO_PREV_WEEK":
      return "지난주 기록이 아직 없어 최근 변화를 비교하기 어려워요.";
    case "LOCAL_STORE_MATCHED":
      return `${rLabel}에 실제 매장이 있는 것으로 확인됐어요.`;
    case "NATIONAL_ONLY":
      return `전국에 알려진 브랜드이긴 하지만 ${rLabel} 매장은 따로 확인이 필요해요.`;
    case "OUT_OF_REGION":
      return `${rLabel} 매장 목록에서는 확인되지 않았어요.`;
    case "NOT_IN_DATA":
      return "AI 추천 데이터에는 아직 없는 이름이에요. 동네 숨은 맛집·가게일 수 있으니 직접 확인해 보세요.";
    case "FIELD_UNAVAILABLE":
    default:
      return "아직 이 항목의 기록을 불러오지 못해 직접 확인이 필요해요.";
  }
}

export function plainTaskSuggestion(brand, checks, { purpose = "", region = "" } = {}) {
  const rLabel = REGIONS[region] || "해당 지역";
  const pLabel = PURPOSES[purpose] || "내 목적";
  const mine = (checks ?? []).filter((c) => c.brand === brand.name || c.brand_key === brand.key);
  const warns = mine.filter((c) => c.status === "WARN");
  if (warns.some((c) => c.reason_code === "WEEKLY_DECLINE")) {
    return {
      kind: "verify_open",
      title: `${brand.name} 최근 영업·후기 확인`,
      instruction: `"${brand.name}"의 최근 영업 여부, 가격이나 메뉴 변동, 최근 손님 후기에 아쉬운 점이 없는지 확인해서 알기 쉽게 알려줘.`,
    };
  }
  if (warns.some((c) => c.reason_code === "NATIONAL_ONLY")) {
    return {
      kind: "verify_open",
      title: `${brand.name} ${rLabel} 매장 위치·영업시간 확인`,
      instruction: `"${brand.name}" 매장이 ${rLabel}에 실제로 있는지 주소와 오늘 영업시간, 예약 필요 여부를 확인해 줘.`,
    };
  }
  if (warns.some((c) => c.reason_code === "OTHER_CONTEXT_ONLY")) {
    return {
      kind: "check",
      title: `${brand.name} '${pLabel}' 목적에 맞는지 확인`,
      instruction: `"${brand.name}"이(가) '${pLabel}' 용도로 가기에 분위기나 구성이 진짜 잘 맞는지 최근 후기로 확인해 줘. 안 맞으면 어떤 점을 보고 다른 곳을 고르면 좋을지 기준만 알려 줘.`,
    };
  }
  if (warns.length > 0) {
    return {
      kind: "check",
      title: `${brand.name} 실제 후기·공식 정보 교차 확인`,
      instruction: `"${brand.name}"을(를) 공식 안내와 최근 실제 방문·구매 후기로 교차 확인해서 장단점을 쉽게 정리해 줘.`,
    };
  }
  return {
    kind: "verify_open",
    title: `${brand.name} 실제 영업·정보 직접 확인`,
    instruction: `"${brand.name}"은(는) AI 추천 기록에 아직 없어서 직접 확인이 필요해. 실제로 운영하는 곳인지, 위치·가격·최근 후기를 찾아서 쉽게 알려 줘.`,
  };
}

export function plainBrandSummary(signal, { week = "", dataMode = "seed" } = {}) {
  const trendInfo = signal?.trend ? PLAIN_TREND[signal.trend] : null;
  const scopeText =
    signal?.scope === "BROAD"
      ? "여러 AI에서 골고루 추천하고 있어요."
      : signal?.scope === "NARROW"
        ? "일부 AI에서만 주로 추천하고 있어 다른 후기도 함께 보는 게 좋아요."
        : dataMode === "live"
          ? "AI별 추천 분포 기록이 아직 충분하지 않아요."
          : "실시간 연결 시 여러 AI 추천 분포까지 바로 확인할 수 있어요.";

  const intentLabels = (signal?.intents?.length ? signal.intents : signal?.intentGroups ?? [])
    .map((k) => PURPOSES[k])
    .filter(Boolean);

  const localText =
    Array.isArray(signal?.localStores) && signal.localStores.length > 0
      ? `확인된 지역: ${signal.localStores.map((r) => REGIONS[r] || r).join(", ")}`
      : signal?.national
        ? "전국 단위로 알려진 브랜드예요. 방문할 동네 매장은 따로 확인해 주세요."
        : "동네 매장 정보는 방문 전에 지도나 전화로 확인해 주세요.";

  return {
    scope_text: scopeText,
    trend_label: trendInfo?.label || "지난주와 비교할 기록이 아직 없어요",
    trend_short: trendInfo?.short || "기록 준비 중",
    trend_tone: trendInfo?.tone || "unv",
    intent_labels: intentLabels,
    local_text: localText,
    week,
    source: SOURCE,
  };
}
