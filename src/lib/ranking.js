// 핀셋(Pincet) 의사결정 필터링 엔진 — AI 비서가 제안한 후보 안에서만 4축 검증 통과 기준으로
// 베스트 Top 3 · 별점(1~5, 시각 별 아이콘용) · 짧은 한 줄 근거 · 제외됨 사유를 산출한다.
// GenRank 원천 순위·점수 숫자는 일절 사용하지 않는다.

const PASS_SHORT = {
  BROAD_OBSERVATION: "여러 AI 공통 추천",
  INTENT_OBSERVED: "목적 적합",
  WEEKLY_RISE: "최근 관심 상승",
  WEEKLY_STABLE: "꾸준한 추천",
  LOCAL_STORE_MATCHED: "동네 매장 확인",
};

const EXCLUDE_SHORT = {
  WEEKLY_DECLINE: "최근 추천 감소",
  OTHER_CONTEXT_ONLY: "다른 용도 위주",
  NARROW_INCLUDES_AUTHOR: "특정 AI 편중",
  NARROW_OBSERVATION: "소수 AI 편중",
  NATIONAL_ONLY: "동네 매장 미확인",
  OUT_OF_REGION: "해당 동네 미확인",
  NOT_IN_DATA: "검증 데이터 없음",
};

/**
 * 한 후보의 4축 checks와 AI 실사 보고 여부를 종합해 별점(1~5), 제외 여부, 한 줄 근거를 만든다.
 * - 원천 숫자 0건: 오직 우리 4축 판정(PASS/WARN/UNVERIFIED) 통과 여부만 사용.
 */
function evaluateCandidate(brand, checks, { agentReport = null } = {}) {
  const mine = (checks ?? []).filter((c) => c.brand_key === brand.key || c.brand === brand.name);
  const passChecks = mine.filter((c) => c.status === "PASS");
  const warnChecks = mine.filter((c) => c.status === "WARN");
  const unvChecks = mine.filter((c) => c.status === "UNVERIFIED");

  const hasAgentProof = Boolean(agentReport && (agentReport.agent_report || agentReport.proof_url));

  // 필터링 제외 판단: WARN이 하나라도 있거나, 매칭되지 않은 미등록 후보는 '제외됨'으로 분리
  const excluded = brand.status === "WARN" || !brand.matched;

  // 시각 별점(1~5): 4축 통과 정도 기반 (GenRank 원천 점수 아님!)
  let stars = 3;
  if (!brand.matched) {
    stars = hasAgentProof ? 3 : 2;
  } else if (warnChecks.length === 0) {
    if (passChecks.length >= 3 && unvChecks.length === 0) stars = 5;
    else if (passChecks.length >= 2) stars = 4;
    else stars = 3;
  } else if (warnChecks.length === 1) {
    stars = passChecks.length >= 2 ? 3 : 2;
  } else {
    stars = 1;
  }
  if (hasAgentProof && !excluded && stars < 5 && passChecks.length >= 2) {
    stars = Math.min(5, stars + 1);
  }

  // 정렬용 내부 우선순위 (외부에 원천 점수로 노출하지 않음)
  const sortRank =
    (excluded ? 0 : 100) +
    stars * 10 +
    passChecks.length * 3 -
    warnChecks.length * 4 +
    (hasAgentProof ? 2 : 0) +
    (brand.matched ? 1 : 0);

  // 아주 짧은 한 줄 근거 (최대 3개 태그 조합)
  let shortReason = "";
  if (!excluded) {
    const tags = passChecks.map((c) => PASS_SHORT[c.reason_code]).filter(Boolean).slice(0, 3);
    if (hasAgentProof && tags.length < 3) tags.push("AI 최신 확인");
    shortReason = tags.length ? tags.join(" · ") : "검증 기준 통과";
  } else {
    const reasons = warnChecks.map((c) => EXCLUDE_SHORT[c.reason_code]).filter(Boolean).slice(0, 2);
    if (!brand.matched) reasons.unshift(EXCLUDE_SHORT.NOT_IN_DATA);
    shortReason = reasons.length ? reasons.join(" · ") : "직접 확인 필요";
  }

  return {
    key: brand.key,
    name: brand.name,
    category_label: brand.category_label || "",
    domain: brand.domain || "place",
    status: brand.status,
    matched: Boolean(brand.matched),
    genrank_link: brand.genrank_link || "",
    stars,
    excluded,
    short_reason: shortReason,
    exclude_reason: excluded ? shortReason : "",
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

/**
 * 계획 결과(lint result)와 관련 AI 보고 목록을 받아 베스트 Top 3와 제외된 후보 목록으로 정리한다.
 */
export function buildDecisionSummary(lintResult, reports = []) {
  const brands = lintResult?.brands ?? [];
  const checks = lintResult?.checks ?? [];
  const reportByName = new Map();
  for (const r of reports ?? []) {
    if (r?.status === "done" && r.brand_name) {
      reportByName.set(r.brand_name.toLowerCase(), r);
    }
  }

  const evaluated = brands.map((b) =>
    evaluateCandidate(b, checks, { agentReport: reportByName.get(String(b.name || "").toLowerCase()) || null })
  );

  const passed = evaluated.filter((x) => !x.excluded).sort((a, b) => b._sort - a._sort);
  const excluded = evaluated.filter((x) => x.excluded).sort((a, b) => b._sort - a._sort);

  const strip = ({ _sort, ...rest }, idx) => (idx === undefined ? rest : { ...rest, rank: idx + 1 });
  const topPicks = passed.slice(0, 3).map((item, i) => strip(item, i));
  const extraPassed = passed.slice(3).map((item) => strip(item));
  const excludedList = excluded.map((item) => strip(item));

  return {
    total_candidates: brands.length,
    top_picks: topPicks,
    extra_passed: extraPassed,
    excluded: excludedList,
  };
}
