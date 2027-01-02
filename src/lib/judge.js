// 4축 판정. 상태는 PASS / WARN / UNVERIFIED 세 가지뿐(FAIL·등급 없음).
// 근거 문구 = [관측 사실] + [측정 주] + [한계] + 출처.
// 금지: 순위·점수·개수 숫자, 타 브랜드명, AI 개별 나열, "위험/피하세요" 같은 단정.
import { AXES, AXIS_LABEL, PURPOSES, REGIONS, SOURCE, STATUS } from "./constants.js";

const { PASS, WARN, UNVERIFIED } = STATUS;

function msg(fact, week, limit) {
  return `${fact} (GenRank ${week} 측정 기준) ${limit} ${SOURCE}`;
}

const LIMIT_SCOPE = "GenRank가 측정한 질문 범위 밖의 평가는 포함하지 않습니다.";
const LIMIT_INTENT = "목적별 질문군에서의 관측 여부만 보며, 실제 적합성을 보증하지 않습니다.";
const LIMIT_TREND = "한 주 간격의 변화이므로 장기 추세로 해석하지 마세요.";
const LIMIT_LOCAL = "매장 데이터 수록 여부만 보며, 현재 영업 여부는 따로 확인이 필요합니다.";
const LIMIT_UNLISTED = "데이터에 없다는 것은 문제가 없다는 뜻이 아닙니다.";

// ---- 판정 불가·주의의 종류 -----------------------------------------------------
// 같은 UNVERIFIED·WARN이라도 까닭이 다르다. 에이전트가 'GenRank DB에 아직 없는 곳(신규·동네 가게 추정)'과
// '데이터상 추천 하락·편향이 보이는 곳'을 구분해 다르게 움직일 수 있게 열거형 플래그를 붙인다. 숫자는 싣지 않는다.
/** 확인 항목 하나의 플래그. NONE은 통과. */
export const CHECK_FLAGS = ["NONE", "NOT_LISTED", "DECLINE", "BIAS", "CONTEXT_MISMATCH", "LOCAL_GAP", "DATA_GAP"];
const FLAG_OF_REASON = {
  NOT_IN_DATA: "NOT_LISTED",
  WEEKLY_DECLINE: "DECLINE",
  NARROW_OBSERVATION: "BIAS",
  NARROW_INCLUDES_AUTHOR: "BIAS",
  OTHER_CONTEXT_ONLY: "CONTEXT_MISMATCH",
  NATIONAL_ONLY: "LOCAL_GAP",
  OUT_OF_REGION: "LOCAL_GAP",
};
export function flagOfCheck({ status, reason_code }) {
  if (status === PASS) return "NONE";
  return FLAG_OF_REASON[reason_code] ?? "DATA_GAP"; // 필드 없음·전주 없음·목적 질문 없음 같은 기록 공백
}

/** 브랜드 하나의 플래그. NOT_LISTED(DB 미등록) / RISK_SIGNAL(추천 하락·편향·목적 어긋남 감지) / DATA_GAP(등록됐지만 기록 공백) / CLEAR */
export const BRAND_FLAGS = ["CLEAR", "NOT_LISTED", "RISK_SIGNAL", "DATA_GAP"];
export const BRAND_FLAG_LABEL = {
  CLEAR: "확인한 항목에서 문제가 보이지 않았어요",
  NOT_LISTED: "GenRank DB 미등록 · 새로 생겼거나 동네 가게일 수 있어요",
  RISK_SIGNAL: "데이터상 추천 하락이나 편향이 감지됐어요",
  DATA_GAP: "등록돼 있지만 일부 항목의 기록이 부족해요",
};
const RISK_FLAGS = new Set(["DECLINE", "BIAS", "CONTEXT_MISMATCH"]);
export function brandFlag(checks, matched) {
  if (!matched) return "NOT_LISTED";
  const flags = checks.map(flagOfCheck);
  if (flags.some((f) => RISK_FLAGS.has(f))) return "RISK_SIGNAL";
  return flags.some((f) => f !== "NONE") ? "DATA_GAP" : "CLEAR";
}

// ---- 신호 강도: 판정에 쓴 근거가 얼마나 되는지. 추천 품질 점수가 아니며 원천 숫자(개수·순위)를 싣지 않는다 ----
export const STRENGTH_LEVELS = ["STRONG", "MODERATE", "WEAK", "NONE"];
export const AI_AGREEMENT = ["MANY_AIS", "FEW_AIS", "UNKNOWN"];
export const OBSERVATION_WINDOWS = ["WEEK_OVER_WEEK", "SINGLE_WEEK", "NONE"];
const STRENGTH_LABEL = { STRONG: "근거 충분", MODERATE: "근거 보통", WEAK: "근거 적음", NONE: "근거 없음" };
const AGREEMENT_LABEL = { MANY_AIS: "여러 AI가 일치", FEW_AIS: "소수 AI만 일치", UNKNOWN: "AI별 기록 없음" };
const WINDOW_LABEL = { WEEK_OVER_WEEK: "이번 주와 지난주 비교", SINGLE_WEEK: "이번 주 한 번 관측", NONE: "관측 없음" };

