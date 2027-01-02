// 확인 결과를 그리는 곳. 내 요청 화면·예시·공유 화면이 함께 쓴다. 순위는 서버가 계산한 decision을 그대로 따른다.
import { copyButton, el, freshLine, icon } from "./app.js";
import { ALT_KIND, AXES, AXIS, AXIS_PLAIN, altKind, answerClaims, checkLabel, checkSentence, findingNote, findingText, foundLabel, fromAnswer, inferDomain, koCount, mapLinks, meterText, missingSentence, REGIONS, unknownLabel } from "./plain.js";
import { MAX_CANDIDATES, recheckPrompt } from "./prompts.js";

const TONE = { PASS: "pass", WARN: "warn", UNVERIFIED: "unv" };
const MARK = { PASS: "check", WARN: "bang", UNVERIFIED: "minus" };
const SPOKEN = { PASS: "통과", WARN: "확인 필요", UNVERIFIED: "기록 없음" };
const ORDER = { WARN: 0, UNVERIFIED: 1, PASS: 2 }; // 눈여겨볼 것부터

const outLink = (href, label) => el("a", { class: "link", href, target: "_blank", rel: "noopener" }, label, icon("out"), el("span", { class: "sr-only" }, "새 창"));

function checkItem(check, text) {
  return el("li", { class: TONE[check.status] || "unv" }, icon(MARK[check.status] || "minus", "mark"), el("span", {}, el("span", { class: "sr-only" }, `${SPOKEN[check.status] || "기록 없음"}: `), text));
}

/** 비서가 남긴 출처. 어느 사이트인지 보고 열지 정할 수 있게 주소도 적는다. */
function sourceLine(url) {
  return el("p", { class: "links" }, outLink(url, "출처 열기"), el("span", { class: "small muted" }, new URL(url).hostname.replace(/^www\./, "")));
}

/** 기록에 없는 이름은 모든 항목이 같은 이유로 비어 있다. 같은 말을 되풀이하지 않게 하나로 줄인다. */
function distinctChecks(item, checks) {
  const mine = checks.filter((c) => c.brand_key === item.key);
  return item.matched === false ? mine.slice(0, 1) : mine;
}

/** 통과한 만큼 앞에서부터 채운다. 후보끼리 길이만 보고 견줄 수 있다. */
function meter(checks) {
  return el(
    "p",
    { class: "meter" },
    el("span", { class: "meter-bar", "aria-hidden": "true" }, [...checks].sort((a, b) => ORDER[b.status] - ORDER[a.status]).map((c) => el("i", { class: TONE[c.status] }))),
    meterText(checks)
  );
}

/** 기록이 없는 후보에 붙는 까닭. 고른 곳이든 확인이 더 필요한 곳이든 이 말이 늘 보인다. */
const NO_RECORD = "추천 기록 없음 · 직접 확인 필요";

/** 지도·쇼핑 검색, GenRank, 비서가 남긴 출처. 예시의 가게는 지어낸 것이라 바깥 링크를 달지 않는다. */
function outLinks(item, { ctx, domain, example }) {
  if (example) return null;
  const meta = item.agent_meta;
  return el(
    "p",
    { class: "links" },
    mapLinks(item.name, { region: ctx.region, domain }).map((m) => outLink(m.href, m.label)),
    item.genrank_link && outLink(item.genrank_link, "GenRank"),
    meta?.proof_url && outLink(meta.proof_url, "비서가 남긴 출처")
  );
}

