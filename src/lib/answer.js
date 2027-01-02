// 비서의 답을 읽는 곳. 후보가 적힌 줄을 찾고, 후보마다 비서가 주소·출처를 함께 적었는지 본다.
// 답이 목록이면 후보는 줄 머리에 있다. 설명 줄에 나온 다른 이름("네이버 예약 가능")은 후보가 아니다.
import { headName, plausibleName, tooLongHead } from "./names.js";

const NUMBER = /^([ \t>]*)(?:#{1,6}[ \t]+)?(?:\*\*|__)?[ \t]*(\(?\d{1,2}[.)](?!\d)|\[\d{1,2}\]|[①-⑳]|\d\uFE0F?\u20E3|(?:후보|추천|옵션)[ \t]*\d{1,2}(?=[ \t.):：])[.):：]?|\d{1,2}(?:순위|위)(?=[ \t.):：])[.):：]?|\d차[ \t]*[:：\-–—])[ \t]*(\S.*)$/u;
const BULLET = /^([ \t>]*)[-*+•·▪▸►▶◦‣●○■□◆◇✅☑✔➤👉📍]\uFE0F?[ \t]+(\S.*)$/u;
const HEADING = /^([ \t]*)#{1,6}[ \t]+(\S.*)$/;
const MARKED = /^(?:\*\*[^*\n]+\*\*|__[^_\n]+__|["“「『‘][^"”」』’\n]+["”」』’])/;
const JOINED = /^(?:\*\*[^*\n]+\*\*|__[^_\n]+__|["“「『‘][^"”」』’\n]+["”」』’])[가-힣]/; // "**미도리**와 …"는 목록이 아니라 문장이다
const TABLE_ROW = /^[ \t]*\|(.+)\|[ \t]*$/;
const NAME_COLUMN = /이름|상호|가게|매장|식당|브랜드|제품|상품|후보|업체|장소|숙소|카페|호텔/;
// 후보가 아닌 목록의 제목: "확인할 점", "제외한 곳"
const ASIDE = /확인할|확인이 필요|확인 필요|주의|유의|참고|팁|체크|제외|탈락|비추|빼고|뺀|다음 단계|질문|조사 방법|이용 방법|수정 내용|변경 사항/;
const DETAIL = /^[ \t]*(?:[-*+•·▪][ \t]*)?(?:\*\*)?(주소|위치|영업|운영|가격|전화|예약|메뉴|대표|평점)[^\n:：0-9]{0,10}[:：]/;
const FOOTNOTE = /^[ \t]*(※|\*?[ \t]?참고[ \t]*[:：]|-{3,}[ \t]*$|정리하면|총평|요약하면)/;

/** 번호나 표의 줄에서 읽은 이름. 길어서 바로 믿을 수 없으면 long에 따로 담아 두고 근거를 본 뒤에 정한다. */
const names = (head) => {
  const name = headName(head);
  return name ? { name } : { name, long: headName(head, { long: true }) };
};

/** 줄마다 후보 이름이 있는지 살핀다. 반환: [{ kind, indent, start, end, line, name, long?, aside }] */
function readLines(text) {
  const out = [];
  let pos = 0;
  let aside = false;
  let table = null;
  const all = text.split("\n");
  for (const [i, line] of all.entries()) {
    const at = { start: pos, end: pos + line.length };
    pos += line.length + 1;
    if (!line.trim()) continue;

    const row = TABLE_ROW.exec(line);
    if (row) {
      const cells = row[1].split("|").map((c) => c.trim());
      if (!table) table = { column: Math.max(0, cells.findIndex((c) => NAME_COLUMN.test(c))) };
      else if (!cells.every((c) => /^:?-+:?$/.test(c))) out.push({ kind: "table", indent: 0, ...at, line: cells[table.column] ?? "", ...names(cells[table.column] ?? ""), aside });
      continue;
    }
    table = null;

    const num = NUMBER.exec(line);
    if (num) {
      out.push({ kind: `number${num[2].replace(/[0-9①-⑳]+/gu, "")}`, indent: num[1].length, ...at, line: num[3], ...names(num[3].replace(/^([^*]{2,60})\*\*/, "**$1**")), aside });
      continue;
    }
    const bullet = BULLET.exec(line);
    const heading = HEADING.exec(line);
    const body = heading?.[2] ?? bullet?.[2] ?? line.trim();
    const marked = MARKED.test(body);
    if (bullet) {
      const plain = body.replace(/[*_]/g, "");
      const kind = marked ? "marked" : /^[^:：(（]{2,30}(\s[-—–]\s|\s?[:：(（])/.test(plain) ? "bullet" : "bare";
      out.push({ kind, indent: bullet[1].length, ...at, line: body, name: headName(body), aside });
    } else if (heading || (marked && !JOINED.test(body))) {
      const name = headName(body);
      if (ASIDE.test(body) && body.length <= 40) aside = true;
      else if (heading || name) aside = false;
      out.push({ kind: "title", indent: 0, ...at, line: body, name, aside });
    } else if (body.length <= 40 && !/^\s/.test(line)) {
      // 꾸밈 없이 이름만 한 줄로 적고 바로 아래에 주소나 가격을 단 답
      const name = !DETAIL.test(line) && DETAIL.test(all.slice(i + 1).find((l) => l.trim()) ?? "") ? headName(body) : "";
      if (name) out.push({ kind: "title", indent: 0, ...at, line: body, name, aside: false });
      else aside = ASIDE.test(body);
    }
  }
  return out;
}

const ORDER = ["table", "marked", "title", "bullet", "bare"];

/** 후보가 적힌 목록 하나를 고른다. 번호 목록이 먼저고, 같은 모양이면 바깥 목록이 안쪽 목록보다 먼저다. */
function pickList(lines) {
  const lists = new Map();
  for (const l of lines) lists.set(`${l.indent}:${l.kind}`, [...(lists.get(`${l.indent}:${l.kind}`) ?? []), l]);
  const rank = ([l]) => (ORDER.indexOf(l.kind) + 1) * 100 + Math.min(l.indent, 99); // 번호 목록은 ORDER에 없어 0
  const usable = [...lists.values()]
    .sort((a, b) => rank(a) - rank(b))
    .map((list) => (list.some((l) => !l.aside && (l.name || l.long)) ? list.filter((l) => !l.aside) : list))
    .filter((list) => list.some((l) => l.name || l.long));
  // 이름이 절반 넘게 든 목록을 먼저 본다. "1. 가격 2. 위치"처럼 설명을 번호로 적은 답도 있다.
  // 긴 이름만 든 목록도 버리지 않는다. 근거가 없으면 후보가 아니라 '읽지 못한 줄'로 알려야 하기 때문이다.
  return usable.find((list) => list.filter((l) => l.name || l.long).length * 2 >= list.length) ?? usable[0] ?? [];
}

// ---- 비서가 함께 적은 근거 ----------------------------------------------------
const UNKNOWN = /확인\s?불가|미확인|모름|없음|알 수 없/;
const ROAD = /(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주|충청|전라|경상|[가-힣]{1,6}[시군구])[가-힣]*\s[^\n]{0,30}?[가-힣0-9]+(?:로|길|동|가|리|읍|면)\s?\d/;

/** 지도·검색 결과 주소는 어디서 확인했는지 알려 주지 못한다. 가게 한 곳을 가리키는 주소만 출처로 본다. */
function isSearchLink(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return true;
  }
  if (/(^|\.)search\./.test(u.hostname) || /\/search(\/|$)/.test(u.pathname)) return true;
  if (/(^|\.)google\./.test(u.hostname) && (u.searchParams.has("q") || u.searchParams.has("query"))) return true;
  if (u.hostname === "map.kakao.com" && u.searchParams.has("q")) return true;
  return u.pathname === "/" && !u.search && /(google|naver|kakao|daum|instagram|youtube)\./.test(u.hostname);
}

/** 후보 한 곳을 적은 부분에서 비서가 무엇을 찾아 왔는지 본다. 값이 맞는지는 확인하지 못한다. */
export function evidenceOf(block) {
  const links = (block.match(/https?:\/\/[^\s<>"'”’」』|]+/g) ?? []).map((u) => u.replace(/[)\].,;:!?]+$/, "")).filter((u) => u.length <= 500);
  const source = links.find((u) => !isSearchLink(u)) ?? "";
  const facts = block.replace(/https?:\/\/\S+/g, "").split("\n").filter((l) => l.trim());
  const says = (re) => facts.some((l) => re.test(l));
  return {
    address: says(ROAD) || facts.some((l) => /주소\s*\**\s*[:：]/.test(l) && /\d/.test(l) && !UNKNOWN.test(l.slice(0, 20))),
    hours: says(/\d{1,2}:\d{2}|24시간|\d{1,2}시\s?[~\-–]/),
    price: says(/\d[\d,.]*\s?(만\s?)?원/),
    source: Boolean(source),
    search_only: !source && links.length > 0,
    source_url: source,
  };
}

const richer = (a, b) => ({
  address: a.address || b.address,
  hours: a.hours || b.hours,
  price: a.price || b.price,
  source: a.source || b.source,
  search_only: !(a.source || b.source) && (a.search_only || b.search_only),
  source_url: a.source_url || b.source_url,
});

/**
 * 답이 목록이면 후보가 적힌 줄을 차례대로 돌려준다. 목록이 아니면 빈 배열.
 * 반환: [{ start, line, name, unread, evidence }] name은 이름만 골라내지 못했으면 "", unread는 그때 후보였을지 모르는 줄의 앞부분
 */
export function readItems(text) {
  const lines = readLines(text);
  const blockOf = (item, list) => {
    const starts = new Set(list.map((l) => l.start));
    const next = lines.find((l) => l.start > item.start && (starts.has(l.start) || (l.kind === "title" && item.kind !== "title" && l.name) || (l.kind.startsWith("number") && l.indent <= item.indent)));
    const block = text.slice(item.start, next?.start ?? text.length).split("\n");
    const end = block.findIndex((l, i) => i > 0 && FOOTNOTE.test(l));
    return block.slice(0, end < 0 ? undefined : end).join("\n");
  };
  // 긴 이름은 주소나 출처가 함께 있을 때만 후보로 받는다. 목록을 고르기 전에 정해야 긴 이름만 모인 답도 읽는다.
  for (const l of lines) {
    if (!l.long || l.aside) continue;
    const found = evidenceOf(blockOf(l, lines.filter((o) => o.kind === l.kind && o.indent === l.indent)));
    if (found.address || found.source) l.name = l.long;
  }
  const list = pickList(lines);
  if (!list.length) return [];
  const byName = new Map(); // 앞에서 이름만 적고 뒤에서 하나씩 풀어 쓴 답도 있다
  for (const l of lines) {
    if (!l.name) continue;
    const key = l.name.toLowerCase();
    const found = evidenceOf(blockOf(l, list));
    byName.set(key, byName.has(key) ? richer(byName.get(key), found) : found);
  }
  return list.map((l) => {
    const evidence = l.name ? byName.get(l.name.toLowerCase()) : evidenceOf(blockOf(l, list));
    // 긴 이름처럼 보이거나, 풀어 쓴 줄이지만 주소나 출처가 있으면 빠뜨린 후보일 수 있다.
    const unread = !l.name && (l.long || evidence.address || evidence.source) ? tooLongHead(l.line) : "";
    return { start: l.start, line: l.line, name: l.name, unread, evidence };
  });
}

/** 문장으로 쓴 답에서 굵게·따옴표·번호로 짚은 이름. 반환: [{start,surface}] */
export function structuralCandidates(text) {
  const out = [];
  const push = (raw, start) => {
    const s = raw.replace(/[*_`#>]/g, "").replace(/^["“”「『‘’\s]+|["“”」』‘’\s]+$/g, "").replace(/\s+/g, " ").trim();
    if (plausibleName(s)) out.push({ start, surface: s });
  };
  for (const m of text.matchAll(/\*\*([^*\n]{2,40})\*\*|__([^_\n]{2,40})__/g)) push(m[1] ?? m[2], m.index);
  for (const m of text.matchAll(/["“「『‘]([^"“”「」『』‘’\n]{2,30})["”」』’]/g)) push(m[1], m.index);
  for (const m of text.matchAll(/^[ \t]*\d{1,2}[.)][ \t]+(.+)$/gm)) push(m[1].split(/\s[-—–]\s|[:：(（,，|—–]/)[0], m.index);
  return out;
}
