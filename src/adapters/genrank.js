// GenRank 어댑터: 원천 응답 → 판정용 내부 신호(Signal).
// - 키(GENRANK_API_KEY)는 Worker secret / .dev.vars 에서만 읽는다. 코드에 키 값을 넣지 않는다.
// - 키가 없으면 샘플 스냅샷으로 동작하고 data_mode="sample"을 표기한다.
// - capability flag가 false인 필드는 억지로 계산하지 않고 해당 축을 UNVERIFIED로 둔다.
// - Signal에는 열거형/불리언만 담는다. 원천 숫자(순위·점수·변동값·개수)는 여기서 끊는다.
import { SAMPLE_SNAPSHOT } from "../data/sample-snapshot.js";
import { SEED_SNAPSHOT } from "../data/seed-snapshot.js";
import { curatedBrandById, curatedSeedBrands, displayCategoryOf, domainOfCategory } from "../data/curation.js";
import { purposesFromQuestionTexts } from "../lib/intent.js";
import { GENRANK_HOME } from "../lib/constants.js";
import { tryConsume } from "../lib/guard.js";
import { getCachedBrandSignal, setCachedBrandSignal } from "../lib/workspace.js";

export const GENRANK_API_BASE = "https://www.genrank.com/api/v2"; // 문서: https://www.genrank.com/data/api
const BROAD_MIN_AIS = 3; // 내부 임계값. 출력에 노출하지 않는다.

export const SAMPLE_NOTICE =
  "샘플 데이터: GenRank API 키 연결 전이라 가상 브랜드로 만든 샘플 스냅샷으로 판정했습니다. 실제 GenRank 측정값이 아닙니다.";
export const LIVE_NOTICE =
  "GenRank API 실데이터로 판정했습니다. 확인되지 않은 항목은 판정 불가로 표시합니다.";
export const SEED_NOTICE =
  "GenRank 실데이터 사전 스냅샷으로 판정했습니다. 실시간 조회가 필요한 항목은 판정 불가로 표시합니다.";

// 2026-12-30 필드 게이트 실측(호출 7건): matrix cells(model_id/trials/mentions),
// overview questions[].models, regions, trend points, rankings previous_rank 확인.
// 목적 축: 카테고리 질문 시드(28개)와 overview 질문 텍스트 키워드로 활성화(2026-12-30).
export const LIVE_CAPABILITIES = {
  aiDistribution: true,
  intentQuestions: true,
  prevWeek: true,
  localStores: true,
};

// GenRank model_id 접두 → 작성 AI 키. 출력에 노출하지 않는다.
const MODEL_TO_AUTHOR = [
  ["openai/", "chatgpt"],
  ["anthropic/", "claude"],
  ["google/gemini", "gemini"],
  ["serpapi/naver", "naver"],
  ["serpapi/google", "google_aio"],
];
export function authorKeyOf(modelId) {
  const hit = MODEL_TO_AUTHOR.find(([prefix]) => String(modelId ?? "").startsWith(prefix));
  return hit ? hit[1] : null;
}

/** overview 응답 → Signal. 원천 숫자는 여기서 열거형으로 끊는다. */
export function signalFromOverview(overview) {
  const entity = overview?.entity ?? {};
  const observed = new Set();
  for (const q of overview?.questions ?? []) {
    for (const m of q.models ?? []) {
      if ((m.mentions ?? 0) > 0) {
        const key = authorKeyOf(m.model_id);
        if (key) observed.add(key);
      }
    }
  }
  let trend = null;
  const points = overview?.trend?.[0]?.points ?? [];
  if (points.length >= 2) {
    const [prev, last] = points.slice(-2);
    if (typeof prev.rank === "number" && typeof last.rank === "number") {
      trend = last.rank > prev.rank ? "DOWN" : last.rank < prev.rank ? "UP" : "FLAT";
    }
  }
  const regionSlugs = (overview?.regions ?? []).map((r) => r.region_slug ?? r.slug).filter(Boolean);
  const seed = entity.id ? curatedBrandById(entity.id) : null;
  const rawCatKey = overview?.categories?.[0]?.key ?? null;
  const rawCatLabel = overview?.categories?.[0]?.name_ko ?? null;
  // 목록·상세·계획 검수의 카테고리 표기가 어긋나지 않도록 정제된 대표 카테고리를 우선한다.
  const catInfo = seed ? displayCategoryOf(seed) : { key: rawCatKey, label: rawCatLabel, domain: domainOfCategory(rawCatKey, rawCatLabel) };
  return {
    id: entity.id ?? null,
    name: entity.name ?? null,
    category: catInfo.key,
    categoryLabel: catInfo.label,
    domain: catInfo.domain,
    intentGroups: SEED_SNAPSHOT.categories[catInfo.key]?.intent_groups ?? SEED_SNAPSHOT.categories[rawCatKey]?.intent_groups ?? null,
    intents: purposesFromQuestionTexts((overview?.questions ?? []).filter((q) => q.status !== "retired").map((q) => q.text)),
    scope: observed.size === 0 ? null : observed.size >= BROAD_MIN_AIS ? "BROAD" : "NARROW",
    observedAis: observed.size ? [...observed] : null,
    trend,
    localStores: regionSlugs,
    national: regionSlugs.length === 0 && (overview?.categories?.length ?? 0) > 0,
    week: /^\d{4}-\d{2}-\d{2}$/.test(overview?.meta?.week_start ?? "") ? overview.meta.week_start : null,
  };
}

