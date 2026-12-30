// GenRank 어댑터: 원천 응답 → 판정용 내부 신호(Signal).
// - 키(GENRANK_API_KEY)는 Worker secret / .dev.vars 에서만 읽는다. 코드에 키 값을 넣지 않는다.
// - 키가 없으면 샘플 스냅샷으로 동작하고 data_mode="sample"을 표기한다.
// - capability flag가 false인 필드는 억지로 계산하지 않고 해당 축을 UNVERIFIED로 둔다.
// - Signal에는 열거형/불리언만 담는다. 원천 숫자(순위·점수·변동값·개수)는 여기서 끊는다.
import { SAMPLE_SNAPSHOT } from "../data/sample-snapshot.js";
import { GENRANK_HOME } from "../lib/constants.js";
import { tryConsume } from "../lib/guard.js";

export const GENRANK_API_BASE = "https://www.genrank.com/api/v2"; // 문서: https://www.genrank.com/data/api
const BROAD_MIN_AIS = 3; // 내부 임계값. 출력에 노출하지 않는다.

export const SAMPLE_NOTICE =
  "샘플 데이터: GenRank API 키 연결 전이라 가상 브랜드로 만든 샘플 스냅샷으로 판정했습니다. 실제 GenRank 측정값이 아닙니다.";
export const LIVE_NOTICE =
  "GenRank API 연결됨: 응답 필드 매핑을 확인하는 중이며, 확인되지 않은 항목은 판정 불가로 표시합니다.";

/** 원천 브랜드 레코드 → Signal. 필드가 없으면 null(=미확인). */
export function toSignal(raw, snapshot) {
  const caps = snapshot.capabilities ?? {};
  const cat = snapshot.categories?.[raw.category] ?? null;
  const has = (k) => Object.prototype.hasOwnProperty.call(raw, k) && raw[k] !== null && raw[k] !== undefined;

  let scope = null;
  let observedAis = null;
  if (caps.aiDistribution && has("ai_observed") && Array.isArray(raw.ai_observed) && raw.ai_observed.length > 0) {
    scope = raw.ai_observed.length >= BROAD_MIN_AIS ? "BROAD" : "NARROW";
    observedAis = [...raw.ai_observed]; // 작성 AI 포함 여부 판단용. 출력 금지.
  }

  let trend = null;
  if (caps.prevWeek && has("weekly_delta") && typeof raw.weekly_delta === "number") {
    trend = raw.weekly_delta < 0 ? "DOWN" : raw.weekly_delta > 0 ? "UP" : "FLAT";
  }

  return {
    id: raw.id,
    name: raw.name,
    category: raw.category ?? null,
    categoryLabel: cat?.label ?? null,
    intentGroups: caps.intentQuestions && cat ? [...(cat.intent_groups ?? [])] : null,
    intents: caps.intentQuestions && has("intent_observed") ? [...raw.intent_observed] : null,
    scope,
    observedAis,
    trend,
    localStores: caps.localStores && has("region_stores") ? [...raw.region_stores] : null,
    national: caps.localStores && has("national") ? Boolean(raw.national) : null,
  };
}

function sampleAdapter(snapshot = SAMPLE_SNAPSHOT) {
  const byId = new Map(snapshot.brands.map((b) => [b.id, b]));
  return {
    mode: "sample",
    week: snapshot.week,
    notice: SAMPLE_NOTICE,
    capabilities: { ...snapshot.capabilities },
    dictionary() {
      return snapshot.brands.map((b) => ({ id: b.id, name: b.name, aliases: b.aliases }));
    },
    async getSignals(ids) {
      const out = new Map();
      for (const id of ids) {
        const raw = byId.get(id);
        if (raw) out.set(id, toSignal(raw, snapshot));
      }
      return out;
    },
    // 샘플 브랜드는 가상이므로 GenRank 홈으로만 연결한다.
    deepLink() {
      return GENRANK_HOME;
    },
  };
}

// 실연동 골격. 키 발급 후 실제 응답 필드를 확인해 mapBrandRecord만 채운다.
function liveAdapter(env) {
  const capabilities = { aiDistribution: false, intentQuestions: false, prevWeek: false, localStores: false };
  return {
    mode: "live",
    week: env.GENRANK_WEEK_LABEL || "측정 주 확인 중",
    notice: LIVE_NOTICE,
    capabilities,
    // TODO(키 발급 후): 별칭 검색 API 결과를 D1 brand_alias 테이블로 캐시해 사전을 만든다.
    dictionary() {
      return [];
    },
    async getSignals() {
      return new Map();
    },
    deepLink(name) {
      return name ? `${GENRANK_HOME}/?q=${encodeURIComponent(name)}` : GENRANK_HOME;
    },
    // 원천 호출 지점. 일 예산 가드를 통과해야만 호출한다.
    async fetchRaw(path, bucket = "ondemand") {
      if (!tryConsume(bucket)) return { ok: false, reason: "BUDGET_EXHAUSTED" };
      const res = await fetch(`${GENRANK_API_BASE}${path}`, {
        headers: { authorization: `Bearer ${env.GENRANK_API_KEY}` },
      });
      if (!res.ok) return { ok: false, reason: "UPSTREAM_ERROR" };
      return { ok: true, data: await res.json() };
    },
  };
}

/** forceSample: 원클릭 샘플은 키가 있어도 항상 샘플 스냅샷으로 판정한다. */
export function createGenRankAdapter(env = {}, { forceSample = false, snapshot } = {}) {
  if (!forceSample && env.GENRANK_API_KEY) return liveAdapter(env);
  return sampleAdapter(snapshot);
}
