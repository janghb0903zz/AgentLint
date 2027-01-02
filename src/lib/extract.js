// 후보 추출: 비서가 권한 곳만 고르고, GenRank 목록에 있는 이름이면 이어 준다.
// - 목록으로 쓴 답은 줄 머리의 이름만 후보로 본다(answer.js). 문장으로 쓴 답은 사전과 굵게·따옴표로 찾는다.
// - 사전은 어댑터가 서버 내부에서만 제공한다. 클라이언트로 보내지 않는다.
// - 사전에 없는 이름은 matched=false → 모든 축 UNVERIFIED.
// - 후보는 비서가 적은 순서대로 최대 LIMITS.MAX_CANDIDATES개.
import { LIMITS } from "./constants.js";
import { UNLISTED_KNOWN_BRANDS } from "../data/curation.js";
import { readItems, structuralCandidates } from "./answer.js";
import { asksForService, isCommonWord, isRegionWord, isSameBusiness, isServiceName, wantedCategories } from "./names.js";

export { structuralCandidates };

const WORD = /[A-Za-z0-9가-힣]/;
const LATIN = /[A-Za-z0-9]/;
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

const PARTICLE =
  /^(은|는|이|가|을|를|의|에|도|만|와|과|로|랑|나|야|엔|선|서|께|들|요|에서|에서는|에서도|에서만|에선|에는|에도|에게|으로|으로는|로는|이랑|하고|부터|까지|보다|처럼|마다|이나|이라|라는|이라는|라고|이라고|이며|이고|이자|인데|이에요|예요|입니다|이란|이든|든지|밖에|조차|쪽|측|등|님)$/;
const KIND_TAIL = /^(커피|카페|플레이스|호텔|리조트|병원|의원|약국|식당|백화점|마트|치킨|피자|버거|제과|베이커리|스토어|안경|헤어|바버샵|네일)/;

