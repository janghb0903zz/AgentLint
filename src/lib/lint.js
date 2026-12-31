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
import { judgeAll } from "./judge.js";
import { assertNoSourceNumbers } from "./numbers.js";
import { buildPatch, decideNextAction } from "./patch.js";
import { newId } from "./store.js";

const NO_BRAND_NOTICE =
  "인식된 브랜드가 없습니다. 브랜드·매장 이름을 **굵게**, \"따옴표\", 또는 번호 목록으로 표시해 다시 붙여넣어 보세요. 인식되지 않았다고 문제가 없다는 뜻은 아닙니다.";
// LIMITS.MAX_CANDIDATES와 같은 수. 원천 숫자 가드를 지나야 하므로 우리말로 적는다.
const TRUNCATED_NOTICE = "후보가 많아 다섯 곳까지만 확인했어요. 나머지는 이번 확인에 들어가지 않았어요.";

function resolveInput({ text, hint = "", purpose, author_ai, region }) {
  const userPurpose = pickEnum(purpose, PURPOSES);
  const userRegion = pickEnum(region, REGIONS);
  // 목적과 지역은 사용자가 쓴 요청문(hint)에 먼저 드러난다. 거기에 없을 때만 비서의 답에서 찾는다.
  const guess = (table) => guessFromKeywords(hint, table) || guessFromKeywords(text, table);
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
  const extraction = text ? extractBrands(text, dictionary) : resolveItems(input.items, dictionary);
  const ids = extraction.brands.filter((b) => b.id).map((b) => b.id);
  const signals = await adapter.getSignals(ids);

  const ctx = { week: adapter.week, purpose: resolved.purpose, region: resolved.region, authorAi: resolved.author_ai };
  const { checks, axes, brandStatus, issueCount } = judgeAll(extraction.brands, signals, ctx);
  const noBrands = extraction.brands.length === 0;

  let next_action = decideNextAction(issueCount);
  let patch = buildPatch({ brands: extraction.brands, checks, ctx, week: adapter.week });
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
        `(핀셋 확인 · GenRank ${adapter.week} 측정 기준 · ${SOURCE})`,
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
    return {
      key: b.key,
      name: b.name,
      matched: Boolean(sig),
      category_label: catLabel,
      domain,
      status,
      status_label: STATUS_LABEL[status],
      verdict_reason,
      genrank_link: adapter.deepLink(b.name),
    };
  });

  const result = {
    schema_version: SCHEMA_VERSION,
    id: resultId,
    source: SOURCE,
    data_mode: adapter.mode,
    data_notice: adapter.notice,
    data_week: adapter.week,
    input: resolved,
    next_action,
    next_action_label: NEXT_ACTION_LABEL[next_action],
    issue_count: issueCount,
    issue_summary: `확인 필요 ${issueCount.warn}건 · 판정 불가 ${issueCount.unverified}건`,
    notice: noBrands ? NO_BRAND_NOTICE : extraction.truncated ? TRUNCATED_NOTICE : null,
    skipped: extraction.skipped,
    brands,
    axes,
    checks,
    patch: { ...patch, skill_md_url: `${origin}/SKILL.md` },
    report_url: `${origin}/lint/${resultId}`,
    genrank_link: adapter.deepLink(""),
  };
  if (text && includeSegments) result.segments = buildSegments(text, extraction.spans);

  const allowStrings = [...extraction.brands.flatMap((b) => [b.name, b.surface]), ...extraction.skipped];
  assertNoSourceNumbers(result, { allowStrings });
  return result;
}

/** 공유용 요약: 원문 조각 제거. */
export function toSharedSummary(result) {
  const { segments, ...rest } = result;
  return { ...rest, shared: true };
}
