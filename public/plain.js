// 화면에 쓰는 우리말 모음. DOM을 쓰지 않는 순수 함수만 둔다(브라우저와 node 테스트에서 함께 쓴다).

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

/** 연결할 수 있는 비서. 서버의 preferred_agent 값과 같은 키를 쓴다. */
export const AGENTS = { pickle: "피클", muse: "뮤즈", other: "AI 비서" };

// ---- 숫자와 날짜 -----------------------------------------------------------
const NATIVE = ["", "한", "두", "세", "네", "다섯", "여섯", "일곱", "여덟", "아홉", "열"];

/** 네 곳, 세 개, 두 가지. 열을 넘으면 숫자로 쓴다. */
export function koCount(n, unit) {
  return NATIVE[n] ? `${NATIVE[n]} ${unit}` : `${Number(n).toLocaleString("ko-KR")}${unit}`;
}

/** 받침에 맞는 조사를 붙인다. josa("두 곳", "을", "를") → "두 곳을" */
export function josa(word, withFinal, without) {
  const last = String(word).at(-1) ?? "";
  const code = last.charCodeAt(0) - 0xac00;
  const closed = code >= 0 && code <= 11171 ? code % 28 > 0 : /[013678lmn]/i.test(last); // 숫자와 영문은 읽는 소리를 따른다
  return `${word}${closed ? withFinal : without}`;
}

/** 데이터 기준 주. "2026-12-27" → "2026년 12월 27일", "2026-W52" → "2026년 52주차" */
export function weekLabel(week) {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(week ?? "");
  if (day) return `${day[1]}년 ${Number(day[2])}월 ${Number(day[3])}일`;
  const w = /^(\d{4})-W(\d{2})$/.exec(week ?? "");
  return w ? `${w[1]}년 ${Number(w[2])}주차` : "";
}

export function relativeTimeKo(iso, now = Date.now()) {
  if (!iso) return "";
  const min = Math.floor(Math.max(0, now - Date.parse(iso)) / 60000);
  if (min < 1) return "방금";
  if (min < 60) return `${min}분 전`;
  if (min < 60 * 24) return `${Math.floor(min / 60)}시간 전`;
  return `${Math.floor(min / 60 / 24)}일 전`;
}

// ---- 확인 항목 -------------------------------------------------------------
export function inferDomain(brand, purpose = "") {
  const label = String(brand?.category_label || "");
  if (/영양제|비타민|의약품|화장품|신발|가구|건강식품|선물|제품/.test(label)) return "product";
  if (/청소|인테리어|리모델링|어학원|학원|온라인|배송/.test(label)) return "service";
  if (brand?.domain === "product" || brand?.domain === "service") return brand.domain;
  return purpose === "gift" || purpose === "health" ? "product" : "place";
}

const NO_FIELD = {
  OBSERVATION_SCOPE: "AI별 추천 기록 없음",
  INTENT_EVIDENCE: "목적별 추천 기록 없음",
  WEEKLY_TREND: "지난주 기록 없음",
  LOCAL_MATCH: "동네 매장 기록 없음",
};

/** 확인 항목 하나를 짧은 말로. 통과·확인 필요·기록 없음은 아이콘이 함께 알려 준다. */
export function checkLabel(check, { purpose = "", region = "" } = {}) {
  const place = REGIONS[region] || "동네";
  switch (check.reason_code) {
    case "BROAD_OBSERVATION":
      return "여러 AI가 추천";
    case "NARROW_OBSERVATION":
    case "NARROW_INCLUDES_AUTHOR":
      return "일부 AI만 추천";
    case "INTENT_OBSERVED":
      return PURPOSES[purpose] ? `${PURPOSES[purpose]}에 맞음` : "목적에 맞음";
    case "OTHER_CONTEXT_ONLY":
      return "다른 용도로 추천됨";
    case "PURPOSE_UNSPECIFIED":
      return "목적을 고르지 않음";
    case "WEEKLY_RISE":
      return "추천이 늘고 있음";
    case "WEEKLY_STABLE":
      return "꾸준히 추천됨";
    case "WEEKLY_DECLINE":
      return "추천이 줄고 있음";
    case "LOCAL_STORE_MATCHED":
      return `${place} 매장 있음`;
    case "NATIONAL_ONLY":
      return `${place} 매장은 확인 필요`;
    case "OUT_OF_REGION":
      return `${place} 매장 기록 없음`;
    default:
      return NO_FIELD[check.axis] || "기록 없음";
  }
}

