// 검수 오케스트레이터: 추출 → 어댑터 신호 → 4축 판정 → 교정 패치 → 숫자 가드.
import { createGenRankAdapter } from "../adapters/genrank.js";
import { domainOfCategory } from "../data/curation.js";
import {
  AUTHOR_AIS,
  NEXT_ACTION,
  NEXT_ACTION_LABEL,
  PURPOSE_KEYWORDS,
  PURPOSES,
  REGION_KEYWORDS,
  REGIONS,
  SCHEMA_VERSION,
  SOURCE,
  STATUS_LABEL,
} from "./constants.js";
import { buildSegments, extractBrands, guessFromKeywords, resolveItems } from "./extract.js";
import { pickEnum } from "./guard.js";
import { BRAND_FLAG_LABEL, brandFlag, flagOfCheck, judgeAll, signalStrength } from "./judge.js";
import { assertNoSourceNumbers } from "./numbers.js";
import { buildPatch, decideNextAction } from "./patch.js";
import { newId } from "./store.js";

/** 후보를 고르는 규칙의 이름. 규칙이 바뀌면 이름도 바꾼다. 예전 규칙으로 만든 결과를 다시 계산하는 데 쓴다(workspace.js). */
export const RULES = "long-names";

// 지역 이름이 든 음식 이름. "대구탕 맛집"은 대구에 있는 가게를 찾는 말이 아니다.
const FOOD_NOT_PLACE = /대구\s?(탕|찜|뽈\S*|머리\S*|지리|전|살)|제주(산|\s?흑돼지|\s?갈치)/g;

const NO_BRAND_NOTICE =
  "인식된 브랜드가 없습니다. 브랜드·매장 이름을 **굵게**, \"따옴표\", 또는 번호 목록으로 표시해 다시 붙여넣어 보세요. 인식되지 않았다고 문제가 없다는 뜻은 아닙니다.";
// LIMITS.MAX_CANDIDATES와 같은 수. 원천 숫자 가드를 지나야 하므로 우리말로 적는다.
const TRUNCATED_NOTICE = "후보가 많아 다섯 곳까지만 확인했어요. 나머지는 이번 확인에 들어가지 않았어요.";
// 신선도: GenRank 기록은 주 단위로 모아 갱신된다. 실시간 순위·영업 정보로 읽히지 않게 응답마다 함께 보낸다.
export const FRESHNESS_NOTICE =
  "GenRank 추천 기록은 매주 한 번 모아 갱신하는 주간 배치 데이터예요. 실시간 정보가 아니어서 이번 주에 생긴 변화나 영업 상태는 반영되지 않을 수 있어요.";

function resolveInput({ text, hint = "", purpose, author_ai, region }) {
  const userPurpose = pickEnum(purpose, PURPOSES);
  const userRegion = pickEnum(region, REGIONS);
  // 목적과 지역은 사용자가 쓴 요청문(hint)에서만 짐작한다. 비서의 답에 나온 말은 사용자가 정한 조건이 아니다.
  // 요청문 없이 계획 글만 받았을 때는 그 글이 곧 사용자의 계획이다.
  const own = (hint.trim() || text).replace(FOOD_NOT_PLACE, "");
  const guess = (table) => guessFromKeywords(own, table);
  const autoPurpose = userPurpose ? "" : guess(PURPOSE_KEYWORDS);
  const autoRegion = userRegion ? "" : guess(REGION_KEYWORDS);
  const p = userPurpose || autoPurpose;
  const r = userRegion || autoRegion;
  const a = pickEnum(author_ai, AUTHOR_AIS) || "unknown";
  return {
    author_ai: a,
    author_ai_label: AUTHOR_AIS[a],
    purpose: p,
    purpose_label: p ? PURPOSES[p] : "미지정",
    purpose_source: userPurpose ? "user" : autoPurpose ? "auto" : "none",
    region: r,
    region_label: r ? REGIONS[r] : "미선택",
    region_source: userRegion ? "user" : autoRegion ? "auto" : "none",
  };
}

/**
 * @param {object} input { text?, items?, hint?, purpose?, author_ai?, region? } hint: 사용자가 쓴 요청문
 * @param {object} opts { env, origin, id?, forceSample?, includeSegments? }
 */