/**
 * sig: 어댑터 신호(없으면 DB 미등록), checks: 그 브랜드의 확인 항목.
 * level은 PASS·WARN으로 실제 판정한 축의 가짓수로 정한다(UNVERIFIED는 근거가 아니다).
 */
export function signalStrength(sig, checks) {
  const judged = sig ? checks.filter((c) => c.status !== UNVERIFIED).length : 0;
  const level = judged >= 3 ? "STRONG" : judged === 2 ? "MODERATE" : judged === 1 ? "WEAK" : "NONE";
  const ai_agreement = sig?.scope === "BROAD" ? "MANY_AIS" : sig?.scope === "NARROW" ? "FEW_AIS" : "UNKNOWN";
  const observation_window = !sig ? "NONE" : sig.trend ? "WEEK_OVER_WEEK" : "SINGLE_WEEK";
  return {
    level,
    ai_agreement,
    observation_window,
    summary: `${STRENGTH_LABEL[level]} · ${AGREEMENT_LABEL[ai_agreement]} · ${WINDOW_LABEL[observation_window]}`,
  };
}

function check(axis, status, reason_code, message) {
  return { axis, axis_label: AXIS_LABEL[axis], status, reason_code, flag: flagOfCheck({ status, reason_code }), message };
}

export function judgeObservationScope(sig, ctx) {
  const A = "OBSERVATION_SCOPE";
  if (!sig) return check(A, UNVERIFIED, "NOT_IN_DATA", msg("이 이름은 GenRank 데이터에서 확인되지 않았습니다.", ctx.week, LIMIT_UNLISTED));
  if (!sig.scope) return check(A, UNVERIFIED, "FIELD_UNAVAILABLE", msg("AI별 관측 분포 정보를 확인할 수 없어 판정하지 않았습니다.", ctx.week, LIMIT_SCOPE));
  if (sig.scope === "BROAD") return check(A, PASS, "BROAD_OBSERVATION", msg("이 추천은 여러 AI 응답에서 고르게 관측되었습니다.", ctx.week, LIMIT_SCOPE));
  const authorInside = ctx.authorAi && ctx.authorAi !== "unknown" && sig.observedAis?.includes(ctx.authorAi);
  if (authorInside) {
    return check(
      A,
      WARN,
      "NARROW_INCLUDES_AUTHOR",
      msg("이 추천의 근거가 되는 AI 노출이 소수 AI에 편중되어 있고, 선택한 작성 AI가 그 편중 집단에 포함됩니다.", ctx.week, LIMIT_SCOPE)
    );
  }
  return check(A, WARN, "NARROW_OBSERVATION", msg("이 추천의 근거가 되는 AI 노출이 소수 AI에 편중되어 관측되었습니다.", ctx.week, LIMIT_SCOPE));
}

export function judgeIntentEvidence(sig, ctx) {
  const A = "INTENT_EVIDENCE";
  if (!sig) return check(A, UNVERIFIED, "NOT_IN_DATA", msg("이 이름은 GenRank 데이터에서 확인되지 않았습니다.", ctx.week, LIMIT_UNLISTED));
  if (!ctx.purpose) return check(A, UNVERIFIED, "PURPOSE_UNSPECIFIED", msg("목적이 지정되지 않아 목적 근거를 판정하지 않았습니다.", ctx.week, LIMIT_INTENT));
  if (!sig.intentGroups || !sig.intents) return check(A, UNVERIFIED, "FIELD_UNAVAILABLE", msg("질문군 정보를 확인할 수 없어 판정하지 않았습니다.", ctx.week, LIMIT_INTENT));
  const label = PURPOSES[ctx.purpose];
  if (!sig.intentGroups.includes(ctx.purpose)) {
    return check(A, UNVERIFIED, "NO_INTENT_QUESTIONS", msg(`이 분야에는 '${label}' 목적의 측정 질문이 없어 판정하지 않았습니다.`, ctx.week, LIMIT_INTENT));
  }
  if (sig.intents.includes(ctx.purpose)) {
    return check(A, PASS, "INTENT_OBSERVED", msg(`'${label}' 목적 질문군에서 이 추천의 관측 근거가 확인되었습니다.`, ctx.week, LIMIT_INTENT));
  }
  if (sig.intents.length > 0) {
    return check(A, WARN, "OTHER_CONTEXT_ONLY", msg(`이 추천은 '${label}' 목적이 아닌 다른 목적의 질문에서만 관측되었습니다.`, ctx.week, LIMIT_INTENT));
  }
  return check(A, UNVERIFIED, "NOT_OBSERVED_IN_INTENT", msg("목적별 질문군에서 관측 근거를 찾지 못했습니다.", ctx.week, LIMIT_INTENT));
}