/** matrix 행 → 관측 범위 신호 보강. cells의 mentions>0인 AI만 센다. */
export function scopeFromMatrixRow(row) {
  const observed = new Set();
  for (const cell of row?.cells ?? []) {
    if ((cell.mentions ?? 0) > 0) {
      const key = authorKeyOf(cell.model_id);
      if (key) observed.add(key);
    }
  }
  return {
    scope: observed.size === 0 ? null : observed.size >= BROAD_MIN_AIS ? "BROAD" : "NARROW",
    observedAis: observed.size ? [...observed] : null,
  };
}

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
    domain: domainOfCategory(raw.category, cat?.label),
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
    // 샘플 브랜드도 일관되게 검색 파라미터로 연결한다.
    deepLink(name) {
      return name ? `${GENRANK_HOME}/?q=${encodeURIComponent(name)}` : GENRANK_HOME;
    },
  };
}

// 실연동. 사전(dictionary)은 시드 스크립트가 채운 엔티티 목록을 env로 주입받는다.
function liveAdapter(env) {
  const adapter = {
    mode: "live",
    week: env.GENRANK_WEEK_LABEL || SEED_SNAPSHOT.week,
    notice: LIVE_NOTICE,
    capabilities: { ...LIVE_CAPABILITIES },
    dictionary() {
      return env.GENRANK_DICTIONARY ?? curatedSeedBrands();
    },
    async getSignals(ids) {
      const out = new Map();
      const missed = [];
      for (const id of ids) {
        const seed = curatedBrandById(id);
        const cached = await getCachedBrandSignal(env, id, adapter.week);
        if (cached) {
          if (seed) {
            const catInfo = displayCategoryOf(seed);
            out.set(id, { ...cached, category: catInfo.key, categoryLabel: catInfo.label, domain: catInfo.domain });
          } else {
            out.set(id, cached);
          }
          continue;
        }
        const res = await adapter.fetchRaw(`/entities/${encodeURIComponent(id)}/overview?language=ko`);
        if (res.ok) {
          const sig = signalFromOverview(res.data);
          out.set(id, sig);
          await setCachedBrandSignal(env, id, adapter.week, sig);
        } else missed.push(id);
      }
      // GenRank에 닿지 못했거나 하루 조회 한도를 다 쓴 때다. '기록 없음'으로 보이면 사실과 다르므로 저장해 둔 목록의 기록을 쓴다.
      if (missed.length) for (const [id, sig] of await seedAdapter().getSignals(missed)) out.set(id, sig);
      return out;
    },
    deepLink(name) {
      return name ? `${GENRANK_HOME}/?q=${encodeURIComponent(name)}` : GENRANK_HOME;
    },
    // 원천 호출 지점. 일 예산 가드를 통과해야만 호출한다.
    async fetchRaw(path, bucket = "ondemand") {
      if (!tryConsume(bucket)) return { ok: false, reason: "BUDGET_EXHAUSTED" };
      try {
        const res = await fetch(`${GENRANK_API_BASE}${path}`, {
          headers: { authorization: `Bearer ${env.GENRANK_API_KEY}` },
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) return { ok: true, data: await res.json() };
        console.warn("GenRank 응답 오류", res.status);
      } catch (e) {
        console.warn("GenRank 연결 실패", e?.name);
      }
      return { ok: false, reason: "UPSTREAM_ERROR" };
    },
  };
  return adapter;
}

// 실데이터 시드 어댑터: 키 없이도 사전 추출과 주간 추세 판정이 된다.
function seedAdapter() {
  const list = curatedSeedBrands();
  const byId = new Map(list.map((b) => [b.id, b]));
  return {
    mode: "seed",
    week: SEED_SNAPSHOT.week,
    notice: SEED_NOTICE,
    capabilities: { aiDistribution: false, intentQuestions: true, prevWeek: true, localStores: false },
    dictionary() {
      return list;
    },
    async getSignals(ids) {
      const out = new Map();
      for (const id of ids) {
        const b = byId.get(id);
        if (!b) continue;
        out.set(id, {
          id: b.id,
          name: b.name,
          category: b.category,
          categoryLabel: b.categoryLabel ?? SEED_SNAPSHOT.categories[b.category]?.label ?? null,
          domain: b.domain ?? domainOfCategory(b.category, b.categoryLabel),
          intentGroups: SEED_SNAPSHOT.categories[b.category]?.intent_groups ?? null,
          intents: null, // 엔티티별 목적 관측은 실시간 overview가 필요하다
          scope: null,
          observedAis: null,
          trend: b.trend,
          localStores: null,
          national: null,
        });
      }
      return out;
    },
    deepLink(name) {
      return name ? `${GENRANK_HOME}/?q=${encodeURIComponent(name)}` : GENRANK_HOME;
    },
  };
}

/** forceSample: 원클릭 샘플은 키가 있어도 항상 샘플 스냅샷으로 판정한다. */
export function createGenRankAdapter(env = {}, { forceSample = false, snapshot } = {}) {
  if (forceSample) return sampleAdapter(snapshot);
  if (env.GENRANK_API_KEY) return liveAdapter(env);
  return seedAdapter();
}