export async function runLint(input, { env = {}, origin = "", id, forceSample = false, includeSegments = true } = {}) {
  const adapter = createGenRankAdapter(env, { forceSample });
  const text = typeof input.text === "string" ? input.text : "";
  const resolved = resolveInput({ ...input, text });
  const dictionary = adapter.dictionary();
  const request = typeof input.hint === "string" ? input.hint : "";
  const extraction = text ? extractBrands(text, dictionary, { request }) : resolveItems(input.items, dictionary, { request });
  const ids = extraction.brands.filter((b) => b.id).map((b) => b.id);
  const signals = await adapter.getSignals(ids);

  // 어댑터에 적힌 주는 목록을 만든 때의 것이다. 실제로 받은 기록이 더 새것이면 그 주를 쓴다.
  const week = [adapter.week, ...[...signals.values()].map((s) => s.week).filter(Boolean)].sort().at(-1);
  const ctx = { week, purpose: resolved.purpose, region: resolved.region, authorAi: resolved.author_ai };
  const { checks, axes, brandStatus, issueCount } = judgeAll(extraction.brands, signals, ctx);
  const noBrands = extraction.brands.length === 0;

  let next_action = decideNextAction(issueCount);
  let patch = buildPatch({ brands: extraction.brands, checks, ctx, week });
  if (noBrands) {
    next_action = NEXT_ACTION.ASK_USER;
    patch = {
      ...patch,
      reask_prompt: [
        "방금 짜 준 계획을 실행하기 전에 다시 정리해 줘.",
        "",
        "[확인 요청]",
        "- 계획에 나오는 브랜드·매장·제품 이름을 정확한 공식 명칭으로 번호 목록에 적어 줘.",
        "- 각 항목마다 추천한 근거와 그 출처를 함께 적어 줘.",
        "- 확인할 수 없는 정보는 '확인 불가'로 표시해 줘.",
        "",
        `(핀셋 확인 · GenRank ${week} 측정 기준 · ${SOURCE})`,
      ].join("\n"),
    };
  }

  const resultId = id || newId();
  const brands = extraction.brands.map((b) => {
    const sig = b.id ? signals.get(b.id) : null;
    const status = brandStatus.get(b.key);
    const catLabel = sig?.categoryLabel ?? b.categoryLabel ?? null;
    const domain = sig?.domain ?? b.domain ?? domainOfCategory(sig?.category, catLabel, resolved.purpose);
    const mine = checks.filter((c) => c.brand_key === b.key);
    const hasPass = mine.some((c) => c.status === "PASS");
    const hasWarn = mine.some((c) => c.status === "WARN");
    const onlyUnvPurpose = !hasWarn && hasPass && mine.filter((c) => c.status === "UNVERIFIED").every((c) => c.axis === "INTENT_EVIDENCE");
    const verdict_reason = !sig
      ? "AI 추천 기록에 아직 등록되지 않은 이름이라 직접 확인이 필요해요."
      : status === "PASS"
        ? "확인된 항목이 모두 고르게 괜찮아요."
        : hasWarn
          ? "실행 전에 한 번 더 살펴볼 항목이 있어요."
          : onlyUnvPurpose
            ? "다른 항목은 괜찮지만, 고르신 목적 기록이 비어 있어 직접 확인으로 표시했어요."
            : "일부 항목의 기록이 아직 부족해 직접 확인이 필요해요.";
    // 같은 '직접 확인'이라도 DB 미등록(NOT_LISTED)과 추천 하락·편향 감지(RISK_SIGNAL)는 다르게 다뤄야 한다.
    const flag = brandFlag(mine, Boolean(sig));
    return {
      key: b.key,
      name: b.name,
      matched: Boolean(sig),
      category_label: catLabel,
      domain,
      status,
      status_label: STATUS_LABEL[status],
      verdict_reason,
      flag,
      flag_label: BRAND_FLAG_LABEL[flag],
      signals: [...new Set(mine.map(flagOfCheck).filter((f) => f !== "NONE"))],
      signal_strength: signalStrength(sig, mine),
      genrank_link: adapter.deepLink(b.name),
      ...(b.evidence ? { evidence: b.evidence } : {}),
    };
  });

  const result = {
    schema_version: SCHEMA_VERSION,
    rules: RULES,
    id: resultId,
    source: SOURCE,
    data_mode: adapter.mode,
    data_notice: adapter.notice,
    data_week: week,
    freshness: { cadence: "WEEKLY_BATCH", realtime: false, data_week: week, notice: FRESHNESS_NOTICE },
    input: resolved,
    next_action,
    next_action_label: NEXT_ACTION_LABEL[next_action],
    issue_count: issueCount,
    issue_summary: `확인 필요 ${issueCount.warn}건 · 판정 불가 ${issueCount.unverified}건`,
    notice: noBrands ? NO_BRAND_NOTICE : extraction.truncated ? TRUNCATED_NOTICE : null,
    skipped: extraction.skipped,
    unread: extraction.unread,
    brands,
    axes,
    checks,
    patch: { ...patch, skill_md_url: `${origin}/SKILL.md` },
    report_url: `${origin}/lint/${resultId}`,
    genrank_link: adapter.deepLink(""),
  };
  if (text && includeSegments) result.segments = buildSegments(text, extraction.spans);

  const allowStrings = [...extraction.brands.flatMap((b) => [b.name, b.surface]), ...extraction.skipped, ...extraction.unread];
  assertNoSourceNumbers(result, { allowStrings });
  return result;
}

/** 공유용 요약: 원문 조각, 이름을 읽지 못한 줄, 비서가 답에 적은 링크를 뺀다. 링크가 본인만 보는 문서일 수 있다. */
export function toSharedSummary(result) {
  const { segments, unread, ...rest } = result;
  const brands = rest.brands.map((b) => (b.evidence ? { ...b, evidence: { ...b.evidence, source_url: "" } } : b));
  return { ...rest, brands, shared: true };
}