/** 후보 한 곳. rank가 있으면 고른 곳, 없으면 확인이 더 필요한 곳이다. example이면 지어낸 가게라 바깥 링크를 그리지 않는다. */
function candidate(item, { checks, ctx, rank = 0, picked = true, example = false }) {
  const domain = inferDomain(item, ctx.purpose);
  const words = { ...ctx, domain };
  const noRecord = item.matched === false;
  const mine = distinctChecks(item, checks).sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  const problems = mine.filter((c) => c.status !== "PASS");
  const known = mine.filter((c) => c.status !== "UNVERIFIED" && (picked || c.status === "WARN"));
  const unknown = mine.filter((c) => c.status === "UNVERIFIED");
  const meta = item.agent_meta;
  const facts = [meta?.price_hours, meta?.reservation_stock].filter(Boolean);
  const found = noRecord ? foundLabel(item.evidence) : ""; // 기록이 없으면 비서가 무엇을 찾아 왔는지 보여 준다
  const source = noRecord && !example ? item.evidence?.source_url : "";
  const advice = !picked && problems.length ? (noRecord && missingSentence(item.evidence, domain)) || checkSentence(problems[0], words) : "";
  // 확인이 더 필요한 곳도 AI가 추천한 후보다. 고른 곳보다 한 단계 낮은 카드에 'AI 추천' 배지와, 기록이 없는 것인지(새 가게·동네 가게일 수 있음)
  // 기록에 주의 신호가 있는 것인지를 함께 적는다.
  const kind = picked ? "" : altKind(item);

  return el(
    "li",
    { class: `cand${rank === 1 ? " first" : ""}${picked ? "" : " alt"}` },
    rank > 0 && el("span", { class: "rank", "aria-hidden": "true" }, rank),
    el(
      "div",
      { class: "cand-body" },
      el(
        "div",
        { class: "cand-head" },
        kind && el("p", { class: "alt-tags" }, el("span", { class: "alt-badge" }, "AI 추천"), el("span", { class: `alt-kind${kind === "RISK_SIGNAL" ? " warn" : ""}` }, ALT_KIND[kind === "NOT_LISTED" && domain === "product" ? "NOT_LISTED_PRODUCT" : kind])),
        el("h3", {}, rank > 0 && el("span", { class: "sr-only" }, `${rank}번째 `), item.name),
        item.category_label && el("span", { class: "muted small" }, item.category_label)
      ),
      picked && !fromAnswer(item) && meter(mine),
      kind && el("p", { class: "alt-caption" }, "확인이 필요한 이유"),
      el(
        "ul",
        { class: "checks" },
        known.map((c) => checkItem(c, [AXIS[c.axis] && el("span", { class: "axis" }, AXIS[c.axis]), checkLabel(c, ctx)])),
        // 기록이 없는 후보는 확인 항목이 비어 있어도 까닭을 빠뜨리지 않는다.
        noRecord ? checkItem(unknown[0] ?? { status: "UNVERIFIED" }, NO_RECORD) : unknown.length > 0 && checkItem(unknown[0], unknownLabel(unknown)),
        found && el("li", { class: "unv" }, icon("check", "mark"), el("span", {}, found))
      ),
      source && sourceLine(source),
      facts.length > 0 && el("p", { class: "facts" }, facts.join(" · ")),
      advice && el("p", { class: "muted" }, advice),
      el(
        "div",
        { class: "cand-foot" },
        el(
          "details",
          { class: "fold", "data-fold": `c-${item.key}` },
          el("summary", { "data-focus": `c-${item.key}` }, example ? "이유 보기" : "이유와 지도 보기"),
          el(
            "div",
            { class: "stack-sm" },
            el("ul", { class: "reasons" }, mine.map((c) => checkItem(c, checkSentence(c, words)))),
            meta?.agent_report && el("div", {}, el("p", { class: "small muted" }, "비서가 확인한 내용"), el("p", { class: "pre" }, meta.agent_report)),
            outLinks(item, { ctx, domain, example })
          )
        ),
        copyButton(picked ? "최신 정보 묻기" : "비서에게 다시 묻기", {
          class: "btn quiet",
          "data-focus": `q-${item.key}`,
          text: () => recheckPrompt({ name: item.name, region: ctx.region, domain }),
          message: "질문을 복사했어요. 비서 채팅창에 붙여 넣어 주세요.",
        })
      )
    )
  );
}

/** 확인하는 네 가지의 이름과 그 옆의 일상어. 홈의 예시(index.html)와 같은 글이다. */
function axesNote() {
  return el(
    "div",
    { class: "axes" },
    el("p", { class: "axes-list" }, el("span", { class: "axes-title" }, "확인하는 네 가지"), AXES.map(([axis, name]) => el("span", { class: "axis-pair" }, el("span", {}, name), el("small", {}, AXIS_PLAIN[axis])))),
    el("p", { class: "small muted" }, "동그라미 하나가 확인 항목 하나예요. 점수가 아니에요.")
  );
}

// 주장 종류마다 검색할 말
const CLAIM_QUERY = { 영업시간: "영업시간", "예약·대기": "예약", "메뉴·가격": "메뉴 가격", "좌석·시설": "좌석", "재고·배송": "재고" };

/**
 * 답에 적힌 영업시간·예약·메뉴 같은 구체적인 주장. 핀셋이 확인한 범위(추천 기록)와 나눠서, 직접 확인할 것으로 따로 보여 준다.
 * 예시의 가게는 지어낸 것이라 검색·지도 링크를 달지 않는다.
 */
function claimsGroup(answer, { brands, ctx, decision, example }) {
  const claims = answerClaims(answer, brands.map((b) => b.name));
  if (!claims.length) return null;
  const domain = decision.domain === "product" ? "product" : "place";
  const near = REGIONS[ctx.region] ? `${REGIONS[ctx.region]} ` : "";
  return el(
    "section",
    { class: "group claims" },
    el("h2", {}, "답에 적힌 정보는 직접 확인해 주세요"),
    el(
      "dl",
      { class: "scope" },
      el("div", {}, el("dt", {}, "핀셋이 확인한 것"), el("dd", {}, "여러 AI가 추천하는지, 목적에 맞는지, 최근 인기, 지역 매장 같은 추천 기록")),
      el("div", {}, el("dt", {}, "직접 확인할 것"), el("dd", {}, "영업시간·예약·메뉴·가격처럼 답에 적힌 구체적인 내용. 핀셋은 이 내용이 맞는지 확인하지 않아요."))
    ),
    el(
      "ul",
      { class: "claims-list" },
      claims.map((c) =>
        el(
          "li",
          {},
          el("p", { class: "claim-kinds" }, c.kinds.map((k) => el("span", { class: "tag" }, k))),
          el("p", {}, `“${c.text}”`),
          !example &&
            c.name &&
            el(
              "p",
              { class: "links" },
              outLink(`https://search.naver.com/search.naver?query=${encodeURIComponent(`${near}${c.name} ${CLAIM_QUERY[c.kinds[0]] ?? ""}`.trim())}`, `${c.name} ${CLAIM_QUERY[c.kinds[0]] ?? ""} 검색`.replace(/\s+/g, " ")),
              mapLinks(c.name, { region: ctx.region, domain })
                .slice(0, 1)
                .map((m) => outLink(m.href, m.label))
            )
        )
      )
    )
  );
}

