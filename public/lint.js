import { $, applyDataMode, copyText, el } from "/app.js?v=v2";
import { PLAIN_AXIS, PLAIN_NEXT, PLAIN_STATUS, inferDomain, mapLinksForBrand, plainCheckSentence } from "/plain.js?v=v2";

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

function statusPill(status) {
  const info = PLAIN_STATUS[status] || PLAIN_STATUS.UNVERIFIED;
  return el("span", { class: `pill ${info.tone}` }, info.label);
}

function render(r) {
  applyDataMode(r);
  const next = PLAIN_NEXT[r.next_action] || PLAIN_NEXT.ASK_USER;
  const inp = r.input || {};
  document.title = `계획 확인 결과 · ${next.headline}`;

  const head = el(
    "section",
    { class: "result-head" },
    el(
      "div",
      { class: `verdict-banner ${next.tone}` },
      el("span", { class: "small muted" }, r.id.startsWith("sample-") ? "예시 확인 결과" : "공유된 계획 확인 결과 (읽기 전용)"),
      el("h1", { class: "verdict-title" }, next.headline),
      el("p", { class: "verdict-sub" }, next.sub),
      el(
        "div",
        { class: "chips" },
        el("span", {}, `목적: ${inp.purpose_label || "자동"}`),
        el("span", {}, `동네: ${inp.region_label || "미선택"}`),
        el("span", {}, r.source)
      )
    )
  );

  const brandRows = el("ul", { class: "brand-rows" });
  for (const b of r.brands ?? []) {
    const domain = inferDomain(b, inp.purpose);
    const checks = (r.checks ?? []).filter((c) => c.brand_key === b.key);
    const maps = mapLinksForBrand(b.name, { region: inp.region, domain });
    brandRows.append(
      el(
        "li",
        { class: "brand-row" },
        el(
          "div",
          { class: "brand-row-top" },
          el("div", { class: "row" }, el("span", { class: "brand-name" }, b.name), b.category_label ? el("span", { class: "brand-cat" }, `· ${b.category_label}`) : null),
          statusPill(b.status)
        ),
        b.verdict_reason ? el("p", { class: "small muted mb-sm" }, b.verdict_reason) : null,
        el(
          "ul",
          { class: "check-list" },
          ...checks.map((c) => {
            const cSt = PLAIN_STATUS[c.status] || PLAIN_STATUS.UNVERIFIED;
            return el(
              "li",
              { class: "check-row" },
              el("span", { class: `pill ${cSt.tone}` }, cSt.short),
              el(
                "div",
                {},
                el("p", { class: "check-q" }, PLAIN_AXIS[c.axis] || c.axis_label),
                el("p", { class: "check-a" }, plainCheckSentence(c, { purpose: inp.purpose, region: inp.region, domain }))
              )
            );
          })
        ),
        el(
          "div",
          { class: "brand-row-actions" },
          ...maps.map((m) => el("a", { class: "btn ghost sm", href: m.href, target: "_blank", rel: "noopener" }, m.label)),
          el("a", { class: "btn ghost sm", href: b.genrank_link, target: "_blank", rel: "noopener" }, "GenRank에서 보기")
        )
      )
    );
  }

  const patchPane = el(
    "section",
    { class: "pane" },
    el("div", { class: "pane-title" }, el("span", {}, "체크리스트 문구 복사"), el("span", {}, "대체 브랜드 제안 없음")),
    el("div", { class: "prompt-box" }, r.patch.reask_prompt),
    el(
      "div",
      { class: "actions" },
      el("button", { class: "btn", type: "button", onclick: (e) => copyText(r.patch.reask_prompt, "체크리스트를 복사했어요.", e.currentTarget) }, "체크리스트 복사하기"),
      el("button", { class: "btn ghost", type: "button", onclick: (e) => copyText(r.report_url, "공유 링크가 복사됐어요 (카카오톡에 붙여넣기)", e.currentTarget) }, "가족·지인에게 결과 보내기"),
      el("a", { class: "btn soft", href: "/#/start" }, "내 계획도 확인해 보기")
    )
  );

  app.replaceChildren(head, el("section", { class: "panel mb-md" }, brandRows), patchPane);
}

load()
  .then(render)
  .catch((e) => {
    app.replaceChildren(
      el("h1", {}, "결과를 열 수 없어요"),
      el("p", { class: "error" }, e.message),
      el("p", {}, el("a", { class: "btn", href: "/" }, "처음 화면으로 돌아가기"))
    );
  });
