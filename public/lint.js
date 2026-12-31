import { $, applyDataMode, copyText, el } from "/app.js?v=v5";
import { PLAIN_AXIS, PLAIN_NEXT, PLAIN_STATUS, inferDomain, mapLinksForBrand, plainCheckSentence } from "/plain.js?v=v5";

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

function render(r) {
  applyDataMode(r);
  const next = PLAIN_NEXT[r.next_action] || PLAIN_NEXT.ASK_USER;
  const inp = r.input || {};
  document.title = `계획 확인 결과 · ${next.headline}`;

  const head = el(
    "section",
    { class: "sheet mb-md" },
    el(
      "div",
      { class: `verdict-banner ${next.tone}` },
      el("div", { class: "verdict-meta" }, el("span", { class: "verdict-plan-name" }, r.id.startsWith("sample-") ? "예시 확인 결과" : "공유된 계획 확인 결과 (읽기 전용)"), el("span", { class: "meta-note" }, r.source)),
      el("h1", { class: "verdict-title" }, next.headline),
      el("p", { class: "verdict-sub" }, next.sub),
      el(
        "div",
        { class: "row mt-sm" },
        el("span", { class: "meta-note" }, `목적 · ${inp.purpose_label || "자동"}`),
        el("span", { class: "meta-note" }, `동네 · ${inp.region_label || "미선택"}`)
      )
    )
  );

  const brandRows = el("ul", { class: "brand-rows" });
  for (const b of r.brands ?? []) {
    const bSt = PLAIN_STATUS[b.status] || PLAIN_STATUS.UNVERIFIED;
    const domain = inferDomain(b, inp.purpose);
    const checks = (r.checks ?? []).filter((c) => c.brand_key === b.key);
    const maps = mapLinksForBrand(b.name, { region: inp.region, domain });
    brandRows.append(
      el(
        "li",
        { class: "brand-row" },
        el(
          "div",
          { class: "row-between mb-sm" },
          el("div", { class: "brand-title-line" }, el("span", { class: "brand-name" }, b.name), b.category_label ? el("span", { class: "brand-cat" }, b.category_label) : null),
          el("span", { class: `status-inline ${bSt.tone}` }, bSt.label)
        ),
        b.verdict_reason ? el("p", { class: "brand-reason mb-sm" }, b.verdict_reason) : null,
        el(
          "ul",
          { class: "check-list" },
          ...checks.map((c) => {
            const cSt = PLAIN_STATUS[c.status] || PLAIN_STATUS.UNVERIFIED;
            return el(
              "li",
              { class: "check-row" },
              el("span", { class: `status-inline ${cSt.tone}` }, cSt.short),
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
          { class: "row mt-sm" },
          ...maps.map((m) => el("a", { class: "inline-link", href: m.href, target: "_blank", rel: "noopener" }, `${m.label} ↗`)),
          el("a", { class: "inline-link", href: b.genrank_link, target: "_blank", rel: "noopener" }, "GenRank 원문 ↗")
        )
      )
    );
  }

  const patchPane = el(
    "section",
    { class: "sheet" },
    el("div", { class: "sheet-head" }, el("h2", {}, "체크리스트 문구 복사"), el("span", { class: "small muted" }, "대체 브랜드 제안 없음")),
    el(
      "div",
      { class: "sheet-body" },
      el("div", { class: "prompt-box" }, r.patch.reask_prompt),
      el(
        "div",
        { class: "row mt-sm" },
        el("button", { class: "btn primary sm", type: "button", onclick: (e) => copyText(r.patch.reask_prompt, "체크리스트를 복사했어요.", e.currentTarget) }, "체크리스트 복사하기"),
        el("button", { class: "btn ghost sm", type: "button", onclick: (e) => copyText(r.report_url, "공유 링크가 복사됐어요 (카카오톡에 붙여넣기)", e.currentTarget) }, "가족·지인에게 결과 보내기"),
        el("a", { class: "text-action", href: "/#/start" }, "내 계획도 확인해 보기 →")
      )
    )
  );

  app.replaceChildren(head, el("section", { class: "sheet mb-md" }, brandRows), patchPane);
}

load()
  .then(render)
  .catch((e) => {
    app.replaceChildren(
      el("h1", {}, "결과를 열 수 없어요"),
      el("p", { class: "error" }, e.message),
      el("p", {}, el("a", { class: "btn primary", href: "/" }, "처음 화면으로 돌아가기"))
    );
  });
