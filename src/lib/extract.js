// 브랜드 추출: 룰 + 별칭 사전 최장일치.
// - 사전은 어댑터가 서버 내부에서만 제공한다. 클라이언트로 보내지 않는다.
// - 구조 패턴(볼드/따옴표/번호 리스트) 후보 중 사전에 없는 것은 matched=false → 모든 축 UNVERIFIED.
// - 후보는 최대 LIMITS.MAX_CANDIDATES개.
import { LIMITS } from "./constants.js";
import { UNLISTED_KNOWN_BRANDS } from "../data/curation.js";

const WORD = /[A-Za-z0-9가-힣]/;
const LATIN = /[A-Za-z0-9]/;
const STOPWORDS = new Set(["추천", "팁", "주의", "참고", "예산", "요약", "코스", "정리", "tip", "note", "주의사항", "결론", "예약"]);
const KEY_LETTERS = "abcdefghijklmnopqrstuvwxyz";

export function brandKey(i) {
  return `brand-${KEY_LETTERS[i] ?? "z"}`;
}

function buildIndex(dictionary) {
  const entries = [];
  for (const b of dictionary) {
    const names = new Set([b.name, ...(b.aliases ?? [])]);
    for (const a of names) {
      const alias = String(a).trim().toLowerCase();
      if (alias.length >= 2) entries.push({ alias, id: b.id, name: b.name });
    }
  }
  entries.sort((x, y) => y.alias.length - x.alias.length);
  const byFirst = new Map();
  for (const e of entries) {
    const c = e.alias[0];
    if (!byFirst.has(c)) byFirst.set(c, []);
    byFirst.get(c).push(e);
  }
  return byFirst;
}

/** 사전 최장일치. 반환: [{start,end,id,name,surface}] */
export function matchDictionary(text, dictionary) {
  const lower = text.toLowerCase();
  const byFirst = buildIndex(dictionary);
  const out = [];
  let i = 0;
  while (i < lower.length) {
    const prev = i > 0 ? lower[i - 1] : "";
    const list = byFirst.get(lower[i]);
    let hit = null;
    if (list && !(prev && WORD.test(prev))) {
      for (const e of list) {
        if (!lower.startsWith(e.alias, i)) continue;
        const next = lower[i + e.alias.length] ?? "";
        const lastIsLatin = LATIN.test(e.alias[e.alias.length - 1]);
        // 한국어 조사는 뒤에 붙을 수 있으므로 라틴 문자 연속만 막는다.
        if (next && lastIsLatin && LATIN.test(next)) continue;
        hit = e;
        break; // 길이 내림차순이므로 첫 일치가 최장
      }
    }
    if (hit) {
      out.push({ start: i, end: i + hit.alias.length, id: hit.id, name: hit.name, surface: text.slice(i, i + hit.alias.length) });
      i += hit.alias.length;
    } else {
      i += 1;
    }
  }
  return out;
}