/** 이름 바로 뒤에 붙은 말이 조사나 지점 이름인지. "당근케이크"의 '당근'이나 "다짐육"의 '다짐'은 가게가 아니다. */
function endsAsName(tail) {
  let rest = /^[가-힣0-9]*/.exec(tail)[0].replace(KIND_TAIL, "");
  if (!rest || PARTICLE.test(rest)) return true;
  if (/점(은|는|이|을|에|의|도|에서|에서는|으로|과|이나|부터|까지)?$/.test(rest)) return true;
  rest = rest.replace(/(에서|에는|에|은|는|의|으로|로)$/, "");
  return isRegionWord(rest);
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
        if (next && lastIsLatin && LATIN.test(next)) continue;
        if (/[가-힣]/.test(next) && !endsAsName(lower.slice(i + e.alias.length, i + e.alias.length + 20))) continue;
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

// 측정 분야에 없는 대표 한국 브랜드(올리브영, 무신사 등)도 이름과 분야를 알아본다. 기록은 없으므로 matched=false.
const KNOWN = UNLISTED_KNOWN_BRANDS.map((b, i) => ({ id: `unlisted-${i}`, name: b.name, aliases: b.aliases, domain: b.domain, categoryLabel: b.categoryLabel }));

/** 요청과 상관없는 이름을 사전에서 뺀다. 식당을 찾는 요청에서 미용실 분야의 이름이 후보가 되지 않게 한다. */
function relevant(dictionary, request) {
  const wanted = wantedCategories(request);
  const services = asksForService(request);
  return dictionary.filter((b) => (services || !isServiceName(b.name)) && (!wanted || !b.category || wanted.has(b.category)));
}

function createLookup(dictionary) {
  const byId = new Map([...dictionary, ...KNOWN].map((b) => [b.id, b]));
  const all = [...dictionary, ...KNOWN];
  const toBrand = (hit) => {
    const b = byId.get(hit.id);
    const known = hit.id.startsWith("unlisted-");
    return {
      id: known ? null : hit.id,
      name: hit.name,
      surface: hit.surface,
      matched: !known,
      ...(known ? { domain: b.domain, categoryLabel: b.categoryLabel } : {}),
    };
  };
  return {
    /** 이름 하나가 가리키는 브랜드. 없으면 이름 그대로 */
    byName(name) {
      const hits = matchDictionary(name, all).filter((h) => isSameBusiness(name, h, byId.get(h.id)));
      const hit = hits.find((h) => !h.id.startsWith("unlisted-")) ?? hits[0];
      return hit ? toBrand(hit) : { id: null, name, surface: name, matched: false };
    },
    /** "오전 11시 스타벅스 성수점에서 브런치"처럼 이름만 떼어 내지 못한 줄에서 찾은 브랜드 */
    inLine(line) {
      const hit = matchDictionary(line, all).find((h) => !isCommonWord(h.surface));
      return hit ? toBrand(hit) : null;
    },
  };
}

function fromList(text, dictionary, request) {
  const lookup = createLookup(dictionary);
  const found = new Map();
  const unread = [];
  for (const item of readItems(text)) {
    const brand = item.name ? lookup.byName(item.name) : lookup.inLine(item.line);
    // 줄에서 다른 이름(예약 서비스 등)만 찾았어도, 읽지 못한 후보 줄은 말없이 버리지 않는다.
    if (item.unread && !(brand && item.unread.toLowerCase().includes(brand.name.toLowerCase()))) unread.push(item.unread);
    if (!brand || (isServiceName(brand.name) && !asksForService(request))) continue;
    const key = brand.id ?? brand.name.toLowerCase();
    if (!found.has(key)) found.set(key, { ...brand, first: item.start, evidence: item.evidence });
  }
  return { listed: [...found.values()], unread };
}

function fromProse(text, dictionary, request) {
  const candidates = structuralCandidates(text).filter((c) => asksForService(request) || !isServiceName(c.surface));
  // 흔한 낱말과 똑같은 이름은 굵게나 따옴표로 짚었을 때만 가게로 본다.
  const pointed = new Set(candidates.map((c) => c.surface));
  const dictHits = matchDictionary(text, dictionary).filter((h) => !isCommonWord(h.surface) || pointed.has(h.surface));
  const knownById = new Map(KNOWN.map((b) => [b.id, b]));

  const matched = new Map(); // id -> {first, name, surface}
  for (const h of dictHits) if (!matched.has(h.id)) matched.set(h.id, { first: h.start, id: h.id, name: h.name, surface: h.surface, matched: true });

  const lowerAliases = dictHits.map((h) => h.surface.toLowerCase());
  const covered = (norm) => lowerAliases.some((a) => norm.includes(a) || a.includes(norm));
  const unmatched = new Map(); // norm -> {...}
  for (const kh of matchDictionary(text, KNOWN)) {
    const norm = kh.name.toLowerCase();
    if (covered(norm) || unmatched.has(norm)) continue;
    const { domain, categoryLabel } = knownById.get(kh.id);
    unmatched.set(norm, { first: kh.start, id: null, name: kh.name, surface: kh.surface, matched: false, domain, categoryLabel });
  }
  for (const c of candidates) {
    const norm = c.surface.toLowerCase();
    // 사전 일치를 포함하거나 사전 일치에 포함되는 후보는 버린다(이미 판정 대상).
    if (covered(norm) || [...unmatched.keys()].some((u) => norm.includes(u) || u.includes(norm))) continue;
    unmatched.set(norm, { first: c.start, id: null, name: c.surface, surface: c.surface, matched: false });
  }
  // 문장에서 굵게 쓴 말은 이름이 아닐 때도 많다. 사전에서 찾은 이름을 먼저 담는다.
  const inOrder = (map) => [...map.values()].sort((a, b) => a.first - b.first);
  return [...inOrder(matched), ...inOrder(unmatched)];
}

/**
 * 원문에서 판정 대상 브랜드를 고른다. request는 사용자가 쓴 요청문(없으면 "").
 * 반환: { brands:[{key,id,name,surface,matched,domain?,categoryLabel?,evidence?}], spans:[{start,end,key}], truncated, skipped:[이름], unread:[이름을 읽지 못한 줄의 앞부분] }
 */
export function extractBrands(text, dictionary, { max = LIMITS.MAX_CANDIDATES, request = "" } = {}) {
  const usable = relevant(dictionary, request);
  const { listed, unread } = fromList(text, usable, request);
  const all = listed.length ? listed : fromProse(text, usable, request);
  const truncated = all.length > max;
  const brands = all
    .slice(0, max)
    .sort((a, b) => a.first - b.first)
    .map(({ first, ...b }, i) => ({ key: brandKey(i), ...b }));

  // 밑줄 구간
  const spans = [];
  const byId = new Map(brands.filter((b) => b.id).map((b) => [b.id, b.key]));
  for (const h of matchDictionary(text, usable)) if (byId.has(h.id)) spans.push({ start: h.start, end: h.end, key: byId.get(h.id) });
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
  // 목록에서 가게 이름을 하나도 읽지 못해 문장으로 다시 찾았더라도, 찾은 이름이 들어 있지 않은 줄은 말없이 버리지 않는다.
  // 예전에는 이때 읽지 못한 줄을 모두 버려서, 결과가 비어도 사용자는 무엇이 빠졌는지 알 수 없었다.
  const caught = (line) => all.some((b) => [b.surface, b.name].some((n) => n && line.toLowerCase().includes(n.toLowerCase())));
  const missed = listed.length ? unread : unread.filter((line) => !caught(line));
  return { brands, spans, truncated, skipped: all.slice(max).map((b) => b.name), unread: missed.slice(0, max) };
}

/** MCP items[] 입력(브랜드 이름 목록) 해석. */
export function resolveItems(items, dictionary, { max = LIMITS.MAX_CANDIDATES, request = "" } = {}) {
  const lookup = createLookup(relevant(dictionary, request));
  const found = new Map();
  for (const item of Array.isArray(items) ? items.slice(0, 50) : []) {
    const raw = typeof item === "string" ? item : item?.brand;
    if (typeof raw !== "string" || !raw.trim()) continue;
    const surface = raw.trim().slice(0, 60);
    if (isServiceName(surface) && !asksForService(request)) continue;
    const brand = lookup.byName(surface);
    const key = brand.id ?? brand.name.toLowerCase();
    if (!found.has(key)) found.set(key, { ...brand, surface });
  }
  const all = [...found.values()];
  return {
    brands: all.slice(0, max).map((b, i) => ({ key: brandKey(i), ...b })),
    spans: [],
    truncated: all.length > max,
    skipped: all.slice(max).map((b) => b.name),
    unread: [],
  };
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
