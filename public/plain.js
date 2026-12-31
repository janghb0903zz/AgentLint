// 브라우저 화면용 쉬운 우리말 사전 (50대 어른도 바로 이해하는 일상 표현).
export const PURPOSES = {
  date: "데이트",
  family: "가족 나들이",
  gift: "선물",
  health: "건강·영양",
  team: "모임·회식",
  value: "가성비",
};

export const REGIONS = {
  seongsu: "서울 성수",
  gangnam: "서울 강남",
  hongdae: "서울 홍대",
  yeouido: "서울 여의도",
  jongno: "서울 종로",
  jamsil: "서울 잠실",
  pangyo: "성남 판교",
  seomyeon: "부산 서면",
  haeundae: "부산 해운대",
};

export const PLAIN_STATUS = {
  PASS: { label: "안심", short: "괜찮아요", tone: "pass" },
  WARN: { label: "한 번 더 확인", short: "확인 필요", tone: "warn" },
  UNVERIFIED: { label: "직접 확인", short: "기록 없음", tone: "unv" },
};

export const PLAIN_NEXT = {
  PROCEED: {
    headline: "이대로 진행해도 괜찮아 보여요",
    sub: "출발 전에 영업시간과 예약 여부만 가볍게 확인해 보세요.",
    tone: "pass",
  },
  REVISE: {
    headline: "가기 전에 몇 군데만 다시 확인해 보세요",
    sub: "아래 'AI 비서에게 부탁하기'를 누르면 내 AI가 대신 알아보고 정리해 줍니다.",
    tone: "warn",
  },
  ASK_USER: {
    headline: "기록이 적은 곳이 있어 직접 확인이 필요해요",
    sub: "기록에 없다고 나쁜 곳은 아니니, 최근 후기나 전화로 한 번 더 확인해 보세요.",
    tone: "unv",
  },
};

export const PLAIN_AXIS = {
  OBSERVATION_SCOPE: "여러 AI가 같이 추천하나요?",
  INTENT_EVIDENCE: "내 목적에 잘 맞나요?",
  WEEKLY_TREND: "요즘도 꾸준히 추천되나요?",
  LOCAL_MATCH: "가려는 동네에 실제 매장이 있나요?",
};

export const PLAIN_PLAN_STATUS = {
  draft: { label: "초안", tone: "unv" },
  needs_review: { label: "확인 필요", tone: "warn" },
  agent_working: { label: "AI가 알아보는 중", tone: "info" },
  approved: { label: "준비 완료", tone: "pass" },
};

export const PLAIN_TASK_STATUS = {
  pending: { label: "부탁 대기 중", tone: "warn" },
  in_progress: { label: "AI가 확인 중", tone: "info" },
  done: { label: "확인 끝남", tone: "pass" },
  dismissed: { label: "건너뜀", tone: "unv" },
};

export function plainCheckSentence(check, { purpose = "", region = "" } = {}) {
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
      return "AI 추천 기록에는 아직 없는 이름이에요. 동네 숨은 가게일 수 있으니 직접 확인해 보세요.";
    default:
      return "이 항목은 아직 기록이 부족해 직접 확인이 필요해요.";
  }
}

export function buildQuickTaskForBrand(brand, checks, { purpose = "", region = "" } = {}) {
  const rLabel = REGIONS[region] || "방문할 동네";
  const pLabel = PURPOSES[purpose] || "내 목적";
  const mine = (checks ?? []).filter((c) => c.brand_key === brand.key || c.brand === brand.name);
  const warns = mine.filter((c) => c.status === "WARN");
  if (warns.some((c) => c.reason_code === "WEEKLY_DECLINE")) {
    return {
      kind: "verify_open",
      title: `${brand.name} 최근 영업·후기 확인`,
      instruction: `"${brand.name}"이(가) 요즘 정상 영업 중인지, 가격·메뉴 변동이나 최근 손님 후기에 아쉬운 점은 없는지 알아보고 쉽게 알려줘.`,
    };
  }
  if (warns.some((c) => c.reason_code === "NATIONAL_ONLY")) {
    return {
      kind: "verify_open",
      title: `${brand.name} ${rLabel} 매장 확인`,
      instruction: `"${brand.name}" 매장이 ${rLabel}에 실제로 있는지 주소와 영업시간, 예약 필요 여부를 확인해 줘.`,
    };
  }
  if (warns.some((c) => c.reason_code === "OTHER_CONTEXT_ONLY")) {
    return {
      kind: "check",
      title: `${brand.name} '${pLabel}' 용도 확인`,
      instruction: `"${brand.name}"이(가) '${pLabel}'에 잘 맞는지 최근 실제 후기를 찾아보고, 맞지 않으면 어떤 기준으로 고르면 좋을지 쉽게 설명해 줘.`,
    };
  }
  if (warns.length) {
    return {
      kind: "check",
      title: `${brand.name} 후기·공식 정보 교차 확인`,
      instruction: `"${brand.name}"을(를) 공식 안내와 최근 실제 방문·구매 후기로 교차 확인해서 장단점을 알기 쉽게 정리해 줘.`,
    };
  }
  return {
    kind: "verify_open",
    title: `${brand.name} 실제 영업·정보 확인`,
    instruction: `"${brand.name}"이(가) 실제로 운영하는 곳인지 위치, 가격대, 최근 후기를 찾아서 쉽게 알려줘.`,
  };
}

export function relativeTimeKo(iso) {
  if (!iso) return "";
  const diff = Math.max(0, Date.now() - Date.parse(iso));
  const min = Math.floor(diff / 60000);
  if (min < 1) return "방금 전";
  if (min < 60) return `${min}분 전`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}시간 전`;
  return `${Math.floor(hr / 24)}일 전`;
}