/** 후보마다 확인하는 네 가지(서버의 AXES와 같은 순서). 이름을 화면에 보여 동그라미 개수가 점수로 읽히지 않게 한다. */
export const AXES = [
  ["OBSERVATION_SCOPE", "관측 범위"],
  ["INTENT_EVIDENCE", "목적 근거"],
  ["WEEKLY_TREND", "주간 추세"],
  ["LOCAL_MATCH", "지역 매칭"],
];
export const AXIS = Object.fromEntries(AXES);
/** 네 가지 이름 옆에 함께 적는 일상어. 이름(관측 범위 등)은 그대로 두고 뜻을 바로 알 수 있게 한다. */
export const AXIS_PLAIN = {
  OBSERVATION_SCOPE: "여러 AI 추천",
  INTENT_EVIDENCE: "분위기·목적 일치",
  WEEKLY_TREND: "최근 인기",
  LOCAL_MATCH: "지역 일치",
};

// ---- 답에 적힌 구체적인 주장 ----------------------------------------------------
// 핀셋이 확인하는 것은 브랜드의 추천 기록(여러 AI 추천·목적·최근 흐름·지역)뿐이다. 영업시간·예약·메뉴·가격 같은 말은 확인하지 않으므로 따로 알린다.
const CLAIM_KINDS = [
  ["영업시간", /영업|오픈|문을?\s?(열|닫)|[0-9]\s?시|시까지|휴무|쉬는 날|연중무휴|브레이크|늦게까지|일찍/],
  ["예약·대기", /예약|웨이팅|대기|기다리|줄 서|주문/],
  ["메뉴·가격", /메뉴|가격|[0-9][0-9,]*\s?원|만\s?원|저렴|할인|비싸|양이|세트|구성/],
  ["좌석·시설", /좌석|자리|룸|단체석|주차|창가|테라스|콘센트|포장/],
  ["재고·배송", /재고|품절|배송|택배/],
];

/**
 * 답의 문장 가운데 영업시간·예약·메뉴 같은 구체적인 주장을 찾는다. 한 문장에 여러 종류가 있으면 모두 붙인다.
 * @param text 비서가 준 답 그대로
 * @param names 답에서 찾은 후보 이름. 문장에 이름이 있으면 그 이름으로 검색 링크를 만든다.
 * @returns [{ text, kinds: ["영업시간", …], name }] 최대 max개
 */
export function answerClaims(text, names = [], max = 6) {
  const out = [];
  const find = (s) => names.find((n) => n && s.includes(n)) ?? "";
  for (const raw of String(text ?? "").split(/\n+/)) {
    const line = raw.replace(/\*\*|__|^\s*(?:[-*•]|\d+[.)])\s*/g, "").trim();
    // 같은 줄의 문장은 그 줄의 이름을 잇는다. "스타벅스 — 좌석이 넓어요. 앱으로 주문하면…"의 둘째 문장. 다른 줄의 이름은 잇지 않는다.
    const owner = find(line);
    for (const sentence of line.replace(/([.!?。])\s+/g, "$1\n").split("\n")) {
      const s = sentence.trim();
      if (s.length < 4) continue;
      const kinds = CLAIM_KINDS.filter(([, re]) => re.test(s)).map(([kind]) => kind);
      if (!kinds.length) continue;
      out.push({ text: s.length > 90 ? `${s.slice(0, 88).trim()}…` : s, kinds, name: find(s) || owner });
      if (out.length >= max) return out;
    }
  }
  return out;
}

