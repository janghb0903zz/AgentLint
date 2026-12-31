// 확인 결과를 그리는 곳. 내 요청 화면·예시·공유 화면이 함께 쓴다. 순위는 서버가 계산한 decision을 그대로 따른다.
import { copyButton, el, icon } from "./app.js";
import { PURPOSES, REGIONS, checkLabel, checkSentence, findingText, inferDomain, josa, koCount, mapLinks, meterText, unknownLabel } from "./plain.js";
import { MAX_CANDIDATES, recheckPrompt } from "./prompts.js";

const TONE = { PASS: "pass", WARN: "warn", UNVERIFIED: "unv" };
const MARK = { PASS: "check", WARN: "bang", UNVERIFIED: "minus" };
const SPOKEN = { PASS: "통과", WARN: "확인 필요", UNVERIFIED: "기록 없음" };
const ORDER = { WARN: 0, UNVERIFIED: 1, PASS: 2 }; // 눈여겨볼 것부터

const outLink = (href, label) => el("a", { class: "link", href, target: "_blank", rel: "noopener" }, label, icon("out"), el("span", { class: "sr-only" }, "새 창"));

function checkItem(check, text) {
  return el("li", { class: TONE[check.status] || "unv" }, icon(MARK[check.status] || "minus", "mark"), el("span", {}, el("span", { class: "sr-only" }, `${SPOKEN[check.status] || "기록 없음"}: `), text));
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

/** 후보 한 곳. rank가 있으면 고른 곳, 없으면 확인이 더 필요한 곳이다. */
function candidate(item, { checks, ctx, rank = 0, picked = true }) {
  const domain = inferDomain(item, ctx.purpose);
  const words = { ...ctx, domain };
  const mine = distinctChecks(item, checks).sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  const problems = mine.filter((c) => c.status !== "PASS");
  const known = mine.filter((c) => c.status !== "UNVERIFIED" && (picked || c.status === "WARN"));
  const unknown = mine.filter((c) => c.status === "UNVERIFIED");
  const meta = item.agent_meta;
  const facts = [meta?.price_hours, meta?.reservation_stock].filter(Boolean);
  const advice = !picked && problems.length ? checkSentence(problems[0], words) : "";

  return el(
    "li",
    { class: `cand${rank === 1 ? " first" : ""}` },
    rank > 0 && el("span", { class: "rank", "aria-hidden": "true" }, rank),
    el(
      "div",
      { class: "cand-body" },
      el("div", { class: "cand-head" }, el("h3", {}, rank > 0 && el("span", { class: "sr-only" }, `${rank}번째 `), item.name), item.category_label && el("span", { class: "muted small" }, item.category_label)),
      picked && meter(mine),
      el(
        "ul",
        { class: "checks" },
        known.map((c) => checkItem(c, checkLabel(c, ctx))),
        unknown.length > 0 && checkItem(unknown[0], item.matched === false ? "추천 기록 없음" : unknownLabel(unknown))
      ),
      facts.length > 0 && el("p", { class: "facts" }, facts.join(" · ")),
      advice && el("p", { class: "muted" }, advice),
      el(
        "div",
        { class: "cand-foot" },
        el(
          "details",
          { class: "fold", "data-fold": `c-${item.key}` },
          el("summary", { "data-focus": `c-${item.key}` }, "이유와 지도 보기"),
          el(
            "div",
            { class: "stack-sm" },
            el("ul", { class: "reasons" }, mine.map((c) => checkItem(c, checkSentence(c, words)))),
            meta?.agent_report && el("div", {}, el("p", { class: "small muted" }, "비서가 확인한 내용"), el("p", { class: "pre" }, meta.agent_report)),
            el(
              "p",
              { class: "links" },
              mapLinks(item.name, { region: ctx.region, domain }).map((m) => outLink(m.href, m.label)),
              item.genrank_link && outLink(item.genrank_link, "GenRank"),
              meta?.proof_url && outLink(meta.proof_url, "비서가 남긴 출처")
            )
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

function group(title, items, options, tag = "ul") {
  if (!items?.length) return null;
  return el("section", { class: "group" }, el("h2", {}, title), el(tag, { class: "cands" }, items.map((it) => candidate(it, options))));
}

/** 무엇을 기준으로 봤는지 한 줄로 */
function basis(result) {
  const { purpose, region } = result.input ?? {};
  const seen = ["여러 AI의 추천", purpose ? `${josa(PURPOSES[purpose] ?? "목적", "과", "와")} 맞는지` : "", "최근 흐름", region ? `${REGIONS[region] ?? "동네"} 매장` : ""].filter(Boolean);
  return `GenRank 기록에서 ${josa(seen.join(", "), "을", "를")} 확인했어요.`;
}

/**
 * @param result 확인 결과(checks·input·skipped)
 * @param decision 서버가 나눈 후보 묶음
 * @returns 화면에 넣을 노드 목록
 */
export function renderResult(result, decision) {
  const checks = result?.checks ?? [];
  const ctx = { purpose: result?.input?.purpose ?? "", region: result?.input?.region ?? "" };
  const top = decision?.top_picks ?? [];
  const extra = decision?.extra_passed ?? [];
  const more = decision?.excluded ?? [];
  const skipped = result?.skipped ?? [];
  const total = decision?.total_candidates ?? 0;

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
  const picked = top.length + extra.length;
  // 문제가 없어서가 아니라 기록이 적어서 통과한 경우가 있다. 확인된 것처럼 읽히지 않게 알린다.
  const thin = top.length > 0 && top.every((it) => it.core_unverified);
  return [
    el(
      "div",
      { class: "finding" },
      el("h2", {}, findingText(decision)),
      el("p", { class: "muted" }, thin ? (decision.unit === "개" ? "고른 것에서 문제는 보이지 않았지만 확인된 기록이 적어요. 사기 전에 비서에게 최신 정보를 물어보세요." : "고른 곳에서 문제는 보이지 않았지만 확인된 기록이 적어요. 가기 전에 비서에게 최신 정보를 물어보세요.") : picked ? basis(result) : "기록이 없거나 추천이 줄었다고 나쁜 후보는 아니에요. 아래 이유를 보고 비서에게 다시 물어보세요.")
    ),
    top.length > 0 && el("ol", { class: "cands" }, top.map((it, i) => candidate(it, { checks, ctx, rank: i + 1 }))),
    group(`그 밖에 통과한 ${decision.unit === "개" ? "것" : "곳"}`, extra, { checks, ctx }),
    group(`확인이 더 필요한 ${decision.unit === "개" ? "것" : "곳"}`, more, { checks, ctx, picked: false }),
    skipped.length > 0 &&
      el(
        "p",
        { class: "note" },
        `한 번에 ${koCount(MAX_CANDIDATES, decision.unit || "곳")}까지 확인해요. ${josa(skipped.join(", "), "은", "는")} 이번 확인에 넣지 않았어요. 확인하려면 따로 요청해 주세요.`
      ),
  ].filter(Boolean);
}
