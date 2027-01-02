import { $, applyDataMode, copyText, el } from "/app.js";

const STATUS_LABEL = { PASS: "통과", WARN: "확인 필요", UNVERIFIED: "판정 불가" };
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
  if (!res.ok) throw new Error(data?.error?.message || "결과를 찾을 수 없습니다.");
  return data;
}

function statusBadge(status) {
  return el("span", { class: `status ${status}` }, el("b", {}, status), el("span", {}, STATUS_LABEL[status] || ""));
}

function focusBrand(key) {
  for (const n of document.querySelectorAll(".active")) n.classList.remove("active");
  for (const n of document.querySelectorAll(`[data-key="${key}"]`)) n.classList.add("active");
  const first = document.querySelector(`.checks [data-key="${key}"]`);
  if (first && window.matchMedia("(max-width: 999px)").matches) first.scrollIntoView({ behavior: "smooth", block: "center" });
}

function renderSource(r, brandByKey) {
  const pane = el("section", { class: "pane", "aria-labelledby": "src-title" });
  pane.append(el("div", { class: "pane-title" }, el("span", { id: "src-title" }, "plan.txt — 원문 브랜드 구간"), el("span", {}, r.shared ? "공유 보기" : "")));
  if (r.segments) {
    const pre = el("pre", { class: "source" });
    for (const s of r.segments) {
      if (!s.k) {
        pre.append(s.t);
        continue;
      }
      const b = brandByKey.get(s.k);
      pre.append(
        el(
          "span",
          {
            class: `u-brand ${b?.status || "UNVERIFIED"}`,
            "data-key": s.k,
            tabindex: "0",
            role: "button",
            title: `${b?.name} · ${STATUS_LABEL[b?.status] || ""}`,
            onclick: () => focusBrand(s.k),
            onkeydown: (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), focusBrand(s.k)),
          },
          s.t
        )
      );
    }
    pane.append(pre);
    pane.append(
      el(
        "div",
        { class: "legend" },
        el("span", {}, el("i", { class: "lp" }), "통과"),
        el("span", {}, el("i", { class: "lw" }), "확인 필요"),
        el("span", {}, el("i", { class: "lu" }), "판정 불가")
      )
    );
  } else {
    pane.append(el("p", { class: "note" }, "원문은 공유되지 않습니다. 이 화면에는 결과 요약만 표시됩니다."));
  }
  const list = el("ul", { class: "brands", "aria-label": "판정 대상" });
  for (const b of r.brands) {
    list.append(
      el(
        "li",
        { "data-key": b.key },
        el("span", {}, el("strong", {}, b.name), b.category_label ? el("span", { class: "muted small" }, ` · ${b.category_label}`) : null, b.matched ? null : el("span", { class: "muted small" }, " · 데이터 미수록")),
        el("span", { class: "row" }, statusBadge(b.status), el("a", { href: b.genrank_link, target: "_blank", rel: "noopener", class: "small go" }, "GenRank에서 확인"))
      )
    );
  }
  pane.append(el("div", { class: "pane-title" }, el("span", {}, "판정 대상")), r.brands.length ? list : el("p", { class: "note" }, "판정 대상 브랜드가 없습니다."));
  return pane;
}

function renderAxes(r) {
  const pane = el("section", { class: "pane", "aria-labelledby": "diag-title" });
  pane.append(el("div", { class: "pane-title" }, el("span", { id: "diag-title" }, "진단 — 4축"), el("span", {}, "통과 · 확인 필요 · 판정 불가")));
  for (const a of r.axes) {
    const box = el("div", { class: "axis" });
    box.append(el("div", { class: "axis-head" }, el("h3", {}, a.label), el("code", {}, a.axis)));
    if (a.skipped) {
      box.append(el("p", { class: "skipped" }, a.skip_reason));
    } else {
      const ul = el("ul", { class: "checks" });
      for (const c of r.checks.filter((x) => x.axis === a.axis)) {
        ul.append(
          el(
            "li",
            { "data-key": c.brand_key },
            el("div", { class: "check-top" }, statusBadge(c.status), el("strong", {}, c.brand), el("span", { class: "reason" }, c.reason_code)),
            el("p", { class: "check-msg" }, c.message)
          )
        );
      }
      if (!ul.children.length) ul.append(el("li", { class: "muted" }, "판정 대상이 없습니다."));
      box.append(ul);
    }
    pane.append(box);
  }
  return pane;
}

