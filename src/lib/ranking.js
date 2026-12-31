// 핀셋(Pincet) 의사결정 필터링 엔진 — AI 비서가 제안한 후보 안에서만 4축 검증 통과 기준으로
// 베스트 Top 3 · 별점(1~5, 시각 별 아이콘용) · 짧은 한 줄 근거 · 제외됨 사유·보완 힌트를 산출한다.
// GenRank 원천 순위·점수 숫자는 일절 사용하지 않는다.
import { domainOfCategory, unitOfDomain } from "../data/curation.js";

const PASS_SHORT = {
  BROAD_OBSERVATION: "여러 AI 공통 추천",
  INTENT_OBSERVED: "목적 적합",
  WEEKLY_RISE: "최근 관심 상승",
  WEEKLY_STABLE: "꾸준한 추천",
  LOCAL_STORE_MATCHED: "동네 매장 확인",
};

const EXCLUDE_SHORT = {
  WEEKLY_DECLINE_PLACE: "최근 추천 줄어듦 (영업·후기 확인)",
  WEEKLY_DECLINE_PRODUCT: "최근 추천 줄어듦 (성분·품절 확인)",
  OTHER_CONTEXT_ONLY: "다른 용도 위주",
  NARROW_INCLUDES_AUTHOR: "특정 AI 편중",
  NARROW_OBSERVATION: "소수 AI 편중",
  NATIONAL_ONLY: "동네 매장 미확인",
  OUT_OF_REGION: "해당 동네 미확인",
  NOT_IN_DATA: "검증 데이터 없음",
};

const AXIS_MINI_LABEL = {
  OBSERVATION_SCOPE: "AI 공통",
  INTENT_EVIDENCE: "목적",
  WEEKLY_TREND: "추세",
  LOCAL_MATCH: "매장",
};

function resolveDomain(brand, purpose = "") {
  const fromCat = domainOfCategory(brand?.category || "", brand?.category_label || "", purpose);
  if (fromCat === "product" || fromCat === "service") return fromCat;
  if (brand?.domain === "product" || brand?.domain === "service") return brand.domain;
  return "place";
}

function buildExcludeHint(brand, warnChecks, domain) {
  const codes = new Set((warnChecks ?? []).map((c) => c.reason_code));
  if (!brand.matched) {
    return domain === "product"
      ? "공식 판매처·성분·최근 구매 후기 링크를 포함해 다시 요청해 보세요."
      : "정확한 지점명·주소(예: OO역점)와 최근 후기·출처 링크를 포함해 요청해 보세요.";
  }
  if (codes.has("NATIONAL_ONLY") || codes.has("OUT_OF_REGION")) {
    return "가려는 동네의 실제 지점명·주소와 영업시간·출처 링크를 함께 확인해 달라고 요청해 보세요.";
  }
  if (codes.has("WEEKLY_DECLINE")) {
    return domain === "product"
      ? "최근 판매 상태·가격·성분 변경 여부와 공식몰 링크를 확인해 달라고 요청해 보세요."
      : "최근 정상 영업 여부·가격 변동과 최근 방문 후기를 확인해 달라고 요청해 보세요.";
  }
  if (codes.has("OTHER_CONTEXT_ONLY")) {
    return "고르신 목적에 실제로 잘 맞는지 최근 이용 후기로 교차 확인해 달라고 요청해 보세요.";
  }
  return "공식 안내와 최근 실제 후기 출처를 함께 확인해 달라고 요청해 보세요.";
}

/**
 * 한 후보의 4축 checks와 AI 실사 보고 여부를 종합해 별점(1~5), 제외 여부, 한 줄 근거를 만든다.
 * - 원천 숫자 0건: 오직 우리 4축 판정(PASS/WARN/UNVERIFIED) 통과 여부만 사용.
 * - 핵심 축(여러 AI 추천)이 '기록 없음'이거나 미확인 축이 2개 이상이면 최대 3성 상한 적용(별점 모순 방지).
 */