// ---- 확인이 더 필요한 곳: 같은 '직접 확인'이라도 까닭이 둘이다 ---------------------------
// 서버의 brands[].flag와 같은 이름. NOT_LISTED는 GenRank에 아직 기록이 없는 곳(새 가게·동네 가게일 수 있음),
// RISK_SIGNAL은 기록에서 추천 하락·소수 AI 편향·다른 목적 같은 주의 신호가 보인 곳이다.
export const ALT_KIND = {
  NOT_LISTED: "기록 없음 · 새 가게나 동네 가게일 수 있어요",
  NOT_LISTED_PRODUCT: "기록 없음 · 새로 나온 제품일 수 있어요",
  RISK_SIGNAL: "기록에 주의 신호가 있어요",
};
/** 확인이 더 필요한 후보의 까닭. 예전에 저장한 결과에는 flag가 없어서 기록 유무(matched)로 짐작한다. */
export function altKind(item) {
  if (item?.flag === "NOT_LISTED" || item?.flag === "RISK_SIGNAL") return item.flag;
  return item?.matched === false ? "NOT_LISTED" : "RISK_SIGNAL";
}

/** 기록이 없어 확인하지 못한 항목은 한 줄로 모은다. 후보마다 '기록 없음'이 줄줄이 되풀이되지 않는다. */
export function unknownLabel(checks) {
  return `확인 못 함: ${checks.map((c) => (AXIS[c.axis] ? `${AXIS[c.axis]}(${AXIS_PLAIN[c.axis]})` : "그 밖의 항목")).join(", ")}`;
}

/** 확인 항목 하나를 풀어 쓴 문장 */
export function checkSentence(check, { purpose = "", region = "", domain = "place" } = {}) {
  const goal = PURPOSES[purpose] || "고르신 목적";
  const place = REGIONS[region] || "가려는 동네";
  const isProduct = domain === "product";
  const isService = domain === "service";
  switch (check.reason_code) {
    case "BROAD_OBSERVATION":
      return "여러 AI가 함께 추천해요.";
    case "NARROW_OBSERVATION":
      return "일부 AI에서만 주로 추천해요. 실제 후기와 공식 안내도 함께 보세요.";
    case "NARROW_INCLUDES_AUTHOR":
      return "이 답을 준 AI 쪽에서 유독 자주 추천해요. 다른 곳의 후기나 공식 안내로 한 번 더 확인해 보세요.";
    case "INTENT_OBSERVED":
      return `${goal}에 어울리는 ${isProduct ? "제품" : "곳"}을 묻는 질문에서 추천됐어요.`;
    case "OTHER_CONTEXT_ONLY":
      return `${josa(goal, "이", "가")} 아닌 다른 용도로 주로 추천돼요.`;
    case "PURPOSE_UNSPECIFIED":
      return "목적을 고르면 그 목적에 맞는지도 확인해 드려요.";
    case "NO_INTENT_QUESTIONS":
      return `이 분야에는 아직 ${goal} 기준의 추천 기록이 없어요.`;
    case "NOT_OBSERVED_IN_INTENT":
      return "목적별 추천 기록에서는 아직 찾지 못했어요.";
    case "WEEKLY_RISE":
      return "지난주보다 추천이 늘었어요.";
    case "WEEKLY_STABLE":
      return "지난주와 비슷하게 꾸준히 추천돼요.";
    case "WEEKLY_DECLINE":
      if (isProduct) return "지난주보다 추천이 줄었어요. 품절이나 가격·성분이 바뀌지 않았는지 확인해 보세요.";
      if (isService) return "지난주보다 추천이 줄었어요. 요금이나 이용 조건이 바뀌지 않았는지 확인해 보세요.";
      return "지난주보다 추천이 줄었어요. 영업 상태나 가격이 바뀌지 않았는지 확인해 보세요.";
    case "NO_PREV_WEEK":
      return "지난주 기록이 없어 변화를 비교하지 못했어요.";
    case "LOCAL_STORE_MATCHED":
      return `${place}에 실제 매장이 있어요.`;
    case "NATIONAL_ONLY":
      return `전국에 알려진 브랜드지만 ${place} 매장은 확인하지 못했어요.`;
    case "OUT_OF_REGION":
      return `${place} 매장 기록에서는 찾지 못했어요. 지도에서 확인해 보세요.`;
    case "NOT_IN_DATA":
      if (isProduct) return "아직 추천 기록이 없는 제품이에요. 공식 판매처와 구매 후기를 직접 확인해 보세요.";
      if (isService) return "아직 추천 기록이 없는 서비스예요. 공식 안내와 이용 후기를 직접 확인해 보세요.";
      return "아직 추천 기록이 없는 곳이에요. 기록이 없다고 나쁜 곳은 아니니 지도와 최근 후기를 확인해 보세요.";
    default:
      return `${NO_FIELD[check.axis] || "기록 없음"}. 직접 확인해 보세요.`;
  }
}

