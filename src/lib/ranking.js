// 핀셋(Pincet)의 순위 계산은 여기 한 곳에만 둔다. AI 비서가 제안한 후보 안에서만 고른 곳(top_picks·extra_passed)과
// 확인이 더 필요한 곳(excluded)을 나누고 짧은 이유를 붙인다. 화면은 이 결과를 그대로 그린다.
// stars(1~5)는 정렬과 외부 연동용 값이다. 원천 점수로 오해할 수 있어 화면에는 보여 주지 않는다.
// GenRank 원천 순위·점수 숫자는 일절 사용하지 않는다.
// 고른 까닭(basis)은 둘이다. record는 GenRank 기록으로 확인한 곳, answer는 기록은 없지만 비서가 주소와 출처를 함께 찾아 온 곳.
// 동네 가게는 GenRank에 거의 없어서, 기록이 없다고 모두 빼면 "명동 횟집" 같은 요청에는 고를 곳이 남지 않는다.
import { domainOfCategory, unitOfDomain } from "../data/curation.js";

const PASS_SHORT = {
  BROAD_OBSERVATION: "여러 AI가 추천",
  INTENT_OBSERVED: "목적에 맞음",
  WEEKLY_RISE: "추천이 늘고 있음",
  WEEKLY_STABLE: "꾸준히 추천됨",
  LOCAL_STORE_MATCHED: "동네 매장 있음",
};

const EXCLUDE_SHORT = {
  WEEKLY_DECLINE: "추천이 줄고 있음",
  OTHER_CONTEXT_ONLY: "다른 용도로 추천됨",
  NARROW_INCLUDES_AUTHOR: "일부 AI만 추천",
  NARROW_OBSERVATION: "일부 AI만 추천",
  NATIONAL_ONLY: "동네 매장은 확인 필요",
  OUT_OF_REGION: "동네 매장 기록 없음",
  NOT_IN_DATA: "추천 기록 없음",
};

/**
 * 고른 곳에서 뺄 만한 경고인지 본다. GenRank에는 동네 매장 기록이 드물어서, 그 기록이 없다는 이유만으로 빼면
 * 지역이 들어간 요청은 고른 곳이 거의 남지 않는다. 빼지 않는 대신 '동네 매장은 확인 필요' 표시는 남긴다.
 */
export function blocksPick(check) {
  return check.status === "WARN" && check.reason_code !== "NATIONAL_ONLY";
}

/** 기록이 없는 후보를 비서의 답만 보고 고를 수 있는지. 어디서 확인했는지(출처)와 실제로 있는 곳인지(주소·가격)가 함께 있어야 한다. */
function backedByAnswer(brand, domain, report) {
  const e = brand.evidence;
  const source = Boolean(e?.source || report?.proof_url);
  return source && Boolean((domain === "product" ? e?.price : e?.address) || report?.agent_report);
}

const AXIS_MINI_LABEL = {
  OBSERVATION_SCOPE: "여러 AI 추천",
  INTENT_EVIDENCE: "목적",
  WEEKLY_TREND: "최근 흐름",
  LOCAL_MATCH: "동네 매장",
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
  const basis = brand.matched ? "record" : "answer";
  const excluded = brand.matched ? warnChecks.some(blocksPick) : !backedByAnswer(brand, domain, agentReport);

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
    (excluded ? 0 : basis === "record" ? 200 : 100) +
    stars * 10 +
    passChecks.length * 3 -
    warnChecks.length * 4 -
    unvChecks.length +
    (hasAgentProof ? 2 : 0) +
    (brand.matched ? 1 : 0);

  let shortReason = "";
  if (!excluded && basis === "answer") {
    shortReason = domain === "product" ? "비서가 가격과 출처를 찾음" : "비서가 주소와 출처를 찾음";
  } else if (!excluded) {
    const tags = passChecks.map((c) => PASS_SHORT[c.reason_code]).filter(Boolean).slice(0, 3);
    if (hasAgentProof && tags.length < 3) tags.push("비서가 최신 정보 확인");
    if (coreUnverified && tags.length < 3) tags.push("일부 기록 없음");
    if (warnChecks.length) tags.push(EXCLUDE_SHORT.NATIONAL_ONLY);
    shortReason = tags.length ? tags.join(" · ") : "문제가 확인되지 않음";
  } else {
    const reasons = warnChecks
      .map((c) => EXCLUDE_SHORT[c.reason_code])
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
    basis,
    // DB 미등록(NOT_LISTED)인지 추천 하락·편향(RISK_SIGNAL)인지. 예전에 저장한 결과에는 없어서 빈 값이면 화면이 matched로 짐작한다.
    flag: brand.flag || "",
    evidence: brand.evidence ?? null,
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

/** 브랜드 상세 API의 stars 값. 위와 같은 이유로 화면에는 보여 주지 않는다. */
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
 * 확인 결과(lint result)와 비서의 보고를 받아 고른 곳과 확인이 더 필요한 곳으로 나눈다.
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
