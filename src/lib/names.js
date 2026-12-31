// 이름이 가게·브랜드인지 가려내는 말 모음과 규칙. DOM도 저장소도 쓰지 않는 순수 함수만 둔다.
import { REGION_KEYWORDS, REGIONS } from "./constants.js";

/**
 * 가게가 아니라 찾거나 예약하는 데 쓰는 서비스 이름. GenRank 목록에는 '미용실', '안경원' 같은 분야에 함께 들어 있다.
 * 비서의 답에는 "네이버 예약 가능"처럼 늘 나오므로, 요청이 앱이나 사이트를 찾는 것이 아니면 후보로 보지 않는다.
 */
const SERVICE =
  /^(네이버(\s?(예약|플레이스|지도|블로그|검색|카페|페이|톡톡|쇼핑|브랜드\s?스토어))?|naver.*|카카오\s?(맵|톡|지도|헤어샵)?|kakao.*|다음\s?(지도|카페)|구글(\s?(지도|맵|맵스|리뷰|검색))?|google.*|티맵|t\s?map|캐치\s?테이블|테이블링|다이닝\s?코드|망고\s?플레이트|식신|인스타(그램)?|instagram|유튜브|youtube|페이스북|facebook|틱톡|스레드|트립\s?어드바이저|tripadvisor|배달의\s?민족|배민|요기요|쿠팡\s?이츠|땡겨요|야놀자|여기어때|아고다|agoda|부킹\s?닷컴|booking\.com|호텔스\s?닷컴|익스피디아|에어비앤비|airbnb|스페이스\s?클라우드)$/i;
const ASKS_SERVICE = /앱|어플|사이트|플랫폼|웹\s?서비스/;

export function isServiceName(name) {
  return SERVICE.test(String(name ?? "").trim());
}
export function asksForService(request) {
  return ASKS_SERVICE.test(request);
}

/** 흔한 낱말이나 지명과 똑같이 생긴 이름. 문장 속에 나왔다고 가게를 가리킨다고 볼 수 없다. */
const COMMON_WORD = new Set("정돈 당근 다짐 미소 순수 채움 삼성 파리 런던 도쿄 긴자 뉴욕 성수동".split(" "));
export function isCommonWord(surface) {
  return COMMON_WORD.has(surface);
}

const words = (s) => new Set(s.split(/\s+/).filter(Boolean));

// 목록 머리말에 자주 오는 일반 명사. 모든 낱말이 여기 속하면 가게 이름이 아니다.
const GENERIC = words(`
  추천 팁 주의 참고 예산 요약 코스 정리 tip note 주의사항 결론 예약 아침 점심 저녁 브런치 식사 디저트 간식 마무리 시작 카페 바 술집 산책 이동 휴식
  쇼핑 숙소 일정 오전 오후 밤 낮 첫째 둘째 셋째 첫번째 두번째 세번째 다음 마지막 마지막으로 먼저 근처 선물 영양제 제품 장소 맛집 전시 공연 활동 체크리스트
  준비물 회식 모임 데이트 가족 단체 주말 평일 차 차편 교통 커피 식당 음식점 밥집 가게 매장 브랜드 상품 업체 서비스 코리아 한국
  횟집 회집 회 초밥 초밥집 스시 스시집 일식 일식집 한식 한식집 중식 양식 분식 고깃집 고기집 한우 한우집 해산물 뷔페 이자카야 포차 노래방 호텔 병원 약국 미용실
  네일샵 헬스장 꽃집 학원 백화점 편의점`);

// 후보 하나를 설명하는 줄의 이름표. "주소: …", "추천 이유 - …"
const LABEL = words(`
  주소 위치 영업 영업시간 운영시간 시간 이용시간 가격 가격대 금액 비용 요금 방법 평점 별점 리뷰 후기 최근 출처 링크 근거 메뉴 대표 대표메뉴 추천메뉴 이유
  추천이유 특징 장점 단점 강점 아쉬운 점 전화 전화번호 연락처 휴무 휴무일 주차 비고 메모 분위기 좌석 룸 단체석 가는 길 거리 도보 기준 기준일 확인 확인일 시각
  재고 성분 용량 효능 원산지 구성 배송 판매처 구매처 용도 포인트 한줄평 한줄 총평 종합 단계 유의 유의사항 조건 요청 후보 목록 비교 표 가능 여부 필수 변동 이력
  수정 내용 변경 사항 안내 정보 상태 웨이팅 대기 인원 규모 층수 층 출구 역 웹사이트 홈페이지 공식 사이트 지도 검색 결과 질문 답변 순위 제목 할 볼 곳 것`);