function evaluateCandidate(brand, checks, { agentReport = null, purpose = "" } = {}) {
  const domain = resolveDomain(brand, purpose);
  const mine = (checks ?? []).filter((c) => c.brand_key === brand.key || c.brand === brand.name);
  const passChecks = mine.filter((c) => c.status === "PASS");
  const warnChecks = mine.filter((c) => c.status === "WARN");
  const unvChecks = mine.filter((c) => c.status === "UNVERIFIED");
  const scopeCheck = mine.find((c) => c.axis === "OBSERVATION_SCOPE");
  const coreUnverified = scopeCheck?.status === "UNVERIFIED" || unvChecks.length >= 2;

  const hasAgentProof = Boolean(agentReport && (agentReport.agent_report || agentReport.proof_url));
  const excluded = brand.status === "WARN" || !brand.matched;

  // 시각 별점(1~5): 4축 통과 정도 기반 (GenRank 원천 점수 아님!)
  let stars = 3;
  if (!brand.matched) {
    stars = hasAgentProof ? 3 : 2;
  } else if (warnChecks.length === 0) {
    if (passChecks.length >= 3 && unvChecks.length === 0) stars = 5;
    else if (passChecks.length >= 3 && !coreUnverified) stars = 4;
    else if (passChecks.length >= 2 && !coreUnverified) stars = 4;
    else stars = 3;
  } else if (warnChecks.length === 1) {
    stars = passChecks.length >= 2 && !coreUnverified ? 3 : 2;
  } else {
    stars = 1;
  }
  if (hasAgentProof && !excluded && !coreUnverified && stars < 5 && passChecks.length >= 2) {
    stars = Math.min(5, stars + 1);
  }
  if (coreUnverified && stars > 3) stars = 3;

  const sortRank =
    (excluded ? 0 : 100) +
    stars * 10 +
    passChecks.length * 3 -
    warnChecks.length * 4 -
    unvChecks.length +
    (hasAgentProof ? 2 : 0) +
    (brand.matched ? 1 : 0);

  let shortReason = "";
  if (!excluded) {
    const tags = passChecks.map((c) => PASS_SHORT[c.reason_code]).filter(Boolean).slice(0, 3);
    if (hasAgentProof && tags.length < 3) tags.push("AI 최신 확인");
    if (coreUnverified && tags.length < 3) tags.push("일부 기록 부족");
    shortReason = tags.length ? tags.join(" · ") : "검증 기준 통과";
  } else {
    const reasons = warnChecks
      .map((c) => {
        if (c.reason_code === "WEEKLY_DECLINE") {
          return domain === "product" ? EXCLUDE_SHORT.WEEKLY_DECLINE_PRODUCT : EXCLUDE_SHORT.WEEKLY_DECLINE_PLACE;
        }
        return EXCLUDE_SHORT[c.reason_code];
      })
      .filter(Boolean)
      .slice(0, 2);
    if (!brand.matched) reasons.unshift(EXCLUDE_SHORT.NOT_IN_DATA);
    shortReason = reasons.length ? reasons.join(" · ") : "직접 확인 필요";
  }

  return {
    key: brand.key,
    name: brand.name,
    category_label: brand.category_label || "",
    domain,
    status: brand.status,
    matched: Boolean(brand.matched),
    genrank_link: brand.genrank_link || "",
    stars,
    core_unverified: coreUnverified,
    excluded,
    short_reason: shortReason,
    exclude_reason: excluded ? shortReason : "",
    exclude_hint: excluded ? buildExcludeHint(brand, warnChecks, domain) : "",
    axes_mini: mine.map((c) => ({
      axis: c.axis,
      label: AXIS_MINI_LABEL[c.axis] || c.axis_label || c.axis,
      status: c.status,
    })),
    agent_meta: agentReport
      ? {
          price_hours: agentReport.report_meta?.price_hours || "",
          reservation_stock: agentReport.report_meta?.reservation_stock || "",
          agent_report: agentReport.agent_report || "",
          proof_url: agentReport.proof_url || "",
          assigned_agent: agentReport.assigned_agent || "",
        }
      : null,
    _sort: sortRank,
  };
}

/** #/explore 브랜드 상세에서도 동일한 시각 별점(1~5)을 보여 주기 위한 산출기 (원천 숫자 0건) */
export function starsFromBrandSignal(signal) {
  if (!signal) return 2;
  let pass = 0;
  let warn = 0;
  let unv = 0;
  if (signal.scope === "BROAD") pass += 1;
  else if (signal.scope === "NARROW") warn += 1;
  else unv += 1;

  if (signal.trend === "UP" || signal.trend === "FLAT") pass += 1;
  else if (signal.trend === "DOWN") warn += 1;
  else unv += 1;

  if (Array.isArray(signal.intents) && signal.intents.length > 0) pass += 1;
  else unv += 1;

  const coreUnv = !signal.scope || unv >= 2;
  if (warn >= 2) return 1;
  if (warn === 1) return pass >= 2 && !coreUnv ? 3 : 2;
  if (pass >= 3 && unv === 0) return 5;
  if (pass >= 2 && !coreUnv) return 4;
  return 3;
}

/**
 * 계획 결과(lint result)와 관련 AI 보고 목록을 받아 베스트 Top 3와 제외된 후보 목록으로 정리한다.
 */
export function buildDecisionSummary(lintResult, reports = [], { purpose = "" } = {}) {
  const brands = lintResult?.brands ?? [];
  const checks = lintResult?.checks ?? [];
  const effPurpose = purpose || lintResult?.input?.purpose || "";
  const reportByName = new Map();
  for (const r of reports ?? []) {
    if (r?.status === "done" && r.brand_name) {
      reportByName.set(r.brand_name.toLowerCase(), r);
    }
  }

  const evaluated = brands.map((b) =>
    evaluateCandidate(b, checks, {
      agentReport: reportByName.get(String(b.name || "").toLowerCase()) || null,
      purpose: effPurpose,
    })
  );

  const productCount = evaluated.filter((x) => x.domain === "product").length;
  const planDomain =
    productCount > 0 && productCount >= evaluated.length / 2
      ? "product"
      : effPurpose === "gift" || effPurpose === "health"
        ? "product"
        : "place";

  const passed = evaluated.filter((x) => !x.excluded).sort((a, b) => b._sort - a._sort);
  const excluded = evaluated.filter((x) => x.excluded).sort((a, b) => b._sort - a._sort);

  const strip = ({ _sort, ...rest }, idx) => (idx === undefined ? rest : { ...rest, rank: idx + 1 });
  const topPicks = passed.slice(0, 3).map((item, i) => strip(item, i));
  const extraPassed = passed.slice(3).map((item) => strip(item));
  const excludedList = excluded.map((item) => strip(item));

  return {
    total_candidates: brands.length,
    domain: planDomain,
    unit: unitOfDomain(planDomain),
    top_picks: topPicks,
    extra_passed: extraPassed,
    excluded: excludedList,
  };
}