/** 네 가지 모두 확인 / 네 가지 중 두 가지 확인 */
export function meterText(checks) {
  const pass = checks.filter((c) => c.status === "PASS").length;
  if (!checks.length) return "";
  if (pass === checks.length) return checks.length === 1 ? "확인했어요" : `${koCount(pass, "가지")} 모두 확인`;
  return pass ? `${koCount(checks.length, "가지")} 중 ${koCount(pass, "가지")} 확인` : "확인된 항목 없음";
}

const picksOf = (decision) => [...(decision?.top_picks ?? []), ...(decision?.extra_passed ?? [])];
/** GenRank 기록 없이 비서의 답만 보고 고른 곳인지 (서버의 ranking.js) */
export const fromAnswer = (item) => item.basis === "answer";

/** 비서가 답에 함께 적어 준 것. 핀셋이 맞는지 확인한 내용은 아니다. */
export function foundLabel(evidence) {
  const found = [evidence?.address && "주소", evidence?.hours && "영업시간", evidence?.price && "가격", evidence?.source && "출처"].filter(Boolean);
  return found.length ? `비서가 찾은 정보: ${found.join(", ")}` : "";
}

/** 기록에도 없고 비서의 답에도 근거가 모자란 후보. 비서에게 무엇을 더 물어볼지 알려 준다. */
export function missingSentence(evidence, domain = "place") {
  if (!evidence) return "";
  const isThing = domain === "product";
  if (evidence.search_only) return "출처가 지도나 검색 결과 링크뿐이에요. 어디서 확인했는지 비서에게 물어보세요.";
  if (!evidence.source) return "비서가 출처 링크를 적지 않았어요. 어디서 확인했는지 물어보세요.";
  if (isThing ? !evidence.price : !evidence.address) return `비서가 ${isThing ? "가격을" : "주소를"} 적지 않았어요. ${isThing ? "지금 파는 제품인지" : "실제로 있는 곳인지"} 물어보세요.`;
  return "";
}

/** 고른 곳 가운데 그 동네 매장을 확인하지 못한 곳이 있는지 */
function hasStoreGap(decision) {
  return picksOf(decision).some((b) => b.axes_mini?.some((a) => a.axis === "LOCAL_MATCH" && a.status === "WARN"));
}

/** 결과 문장 아래에 붙는 설명. 무엇을 확인했고 무엇을 확인하지 못했는지 사실대로 적는다. */
export function findingNote(result, decision) {
  const picks = picksOf(decision);
  if (!picks.length) return "기록이 없거나 추천이 줄었다고 나쁜 후보는 아니에요. 아래 이유를 보고 비서에게 다시 물어보세요.";
  const { purpose, region } = result?.input ?? {};
  const store = `${REGIONS[region] ?? "동네"} 매장`;
  const gap = hasStoreGap(decision);
  const isThing = decision.unit === "개";
  const found = isThing ? "가격과 출처" : "주소와 출처";
  const known = picks.filter((b) => !fromAnswer(b));
  if (!known.length) {
    return `GenRank에 추천 기록이 없어서, 비서가 ${josa(found, "을", "를")} 함께 찾아 온 ${isThing ? "것" : "곳"}을 골랐어요. 핀셋이 확인한 내용은 아니니 ${isThing ? "사기" : "가기"} 전에 ${picks.some((b) => b.evidence?.source_url) ? "출처를 열어 보세요" : "직접 확인해 주세요"}.`;
  }
  const rest = known.length < picks.length ? ` 추천 기록이 없는 ${isThing ? "것" : "곳"}은 비서가 찾아 온 ${josa(found, "을", "를")} 보고 골랐어요.` : "";
  // 문제가 없어서가 아니라 기록이 적어서 고른 경우가 있다. 확인된 것처럼 읽히지 않게 알린다.
  if (known.slice(0, 3).every((b) => b.core_unverified)) {
    const why = gap ? `확인된 기록이 적고, ${store}도 확인하지 못했어요.` : `고른 ${isThing ? "것" : "곳"}에서 문제는 보이지 않았지만 확인된 기록이 적어요.`;
    return `${why} ${isThing ? "사기" : "가기"} 전에 비서에게 최신 정보를 물어보세요.${rest}`;
  }
  const seen = ["여러 AI의 추천", purpose ? `${josa(PURPOSES[purpose] ?? "목적", "과", "와")} 맞는지` : "", "최근 흐름", region && !gap ? store : ""].filter(Boolean);
  return `GenRank 기록에서 ${josa(seen.join(", "), "을", "를")} 확인했어요.${gap ? ` ${store}이 있는지는 가기 전에 확인해 주세요.` : ""}${rest}`;
}