const REGION_WORDS = new Set([
  ...Object.values(REGION_KEYWORDS).flat(),
  ...Object.values(REGIONS).flatMap((r) => r.split(/[\s·]/)),
  ..."서울 부산 울산 세종 경기 강원 충북 충남 전북 전남 경북 경남 수원 전주 여수 강릉 속초 경주 포항 창원 분당 일산 국내 전국".split(" "),
]);

/** 동네 이름(성수, 강남역, 명동점이 아닌 '명동') */
export function isRegionWord(w) {
  return REGION_WORDS.has(w) || REGION_WORDS.has(w.replace(/(역|동|구|시|군|도|거리|일대|상권)$/, ""));
}
const isGenericWord = (w) => GENERIC.has(w) || LABEL.has(w);
const allGeneric = (list) => list.every((w) => isGenericWord(w) || isRegionWord(w));
/** 지점을 가리키는 말: 명동점, 본점, 직영점 */
const isBranchWord = (w) => /^[A-Za-z0-9가-힣]*점$/.test(w) || isRegionWord(w);

const SENTENCE = /(있음|없음|가능|불가|좋음|넓음|높음|낮음|많음|적음|편함|신선함|저렴함|필요|예정|추천|니다|세요|어요|아요|해요|예요|에요|네요|까요|게요|워요|와요|려요|돼요|져요|한다|된다|있다|없다|하죠|이죠)[.!?~]*$/;
const MEASURE = /^\d+(\.\d+)?\s*(시|분|초|일|월|년|박|인|명|원|만|천|km|m|%|층|개|곳|가지|번|호|대|회|차|위)/i;

const split = (s) => s.split(/\s+/).filter(Boolean);

/** 문장이 아니라 이름처럼 보이는지 */
export function plausibleName(s, { maxWords = 3, maxLength = 20 } = {}) {
  if (s.length < 2 || s.length > maxLength || !/[A-Za-z가-힣]/.test(s)) return false;
  const list = split(s);
  if (list.length > maxWords || allGeneric(list.map((w) => w.toLowerCase()))) return false;
  return !SENTENCE.test(s) && !MEASURE.test(s);
}