function renderPatch(r) {
  const pane = el("section", { class: "pane patch", "aria-labelledby": "patch-title" });
  pane.append(el("div", { class: "pane-title" }, el("span", { id: "patch-title" }, "교정 패치 — 재질문 프롬프트"), el("span", {}, "대체 브랜드 제안 없음")));
  const ta = el("textarea", { id: "reask", readonly: true, "aria-label": "재질문 프롬프트" });
  ta.value = r.patch.reask_prompt;
  pane.append(ta);
  pane.append(
    el(
      "div",
      { class: "actions" },
      el("button", { class: "btn", type: "button", "data-copy-target": "reask" }, "재질문 프롬프트 복사"),
      el("a", { class: "btn ghost", href: "/SKILL.md", download: "SKILL.md" }, "SKILL.md 다운로드"),
      el("button", { class: "btn ghost", type: "button", onclick: (e) => copyText(r.report_url, "공유 링크를 복사했습니다", e.currentTarget) }, "공유 URL 복사"),
      el("a", { class: "btn ghost", href: r.genrank_link, target: "_blank", rel: "noopener" }, "GenRank 바로가기")
    )
  );
  pane.append(el("p", { class: "note" }, "에이전트 지시: ", r.patch.agent_instruction));
  pane.append(el("p", { class: "note" }, "공유 링크를 연 사람에게는 원문 없이 결과 요약만 보입니다(샘플 제외). 원문에 개인정보가 있다면 공유 전에 확인하세요."));
  return pane;
}

function render(r) {
  applyDataMode(r);
  document.title = `계획 검수 결과 · ${r.issue_summary} — AgentLint`;
  const brandByKey = new Map(r.brands.map((b) => [b.key, b]));
  const inp = r.input || {};
  const isSample = r.id.startsWith("sample-");
  const head = el(
    "section",
    { class: "result-head", "aria-labelledby": "result-title" },
    el(
      "div",
      { class: "head-bar" },
      el("span", { class: "label" }, isSample ? "lint report · 샘플" : r.shared ? "lint report · 공유 보기" : "lint report"),
      el("span", { class: "label" }, `next_action · ${r.next_action}`)
    ),
    el(
      "div",
      { class: "head-body" },
      el("h1", { id: "result-title" }, "계획 검수 결과"),
      el("div", { class: "row" }, el("span", { class: `next ${r.next_action}` }, r.next_action_label)),
      el("p", { class: "issue-line" }, el("span", { class: "w" }, `확인 필요 ${r.issue_count.warn}건`), el("span", { class: "u" }, `판정 불가 ${r.issue_count.unverified}건`)),
      el(
        "div",
        { class: "chips" },
        el("span", {}, `작성 AI: ${inp.author_ai_label || "모름/기타"}`),
        el("span", {}, `목적: ${inp.purpose_label || "미지정"}${inp.purpose_source === "auto" ? " (자동 추정)" : ""}`),
        el("span", {}, `지역: ${inp.region_label || "미선택"}${inp.region_source === "auto" ? " (자동 추정)" : ""}`),
        el("span", {}, `측정 주: ${r.data_week}`),
        el("span", {}, r.source)
      )
    )
  );
  app.replaceChildren(head);
  if (r.notice) app.append(el("p", { class: "notice" }, r.notice));
  const left = el("div", {}, renderSource(r, brandByKey));
  const right = el("div", {}, renderAxes(r));
  app.append(el("div", { class: "layout" }, left, right));
  app.append(el("h2", {}, "교정 패치"), renderPatch(r));
  app.append(
    el(
      "section",
      { class: "cta", "aria-labelledby": "cta-title" },
      el("p", { class: "label" }, "next · 연동"),
      el("h2", { id: "cta-title" }, "다음부터는 에이전트가 실행 전에 스스로 검수하게"),
      el("p", {}, "매번 붙여넣지 않아도 됩니다. AgentLint를 연결하면 에이전트가 계획을 실행하기 전에 verify_plan을 불러 이 판정을 받고 한 번 고칩니다."),
      el("a", { class: "btn-block", href: "/#setup" }, "연동 시트 열기")
    )
  );
  app.append(el("p", { class: "small muted" }, el("a", { class: "go back", href: "/#try" }, "← 다른 계획 붙여넣어 검수하기"), " · ", el("a", { class: "go", href: "/connect" }, "개발자용 MCP 레퍼런스")));
}

load()
  .then(render)
  .catch((e) => {
    app.replaceChildren(
      el("p", { class: "eyebrow" }, "lint report"),
      el("h1", {}, "결과를 열 수 없습니다"),
      el("p", { class: "error" }, e.message),
      el("p", {}, el("a", { class: "go back", href: "/#try" }, "← 붙여넣기 검수로 돌아가기"), " · ", el("a", { class: "go", href: "/#setup" }, "에이전트 연동 시트"))
    );
  });
