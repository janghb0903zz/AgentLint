// 브랜드 찾기. 검색어·분야·흐름·고른 브랜드를 모두 주소에 담아, 새로고침이나 뒤로 가기, 링크 공유로도 같은 화면이 열린다.
import { $, announce, api, el, freshLine, icon, renderInto, whileBusy } from "./app.js";
import { mapLinks } from "./plain.js";
import { parseUrl } from "./session.js";

const PAGE = 24;
const FILTERS = ["q", "cat", "trend"];

export function createExplore({ go, onAsk }) {
  const wide = matchMedia("(min-width: 900px)");
  const list = $("#explore-list");
  const pane = $("#brand-detail");
  const more = $("#explore-more");
  const controls = { q: $("#explore-q"), cat: $("#explore-cat"), trend: $("#explore-trend") };
  const found = { key: null, items: [], unlisted: [], more: false, state: "loading", error: null };
  const details = new Map(); // id → 상세 정보, Error, 또는 불러오는 중(null)
  let turn = 0; // 늦게 도착한 이전 검색 결과가 새 결과를 덮지 않게 하는 번호
  let categories = null;
  let sheet = null;
  let pushed = false; // 하단 시트를 열며 방문 기록을 하나 쌓았는지

  const params = () => parseUrl(location).params;
  const hashFor = (sp) => `#/explore${String(sp) && `?${sp}`}`;

  /** 검색 조건은 방문 기록을 쌓지 않고 주소만 바꾼다. */
  function setFilter(changes) {
    const sp = params();
    for (const [k, v] of Object.entries({ ...changes, brand: "" })) v ? sp.set(k, v) : sp.delete(k);
    history.replaceState(history.state, "", hashFor(sp));
    show();
  }

  function select(brand) {
    const sp = params();
    sp.set("brand", brand);
    if (wide.matches) {
      history.replaceState(history.state, "", hashFor(sp));
      show();
    } else {
      pushed = true;
      go(hashFor(sp)); // 뒤로 가기로 시트를 닫을 수 있게 방문 기록을 쌓는다
    }
  }

  /** 지금 주소에 맞게 화면을 맞춘다. 몇 번을 불러도 바뀐 것이 없으면 아무 일도 하지 않는다. */
  function show() {
    const sp = params();
    if (!categories) loadCategories();
    // 쓰고 있는 검색창은 건드리지 않는다. 한글을 조합하던 글자가 끊긴다.
    for (const k of FILTERS) if (k !== "q" || document.activeElement !== controls.q) controls[k].value = sp.get(k) ?? "";
    const key = FILTERS.map((k) => sp.get(k) ?? "").join("\n");
    if (found.key !== key) {
      found.key = key;
      load(true);
    }
    draw();
  }

  async function loadCategories() {
    categories = [];
    try {
      const data = await api("/api/brands/categories");
      categories = data.categories ?? [];
      controls.cat.append(...categories.map((c) => el("option", { value: c.key }, c.label)));
      controls.cat.value = params().get("cat") ?? "";
    } catch {
      categories = null; // 다음에 이 화면을 그릴 때 다시 받는다
    }
  }

  async function load(reset) {
    const mine = ++turn;
    const sp = params();
    if (reset) Object.assign(found, { state: "loading", error: null });
    draw();
    const query = new URLSearchParams({ limit: PAGE, offset: reset ? 0 : found.items.length });
    if (sp.get("q")) query.set("q", sp.get("q"));
    if (sp.get("cat")) query.set("category", sp.get("cat"));
    if (sp.get("trend")) query.set("trend", sp.get("trend"));
    try {
      const data = await api(`/api/brands?${query}`);
      if (mine !== turn) return;
      Object.assign(found, {
        items: reset ? data.items : [...found.items, ...data.items],
        unlisted: data.unlisted_matches ?? [],
        more: Boolean(data.has_more),
        state: "ready",
        error: null,
      });
    } catch (e) {
      if (mine !== turn) return;
      Object.assign(found, { state: "error", error: e });
    }
    draw();
  }

  function draw() {
    const sp = params();
    // 찾은 것이 하나도 없으면 왼쪽(목록)과 오른쪽(상세) 모두 빈 상태 안내로 바꾼다. 주소에 남은 브랜드가 있어도 지운다.
    const none = found.state === "ready" && !found.items.length && !found.unlisted.length;
    if (none && sp.get("brand")) {
      sp.delete("brand");
      history.replaceState(history.state, "", hashFor(sp));
    }
    const brand = sp.get("brand") ?? "";
    const filtered = FILTERS.some((k) => sp.get(k));
    const { state, items, unlisted } = found;
    const status =
      state === "loading"
        ? "찾고 있어요"
        : state === "error"
          ? ""
          : items.length
            ? sp.get("q")
              ? `‘${sp.get("q")}’ 검색 결과예요`
              : "브랜드를 누르면 자세히 볼 수 있어요"
            : unlisted.length
              ? "아직 추천 기록이 없는 브랜드예요"
              : sp.get("q")
                ? `‘${sp.get("q")}’ 검색 결과가 없어요`
                : "조건에 맞는 브랜드가 없어요";
    if ($("#explore-status").textContent !== status) $("#explore-status").textContent = status;
    list.setAttribute("aria-busy", String(state === "loading"));
    more.hidden = state !== "ready" || !found.more;

    // 새 결과를 기다리는 동안에는 이전 목록을 그대로 둔다. 글자를 칠 때마다 목록이 사라졌다 나타나지 않는다.
    if (state !== "loading" || !list.childElementCount) {
      const rows = [
        ...items.map((b) => ({ id: b.id, name: b.name, sub: b.category_label, label: b.trend_short, tone: b.trend_tone })),
        ...(items.length ? [] : unlisted.map((u) => ({ id: `~${u.name}`, name: u.name, sub: u.category_label, label: "직접 확인", tone: "" }))),
      ];
      renderInto(list, [state, rows, wide.matches && brand, found.error?.message, filtered], () => {
        if (state === "loading") return Array.from({ length: 8 }, () => el("li", { "aria-hidden": "true" }, el("div", { class: "skeleton row" })));
        if (state === "error")
          return el("li", { class: "plain" }, el("div", { class: "note warn" }, el("p", {}, `브랜드를 불러오지 못했어요. ${found.error.message}`), el("div", { class: "actions" }, el("button", { type: "button", class: "btn", onclick: (e) => whileBusy(e.currentTarget, () => load(true)) }, "다시 불러오기"))));
        if (!rows.length) return empty(sp.get("q") ?? "");
        return rows.map((r) =>
          el(
            "li",
            {},
            el(
              "button",
              { type: "button", class: "row-link", "data-focus": r.id, "aria-current": wide.matches && r.id === brand ? "true" : null, onclick: () => select(r.id) },
              el("span", {}, el("strong", {}, r.name), el("span", { class: "sub" }, r.sub)),
              el("span", { class: `state ${r.tone}` }, r.label)
            )
          )
        );
      });
    }
    drawDetail(brand, none);
  }

  const empty = (q) =>
    el(
      "li",
      { class: "plain" },
      el(
        "div",
        { class: "note" },
        el("p", {}, q ? `‘${q}’에 맞는 브랜드를 찾지 못했어요.` : "조건에 맞는 브랜드가 없어요."),
        el(
          "div",
          { class: "actions" },
          el("button", { type: "button", class: "btn", onclick: () => setFilter({ q: "", cat: "", trend: "" }) }, "조건 지우기"),
          q && el("button", { type: "button", class: "btn", onclick: () => onAsk(q) }, "비서에게 알아보기")
        )
      )
    );

  // ---- 상세 정보: 넓은 화면은 오른쪽 칸, 좁은 화면은 하단 시트 -----------------
  async function loadDetail(id) {
    details.set(id, null);
    details.set(id, await api(`/api/brands/${encodeURIComponent(id)}`).catch((e) => e));
    draw();
  }

  /** 검색 결과가 없을 때 오른쪽 칸. 예전에 보던 브랜드나 '목록에서 고르세요'를 남기지 않고, 고를 것이 없다는 것과 다음에 할 일을 알린다. */
  const emptyDetail = (q) =>
    el(
      "div",
      { class: "stack-sm" },
      el("h2", { id: "detail-name" }, "보여 드릴 브랜드가 없어요"),
      el("p", { class: "muted" }, q ? `‘${q}’에 맞는 브랜드가 목록에 없어요. 정식 이름이나 더 짧은 이름으로 찾아보세요.` : "고른 조건에 맞는 브랜드가 없어요. 분야나 지난주와 비교 조건을 풀어 보세요."),
      el("p", { class: "small muted" }, "목록에 없다고 나쁜 곳은 아니에요. 아직 추천 기록이 모이지 않았을 수 있어요.")
    );

  function drawDetail(id, none = false) {
    const sp = params();
    const unlisted = id.startsWith("~") ? (found.unlisted.find((u) => `~${u.name}` === id) ?? { name: id.slice(1), domain: "place" }) : null;
    if (id && !unlisted && !details.has(id)) loadDetail(id);
    const data = unlisted ?? details.get(id) ?? null;
    if (wide.matches) {
      closeSheet();
      pane.classList.toggle("empty", !id && !none);
      renderInto(pane, [id, data?.message ?? data, none && (sp.get("q") ?? "")], () => (none ? emptyDetail(sp.get("q") ?? "") : detail(id, data)));
      if (id && data && pane.dataset.shown !== id) announce(data instanceof Error ? data.message : `${data.name} 정보를 보여 드려요.`);
      pane.dataset.shown = id && data ? id : "";
      return;
    }
    if (!id) return closeSheet();
    openSheet();
    renderInto($(".detail", sheet), [id, data?.message ?? data], () => detail(id, data));
  }

  function detail(id, data) {
    if (!id) return el("p", { class: "muted" }, "목록에서 브랜드를 고르면 여기에 자세히 보여 드려요.");
    if (!data) return el("div", { class: "stack-sm" }, el("p", { class: "sr-only" }, "불러오고 있어요"), el("div", { class: "skeleton line" }), el("div", { class: "skeleton row" }), el("div", { class: "skeleton row" }));
    if (data instanceof Error)
      return el(
        "div",
        { class: "stack-sm" },
        el("h2", { id: "detail-name" }, "정보를 불러오지 못했어요"),
        el("p", { class: "muted" }, data.message),
        el("div", {}, el("button", { type: "button", class: "btn", onclick: (e) => whileBusy(e.currentTarget, () => loadDetail(id)) }, "다시 불러오기"))
      );
    const s = data.summary;
    const facts = s
      ? [
          ["지난주와 비교", s.trend_label],
          ["여러 AI의 추천", s.scope_text],
          ["어울리는 목적", s.intent_labels.length ? s.intent_labels.join(", ") : "아직 목적별 기록이 없어요."],
          [data.domain === "product" ? "살 때" : "갈 때", s.local_text],
        ]
      : [];
    const out = [...mapLinks(data.name, { domain: data.domain }), data.genrank_link && { label: "GenRank", href: data.genrank_link }].filter(Boolean);
    return el(
      "div",
      { class: "stack" },
      el("div", {}, el("h2", { id: "detail-name" }, data.name), el("p", { class: "muted small" }, data.category_label)),
      s ? el("dl", { class: "facts-list" }, facts.map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v)))) : el("p", {}, "아직 추천 기록이 없어요. 기록이 없다고 나쁜 곳은 아니니 비서에게 최신 후기를 알아봐 달라고 해 보세요."),
      el("p", { class: "links" }, out.map((m) => el("a", { class: "link", href: m.href, target: "_blank", rel: "noopener" }, m.label, icon("out"), el("span", { class: "sr-only" }, "새 창")))),
      el("div", {}, el("button", { type: "button", class: "btn primary", onclick: () => onAsk(data.name) }, "이 브랜드 알아보기")),
      freshLine({ data_week: data.week })
    );
  }

  function openSheet() {
    if (sheet?.open) return;
    sheet ??= document.body.appendChild(
      el(
        "dialog",
        { class: "sheet", "aria-labelledby": "detail-name" },
        el("div", { class: "sheet-in" }, el("div", { class: "sheet-top" }, el("button", { type: "button", class: "sheet-close", "aria-label": "닫기", onclick: () => sheet.close() }, icon("close"))), el("div", { class: "detail" }))
      )
    );
    if (!sheet.dataset.ready) {
      sheet.dataset.ready = "1";
      sheet.addEventListener("click", (e) => e.target === sheet && sheet.close());
      // X, 바깥 누르기, Esc 어느 쪽으로 닫아도 주소를 시트를 열기 전으로 되돌린다.
      sheet.addEventListener("close", () => {
        const sp = params();
        if (!sp.get("brand") || !location.hash.startsWith("#/explore")) return;
        if (pushed) {
          pushed = false;
          history.back();
        } else {
          sp.delete("brand");
          history.replaceState(history.state, "", hashFor(sp));
        }
      });
    }
    sheet.showModal();
  }
  function closeSheet() {
    pushed = false;
    if (sheet?.open) sheet.close();
  }

  let typing;
  controls.q.addEventListener("input", () => {
    clearTimeout(typing);
    typing = setTimeout(() => setFilter({ q: controls.q.value.trim() }), 250);
  });
  controls.cat.addEventListener("change", () => setFilter({ cat: controls.cat.value }));
  controls.trend.addEventListener("change", () => setFilter({ trend: controls.trend.value }));
  $("#explore-form").addEventListener("submit", (e) => {
    e.preventDefault();
    clearTimeout(typing);
    setFilter({ q: controls.q.value.trim() });
    controls.q.blur(); // 휴대폰 자판을 내려 결과가 보이게 한다
  });
  more.addEventListener("click", () => whileBusy(more, () => load(false)));
  wide.addEventListener("change", () => location.hash.startsWith("#/explore") && show());

  return { show, leave: closeSheet };
}
