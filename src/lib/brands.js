// 가게·브랜드 미리 찾아보기 (GenRank 28개 카테고리 · 1,319개 실데이터 브랜드 인덱스 + 실시간 조회).
// 원천 순위·점수 숫자는 절대 반환하지 않으며, 사전 별칭(aliases) 원본 배열도 클라이언트로 보내지 않는다.
import { createGenRankAdapter } from "../adapters/genrank.js";
import { SEED_SNAPSHOT } from "../data/seed-snapshot.js";
import { GENRANK_HOME, PURPOSES, SOURCE } from "./constants.js";
import { PLAIN_TREND, plainBrandSummary } from "./plain.js";
import { getCachedBrandSignal, setCachedBrandSignal } from "./workspace.js";

const byId = new Map(SEED_SNAPSHOT.brands.map((b) => [b.id, b]));

// 카테고리 메타 (이름순 정렬, 순위 없음)
const CATEGORY_COUNTS = new Map();
for (const b of SEED_SNAPSHOT.brands) {
  CATEGORY_COUNTS.set(b.category, (CATEGORY_COUNTS.get(b.category) || 0) + 1);
}

export function listCategories() {
  return Object.entries(SEED_SNAPSHOT.categories)
    .map(([key, cat]) => ({
      key,
      label: cat.label,
      intent_labels: (cat.intent_groups ?? []).map((p) => PURPOSES[p]).filter(Boolean),
      has_brands: (CATEGORY_COUNTS.get(key) || 0) > 0,
    }))
    .filter((c) => c.has_brands)
    .sort((a, b) => a.label.localeCompare(b.label, "ko"));
}

function toPublicItem(b) {
  const cat = SEED_SNAPSHOT.categories[b.category];
  const trendInfo = b.trend ? PLAIN_TREND[b.trend] : null;
  return {
    id: b.id,
    name: b.name,
    category: b.category,
    category_label: cat?.label || b.category,
    trend: b.trend || null,
    trend_label: trendInfo?.label || "기록 준비 중",
    trend_short: trendInfo?.short || "기록 준비 중",
    trend_tone: trendInfo?.tone || "unv",
    intent_labels: (cat?.intent_groups ?? []).map((p) => PURPOSES[p]).filter(Boolean),
    genrank_link: `${GENRANK_HOME}/?q=${encodeURIComponent(b.name)}`,
  };
}

export function searchBrands({ query = "", category = "", trend = "", limit = 24, offset = 0 } = {}) {
  const q = String(query ?? "").trim().toLowerCase();
  const cat = String(category ?? "").trim();
  const tr = String(trend ?? "").trim().toUpperCase();
  const lim = Math.min(Math.max(1, Number(limit) || 24), 60);
  const off = Math.max(0, Number(offset) || 0);

  const hits = [];
  for (const b of SEED_SNAPSHOT.brands) {
    if (cat && b.category !== cat) continue;
    if (tr && b.trend !== tr) continue;
    if (q) {
      const inName = b.name.toLowerCase().includes(q);
      const inAlias = !inName && (b.aliases ?? []).some((a) => String(a).toLowerCase().includes(q));
      const inCat = !inName && !inAlias && (SEED_SNAPSHOT.categories[b.category]?.label || "").toLowerCase().includes(q);
      if (!inName && !inAlias && !inCat) continue;
    }
    hits.push(b);
  }

  return {
    items: hits.slice(off, off + lim).map(toPublicItem),
    has_more: off + lim < hits.length,
    week: SEED_SNAPSHOT.week,
    source: SOURCE,
  };
}

export async function inspectBrand(env, entityId) {
  const seed = byId.get(entityId);
  if (!seed) return null;

  const adapter = createGenRankAdapter(env);
  let signal = null;
  let cached = false;

  if (adapter.mode === "live") {
    signal = await getCachedBrandSignal(env, entityId, adapter.week);
    if (signal) {
      cached = true;
    } else {
      const map = await adapter.getSignals([entityId]);
      signal = map.get(entityId) ?? null;
      if (signal) await setCachedBrandSignal(env, entityId, adapter.week, signal);
    }
  }

  if (!signal) {
    const map = await createGenRankAdapter({}).getSignals([entityId]);
    signal = map.get(entityId) ?? null;
  }

  const publicBase = toPublicItem(seed);
  // observedAis는 내부 판단 전용이므로 절대 외부 응답에 포함하지 않는다.
  const summary = plainBrandSummary(signal, { week: adapter.week, dataMode: adapter.mode });
  return {
    ...publicBase,
    data_mode: adapter.mode,
    cached,
    scope: signal?.scope ?? null,
    trend: signal?.trend ?? seed.trend ?? null,
    national: signal?.national ?? null,
    has_local_stores: Array.isArray(signal?.localStores) && signal.localStores.length > 0,
    summary,
    source: SOURCE,
  };
}
