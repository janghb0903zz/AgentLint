// 공용 상수. 화면·JSON·프롬프트에 그대로 노출되는 값은 숫자를 포함하지 않는다.
export const SOURCE = "출처: GenRank.com";
export const SCHEMA_VERSION = "agentlint.v1";
export const SERVER_NAME = "agentlint";
export const SERVER_VERSION = "0.2.0";

export const LIMITS = Object.freeze({
  MAX_TEXT_CHARS: 4000,
  MIN_TEXT_CHARS: 15,
  MAX_CANDIDATES: 5, // 화면·안내 문구의 "다섯 곳"과 같이 바꿀 것 (test/request-flow.test.js가 확인)
  MAX_REQUEST_CHARS: 1200, // 요청 입력칸의 maxlength와 같은 값
  MAX_INSTRUCTION_CHARS: 2400, // 요청문 + 조사·제출 방법 안내가 잘리지 않는 길이
  MAX_BODY_BYTES: 32 * 1024,
  RATE_LIMIT_PER_MIN: 30,
});

// 상태는 세 가지뿐. FAIL·등급은 없다.
export const STATUS = Object.freeze({ PASS: "PASS", WARN: "WARN", UNVERIFIED: "UNVERIFIED" });
export const STATUS_LABEL = { PASS: "안심", WARN: "한 번 더 확인", UNVERIFIED: "직접 확인" };

export const AXES = Object.freeze([
  { axis: "OBSERVATION_SCOPE", label: "관측 범위" },
  { axis: "INTENT_EVIDENCE", label: "목적 근거" },
  { axis: "WEEKLY_TREND", label: "주간 추세" },
  { axis: "LOCAL_MATCH", label: "지역 데이터 매칭" },
]);
export const AXIS_LABEL = Object.fromEntries(AXES.map((a) => [a.axis, a.label]));

export const NEXT_ACTION = Object.freeze({ PROCEED: "PROCEED", REVISE: "REVISE", ASK_USER: "ASK_USER" });
export const NEXT_ACTION_LABEL = {
  PROCEED: "이대로 진행해도 괜찮아 보여요",
  REVISE: "가기 전에 몇 군데만 다시 확인해 보세요",
  ASK_USER: "기록이 적은 곳이 있어 직접 확인이 필요해요",
};

// 작성 AI: 사용자가 직접 고르는 입력값. 화면에서 AI 간 비교에 쓰지 않는다.
export const AUTHOR_AIS = Object.freeze({
  unknown: "모름/기타",
  chatgpt: "ChatGPT",
  naver: "네이버 AI",
  claude: "Claude",
  gemini: "Gemini",
  google_aio: "구글 AI 개요",
  pickle: "피클",
  muse: "뮤즈",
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
  date: ["데이트", "연인", "여자친구", "남자친구", "기념일", "커플", "아내", "남편", "와이프"],
  team: ["회식", "팀원", "단체", "동료", "부서", "송년회", "모임"],
  gift: ["선물", "효도", "드릴", "어머니", "아버지", "부모님"],
  health: ["영양제", "건강", "관절", "면역", "비타민", "홍삼"],
  family: ["가족", "아이와", "아이들", "부모님과", "애들"],
  value: ["가성비", "저렴", "알뜰"],
};

// 주요 동네 · 상권 목록
export const REGIONS = Object.freeze({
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
});

export const REGION_KEYWORDS = {
  seongsu: ["성수", "서울숲"],
  gangnam: ["강남", "역삼", "신논현"],
  myeongdong: ["명동"],
  hongdae: ["홍대", "연남", "합정"],
  yeouido: ["여의도"],
  jongno: ["종로", "익선동", "광화문", "인사동"],
  jamsil: ["잠실", "송리단길"],
  itaewon: ["이태원", "한남"],
  apgujeong: ["압구정", "청담", "신사동", "가로수길"],
  euljiro: ["을지로"],
  sinchon: ["신촌", "이대"],
  yongsan: ["용산"],
  pangyo: ["판교"],
  seomyeon: ["서면"],
  haeundae: ["해운대"],
  incheon: ["인천", "송도"],
  daejeon: ["대전"],
  daegu: ["대구"],
  gwangju: ["광주"],
  jeju: ["제주"],
};

export const GENRANK_HOME = "https://www.genrank.com";
