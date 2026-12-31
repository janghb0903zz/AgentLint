// 50대 어른도 한눈에 이해하는 쉬운 우리말 변환 도우미 (카테고리 도메인별 분기 지원).
// place(매장·식당·카페) / product(영양제·상품·선물) / service(서비스)에 맞춰 어색한 표현을 제거한다.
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
    sub: "실행 전에 최신 가격·영업 정보만 가볍게 확인해 보세요.",
    tone: "pass",
  },
  REVISE: {
    headline: "가기 전에 몇 군데만 다시 확인해 보세요",
    sub: "각 항목의 '단건 부탁 복사'나 'AI 비서에게 부탁'으로 바로 확인을 맡길 수 있어요.",
    tone: "warn",
  },
  ASK_USER: {
    headline: "기록이 적은 곳이 있어 직접 확인이 필요해요",
    sub: "기록에 없다고 나쁜 곳은 아니니, 최근 후기나 공식 안내를 한 번 더 살펴보세요.",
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

export const PLAIN_TREND = Object.freeze({
  UP: { label: "지난주보다 더 자주 추천되고 있어요", short: "관심 올라가는 중", tone: "pass" },
  FLAT: { label: "지난주와 비슷하게 꾸준히 추천돼요", short: "꾸준히 추천됨", tone: "pass" },
  DOWN: { label: "지난주보다 추천이 조금 줄었어요", short: "추천 조금 줄어듦", tone: "warn" },
  NONE: { label: "지난주와 비교할 기록이 아직 없어요", short: "기록 준비 중", tone: "unv" },
});

export function plainCheckText(check, { purpose = "", region = "", domain = "place" } = {}) {
  const pLabel = PURPOSES[purpose] || "고르신";
  const rLabel = REGIONS[region] || "고르신 동네";
  const isProduct = domain === "product";
  const isService = domain === "service";

  switch (check.reason_code) {
    case "BROAD_OBSERVATION":
      return isProduct ? "여러 AI에서 골고루 추천하고 있는 제품·브랜드예요." : "여러 AI에서 골고루 추천하고 있는 곳이에요.";
    case "NARROW_OBSERVATION":
      return "일부 AI에서만 주로 추천하고 있어요. 실제 후기와 공식 안내도 함께 살펴보는 게 좋아요.";
    case "NARROW_INCLUDES_AUTHOR":
      return "이 계획을 짜 준 AI 쪽에서만 유독 자주 추천해요. 다른 실제 후기나 공식 정보로 꼭 교차 확인해 보세요.";
    case "INTENT_OBSERVED":
      return `'${pLabel}' 목적에 잘 맞는 추천으로 확인됐어요.`;
    case "OTHER_CONTEXT_ONLY":
      return `좋은 선택일 수 있지만 '${pLabel}' 목적보다는 다른 용도로 주로 추천돼요.`;
    case "PURPOSE_UNSPECIFIED":
      return "목적(데이트·선물·회식 등)을 고르시면 용도에 맞는지까지 함께 확인해 드려요.";
    case "NO_INTENT_QUESTIONS":
      return `이 분야에는 '${pLabel}' 목적에 대한 추천 기록이 아직 따로 없어요.`;
    case "NOT_OBSERVED_IN_INTENT":
      return "목적별 추천 기록에서 아직 확인되지 않았어요.";
    case "WEEKLY_RISE":
      return "지난주보다 AI 추천이 더 자주 나오고 있어요.";
    case "WEEKLY_STABLE":
      return "지난주와 비슷하게 꾸준히 추천되고 있어요.";
    case "WEEKLY_DECLINE":
      if (isProduct) return "지난주보다 추천이 조금 줄었어요. 최근 가격·성분 변경이나 품절, 실제 구매 후기를 확인해 보세요.";
      if (isService) return "지난주보다 추천이 조금 줄었어요. 최근 요금이나 이용 조건, 실제 이용 후기를 확인해 보세요.";
      return "지난주보다 추천이 조금 줄었어요. 최근 영업 상태나 가격·구성이 바뀌었는지 확인해 보세요.";
    case "NO_PREV_WEEK":
      return "지난주 기록이 아직 없어 최근 변화를 비교하기 어려워요.";
    case "LOCAL_STORE_MATCHED":
      return `${rLabel}에 실제 매장이 있는 것으로 확인됐어요.`;
    case "NATIONAL_ONLY":
      return `전국에 알려진 브랜드이긴 하지만 ${rLabel} 매장은 따로 확인이 필요해요.`;
    case "OUT_OF_REGION":
      return `${rLabel} 매장 목록에서는 확인되지 않았어요.`;
    case "NOT_IN_DATA":
      if (isProduct) return "AI 추천 기록에 아직 등록되지 않은 제품·브랜드예요. 공식 판매처와 최근 구매 후기를 직접 확인해 보세요.";
      if (isService) return "AI 추천 기록에 아직 등록되지 않은 서비스예요. 공식 안내와 최근 이용 후기를 직접 확인해 보세요.";
      return "AI 추천 기록에 아직 등록되지 않은 곳이에요. 동네 숨은 가게일 수 있으니 지도와 최근 후기로 직접 확인해 보세요.";
    case "FIELD_UNAVAILABLE":
    default:
      return "아직 이 항목의 기록이 부족해 직접 확인이 필요해요.";
  }
}

export function plainTaskSuggestion(brand, checks, { purpose = "", region = "", tone = "concise" } = {}) {
  const rLabel = REGIONS[region] || "방문할 동네";
  const pLabel = PURPOSES[purpose] || "내 목적";
  const domain = brand.domain || "place";
  const isProduct = domain === "product";
  const mine = (checks ?? []).filter((c) => c.brand === brand.name || c.brand_key === brand.key);
  const warns = mine.filter((c) => c.status === "WARN");
  const suffix =
    tone === "easy"
      ? " 누구나 편하게 읽을 수 있게 쉬운 말로 정리하고 출처 링크를 함께 적어 줘."
      : " 가격·영업시간(또는 성분·재고)·예약 필요 여부·출처 링크·확인 시각을 핵심만 간단히 정리해 줘.";

  if (isProduct) {
    if (warns.some((c) => c.reason_code === "OTHER_CONTEXT_ONLY")) {
      return {
        kind: "check",
        title: `${brand.name} '${pLabel}' 용도·성분 확인`,
        instruction: `"${brand.name}"이(가) '${pLabel}' 용도로 적합한지 성분·가격·최근 구매 후기와 공식 판매처를 확인해 줘.${suffix}`,
      };
    }
    return {
      kind: "check",
      title: `${brand.name} 가격·성분·구매 후기 확인`,
      instruction: `"${brand.name}"의 최근 가격, 성분·구성, 품절 여부, 실제 구매 후기와 공식 판매처를 확인해 줘.${suffix}`,
    };
  }

  if (warns.some((c) => c.reason_code === "WEEKLY_DECLINE")) {
    return {
      kind: "verify_open",
      title: `${brand.name} 최근 영업·후기 확인`,
      instruction: `"${brand.name}"의 최근 정상 영업 여부, 가격·구성 변동, 최근 방문 후기에 아쉬운 점이 없는지 확인해 줘.${suffix}`,
    };
  }
  if (warns.some((c) => c.reason_code === "NATIONAL_ONLY")) {
    return {
      kind: "verify_open",
      title: `${brand.name} ${rLabel} 매장 위치·영업시간 확인`,
      instruction: `"${brand.name}" 매장이 ${rLabel}에 실제로 있는지 주소, 영업시간, 예약 필요 여부를 확인해 줘.${suffix}`,
    };
  }
  if (warns.some((c) => c.reason_code === "OTHER_CONTEXT_ONLY")) {
    return {
      kind: "check",
      title: `${brand.name} '${pLabel}' 목적 적합 여부 확인`,
      instruction: `"${brand.name}"이(가) '${pLabel}' 용도로 가기에 분위기나 구성이 잘 맞는지 최근 후기로 확인해 줘.${suffix}`,
    };
  }
  return {
    kind: "verify_open",
    title: `${brand.name} 영업시간·예약·후기 확인`,
    instruction: `"${brand.name}"의 위치, 영업시간, 가격대, 예약 필요 여부와 최근 후기를 확인해 줘.${suffix}`,
  };
}

export function plainBrandSummary(signal, { week = "", dataMode = "seed", domain = "place", intentOverride = null } = {}) {
  const trendKey = signal?.trend && PLAIN_TREND[signal.trend] ? signal.trend : "NONE";
  const trendInfo = PLAIN_TREND[trendKey];
  const isProduct = domain === "product";
  const scopeText =
    signal?.scope === "BROAD"
      ? isProduct
        ? "여러 AI에서 골고루 추천하고 있는 제품·브랜드예요."
        : "여러 AI에서 골고루 추천하고 있는 곳이에요."
      : signal?.scope === "NARROW"
        ? "일부 AI에서만 주로 추천하고 있어 실제 후기도 함께 살펴보는 게 좋아요."
        : dataMode === "live"
          ? "AI별 추천 분포 기록이 아직 충분하지 않아요."
          : "실시간 연결 시 여러 AI 추천 분포까지 바로 확인할 수 있어요.";

  const rawIntents = intentOverride !== null ? intentOverride : signal?.intents?.length ? signal.intents : signal?.intentGroups ?? [];
  const intentLabels = rawIntents.map((k) => PURPOSES[k]).filter(Boolean);

  const localText = isProduct
    ? "온라인 공식 판매처와 오프라인 취급 여부를 구매 전에 함께 확인해 보세요."
    : Array.isArray(signal?.localStores) && signal.localStores.length > 0
      ? `확인된 지역: ${signal.localStores.map((r) => REGIONS[r] || r).join(", ")}`
      : signal?.national
        ? "전국 단위로 알려진 브랜드예요. 방문할 동네 매장은 지도나 전화로 확인해 주세요."
        : "동네 매장 영업시간과 위치는 방문 전에 지도에서 확인해 주세요.";

  return {
    scope_text: scopeText,
    trend_key: trendKey,
    trend_label: trendInfo.label,
    trend_short: trendInfo.short,
    trend_tone: trendInfo.tone,
    intent_labels: intentLabels,
    local_text: localText,
    week,
    source: SOURCE,
  };
}