function cleanCandidate(s) {
  return s
    .replace(/[*_`#>]/g, "")
    .replace(/^["“”「『‘’\s]+|["“”」』‘’\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// 번호 목록 머리말에 자주 오는 일반 명사. 모든 단어가 여기 속하면 브랜드 후보가 아니다.
const GENERIC = new Set(
  "아침 점심 저녁 브런치 식사 디저트 간식 마무리 시작 카페 바 술집 산책 이동 휴식 쇼핑 숙소 일정 오전 오후 밤 첫째 둘째 셋째 다음 마지막 선물 영양제 제품 장소 맛집 전시 공연 활동 체크리스트 준비물 차 차편 교통".split(" ")
);

function plausibleName(s) {
  if (s.length < 2 || s.length > 20) return false;
  if (STOPWORDS.has(s.toLowerCase())) return false;
  const words = s.split(" ");
  if (words.length > 3) return false;
  if (words.every((w) => GENERIC.has(w) || STOPWORDS.has(w))) return false;
  if (/^\d/.test(s)) return false;
  if (/(요|다|니다|세요|까|죠)[.!?]?$/.test(s)) return false; // 문장은 후보가 아니다
  return /[A-Za-z가-힣]/.test(s);
}

/** 구조 패턴 후보: 볼드, 따옴표, 번호 리스트 머리말. 반환: [{start,surface}] */
export function structuralCandidates(text) {
  const out = [];
  const push = (raw, start) => {
    const s = cleanCandidate(raw);
    if (plausibleName(s)) out.push({ start, surface: s });
  };
  for (const m of text.matchAll(/\*\*([^*\n]{2,40})\*\*|__([^_\n]{2,40})__/g)) push(m[1] ?? m[2], m.index);
  for (const m of text.matchAll(/["“「『‘]([^"“”「」『』‘’\n]{2,30})["”」』’]/g)) push(m[1], m.index);
  for (const m of text.matchAll(/^[ \t]*\d{1,2}[.)][ \t]+(.+)$/gm)) {
    const head = m[1].split(/\s[-—–]\s|[:：(（,，|—–]/)[0];
    push(head, m.index);
  }
  return out;
}

/**
 * 원문에서 판정 대상 브랜드를 고른다.
 * 반환: { brands:[{key,id,name,surface,matched,domain?,categoryLabel?}], spans:[{start,end,key}], truncated, skipped:[이름] }
 */
export function extractBrands(text, dictionary, { max = LIMITS.MAX_CANDIDATES } = {}) {
  const dictHits = matchDictionary(text, dictionary);
  const candidates = structuralCandidates(text);

  // 측정 분야 미수록 대표 한국 브랜드(올리브영, 무신사 등)도 자연어에서 놓치지 않고 '직접 확인' 후보로 포착
  const knownDict = UNLISTED_KNOWN_BRANDS.map((b, i) => ({ id: `unlisted-${i}`, name: b.name, aliases: b.aliases, domain: b.domain, categoryLabel: b.categoryLabel }));
  const knownById = new Map(knownDict.map((b) => [b.id, b]));
  const knownHits = matchDictionary(text, knownDict);

  const matched = new Map(); // id -> {first, name, surface}
  for (const h of dictHits) if (!matched.has(h.id)) matched.set(h.id, { first: h.start, id: h.id, name: h.name, surface: h.surface, matched: true });

  const lowerAliases = dictHits.map((h) => h.surface.toLowerCase());
  const unmatched = new Map(); // norm -> {...}
  for (const kh of knownHits) {
    const norm = kh.name.toLowerCase();
    if (lowerAliases.some((a) => norm.includes(a) || a.includes(norm))) continue;
    const meta = knownById.get(kh.id);
    if (!unmatched.has(norm)) {
      unmatched.set(norm, {
        first: kh.start,
        id: null,
        name: kh.name,
        surface: kh.surface,
        matched: false,
        domain: meta?.domain || "place",
        categoryLabel: meta?.categoryLabel || null,
      });
    }
  }
  for (const c of candidates) {
    const norm = c.surface.toLowerCase();
    // 사전 일치를 포함하거나 사전 일치에 포함되는 후보는 버린다(이미 판정 대상).
    if (lowerAliases.some((a) => norm.includes(a) || a.includes(norm))) continue;
    if ([...unmatched.keys()].some((u) => norm.includes(u) || u.includes(norm))) continue;
    if (!unmatched.has(norm)) unmatched.set(norm, { first: c.start, id: null, name: c.surface, surface: c.surface, matched: false });
  }

  const ordered = [...matched.values()].sort((a, b) => a.first - b.first);
  const rest = [...unmatched.values()].sort((a, b) => a.first - b.first);
  const all = [...ordered, ...rest];
  const truncated = all.length > max;
  const chosen = all.slice(0, max).sort((a, b) => a.first - b.first);
  const brands = chosen.map((b, i) => ({
    key: brandKey(i),
    id: b.id,
    name: b.name,
    surface: b.surface,
    matched: b.matched,
    ...(b.domain ? { domain: b.domain } : {}),
    ...(b.categoryLabel ? { categoryLabel: b.categoryLabel } : {}),
  }));

  // 밑줄 구간
  const spans = [];
  const byId = new Map(brands.filter((b) => b.id).map((b) => [b.id, b.key]));
  for (const h of dictHits) if (byId.has(h.id)) spans.push({ start: h.start, end: h.end, key: byId.get(h.id) });
  const lowerText = text.toLowerCase();
  for (const b of brands.filter((x) => !x.matched)) {
    const needle = b.surface.toLowerCase();
    let from = 0;
    while (needle && (from = lowerText.indexOf(needle, from)) !== -1) {
      const end = from + needle.length;
      if (!spans.some((s) => s.start < end && from < s.end)) spans.push({ start: from, end, key: b.key });
      from = end;
    }
  }
  spans.sort((a, b) => a.start - b.start);
  return { brands, spans, truncated, skipped: all.slice(max).map((b) => b.name) };
}

/** MCP items[] 입력(브랜드 이름 목록) 해석. */
export function resolveItems(items, dictionary, { max = LIMITS.MAX_CANDIDATES } = {}) {
  const seen = new Set();
  const brands = [];
  const skipped = [];
  for (const item of Array.isArray(items) ? items.slice(0, 50) : []) {
    const raw = typeof item === "string" ? item : item?.brand;
    if (typeof raw !== "string" || !raw.trim()) continue;
    const surface = raw.trim().slice(0, 40);
    const hit = matchDictionary(surface, dictionary)[0];
    const dedupe = hit ? hit.id : surface.toLowerCase();
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    if (brands.length >= max) {
      skipped.push(hit?.name ?? surface);
      continue;
    }
    brands.push({ key: brandKey(brands.length), id: hit?.id ?? null, name: hit?.name ?? surface, surface, matched: Boolean(hit) });
  }
  return { brands, spans: [], truncated: skipped.length > 0, skipped };
}

/** 원문을 밑줄 구간 단위 조각으로 나눈다. 오프셋 숫자 대신 조각 배열로 전달한다. */
export function buildSegments(text, spans) {
  const segs = [];
  let pos = 0;
  for (const s of spans) {
    if (s.start < pos) continue;
    if (s.start > pos) segs.push({ t: text.slice(pos, s.start) });
    segs.push({ t: text.slice(s.start, s.end), k: s.key });
    pos = s.end;
  }
  if (pos < text.length) segs.push({ t: text.slice(pos) });
  return segs;
}

export function guessFromKeywords(text, table) {
  let best = "";
  let bestScore = 0;
  for (const [key, words] of Object.entries(table)) {
    const score = words.reduce((n, w) => n + (text.includes(w) ? 1 : 0), 0);
    if (score > bestScore) {
      best = key;
      bestScore = score;
    }
  }
  return best;
}