/** 결과를 한 문장으로. 후보 네 곳 중 두 곳을 골랐어요 */
export function findingText(decision) {
  const total = decision?.total_candidates ?? 0;
  const unit = decision?.unit || "곳";
  const picked = (decision?.top_picks?.length ?? 0) + (decision?.extra_passed?.length ?? 0);
  if (!total) return "답에서 가게나 브랜드 이름을 찾지 못했어요";
  if (!picked) return total === 1 ? `후보 ${josa(koCount(1, unit), "은", "는")} 확인이 더 필요해요` : `후보 ${koCount(total, unit)} 모두 확인이 더 필요해요`;
  // 동네 매장이나 추천 기록처럼 확인하지 못한 것이 남아 있으면 '모두 통과했다'고 말하지 않는다.
  if (picked === total && (hasStoreGap(decision) || picksOf(decision).some(fromAnswer))) return total === 1 ? `후보 ${josa(koCount(1, unit), "을", "를")} 골랐어요` : `후보 ${josa(koCount(total, unit), "을", "를")} 모두 골랐어요`;
  if (picked === total) return total === 1 ? `후보 ${josa(koCount(1, unit), "이", "가")} 확인을 통과했어요` : `후보 ${josa(koCount(total, unit), "이", "가")} 모두 확인을 통과했어요`;
  return `후보 ${koCount(total, unit)} 중 ${josa(koCount(picked, unit), "을", "를")} 골랐어요`;
}

// ---- 바깥 링크 -------------------------------------------------------------
export function mapLinks(name, { region = "", domain = "place" } = {}) {
  const near = encodeURIComponent(REGIONS[region] ? `${REGIONS[region]} ${name}` : name);
  const only = encodeURIComponent(name);
  if (domain === "product") {
    return [
      { label: "네이버 쇼핑", href: `https://search.shopping.naver.com/search/all?query=${only}` },
      { label: "네이버 검색", href: `https://search.naver.com/search.naver?query=${only}` },
    ];
  }
  return [
    { label: "네이버 지도", href: `https://map.naver.com/p/search/${near}` },
    { label: "카카오맵", href: `https://map.kakao.com/?q=${near}` },
  ];
}

/**
 * 어떤 휴대폰으로 열었는지. kind는 iphone(아이패드 포함)·android·""(컴퓨터), app은 다른 앱 안의 브라우저일 때만 kakao·other,
 * safari는 아이폰 사파리의 버전(다른 브라우저면 0). 사파리는 버전마다 공유 버튼이 있는 곳이 다르다.
 * 메뉴 위치를 알려 주는 데만 쓴다. 화면 모양은 이 값으로 바꾸지 않는다.
 */
export function phoneOf({ userAgent = "", maxTouchPoints = 0 }) {
  const iphone = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1); // 아이패드는 자신을 맥이라고 알린다
  const kind = iphone ? "iphone" : /Android/.test(userAgent) ? "android" : "";
  const app = !kind ? "" : /KAKAOTALK/i.test(userAgent) ? "kakao" : /NAVER\(inapp|DaumApps|Instagram|FBAN|FBAV|Threads|\bLine\/|; wv\)/i.test(userAgent) ? "other" : "";
  const safari = iphone && !app ? Number(/ Version\/(\d+)/.exec(userAgent)?.[1] ?? 0) : 0;
  return { kind, app, safari };
}