function group(title, items, options, { note = "", cls = "" } = {}) {
  if (!items?.length) return null;
  return el(
    "section",
    { class: `group${cls ? ` ${cls}` : ""}` },
    el("h2", {}, title),
    note && el("p", { class: "muted group-note" }, note),
    el("ul", { class: "cands" }, items.map((it) => candidate(it, options)))
  );
}

/** 한 번에 확인하는 수를 넘어 이번에 맞춰 보지 않은 후보. 말없이 빼지 않고 이름과 까닭을 남기며, 실제 후보면 지도에서 바로 찾아볼 수 있게 한다. */
function skippedGroup(skipped, { decision, ctx, example }) {
  if (!skipped.length) return null;
  const unit = decision.unit || "곳";
  const domain = decision.domain === "product" ? "product" : "place";
  return el(
    "section",
    { class: "group" },
    el("h2", {}, `이번에 확인하지 않은 ${unit === "개" ? "것" : "곳"}`),
    el("p", { class: "muted" }, `한 번에 ${koCount(MAX_CANDIDATES, unit)}까지 확인해요. 아래는 추천 기록과 맞춰 보지 않았으니 직접 확인해 주세요. 확인하려면 따로 요청해 주세요.`),
    el(
      "ul",
      { class: "why skipped" },
      skipped.map((name) =>
        el(
          "li",
          {},
          el("strong", {}, name),
          el("span", { class: "muted" }, "확인 안 함 · 직접 확인 필요"),
          !example && el("span", { class: "links" }, mapLinks(name, { region: ctx.region, domain }).map((m) => outLink(m.href, m.label)))
        )
      )
    )
  );
}

/**
 * @param result 확인 결과(checks·input·skipped)
 * @param decision 서버가 나눈 후보 묶음
 * @param options.example 지어낸 가게로 만든 예시면 참. 지도·GenRank 같은 바깥 링크를 그리지 않는다.
 * @returns 화면에 넣을 노드 목록
 */
export function renderResult(result, decision, { example = false } = {}) {
  const checks = result?.checks ?? [];
  const ctx = { purpose: result?.input?.purpose ?? "", region: result?.input?.region ?? "" };
  const top = decision?.top_picks ?? [];
  const extra = decision?.extra_passed ?? [];
  const more = decision?.excluded ?? [];
  const skipped = result?.skipped ?? [];
  const total = decision?.total_candidates ?? 0;
  // 비서가 준 답 그대로. 원문 조각(segments)을 이으면 답 전체다. 공유 화면에는 원문이 없어 주장 안내도 없다.
  const answer = (result?.segments ?? []).map((s) => s.t).join("");

  if (!total) {
    return [
      el(
        "div",
        { class: "finding" },
        el("h2", {}, findingText(decision)),
        el("p", { class: "muted" }, "가게나 브랜드 이름마다 번호를 붙인 답이면 더 잘 찾아요. 비서에게 '이름을 번호 목록으로 다시 적어 줘'라고 부탁해 보세요.")
      ),
    ];
  }
  return [
    el(
      "div",
      { class: "finding" },
      el("h2", {}, findingText(decision)),
      el("p", { class: "muted" }, findingNote(result, decision)),
      axesNote(),
      // 지어낸 가게로 만든 예시에는 실제 기준 주가 없다
      !example && freshLine(result)
    ),
    top.length > 0 && el("ol", { class: "cands" }, top.map((it, i) => candidate(it, { checks, ctx, rank: i + 1, example }))),
    group(`그 밖에 고른 ${decision.unit === "개" ? "것" : "곳"}`, extra, { checks, ctx, example }),
    group(`확인이 더 필요한 ${decision.unit === "개" ? "것" : "곳"}`, more, { checks, ctx, picked: false, example }, { cls: "alts-group", note: `AI가 추천했지만 아래 이유로 바로 고르지 않았어요. ${decision.unit === "개" ? "사기" : "가기"} 전에 한 번 더 확인해 보세요.` }),
    skippedGroup(skipped, { decision, ctx, example }),
    answer && claimsGroup(answer, { brands: result?.brands ?? [], ctx, decision, example }),
  ].filter(Boolean);
}
