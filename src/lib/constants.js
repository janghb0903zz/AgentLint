// 공용 상수. 화면·JSON·프롬프트에 그대로 노출되는 값은 숫자를 포함하지 않는다.
export const SOURCE = "출처: GenRank.com";
export const SCHEMA_VERSION = "agentlint.v1";
export const SERVER_NAME = "agentlint";
export const SERVER_VERSION = "0.1.0";

export const LIMITS = Object.freeze({
  MAX_TEXT_CHARS: 4000, // 입력 원문 최대 길이
  MIN_TEXT_CHARS: 30, // 이보다 짧으면 브랜드 단독 입력으로 보고 안내
  MAX_CANDIDATES: 5, // 판정 대상 후보 최대 개수
  MAX_BODY_BYTES: 32 * 1024,
  RATE_LIMIT_PER_MIN: 30,
});

// 상태는 세 가지뿐. FAIL·등급은 없다.
export const STATUS = Object.freeze({ PASS: "PASS", WARN: "WARN", UNVERIFIED: "UNVERIFIED" });
export const STATUS_LABEL = { PASS: "통과", WARN: "확인 필요", UNVERIFIED: "판정 불가" };

export const AXES = Object.freeze([
  { axis: "OBSERVATION_SCOPE", label: "관측 범위" },
  { axis: "INTENT_EVIDENCE", label: "목적 근거" },
  { axis: "WEEKLY_TREND", label: "주간 추세" },
  { axis: "LOCAL_MATCH", label: "지역 데이터 매칭" },
]);
export const AXIS_LABEL = Object.fromEntries(AXES.map((a) => [a.axis, a.label]));

export const NEXT_ACTION = Object.freeze({ PROCEED: "PROCEED", REVISE: "REVISE", ASK_USER: "ASK_USER" });
export const NEXT_ACTION_LABEL = {
  PROCEED: "측정 범위 안에서 확인됨 · 실행 전 최종 확인만",
  REVISE: "실행 전 수정 권장",
  ASK_USER: "사용자 확인 필요",
};

// 작성 AI: 사용자가 직접 고르는 입력값. 화면에서 AI 간 비교에 쓰지 않는다.
export const AUTHOR_AIS = Object.freeze({
  unknown: "모름/기타",
  chatgpt: "ChatGPT",
  naver: "네이버 AI",
  claude: "Claude",
  gemini: "Gemini",
  google_aio: "구글 AI 개요",
});

export const PURPOSES = Object.freeze({
  date: "데이트",
  family: "가족",
  gift: "선물",
  health: "건강",
  team: "회식",
  value: "가성비",
});

// 목적 자동 추정 키워드 (사용자가 고르면 덮어쓴다)
export const PURPOSE_KEYWORDS = {
  date: ["데이트", "연인", "여자친구", "남자친구", "기념일", "커플"],
  team: ["회식", "팀원", "단체", "동료", "부서", "송년회"],
  gift: ["선물", "효도", "드릴"],
  health: ["영양제", "건강", "관절", "면역"],
  family: ["가족", "아이와", "아이들", "부모님과"],
  value: ["가성비", "저렴", "알뜰"],
};

// 지역: 실제 GenRank 지역 코드는 키 발급 후 어댑터에서 매핑한다.
export const REGIONS = Object.freeze({
  seongsu: "서울 성수",
  gangnam: "서울 강남",
  hongdae: "서울 홍대",
  yeouido: "서울 여의도",
  jongno: "서울 종로",
  jamsil: "서울 잠실",
  pangyo: "성남 판교",
  seomyeon: "부산 서면",
  haeundae: "부산 해운대",
});
export const REGION_KEYWORDS = {
  seongsu: ["성수", "서울숲"],
  gangnam: ["강남", "역삼", "신논현"],
  hongdae: ["홍대", "연남", "합정"],
  yeouido: ["여의도"],
  jongno: ["종로", "익선동", "광화문"],
  jamsil: ["잠실", "송리단길"],
  pangyo: ["판교"],
  seomyeon: ["서면"],
  haeundae: ["해운대"],
};

export const GENRANK_HOME = "https://www.genrank.com";