export function judgeWeeklyTrend(sig, ctx) {
  const A = "WEEKLY_TREND";
  if (!sig) return check(A, UNVERIFIED, "NOT_IN_DATA", msg("이 이름은 GenRank 데이터에서 확인되지 않았습니다.", ctx.week, LIMIT_UNLISTED));
  if (!sig.trend) return check(A, UNVERIFIED, "NO_PREV_WEEK", msg("전주 데이터가 없어 주간 변화를 판정하지 않았습니다.", ctx.week, LIMIT_TREND));
  if (sig.trend === "DOWN") return check(A, WARN, "WEEKLY_DECLINE", msg("전주보다 AI 추천 관측이 줄어든 것이 감지되었습니다.", ctx.week, LIMIT_TREND));
  const fact = sig.trend === "UP" ? "전주보다 AI 추천 관측이 늘었습니다." : "전주와 비슷한 수준으로 관측되었습니다.";
  return check(A, PASS, sig.trend === "UP" ? "WEEKLY_RISE" : "WEEKLY_STABLE", msg(fact, ctx.week, LIMIT_TREND));
}

// GenRank는 지역을 "seoul-gangnam", "gg-bundang"처럼 시·구 단위로 적는다. 우리 동네 이름과 같은 곳을 가리킬 때만 잇는다.
const METRO = new Set(["incheon", "daejeon", "daegu", "gwangju", "jeju"]);
const CITY = { haeundae: "busan", seomyeon: "busan", pangyo: "gg" };
function coversRegion(slug, region) {
  if (slug === region) return true;
  return METRO.has(region) ? slug.startsWith(`${region}-`) : slug === `${CITY[region] ?? "seoul"}-${region}`;
}

export function judgeLocalMatch(sig, ctx) {
  const A = "LOCAL_MATCH";
  if (!ctx.region) return null; // 지역 미선택 → 축 생략
  const label = REGIONS[ctx.region];
  if (!sig) return check(A, UNVERIFIED, "NOT_IN_DATA", msg("이 이름은 GenRank 데이터에서 확인되지 않았습니다.", ctx.week, LIMIT_UNLISTED));
  if (sig.localStores === null) return check(A, UNVERIFIED, "FIELD_UNAVAILABLE", msg("지역 매장 정보를 확인할 수 없어 판정하지 않았습니다.", ctx.week, LIMIT_LOCAL));
  if (sig.localStores.some((slug) => coversRegion(slug, ctx.region))) {
    return check(A, PASS, "LOCAL_STORE_MATCHED", msg(`${label} 지역 매장 데이터와 매칭되었습니다.`, ctx.week, LIMIT_LOCAL));
  }
  if (sig.national) {
    return check(A, WARN, "NATIONAL_ONLY", msg(`전국 단위 브랜드 정보만 확인되었고 ${label} 지역 매장 단위로는 매칭되지 않았습니다.`, ctx.week, LIMIT_LOCAL));
  }
  return check(A, UNVERIFIED, "OUT_OF_REGION", msg(`${label} 지역 매장 데이터에서 확인되지 않았습니다.`, ctx.week, LIMIT_UNLISTED));
}

const JUDGES = {
  OBSERVATION_SCOPE: judgeObservationScope,
  INTENT_EVIDENCE: judgeIntentEvidence,
  WEEKLY_TREND: judgeWeeklyTrend,
  LOCAL_MATCH: judgeLocalMatch,
};

/**
 * brands: extractBrands 결과, signals: Map(id→Signal)
 * 반환: { checks[], axes[], brandStatus: Map(key→status), issueCount }
 */
export function judgeAll(brands, signals, ctx) {
  const checks = [];
  for (const b of brands) {
    const sig = b.id ? signals.get(b.id) ?? null : null;
    for (const { axis } of AXES) {
      const c = JUDGES[axis](sig, sig?.week ? { ...ctx, week: sig.week } : ctx);
      if (c) checks.push({ brand_key: b.key, brand: b.name, ...c });
    }
  }
  const axes = AXES.map(({ axis, label }) =>
    axis === "LOCAL_MATCH" && !ctx.region ? { axis, label, skipped: true, skip_reason: "지역을 선택하지 않아 이 축은 생략했습니다." } : { axis, label, skipped: false }
  );
  const brandStatus = new Map();
  for (const b of brands) {
    const mine = checks.filter((c) => c.brand_key === b.key);
    const status = mine.some((c) => c.status === WARN) ? WARN : mine.length && mine.every((c) => c.status === PASS) ? PASS : UNVERIFIED;
    brandStatus.set(b.key, status);
  }
  const issueCount = {
    warn: checks.filter((c) => c.status === WARN).length,
    unverified: checks.filter((c) => c.status === UNVERIFIED).length,
  };
  return { checks, axes, brandStatus, issueCount };
}
