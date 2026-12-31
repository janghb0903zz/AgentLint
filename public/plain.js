// 브라우저 화면용 쉬운 우리말 사전 (카테고리 도메인 분기 + 지도 링크 + 톤 선택 지원).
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
  myeongdong: "서울 명동",
  hongdae: "서울 홍대",
  yeouido: "서울 여의도",
  jongno: "서울 종로",
  jamsil: "서울 잠실",
  itaewon: "서울 이태원·한남",
  apgujeong: "서울 압구정·청담",
  euljiro: "서울 을지로",
  sinchon: "서울 신촌·이대",
  yongsan: "서울 용산",
  pangyo: "성남 판교",
  seomyeon: "부산 서면",
  haeundae: "부산 해운대",
  incheon: "인천",
  daejeon: "대전",
  daegu: "대구",
  gwangju: "광주",
  jeju: "제주",
};

export const PLAIN_STATUS = {
  PASS: { label: "안심", short: "괜찮아요", tone: "pass" },
  WARN: { label: "한 번 더 확인", short: "확인 필요", tone: "warn" },
  UNVERIFIED: { label: "직접 확인", short: "기록 없음", tone: "unv" },
};

export const PLAIN_NEXT = {
  PROCEED: {
    headline: "이대로 진행해도 괜찮아 보여요",
    sub: "실행 전에 최신 가격이나 영업시간만 가볍게 확인해 보세요.",
    tone: "pass",
  },
  REVISE: {
    headline: "가기 전에 몇 군데만 다시 확인해 보세요",
    sub: "각 항목의 '단건 부탁 복사'로 피클·뮤즈에게 바로 확인을 맡길 수 있어요.",
    tone: "warn",
  },
  ASK_USER: {
    headline: "기록이 적은 곳이 있어 직접 확인이 필요해요",
    sub: "기록에 없다고 나쁜 곳은 아니니, 최근 후기나 공식 안내를 한 번 더 살펴보세요.",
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
  in_progress: { label: "AI가 알아보는 중", tone: "info" },
  needs_revision: { label: "자동 보완 요청 중", tone: "warn" },
  done: { label: "검증 완료", tone: "pass" },
  dismissed: { label: "건너뜀", tone: "unv" },
};

export function plainVerificationBadge(v) {
  if (!v || !v.next_action) return null;
  if (v.next_action === "PROCEED") return { label: "자동 검증 · 안심", tone: "pass" };
  if (v.next_action === "REVISE") return { label: "자동 검증 · 일부 확인 필요", tone: "warn" };
  return { label: "자동 검증 · 직접 확인", tone: "unv" };
}

export function inferDomain(brand, purpose = "") {
  const lbl = String(brand?.category_label || "");
  if (/영양제|비타민|의약품|화장품|신발|가구|건강식품|선물|제품/.test(lbl)) return "product";
  if (/청소|인테리어|리모델링|어학원|학원|온라인|배송/.test(lbl)) return "service";
  if (brand?.domain === "product" || brand?.domain === "service") return brand.domain;
  if (purpose === "gift" || purpose === "health") return "product";
  return "place";
}

export function unitForDomain(domain = "place") {
  return domain === "product" ? "개" : "곳";
}

/** 결과 카드 상세 보기를 1줄 '라벨 · 핵심값' 형식으로 압축한다. */
export function compactCheckItem(check, { purpose = "", region = "", domain = "place" } = {}) {
  const pLabel = PURPOSES[purpose] || "선택 목적";
  const rLabel = REGIONS[region] || "선택 동네";
  const isProduct = domain === "product";

  switch (check.reason_code) {
    case "BROAD_OBSERVATION":
      return { label: "AI 교차 추천", value: "높음 (여러 AI 공통)", highlight: true };
    case "NARROW_OBSERVATION":
      return { label: "AI 교차 추천", value: "일부 AI 편중 · 후기 교차 확인", highlight: false };
    case "NARROW_INCLUDES_AUTHOR":
      return { label: "AI 교차 추천", value: "작성 AI 편중 · 공식 정보 확인", highlight: false };
    case "INTENT_OBSERVED":
      return { label: "목적 적합", value: `${pLabel} 적합`, highlight: true };
    case "OTHER_CONTEXT_ONLY":
      return { label: "목적 적합", value: `${pLabel} 외 다른 용도 위주`, highlight: false };
    case "PURPOSE_UNSPECIFIED":
      return { label: "목적 적합", value: "목적 미선택", highlight: false };
    case "NO_INTENT_QUESTIONS":
    case "NOT_OBSERVED_IN_INTENT":
      return { label: "목적 적합", value: "기록 없음", highlight: false };
    case "WEEKLY_RISE":
      return { label: "최근 추세", value: "상승 (지난주 대비)", highlight: true };
    case "WEEKLY_STABLE":
      return { label: "최근 추세", value: "꾸준함", highlight: false };
    case "WEEKLY_DECLINE":
      return {
        label: "최근 추세",
        value: isProduct ? "감소 · 판매 상태·성분·품절 확인" : "감소 · 최근 영업·가격 확인",
        highlight: false,
      };
    case "NO_PREV_WEEK":
      return { label: "최근 추세", value: "전주 기록 없음", highlight: false };
    case "LOCAL_STORE_MATCHED":
      return { label: "실제 매장", value: `${rLabel} 확인`, highlight: true };
    case "NATIONAL_ONLY":
      return { label: "실제 매장", value: `${rLabel} 지점 따로 확인`, highlight: false };
    case "OUT_OF_REGION":
      return { label: "실제 매장", value: `${rLabel} 미확인`, highlight: false };
    case "NOT_IN_DATA":
      return {
        label: isProduct ? "추천 기록" : "등록 기록",
        value: isProduct ? "미등록 · 공식 판매처·구매 후기 확인" : "미등록 · 지도·최근 후기 확인",
        highlight: false,
      };
    default:
      return { label: PLAIN_AXIS[check.axis] || "확인 항목", value: "기록 없음", highlight: false };
  }
}

/** 제외된 후보의 지점명·출처 보완용 1-클릭 복사 문구 */
export function buildExcludeReaskPrompt({ brandName, excludeReason = "", excludeHint = "", region = "", domain = "place", reportUrl = "" }) {
  const rLabel = REGIONS[region] || "";
  const askLine =
    domain === "product"
      ? `"${brandName}"의 최신 판매 상태, 가격·성분, 품절 여부, 실제 구매 후기와 공식 판매처 링크를 확인해 줘.`
      : `"${brandName}"의 ${rLabel ? `${rLabel} ` : ""}정확한 지점명·주소, 최신 영업시간, 예약 필요 여부와 공식 출처 링크를 확인해 줘.`;
  const lines = [
    `[${brandName} 보완 확인 요청]`,
    excludeReason ? `제외 사유: ${excludeReason}` : "",
    askLine,
    excludeHint ? `참고: ${excludeHint}` : "",
    "확인할 수 없는 내용은 추측하지 말고 '확인 불가'라고 적어 줘.",
  ].filter(Boolean);
  if (reportUrl) lines.push("", `[결과 올리는 화면]`, reportUrl);
  return lines.join("\n");
}

export function plainCheckSentence(check, { purpose = "", region = "", domain = "place" } = {}) {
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
    default:
      return "이 항목은 아직 기록이 부족해 직접 확인이 필요해요.";
  }
}

