import { $, applyDataMode, copyText, el } from "/app.js?v=v8";
import { PLAIN_AXIS, PLAIN_NEXT, PLAIN_STATUS, inferDomain, mapLinksForBrand, plainCheckSentence } from "/plain.js?v=v8";

const app = $("#app");
const id = decodeURIComponent(location.pathname.split("/").filter(Boolean)[1] || "");

async function load() {
  const cached = sessionStorage.getItem(`agentlint:${id}`);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch {}
  }
  const res = await fetch(`/api/lint/${encodeURIComponent(id)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || "결과를 찾을 수 없어요.");
  return data;
}

function buildStarsSvg(count) {
  const NS = "http://www.w3.org/2000/svg";
  const wrap = el("span", { class: "stars", "aria-label": `별 5개 중 ${count}개` });
  for (let i = 1; i <= 5; i++) {
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", i <= count ? "star-on" : "star-off");
    const path = document.createElementNS(NS, "path");
    path.setAttribute("fill", "currentColor");
    path.setAttribute("d", "M12 2.4l2.9 6.06 6.68.92-4.86 4.68 1.18 6.64L12 17.52l-5.9 3.18 1.18-6.64L2.42 9.38l6.68-.92L12 2.4z");
    svg.append(path);
    wrap.append(svg);
  }
  return wrap;
}

const PASS_SHORT = {
  BROAD_OBSERVATION: "여러 AI 공통 추천",
  INTENT_OBSERVED: "목적 적합",
  WEEKLY_RISE: "최근 관심 상승",
  WEEKLY_STABLE: "꾸준한 추천",
  LOCAL_STORE_MATCHED: "동네 매장 확인",
};
const EXCLUDE_SHORT = {
  WEEKLY_DECLINE: "최근 추천 감소",
  OTHER_CONTEXT_ONLY: "다른 용도 위주",
  NARROW_INCLUDES_AUTHOR: "특정 AI 편중",
  NARROW_OBSERVATION: "소수 AI 편중",
  NATIONAL_ONLY: "동네 매장 미확인",
  OUT_OF_REGION: "해당 동네 미확인",
  NOT_IN_DATA: "검증 데이터 없음",
};

function render(r) {
  applyDataMode(r);
  const next = PLAIN_NEXT[r.next_action] || PLAIN_NEXT.ASK_USER;
  const inp = r.input || {};
  document.title = `핀셋 추천 결과 · ${next.headline}`;

  const brands = r.brands ?? [];
  const checksAll = r.checks ?? [];
  const evaluated = brands.map((b) => {
    const mine = checksAll.filter((c) => c.brand_key === b.key);
    const passN = mine.filter((c) => c.status === "PASS").length;
    const warn = mine.filter((c) => c.status === "WARN");
    const unvN = mine.filter((c) => c.status === "UNVERIFIED").length;
    const excluded = b.status === "WARN" || !b.matched;
    let stars = 3;
    if (!b.matched) stars = 2;
    else if (warn.length === 0) stars = passN >= 3 && unvN === 0 ? 5 : passN >= 2 ? 4 : 3;
    else stars = warn.length === 1 && passN >= 2 ? 3 : 2;
    const shortReason = !excluded
      ? mine.filter((c) => c.status === "PASS").map((c) => PASS_SHORT[c.reason_code]).filter(Boolean).slice(0, 3).join(" · ") || "검증 기준 통과"
      : [...(!b.matched ? [EXCLUDE_SHORT.NOT_IN_DATA] : []), ...warn.map((c) => EXCLUDE_SHORT[c.reason_code]).filter(Boolean)].slice(0, 2).join(" · ") || "직접 확인 필요";
    return { ...b, stars, excluded, shortReason, mine };
  });

  const topPicks = evaluated.filter((x) => !x.excluded).sort((a, b) => b.stars - a.stars).slice(0, 3);
  const excluded = evaluated.filter((x) => x.excluded);

  const head = el(
    "div",
    { class: "plan-head" },
    el("h1", {}, "공유된 필터링 결과"),
    el(
      "p",
      { class: "plan-summary-line" },
      topPicks.length ? `후보 ${brands.length}곳 중 ${excluded.length}곳 제외 · 베스트 ${topPicks.length}곳` : `후보 ${brands.length}곳 모두 추가 확인 필요`
    )
  );

  const picksUl = el(
    "ul",
    { class: "picks-list" },
    ...topPicks.map((pick, i) => {
      const domain = inferDomain(pick, inp.purpose);
      const maps = mapLinksForBrand(pick.name, { region: inp.region, domain });
      return el(
        "li",
        { class: `pick-card${i === 0 ? " is-first" : ""}` },
        el(
          "div",
          { class: "pick-top" },
          el(
            "div",
            { class: "pick-title-group" },
            el("span", { class: "rank-badge" }, String(i + 1)),
            el("div", {}, el("span", { class: "pick-name" }, pick.name), pick.category_label ? el("span", { class: "pick-cat" }, pick.category_label) : null)
          ),
          buildStarsSvg(pick.stars)
        ),
        el("p", { class: "pick-reason" }, pick.shortReason),
        el(
          "details",
          { class: "pick-detail-fold" },
          el("summary", {}, "상세 보기"),
          el(
            "div",
            { class: "pick-detail-body" },
            el(
              "ul",
              { class: "check-list" },
              ...pick.mine.map((c) => {
                const cSt = PLAIN_STATUS[c.status] || PLAIN_STATUS.UNVERIFIED;
                return el(
                  "li",
                  { class: "check-row" },
                  el("span", { class: `status-inline ${cSt.tone}` }, cSt.short),
                  el("div", {}, el("p", { class: "check-q" }, PLAIN_AXIS[c.axis] || c.axis_label), el("p", { class: "check-a" }, plainCheckSentence(c, { purpose: inp.purpose, region: inp.region, domain })))
                );
              })
            ),
            el(
              "div",
              { class: "row mt-sm" },
              ...maps.map((m) => el("a", { class: "inline-link", href: m.href, target: "_blank", rel: "noopener" }, `${m.label} ↗`)),
              el("a", { class: "inline-link", href: pick.genrank_link, target: "_blank", rel: "noopener" }, "GenRank ↗")
            )
          )
        )
      );
    })
  );

  const excludedFold = excluded.length
    ? el(
        "details",
        { class: "excluded-fold" },
        el("summary", {}, `필터링으로 ${excluded.length}곳 제외됨`),
        el(
          "ul",
          { class: "excluded-list" },
          ...excluded.map((ex) =>
            el(
              "li",
              { class: "excluded-item" },
              el("div", { class: "row-between" }, el("span", { class: "excluded-name" }, ex.name), el("span", { class: "excluded-reason" }, ex.shortReason))
            )
          )
        )
      )
    : null;

  const foot = el(
    "div",
    { class: "decision-foot" },
    el("a", { class: "btn primary sm", href: "/#/connect-agent" }, "나도 핀셋 써 보기"),
    el("button", { class: "btn ghost sm", type: "button", onclick: (e) => copyText(r.report_url, "공유 링크를 복사했어요.", e.currentTarget) }, "공유 링크 복사")
  );

  app.replaceChildren(head, picksUl, ...(excludedFold ? [excludedFold] : []), foot);
}

load()
  .then(render)
  .catch((e) => {
    app.replaceChildren(
      el("h1", {}, "결과를 열 수 없어요"),
      el("p", { class: "error" }, e.message),
      el("p", {}, el("a", { class: "btn primary", href: "/" }, "핀셋 홈으로"))
    );
  });
