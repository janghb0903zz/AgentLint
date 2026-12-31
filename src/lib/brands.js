// 가게·브랜드 미리 찾아보기 (정제된 실데이터 브랜드 인덱스 + 실시간 D1 캐시 단일 소스 동기화).
// 원천 순위·점수 숫자는 절대 반환하지 않으며, 사전 별칭(aliases) 원본 배열도 클라이언트로 보내지 않는다.
import { createGenRankAdapter } from "../adapters/genrank.js";
import {
  INTENT_DISPLAY_OVERRIDES,
  curatedBrandById,
  curatedSeedBrands,
  findUnlistedKnown,
} from "../data/curation.js";
import { SEED_SNAPSHOT } from "../data/seed-snapshot.js";
import { GENRANK_HOME, PURPOSES, SOURCE } from "./constants.js";
import { PLAIN_TREND, plainBrandSummary } from "./plain.js";
import { starsFromBrandSignal } from "./ranking.js";
import { getCachedBrandSignal, getCachedBrandSignalsBatch, setCachedBrandSignal } from "./workspace.js";

export function listCategories() {
  const byKey = new Map();
  for (const b of curatedSeedBrands()) {
    if (!byKey.has(b.category)) {
      const cat = SEED_SNAPSHOT.categories[b.category];
      byKey.set(b.category, {
        key: b.category,
        label: b.categoryLabel || cat?.label || b.category,
        domain: b.domain,
        intent_labels: (cat?.intent_groups ?? []).map((p) => PURPOSES[p]).filter(Boolean),
      });
    }
  }
  return [...byKey.values()].sort((a, b) => a.label.localeCompare(b.label, "ko"));
}

function toPublicItem(b, cachedSig = null) {
  const effectiveTrend = cachedSig ? cachedSig.trend : b.trend;
  const trendKey = effectiveTrend && PLAIN_TREND[effectiveTrend] ? effectiveTrend : "NONE";
  const trendInfo = PLAIN_TREND[trendKey];
  const rawIntents =
    Object.prototype.hasOwnProperty.call(INTENT_DISPLAY_OVERRIDES, b.id)
      ? INTENT_DISPLAY_OVERRIDES[b.id]
      : SEED_SNAPSHOT.categories[b.category]?.intent_groups ?? [];
  return {
    id: b.id,
    name: b.name,
    category: b.category,
    category_label: b.categoryLabel,
    domain: b.domain,
    trend: trendKey === "NONE" ? null : trendKey,
    trend_key: trendKey,
    trend_label: trendInfo.label,
    trend_short: trendInfo.short,
    trend_tone: trendInfo.tone,
    live_synced: Boolean(cachedSig),
    intent_labels: rawIntents.map((p) => PURPOSES[p]).filter(Boolean),
    genrank_link: `${GENRANK_HOME}/?q=${encodeURIComponent(b.name)}`,
  };
}

export async function searchBrands(env, { query = "", category = "", trend = "", limit = 24, offset = 0 } = {}) {
  const q = String(query ?? "").trim().toLowerCase();
  const cat = String(category ?? "").trim();
  const tr = String(trend ?? "").trim().toUpperCase();
  const lim = Math.min(Math.max(1, Number(limit) || 24), 60);
  const off = Math.max(0, Number(offset) || 0);

  const adapter = createGenRankAdapter(env);
  const all = curatedSeedBrands();
  const candidates = [];
  for (const b of all) {
    if (cat && b.category !== cat) continue;
    if (q) {
      const inName = b.name.toLowerCase().includes(q);
      const inAlias = !inName && (b.aliases ?? []).some((a) => String(a).toLowerCase().includes(q));
      const inCat = !inName && !inAlias && (b.categoryLabel || "").toLowerCase().includes(q);
      if (!inName && !inAlias && !inCat) continue;
    }
    candidates.push(b);
  }

  // 목록·필터·상세 모두 동일한 adapter.week 기준의 D1 캐시를 전체 후보에 일괄 적용해 3중 불일치 원천 차단!
  const allIds = candidates.map((b) => b.id);
  const cachedMap = await getCachedBrandSignalsBatch(env, allIds, adapter.week);

  const filtered = tr
    ? candidates.filter((b) => {
        const sig = cachedMap.get(b.id);
        const eff = sig ? sig.trend : b.trend;
        const key = eff && PLAIN_TREND[eff] ? eff : "NONE";
        return key === tr;
      })
    : candidates;

  const items = filtered.slice(off, off + lim).map((b) => toPublicItem(b, cachedMap.get(b.id) ?? null));
  const unlisted_matches =
    q && items.length === 0
      ? findUnlistedKnown(q).map((u) => ({
          name: u.name,
          category_label: u.categoryLabel,
          domain: u.domain,
          reason: "아직 GenRank 측정 분야에 등록되지 않은 브랜드예요. 내 AI 비서에게 최신 후기와 공식 정보를 바로 요청할 수 있어요.",
        }))
      : [];

  return {
    items,
    unlisted_matches,
    has_more: off + lim < filtered.length,
    week: adapter.week,
    source: SOURCE,
  };
}

export async function inspectBrand(env, entityId) {
  const seed = curatedBrandById(entityId);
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

  const publicBase = toPublicItem(seed, signal);
  const intentOverride = Object.prototype.hasOwnProperty.call(INTENT_DISPLAY_OVERRIDES, entityId)
    ? INTENT_DISPLAY_OVERRIDES[entityId]
    : null;
  const summary = plainBrandSummary(signal, {
    week: adapter.week,
    dataMode: adapter.mode,
    domain: seed.domain,
    intentOverride,
  });

  return {
    ...publicBase,
    data_mode: adapter.mode,
    week: adapter.week,
    cached,
    stars: starsFromBrandSignal(signal),
    scope: signal?.scope ?? null,
    trend: summary.trend_key === "NONE" ? null : summary.trend_key,
    trend_key: summary.trend_key,
    trend_short: summary.trend_short,
    trend_tone: summary.trend_tone,
    national: signal?.national ?? null,
    has_local_stores: Array.isArray(signal?.localStores) && signal.localStores.length > 0,
    summary,
    source: SOURCE,
  };
}