export function cleanName(s) {
  return s
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // [이름](주소)
    .replace(/[*_`#>]/g, "")
    .replace(/^["“”「『‘'’\s]+|["“”」』‘'’\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const OPEN = /^[^\p{L}\p{N}"“「『‘'([*_<]+/u; // 앞에 붙은 그림 문자
const CUT = /\s[-—–~→/·•]\s|\s?[|:：(（[,，—–→★⭐☆]|\s-(?=\S)/u;
const TOPIC = /^(.{2,20}?)[은는]\s.*(집|곳|가게|식당|매장|전문점|카페|레스토랑|호텔|브랜드|제품|유명|추천)/; // "미도리는 명동역 근처의 일식집입니다"
const TIME_FIRST = /^(오전|오후|아침|점심|저녁|낮|밤|첫째|둘째|셋째|마지막|\d+차|\d+일차)\s+/;

/**
 * 목록 한 줄에서 이름만 골라낸다. 이름이 아니면 "".
 * "**미도리** (일식) - 설명", "[미도리](링크)", "저녁: 미도리", "미도리 명동점 ★" → 미도리 …
 */
/** 이름 앞뒤에 붙은 설명. "성수동에 있는 조용한 카페"처럼 풀어 쓴 줄을 긴 이름으로 보지 않게 한다. */
const DESCRIBES = /(^|\s)[가-힣]+(에서|에게|에는|으로|하고|하며|하는|하기|되는|있는|없는|같은|많은|좋은|넓은|높은|낮은|싶은|적인|로운|러운|근처|[가-힣](한|의|할|된))(\s|$)/;

/** long이면 호텔 식당처럼 긴 이름도 받는다. 설명 줄까지 이름이 될 수 있어서, 주소나 출처가 함께 있을 때만 쓴다(answer.js). */
export function headName(line, { long = false } = {}) {
  const text = line.replace(OPEN, "").trim();
  const ok = (raw) => {
    let s = cleanName(raw.replace(OPEN, ""));
    if (SENTENCE.test(s)) s = TOPIC.exec(s)?.[1] ?? "";
    if (!plausibleName(s, { maxWords: 9, maxLength: 60 })) return "";
    s = s.replace(TIME_FIRST, "");
    const cut = split(s).findIndex((w, i) => i > 0 && (MEASURE.test(w) || /^(도보|근처|바로|에서)$/.test(w))); // "미도리 명동역 도보 …"
    if (cut > 0) s = split(s).slice(0, cut).join(" ").replace(/\s\S+역$/, "");
    s = s.replace(/^(.{2,20}?)에서(\s.*)?$/, "$1"); // "광장시장에서 육회"
    if (isServiceName(s)) return "";
    if (plausibleName(s, { maxWords: 5, maxLength: 30 })) return s;
    return long && plausibleName(s, { maxWords: 9, maxLength: 60 }) && !DESCRIBES.test(s) ? s : "";
  };
  const marked = /^(?:\*\*([^*\n]{2,60})\*\*|__([^_\n]{2,60})__|\[([^\]\n]{2,60})\]\([^)\n]*\)|["“「『‘']([^"”」』’'\n]{2,40})["”」』’'])/.exec(text);
  if (marked) {
    const inside = marked.slice(1).find(Boolean);
    const name = ok(inside.split(CUT)[0]) || ok(inside);
    if (name) return name;
  }
  const plain = cleanName(text);
  const parts = plain.split(CUT);
  // "저녁: 모노키친", "상호 - 미도리"처럼 앞이 이름표면 뒤를 본다. 설명 줄("주소: 서울 …")은 이름이 아니다.
  const label = split(parts[0].toLowerCase());
  const named = /^(대상|상호|상호명|이름|가게명|매장명|업체명|식당명|제품명|상품명|브랜드명)$/.test(label.join(""));
  const role = label.length > 0 && label.every((w) => GENERIC.has(w) || TIME_FIRST.test(`${w} `) || /^\d+차$/.test(w));
  return parts.length > 1 && (named || role) ? ok(parts[1]) : ok(parts[0]);
}

/** 길어서 이름인지 알 수 없는 줄의 앞부분. 사용자에게 무엇을 확인하지 못했는지 보여 줄 때 쓴다. 짧은 줄이면 "" */
export function tooLongHead(line) {
  const s = cleanName(cleanName(line.replace(OPEN, "")).split(CUT)[0]);
  if (split(s).length <= 5 && s.length <= 30) return "";
  return s.length > 40 ? `${s.slice(0, 40).trim()}…` : s;
}

/** 여러 가게를 품는 곳. "광장시장 부촌육회"는 광장시장이 아니라 부촌육회를 권한 것이다. */
const HOLDS_SHOPS = new Set(["places-shopping", "places-accommodations"]);

/** 이름에서 찾은 브랜드가 정말 그곳을 가리키는지. 남은 말이 지점·동네·설명이어야 한다. */
export function isSameBusiness(name, hit, brand) {
  const before = split(name.slice(0, hit.start));
  const after = split(name.slice(hit.end));
  const strict = isCommonWord(hit.surface) || HOLDS_SHOPS.has(brand?.category);
  if (before.length && (strict || hit.surface.length < 3) && !allGeneric(before)) return false;
  if (after.every(isBranchWord) || /점$/.test(after.at(-1) ?? "")) return true;
  return !strict;
}

// ---- 요청이 찾는 분야 --------------------------------------------------------
const FOOD = ["places-dining", "places-dining-western", "services-restaurant-brands", "places-cafes"];
const KINDS = [
  [/맛집|밥집|식당|음식|레스토랑|한식|일식|중식|양식|횟집|회집|초밥|스시|오마카세|사시미|고깃집|고기|삼겹살|갈비|한우|치킨|피자|파스타|국밥|냉면|국수|라멘|우동|돈까스|족발|보쌈|곱창|막창|해산물|게장|조개|장어|뷔페|회식|술집|이자카야|포차|점심|저녁|브런치|(^|\s)회(?=\s|를|가|랑|$)/, FOOD],
  [/카페|커피|디저트|빵집|베이커리|케이크/, [...FOOD, "products-food-coffee"]],
  [/스터디\s?카페|독서실/, ["places-study-cafes"]],
  [/호텔|숙소|펜션|리조트|숙박|풀빌라/, ["places-accommodations"]],
  [/미용실|헤어|염색|펌/, ["services-beauty-hair", "services-beauty-barber"]],
  [/바버/, ["services-beauty-barber", "services-beauty-hair"]],
  [/네일/, ["services-beauty-nails"]],
  [/마사지|스파|찜질방|사우나|온천|목욕/, ["services-beauty-spa", "places-bathhouses", "places-accommodations"]],
  [/헬스장|피트니스|필라테스|요가|pt\b/i, ["services-fitness-gyms"]],
  [/치과|병원|의원|한의원|클리닉/, ["places-healthcare", "services-health-dental"]],
  [/안경|렌즈/, ["services-health-opticians"]],
  [/꽃/, ["services-events-florists"]],
];
// 여러 분야를 함께 묻는 요청에는 분야를 따지지 않는다.
const MIXED = /코스|일정|여행|나들이|선물|쇼핑|구경|둘러|하루|데이트\s?할/;

/** 요청이 한 분야를 찾는 것이면 그 분야의 목록, 아니면 null */
export function wantedCategories(request) {
  if (!request || MIXED.test(request)) return null;
  const found = KINDS.filter(([re]) => re.test(request)).flatMap(([, list]) => list);
  return found.length ? new Set(found) : null;
}