export function buildQuickTaskForBrand(brand, checks, { purpose = "", region = "", tone = "concise" } = {}) {
  const rLabel = REGIONS[region] || "방문할 동네";
  const pLabel = PURPOSES[purpose] || "내 목적";
  const domain = inferDomain(brand, purpose);
  const isProduct = domain === "product";
  const mine = (checks ?? []).filter((c) => c.brand_key === brand.key || c.brand === brand.name);
  const warns = mine.filter((c) => c.status === "WARN");
  const suffix =
    tone === "easy"
      ? " 누구나 편하게 읽을 수 있도록 쉬운 일상 우리말로 정리하고 참고 링크도 적어 줘."
      : " 가격·영업시간(또는 성분·재고)·예약 필요 여부·출처 링크·확인 시각을 핵심만 정리해 줘.";

  if (isProduct) {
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
      instruction: `"${brand.name}"이(가) 요즘 정상 영업 중인지, 가격·구성 변동이나 최근 방문 후기에 아쉬운 점은 없는지 확인해 줘.${suffix}`,
    };
  }
  if (warns.some((c) => c.reason_code === "NATIONAL_ONLY")) {
    return {
      kind: "verify_open",
      title: `${brand.name} ${rLabel} 매장 확인`,
      instruction: `"${brand.name}" 매장이 ${rLabel}에 실제로 있는지 주소, 영업시간, 예약 필요 여부를 확인해 줘.${suffix}`,
    };
  }
  if (warns.some((c) => c.reason_code === "OTHER_CONTEXT_ONLY")) {
    return {
      kind: "check",
      title: `${brand.name} '${pLabel}' 적합 여부 확인`,
      instruction: `"${brand.name}"이(가) '${pLabel}' 용도에 잘 맞는지 최근 실제 후기를 찾아서 정리해 줘.${suffix}`,
    };
  }
  return {
    kind: "verify_open",
    title: `${brand.name} 영업시간·예약·후기 확인`,
    instruction: `"${brand.name}"의 위치, 영업시간, 가격대, 예약 필요 여부와 최근 후기를 확인해 줘.${suffix}`,
  };
}

/** 단건 부탁 복사 문구 (다른 대기 항목이 섞이지 않음!) */
export function buildSingleTaskCopyPrompt({ brandName, title, instruction, reportUrl = "", tone = "concise" }) {
  const styleLine =
    tone === "easy"
      ? "어려운 용어 없이 누구나 편하게 읽을 수 있는 쉬운 우리말로 정리해 줘."
      : "가격·영업시간(또는 성분)·예약/재고 여부·출처 링크·확인 시각을 항목별로 핵심만 짧게 정리해 줘.";
  const lines = [
    `[${brandName || title}] 아래 항목 한 건만 확인해 줘.`,
    "",
    instruction,
    styleLine,
    "확인할 수 없는 내용은 추측하지 말고 '확인 불가'라고 적어 줘.",
  ];
  if (reportUrl) {
    lines.push("", `[결과 올리는 곳 (비공개 보고 전용)]`, reportUrl);
  }
  return lines.join("\n");
}

export function mapLinksForBrand(name, { region = "", domain = "place" } = {}) {
  const q = encodeURIComponent(region ? `${REGIONS[region] || region} ${name}` : name);
  const plainQ = encodeURIComponent(name);
  if (domain === "product") {
    return [
      { label: "네이버 검색", href: `https://search.naver.com/search.naver?query=${plainQ}` },
      { label: "네이버 쇼핑", href: `https://search.shopping.naver.com/search/all?query=${plainQ}` },
    ];
  }
  return [
    { label: "네이버 지도", href: `https://map.naver.com/p/search/${q}` },
    { label: "카카오맵", href: `https://map.kakao.com/?q=${q}` },
    { label: "네이버 검색", href: `https://search.naver.com/search.naver?query=${q}` },
  ];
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
