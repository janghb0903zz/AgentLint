import { $, applyDataMode, copyText, el } from "/app.js?v=byoa";
import { PLAIN_AXIS, PLAIN_NEXT, PLAIN_STATUS, plainCheckSentence } from "/plain.js?v=byoa";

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
  document.title = `계획 확인 결과 · ${next.headline} — AgentLint`;

  const head = el(
    "section",
    { class: "result-head" },
    el(
      "div",
      { class: `verdict-banner ${next.tone}` },
      el("span", { class: "small muted" }, r.id.startsWith("sample-") ? "예시 확인 결과" : "공유된 계획 확인 결과"),
      el("h1", { class: "verdict-title" }, next.headline),
      el("p", { class: "verdict-sub" }, next.sub),
      el(
        "div",
        { class: "chips" },
        el("span", {}, `목적: ${inp.purpose_label || "자동"}`),
        el("span", {}, `동네: ${inp.region_label || "미선택"}`),
        el("span", {}, `기준 주: ${r.data_week}`),
        el("span", {}, r.source)
      )
    )
  );

  const brandRows = el("ul", { class: "brand-rows" });
  for (const b of r.brands ?? []) {
    const checks = (r.checks ?? []).filter((c) => c.brand_key === b.key);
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
                el("p", { class: "check-a" }, plainCheckSentence(c, { purpose: inp.purpose, region: inp.region }))
              )
            );
          })
        ),
        el(
          "div",
          { class: "brand-row-actions" },
          el("a", { class: "btn ghost sm", href: b.genrank_link, target: "_blank", rel: "noopener" }, "GenRank에서 보기")
        )
      )
    );
  }

  const patchPane = el(
    "section",
    { class: "pane" },
    el("div", { class: "pane-title" }, el("span", {}, "내 AI에게 다시 물어볼 문구"), el("span", {}, "대체 브랜드 제안 없음")),
    el("div", { class: "prompt-box" }, r.patch.reask_prompt),
    el(
      "div",
      { class: "actions" },
      el("button", { class: "btn", type: "button", onclick: (e) => copyText(r.patch.reask_prompt, "문구를 복사했어요.", e.currentTarget) }, "다시 물어볼 문구 복사"),
      el("button", { class: "btn ghost", type: "button", onclick: (e) => copyText(r.report_url, "공유 주소를 복사했어요.", e.currentTarget) }, "공유 주소 복사"),
      el("a", { class: "btn soft", href: "/" }, "내 계획 수첩 열기")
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
      el("p", {}, el("a", { class: "btn", href: "/" }, "내 계획 수첩으로 돌아가기"))
    );
  });
