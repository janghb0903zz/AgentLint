// AgentLint BYOA 계획 수첩 대시보드 & 가게·브랜드 탐색기.
import { $, copyText, el, loadHealth, toast } from "/app.js?v=byoa";
import { MergeError, cliCommand, cursorDeepLink, fullConfig, mergeConfig } from "/config.js?v=byoa";
import {
  PLAIN_AXIS,
  PLAIN_NEXT,
  PLAIN_PLAN_STATUS,
  PLAIN_STATUS,
  PLAIN_TASK_STATUS,
  PURPOSES,
  REGIONS,
  buildQuickTaskForBrand,
  plainCheckSentence,
  relativeTimeKo,
} from "/plain.js?v=byoa";

const ORIGIN = location.origin;
const WS_STORAGE_KEY = "agentlint:workspace:v2";

// ---- 로컬 저장소 (수첩 코드 + 본인 열쇠) -----------------------------------
function readSavedWs() {
  try {
    const raw = localStorage.getItem(WS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function saveWs(code, key) {
  try {
    localStorage.setItem(WS_STORAGE_KEY, JSON.stringify({ code, key }));
  } catch {}
}

// URL 경로(/w/<code>) 및 해시(#k=<key>)에서 수첩 정보 읽기
function parseUrlWs() {
  const m = location.pathname.match(/^\/w\/([a-z]{8,20})\/?$/);
  const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
  const key = hash.get("k") || "";
  return { code: m ? m[1] : "", key };
}

// ---- 앱 상태 --------------------------------------------------------------
const appState = {
  code: "",
  key: "",
  view: "board", // board | explore
  snapshot: null,
  selectedPlanId: "",
  composing: false,
  selectedPurpose: "",
  drawerTab: "pickle",
  // 브랜드 탐색 상태
  exploreLoaded: false,
  categories: [],
  exploreQuery: "",
  exploreCategory: "",
  exploreTrend: "",
  exploreOffset: 0,
  exploreItems: [],
  exploreHasMore: false,
  selectedBrandId: "",
};

async function api(path, { method = "GET", body, auth = false } = {}) {
  const headers = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (auth && appState.key) headers["x-agent-key"] = appState.key;
  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || "요청을 처리하지 못했어요.");
  return data;
}

// ---- 헬스 & 데이터 모드 표시 ----------------------------------------------
async function initHealth() {
  const h = await loadHealth();
  const bar = $("[data-databar]");
  const txt = $("#databar-text");
  if (!h || !txt) return;
  if (h.data_mode === "live") {
    bar?.classList.add("live");
    txt.textContent = "GenRank 실시간 추천 데이터와 연결되어 있어요.";
  } else {
    txt.textContent = "GenRank 실데이터 사전으로 바로 확인하고 있어요.";
  }
}

// ---- 워크스페이스 초기화 & 동기화 -----------------------------------------
async function ensureWorkspace({ forceNew = false } = {}) {
  const fromUrl = parseUrlWs();
  const saved = readSavedWs();

  if (!forceNew && fromUrl.code) {
    appState.code = fromUrl.code;
    appState.key = fromUrl.key || (saved?.code === fromUrl.code ? saved.key : "");
    if (appState.key) saveWs(appState.code, appState.key);
    try {
      const snap = await api(`/api/w/${encodeURIComponent(appState.code)}`);
      applySnapshot(snap);
      return;
    } catch {
      toast("주소에 적힌 수첩을 찾지 못해 새 수첩을 만들었어요.");
    }
  }

  if (!forceNew && saved?.code) {
    appState.code = saved.code;
    appState.key = saved.key || "";
    try {
      const snap = await api(`/api/w/${encodeURIComponent(appState.code)}`);
      applySnapshot(snap);
      return;
    } catch {
      // 만료·삭제된 수첩이면 새로 생성
    }
  }

  const created = await api("/api/workspaces", {
    method: "POST",
    body: { title: "내 계획 수첩", preferred_agent: "pickle", seed_demo: true },
  });
  appState.code = created.workspace.code;
  appState.key = created.agent_key;
  saveWs(appState.code, appState.key);
  applySnapshot(created);
}

async function refreshWorkspace({ silent = true } = {}) {
  if (!appState.code) return;
  try {
    const snap = await api(`/api/w/${encodeURIComponent(appState.code)}`);
    applySnapshot(snap);
    if (!silent) toast("최신 상태로 새로고침했어요.");
  } catch (e) {
    if (!silent) toast(e.message);
  }
}

function applySnapshot(snap) {
  appState.snapshot = snap;
  if (!appState.selectedPlanId || !snap.plans.some((p) => p.id === appState.selectedPlanId)) {
    appState.selectedPlanId = snap.plans[0]?.id || "";
  }
  renderHeaderAgentPill();
  renderPlanList();
  if (!appState.composing) renderPlanViewer();
  renderTaskPanel();
  renderDrawerUrls();
}

// ---- 상단 에이전트 상태 알약 ----------------------------------------------
function renderHeaderAgentPill() {
  const ws = appState.snapshot?.workspace;
  const counts = appState.snapshot?.counts;
  const pill = $("#open-agent-drawer");
  const label = $("#agent-pill-label");
  if (!ws || !label) return;
  $("#ws-title").textContent = ws.title || "내 계획 수첩";
  if (ws.last_agent_name) {
    pill.classList.add("is-live");
    label.textContent = `${ws.last_agent_name} 연결됨 · ${relativeTimeKo(ws.last_agent_at)}`;
  } else if (counts?.pending_tasks > 0) {
    pill.classList.remove("is-live");
    label.textContent = `내 AI 비서 연결 · 부탁 ${counts.pending_tasks}건`;
  } else {
    pill.classList.remove("is-live");
    label.textContent = "내 AI 비서 연결";
  }
}

// ---- 좌측: 계획 목록 ------------------------------------------------------
function renderPlanList() {
  const list = $("#plan-list");
  const plans = appState.snapshot?.plans ?? [];
  $("#plans-count-pill").textContent = `${plans.length}건`;

  if (!plans.length) {
    list.replaceChildren(el("li", { class: "empty-state" }, "아직 저장된 계획이 없어요. 위 버튼이나 아래 예시를 눌러 시작해 보세요."));
    return;
  }

  list.replaceChildren(
    ...plans.map((p) => {
      const st = PLAIN_PLAN_STATUS[p.status] || PLAIN_PLAN_STATUS.needs_review;
      const selected = !appState.composing && p.id === appState.selectedPlanId;
      const brandNames = (p.result?.brands ?? []).slice(0, 3).map((b) => b.name).join(" · ");
      const btn = el(
        "button",
        {
          type: "button",
          class: `plan-item${selected ? " is-selected" : ""}`,
          onclick: () => {
            appState.composing = false;
            appState.selectedPlanId = p.id;
            toggleComposer(false);
            renderPlanList();
            renderPlanViewer();
          },
        },
        el("span", { class: "plan-item-title" }, p.title),
        el(
          "span",
          { class: "plan-item-meta" },
          el("span", { class: `pill ${st.tone}` }, st.label),
          el("span", {}, brandNames || "브랜드 확인 중")
        )
      );
      return el("li", {}, btn);
    })
  );
}

// ---- 중앙: 계획 상세 보기 -------------------------------------------------
function renderPlanViewer() {
  const box = $("#plan-viewer");
  const plan = (appState.snapshot?.plans ?? []).find((p) => p.id === appState.selectedPlanId);
  if (!plan) {
    box.replaceChildren(
      el(
        "div",
        { class: "empty-state" },
        el("p", {}, "아직 열어 본 계획이 없어요."),
        el("button", { type: "button", class: "btn", onclick: () => toggleComposer(true) }, "새 계획 확인하기")
      )
    );
    return;
  }

  const r = plan.result || {};
  const next = PLAIN_NEXT[r.next_action] || PLAIN_NEXT.ASK_USER;
  const planSt = PLAIN_PLAN_STATUS[plan.status] || PLAIN_PLAN_STATUS.needs_review;
  const canEdit = Boolean(appState.key);

  const metaChips = [
    el("span", { class: `pill ${planSt.tone}` }, planSt.label),
    plan.purpose ? el("span", { class: "pill" }, `목적: ${PURPOSES[plan.purpose] || plan.purpose}`) : null,
    plan.region ? el("span", { class: "pill" }, `동네: ${REGIONS[plan.region] || plan.region}`) : null,
    plan.revision > 1 ? el("span", { class: "pill info" }, `수정 ${plan.revision}번째`) : null,
    r.data_week ? el("span", { class: "pill" }, `기준 주: ${r.data_week}`) : null,
  ].filter(Boolean);

  const banner = el(
    "div",
    { class: `verdict-banner ${next.tone}` },
    el(
      "div",
      { class: "row-between" },
      el("span", { class: "small muted" }, plan.title),
      el(
        "div",
        { class: "row" },
        canEdit && plan.status !== "approved"
          ? el(
              "button",
              {
                type: "button",
                class: "btn soft sm",
                onclick: async () => {
                  try {
                    await api(`/api/w/${appState.code}/plans/${plan.id}`, { method: "PATCH", body: { status: "approved" }, auth: true });
                    toast("준비 완료로 표시했어요.");
                    await refreshWorkspace();
                  } catch (e) {
                    toast(e.message);
                  }
                },
              },
              "준비 완료"
            )
          : null,
        el(
          "button",
          {
            type: "button",
            class: "btn ghost sm",
            onclick: (e) => copyText(r.report_url || `${ORIGIN}/lint/${plan.id}`, "공유 주소를 복사했어요.", e.currentTarget),
          },
          "공유 주소"
        ),
        canEdit
          ? el(
              "button",
              {
                type: "button",
                class: "btn danger sm",
                onclick: async () => {
                  try {
                    await api(`/api/w/${appState.code}/plans/${plan.id}`, { method: "DELETE", auth: true });
                    toast("계획을 수첩에서 지웠어요.");
                    await refreshWorkspace();
                  } catch (e) {
                    toast(e.message);
                  }
                },
              },
              "삭제"
            )
          : null
      )
    ),
    el("h2", { class: "verdict-title" }, next.headline),
    el("p", { class: "verdict-sub" }, next.sub),
    el("div", { class: "verdict-meta" }, ...metaChips)
  );

  // 브랜드별 쉬운 카드
  const brandRows = el("ul", { class: "brand-rows" });
  const brands = r.brands ?? [];
  if (!brands.length) {
    brandRows.append(
      el(
        "li",
        { class: "brand-row" },
        el("p", { class: "notice" }, r.notice || "글에서 가게나 브랜드 이름을 찾지 못했어요. 이름 앞뒤를 따옴표로 묶어 다시 넣어 보세요.")
      )
    );
  } else {
    for (const b of brands) {
      const bSt = PLAIN_STATUS[b.status] || PLAIN_STATUS.UNVERIFIED;
      const checks = (r.checks ?? []).filter((c) => c.brand_key === b.key);
      const checkUl = el(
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
              el("p", { class: "check-a" }, plainCheckSentence(c, { purpose: plan.purpose, region: plan.region }))
            )
          );
        })
      );

      const sug = buildQuickTaskForBrand(b, checks, { purpose: plan.purpose, region: plan.region });
      const askBtn = el(
        "button",
        {
          type: "button",
          class: b.status === "PASS" ? "btn ghost sm" : "btn sm",
          onclick: async (e) => {
            if (!appState.key) {
              toast("이 수첩은 보기 전용이에요. 내 수첩 개인 주소로 열어 주세요.");
              return;
            }
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
              await api(`/api/w/${appState.code}/tasks`, {
                method: "POST",
                auth: true,
                body: {
                  plan_id: plan.id,
                  brand_name: b.name,
                  kind: sug.kind,
                  title: sug.title,
                  instruction: sug.instruction,
                },
              });
              toast(`‘${b.name}’ 확인을 오른쪽 AI 비서 작업함에 담았어요.`);
              await refreshWorkspace();
            } catch (err) {
              toast(err.message);
            } finally {
              btn.disabled = false;
            }
          },
        },
        b.status === "PASS" ? "그래도 영업·예약 확인 부탁하기" : "내 AI 비서에게 확인 부탁하기"
      );

      brandRows.append(
        el(
          "li",
          { class: "brand-row", id: `brand-card-${b.key}` },
          el(
            "div",
            { class: "brand-row-top" },
            el(
              "div",
              { class: "row" },
              el("span", { class: "brand-name" }, b.name),
              b.category_label ? el("span", { class: "brand-cat" }, `· ${b.category_label}`) : null
            ),
            el("span", { class: `pill ${bSt.tone}` }, bSt.label)
          ),
          checkUl,
          el(
            "div",
            { class: "brand-row-actions" },
            askBtn,
            b.genrank_link ? el("a", { class: "btn ghost sm", href: b.genrank_link, target: "_blank", rel: "noopener" }, "GenRank에서 보기") : null
          )
        )
      );
    }
  }

  // 원문 하이라이트 접이식
  let sourceFold = null;
  if (r.segments?.length) {
    const byKey = new Map(brands.map((b) => [b.key, b]));
    const pre = el("pre", { class: "source-box" });
    for (const seg of r.segments) {
      if (!seg.k) {
        pre.append(seg.t);
      } else {
        const b = byKey.get(seg.k);
        pre.append(
          el(
            "span",
            {
              class: `u-brand ${b?.status || "UNVERIFIED"}`,
              onclick: () => document.getElementById(`brand-card-${seg.k}`)?.scrollIntoView({ behavior: "smooth", block: "center" }),
            },
            seg.t
          )
        );
      }
    }
    sourceFold = el(
      "details",
      { class: "fold" },
      el("summary", {}, "원래 계획 글에서 표시된 부분 보기"),
      el(
        "div",
        { class: "fold-body" },
        pre,
        el(
          "div",
          { class: "legend" },
          el("span", {}, el("i", { class: "lp" }), "안심"),
          el("span", {}, el("i", { class: "lw" }), "한 번 더 확인"),
          el("span", {}, el("i", { class: "lu" }), "직접 확인")
        )
      )
    );
  }

  // 재질문 문구 복사 접이식
  let reaskFold = null;
  if (r.patch?.reask_prompt) {
    reaskFold = el(
      "details",
      { class: "fold" },
      el("summary", {}, "내 AI에게 바로 다시 물어볼 문구 복사"),
      el(
        "div",
        { class: "fold-body" },
        el("div", { class: "prompt-box" }, r.patch.reask_prompt),
        el(
          "button",
          {
            type: "button",
            class: "btn soft sm",
            onclick: (e) => copyText(r.patch.reask_prompt, "다시 물어볼 문구를 복사했어요.", e.currentTarget),
          },
          "이 문구 복사하기"
        )
      )
    );
  }

  box.replaceChildren(banner, brandRows, ...(sourceFold ? [sourceFold] : []), ...(reaskFold ? [reaskFold] : []));
}

// ---- 새 계획 입력기 토글 & 제출 -------------------------------------------
function toggleComposer(open) {
  appState.composing = open;
  $("#plan-viewer").hidden = open;
  $("#plan-composer").hidden = !open;
  renderPlanList();
  if (open) $("#compose-text").focus();
}

// ---- 우측: 내 AI 비서 작업함 ----------------------------------------------
function buildPickleMusePrompt() {
  const code = appState.code;
  const key = appState.key;
  const reportUrl = `${ORIGIN}/w/${code}/report${key ? `?key=${encodeURIComponent(key)}` : ""}`;
  const openTasks = (appState.snapshot?.tasks ?? []).filter((t) => t.status === "pending" || t.status === "in_progress");
  const listText = openTasks.length
    ? openTasks.map((t, i) => `${i + 1}. ${t.title} — ${t.instruction}`).join("\n")
    : "수첩에 올라온 계획을 확인하고 영업 여부·최근 후기를 조사해 줘.";

  return [
    "내 AgentLint 계획 수첩에 부탁해 둔 일을 확인해서 처리해 줘.",
    "",
    "[부탁 목록]",
    listText,
    "",
    "[결과 올리는 곳]",
    reportUrl,
    "",
    "위 페이지에 들어가서 확인한 내용을 50대 어른도 편하게 읽을 수 있도록 쉬운 말로 적어 올리고, 확인할 수 없는 내용은 '확인 불가'라고 적어 줘.",
  ].join("\n");
}

function buildMusePrompt() {
  const code = appState.code;
  const key = appState.key;
  const briefUrl = `${ORIGIN}/w/${code}/brief.md${key ? `?key=${encodeURIComponent(key)}` : ""}`;
  return [
    `내 AgentLint 수첩 작업 지시서(${briefUrl})를 읽고, 대기 중인 부탁을 조사·확인한 뒤 포탈에 쉬운 우리말로 결과를 올려 줘.`,
    "다른 브랜드를 임의로 끼워 넣지 말고, 확인 불가한 정보는 그대로 알려 줘.",
  ].join("\n");
}

function renderTaskPanel() {
  const tasks = appState.snapshot?.tasks ?? [];
  const open = tasks.filter((t) => t.status === "pending" || t.status === "in_progress");
  const done = tasks.filter((t) => t.status === "done");

  $("#open-tasks-pill").textContent = `${open.length}건`;
  $("#done-tasks-pill").textContent = `${done.length}건`;

  const reportHref = `${ORIGIN}/w/${appState.code}/report${appState.key ? `?key=${encodeURIComponent(appState.key)}` : ""}`;
  $("#link-agent-report").href = reportHref;

  const openUl = $("#task-open-list");
  if (!open.length) {
    openUl.replaceChildren(
      el("li", { class: "empty-state" }, "아직 부탁한 일이 없어요. 가운데 화면에서 궁금한 가게의 ‘내 AI 비서에게 확인 부탁하기’를 눌러 보세요.")
    );
  } else {
    openUl.replaceChildren(...open.map((t) => renderTaskCard(t)));
  }

  const doneUl = $("#task-done-list");
  if (!done.length) {
    doneUl.replaceChildren(
      el("li", { class: "empty-state" }, "내 AI 비서(피클·뮤즈 등)가 확인을 끝내고 결과를 올리면 여기에 바로 나타나요.")
    );
  } else {
    doneUl.replaceChildren(...done.slice(0, 8).map((t) => renderTaskCard(t)));
  }

  const events = appState.snapshot?.events ?? [];
  const evSec = $("#events-section");
  const evList = $("#event-list");
  if (events.length) {
    evSec.hidden = false;
    evList.replaceChildren(
      ...events.slice(0, 6).map((ev) =>
        el(
          "li",
          { class: "event-item" },
          el("strong", {}, ev.agent_name),
          ` · ${ev.summary} `,
          el("span", { class: "muted" }, relativeTimeKo(ev.created_at))
        )
      )
    );
  } else {
    evSec.hidden = true;
  }
}

function renderTaskCard(t) {
  const st = PLAIN_TASK_STATUS[t.status] || PLAIN_TASK_STATUS.pending;
  const isDone = t.status === "done";
  const manualForm = el("form", { class: "manual-done-form", hidden: true });
  const manualTa = el("textarea", { placeholder: "직접 확인했거나 AI가 답해 준 내용을 짧게 적어 두세요.", required: true });
  const manualSave = el("button", { type: "submit", class: "btn sm" }, "완료로 저장");
  manualForm.append(manualTa, manualSave);
  manualForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!manualTa.value.trim()) return;
    manualSave.disabled = true;
    try {
      await api(`/api/w/${appState.code}/tasks/${t.id}/report`, {
        method: "POST",
        auth: true,
        body: { agent_name: "직접 기록", status: "done", agent_report: manualTa.value.trim() },
      });
      toast("확인 결과를 저장했어요.");
      await refreshWorkspace();
    } catch (err) {
      toast(err.message);
      manualSave.disabled = false;
    }
  });

  return el(
    "li",
    { class: `task-item${isDone ? " is-done" : ""}` },
    el(
      "div",
      { class: "row-between" },
      el("span", { class: `pill ${st.tone}` }, st.label),
      t.brand_name ? el("span", { class: "pill" }, t.brand_name) : null
    ),
    el("p", { class: "task-title" }, t.title),
    el("p", { class: "task-desc" }, t.instruction),
    isDone && t.agent_report
      ? el(
          "div",
          { class: "task-report" },
          el("div", { class: "small muted mb-sm" }, `${t.assigned_agent || "AI 비서"} 보고 · ${relativeTimeKo(t.updated_at)}`),
          t.agent_report,
          t.proof_url ? el("div", { class: "mt-sm" }, el("a", { href: t.proof_url, target: "_blank", rel: "noopener", class: "small" }, "참고 링크 열기")) : null
        )
      : null,
    appState.key
      ? el(
          "div",
          { class: "row" },
          !isDone
            ? el(
                "button",
                {
                  type: "button",
                  class: "btn ghost sm",
                  onclick: () => {
                    manualForm.hidden = !manualForm.hidden;
                    if (!manualForm.hidden) manualTa.focus();
                  },
                },
                "직접 결과 적기"
              )
            : null,
          el(
            "button",
            {
              type: "button",
              class: "btn ghost sm",
              onclick: async () => {
                try {
                  await api(`/api/w/${appState.code}/tasks/${t.id}`, { method: "DELETE", auth: true });
                  await refreshWorkspace();
                } catch (err) {
                  toast(err.message);
                }
              },
            },
            "지우기"
          )
        )
      : null,
    manualForm
  );
}

// ---- 화면 B: 가게·브랜드 찾기 (Explorer) ----------------------------------
async function initExplore() {
  if (appState.exploreLoaded) return;
  appState.exploreLoaded = true;
  try {
    const data = await api("/api/brands/categories");
    appState.categories = data.categories || [];
    renderCategoryStrip();
    await loadBrands({ reset: true });
  } catch (e) {
    $("#explore-list").replaceChildren(el("li", { class: "empty-state" }, e.message));
  }
}

function renderCategoryStrip() {
  const strip = $("#category-strip");
  const mk = (key, label) =>
    el(
      "button",
      {
        type: "button",
        class: `chip-btn${appState.exploreCategory === key ? " is-active" : ""}`,
        onclick: () => {
          appState.exploreCategory = key;
          renderCategoryStrip();
          loadBrands({ reset: true });
        },
      },
      label
    );
  strip.replaceChildren(mk("", "전체 분야"), ...appState.categories.map((c) => mk(c.key, c.label)));
}

async function loadBrands({ reset = false } = {}) {
  if (reset) {
    appState.exploreOffset = 0;
    appState.exploreItems = [];
  }
  const sp = new URLSearchParams();
  if (appState.exploreQuery) sp.set("q", appState.exploreQuery);
  if (appState.exploreCategory) sp.set("category", appState.exploreCategory);
  if (appState.exploreTrend) sp.set("trend", appState.exploreTrend);
  sp.set("limit", "24");
  sp.set("offset", String(appState.exploreOffset));

  const data = await api(`/api/brands?${sp.toString()}`);
  appState.exploreItems = reset ? data.items : [...appState.exploreItems, ...data.items];
  appState.exploreHasMore = Boolean(data.has_more);
  appState.exploreOffset = appState.exploreItems.length;
  renderExploreList();
}

function renderExploreList() {
  const ul = $("#explore-list");
  $("#explore-more-wrap").hidden = !appState.exploreHasMore;
  if (!appState.exploreItems.length) {
    ul.replaceChildren(el("li", { class: "empty-state" }, "찾으시는 이름과 맞는 브랜드가 없어요. 다른 키워드나 분야를 눌러 보세요."));
    return;
  }
  ul.replaceChildren(
    ...appState.exploreItems.map((b) =>
      el(
        "li",
        {},
        el(
          "button",
          {
            type: "button",
            class: `brand-explore-item${appState.selectedBrandId === b.id ? " is-selected" : ""}`,
            onclick: () => inspectExploreBrand(b.id),
          },
          el("div", {}, el("strong", {}, b.name), el("div", { class: "small muted" }, b.category_label)),
          el("span", { class: `pill ${b.trend_tone}` }, b.trend_short)
        )
      )
    )
  );
}

async function inspectExploreBrand(id) {
  appState.selectedBrandId = id;
  renderExploreList();
  const box = $("#brand-detail");
  const modePill = $("#detail-mode-pill");
  modePill.textContent = "불러오는 중…";
  box.replaceChildren(el("div", { class: "skeleton" }), el("div", { class: "skeleton" }), el("div", { class: "skeleton" }));
  try {
    const b = await api(`/api/brands/${encodeURIComponent(id)}`);
    modePill.className = `pill ${b.data_mode === "live" ? "pass" : "unv"}`;
    modePill.textContent = b.data_mode === "live" ? "실시간 확인됨" : "사전 기준";

    const s = b.summary;
    box.replaceChildren(
      el(
        "div",
        { class: "row-between mb-sm" },
        el("div", {}, el("h3", { class: "detail-brand-title" }, b.name), el("span", { class: "small muted" }, b.category_label)),
        el("span", { class: `pill ${s.trend_tone}` }, s.trend_short)
      ),
      el("div", { class: "detail-row" }, el("h4", {}, "여러 AI가 같이 추천하나요?"), el("p", {}, s.scope_text)),
      el("div", { class: "detail-row" }, el("h4", {}, "요즘도 꾸준히 추천되나요?"), el("p", {}, s.trend_label)),
      el(
        "div",
        { class: "detail-row" },
        el("h4", {}, "어떤 목적에 잘 어울리나요?"),
        el("p", {}, s.intent_labels.length ? s.intent_labels.join(" · ") : "특정 목적보다 일반적인 추천으로 다뤄지는 분야예요.")
      ),
      el("div", { class: "detail-row" }, el("h4", {}, "동네 매장 안내"), el("p", {}, s.local_text)),
      el(
        "div",
        { class: "row mt-md" },
        el(
          "button",
          {
            type: "button",
            class: "btn",
            onclick: async () => {
              if (!appState.key) return toast("보기 전용 수첩에서는 부탁을 추가할 수 없어요.");
              await api(`/api/w/${appState.code}/tasks`, {
                method: "POST",
                auth: true,
                body: {
                  brand_name: b.name,
                  kind: "check",
                  title: `${b.name} 최근 후기·영업 확인`,
                  instruction: `"${b.name}"(${b.category_label})의 최근 실제 후기와 가격대, 방문·구매 전 주의할 점을 쉬운 말로 정리해 줘.`,
                },
              });
              toast(`‘${b.name}’ 확인을 내 AI 비서 작업함에 넣었어요.`);
              await refreshWorkspace();
            },
          },
          "내 AI 비서에게 알아봐 달라고 부탁하기"
        ),
        el(
          "button",
          {
            type: "button",
            class: "btn soft",
            onclick: async () => {
              if (!appState.key) return toast("보기 전용 수첩에서는 계획을 추가할 수 없어요.");
              const res = await api(`/api/w/${appState.code}/plans`, {
                method: "POST",
                auth: true,
                body: { title: `${b.name} 확인 메모`, items: [{ brand: b.name }] },
              });
              appState.selectedPlanId = res.plan.id;
              switchView("board");
              await refreshWorkspace();
              toast(`‘${b.name}’ 확인 카드를 내 계획 보드에 넣었어요.`);
            },
          },
          "내 계획 보드에 담기"
        ),
        el("a", { class: "btn ghost sm", href: b.genrank_link, target: "_blank", rel: "noopener" }, "GenRank에서 보기")
      ),
      el("p", { class: "small muted mt-md" }, `${b.source} · 기준 주 ${s.week}`)
    );
  } catch (e) {
    modePill.textContent = "오류";
    box.replaceChildren(el("p", { class: "error" }, e.message));
  }
}

// ---- AI 비서 연결 드로어 (<dialog>) ---------------------------------------
function renderDrawerUrls() {
  if (!appState.code) return;
  const keyQ = appState.key ? `?key=${encodeURIComponent(appState.key)}` : "";
  const reportUrl = `${ORIGIN}/w/${appState.code}/report${keyQ}`;
  const briefUrl = `${ORIGIN}/w/${appState.code}/brief.md${keyQ}`;
  const mcpUrl = appState.key
    ? `${ORIGIN}/mcp?w=${appState.code}&key=${encodeURIComponent(appState.key)}`
    : `${ORIGIN}/mcp`;
  const personalWsUrl = `${ORIGIN}/w/${appState.code}${appState.key ? `#k=${encodeURIComponent(appState.key)}` : ""}`;

  $("#drawer-pickle-prompt").textContent = buildPickleMusePrompt();
  $("#drawer-report-url").textContent = reportUrl;
  $("#drawer-report-open").href = reportUrl;

  $("#drawer-muse-prompt").textContent = buildMusePrompt();
  $("#drawer-mcp-url").textContent = mcpUrl;
  $("#drawer-brief-url").textContent = briefUrl;

  $("#drawer-cursor-link").href = cursorDeepLink(mcpUrl);
  $("#drawer-cli-cmd").textContent = cliCommand(mcpUrl);
  $("#drawer-claude-json").textContent = fullConfig("claude", mcpUrl);
  $("#drawer-ws-url").textContent = personalWsUrl;
}

function switchView(name) {
  appState.view = name;
  $("#view-board").hidden = name !== "board";
  $("#view-explore").hidden = name !== "explore";
  for (const btn of document.querySelectorAll(".nav-tab")) {
    btn.setAttribute("aria-selected", String(btn.dataset.view === name));
  }
  if (name === "explore") initExplore();
}

// ---- 이벤트 바인딩 --------------------------------------------------------
function bindEvents() {
  for (const btn of document.querySelectorAll(".nav-tab")) {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  }

  $("#btn-new-plan").addEventListener("click", () => toggleComposer(true));
  $("#btn-cancel-compose").addEventListener("click", () => toggleComposer(false));
  $("#compose-cancel-2").addEventListener("click", () => toggleComposer(false));

  // 목적 칩 선택
  for (const btn of document.querySelectorAll("#purpose-picker [data-purpose]")) {
    btn.addEventListener("click", () => {
      appState.selectedPurpose = btn.dataset.purpose;
      for (const b of document.querySelectorAll("#purpose-picker [data-purpose]")) {
        b.classList.toggle("is-active", b === btn);
      }
    });
  }

  // 새 계획 제출
  $("#compose-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("#compose-error");
    const submitBtn = $("#compose-submit");
    errEl.textContent = "";
    const text = $("#compose-text").value.trim();
    if (!text) {
      errEl.textContent = "AI가 써 준 계획 내용을 붙여넣어 주세요.";
      return;
    }
    if (!appState.key) {
      errEl.textContent = "이 수첩은 보기 전용이에요. 새 수첩을 만들어 사용해 주세요.";
      return;
    }
    submitBtn.disabled = true;
    submitBtn.textContent = "확인하는 중…";
    try {
      const data = await api(`/api/w/${appState.code}/plans`, {
        method: "POST",
        auth: true,
        body: {
          title: $("#compose-title").value.trim(),
          text,
          purpose: appState.selectedPurpose,
          region: $("#compose-region").value,
          author_ai: $("#compose-ai").value,
        },
      });
      $("#compose-form").reset();
      appState.selectedPurpose = "";
      appState.selectedPlanId = data.plan.id;
      toggleComposer(false);
      await refreshWorkspace();
      toast("계획을 확인해서 수첩에 저장했어요.");
    } catch (err) {
      errEl.textContent = err.message;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "확인하고 수첩에 저장하기";
    }
  });

  // 예시 계획 바로 담기
  for (const btn of document.querySelectorAll("[data-add-sample]")) {
    btn.addEventListener("click", async () => {
      if (!appState.key) return toast("보기 전용 수첩에서는 예시를 추가할 수 없어요.");
      btn.disabled = true;
      try {
        const res = await api(`/api/w/${appState.code}/plans`, {
          method: "POST",
          auth: true,
          body: { sample: btn.dataset.addSample },
        });
        appState.selectedPlanId = res.plan.id;
        toggleComposer(false);
        await refreshWorkspace();
        toast("예시 계획을 불러왔어요.");
      } catch (err) {
        toast(err.message);
      } finally {
        btn.disabled = false;
      }
    });
  }

  // 커스텀 부탁 추가
  $("#quick-task-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = $("#quick-task-input");
    const val = input.value.trim();
    if (!val) return;
    if (!appState.key) return toast("보기 전용 수첩에서는 부탁을 추가할 수 없어요.");
    try {
      await api(`/api/w/${appState.code}/tasks`, {
        method: "POST",
        auth: true,
        body: { plan_id: appState.selectedPlanId || null, kind: "custom", title: val.slice(0, 42), instruction: val },
      });
      input.value = "";
      toast("AI 비서 작업함에 부탁을 추가했어요.");
      await refreshWorkspace();
    } catch (err) {
      toast(err.message);
    }
  });

  $("#btn-refresh-ws").addEventListener("click", () => refreshWorkspace({ silent: false }));
  $("#btn-copy-pickle-prompt").addEventListener("click", (e) =>
    copyText(buildPickleMusePrompt(), "피클·뮤즈용 부탁 문구를 복사했어요. 채팅창에 바로 붙여넣으세요!", e.currentTarget)
  );
  $("#copy-ws-link").addEventListener("click", (e) => {
    const link = `${ORIGIN}/w/${appState.code}${appState.key ? `#k=${encodeURIComponent(appState.key)}` : ""}`;
    copyText(link, "내 수첩 주소를 복사했어요.", e.currentTarget);
  });

  // 드로어 열기/닫기
  const drawer = $("#agent-drawer");
  const openDrawer = () => {
    renderDrawerUrls();
    if (typeof drawer.showModal === "function") drawer.showModal();
    else drawer.setAttribute("open", "");
  };
  $("#open-agent-drawer").addEventListener("click", openDrawer);
  $("#btn-hero-connect").addEventListener("click", openDrawer);
  $("#close-agent-drawer").addEventListener("click", () => drawer.close());
  drawer.addEventListener("click", (e) => {
    if (e.target === drawer) drawer.close();
  });

  for (const tab of document.querySelectorAll("#drawer-tabs [data-agent-tab]")) {
    tab.addEventListener("click", () => {
      appState.drawerTab = tab.dataset.agentTab;
      for (const t of document.querySelectorAll("#drawer-tabs [data-agent-tab]")) {
        const on = t === tab;
        t.classList.toggle("is-active", on);
        t.setAttribute("aria-selected", String(on));
      }
      for (const p of document.querySelectorAll("[data-agent-panel]")) {
        p.hidden = p.dataset.agentPanel !== appState.drawerTab;
      }
    });
  }

  $("#btn-drawer-copy-pickle").addEventListener("click", (e) => copyText(buildPickleMusePrompt(), "피클용 문구를 복사했어요.", e.currentTarget));
  $("#btn-copy-report-url").addEventListener("click", (e) => copyText($("#drawer-report-url").textContent, "보고 화면 주소를 복사했어요.", e.currentTarget));
  $("#btn-drawer-copy-muse").addEventListener("click", (e) => copyText(buildMusePrompt(), "뮤즈용 문구를 복사했어요.", e.currentTarget));
  $("#btn-copy-mcp-url").addEventListener("click", (e) => copyText($("#drawer-mcp-url").textContent, "연동 주소를 복사했어요.", e.currentTarget));
  $("#btn-copy-brief-url").addEventListener("click", (e) => copyText($("#drawer-brief-url").textContent, "안내서 주소를 복사했어요.", e.currentTarget));
  $("#btn-copy-cli-cmd").addEventListener("click", (e) => copyText($("#drawer-cli-cmd").textContent, "명령을 복사했어요.", e.currentTarget));
  $("#btn-copy-claude-json").addEventListener("click", (e) => copyText($("#drawer-claude-json").textContent, "설정을 복사했어요.", e.currentTarget));
  $("#btn-drawer-copy-ws").addEventListener("click", (e) => copyText($("#drawer-ws-url").textContent, "내 수첩 개인 주소를 복사했어요.", e.currentTarget));
  $("#btn-new-workspace").addEventListener("click", async () => {
    await ensureWorkspace({ forceNew: true });
    drawer.close();
    toast("새로운 수첩을 만들었어요.");
  });

  // 기존 Claude JSON 안전 병합기
  $("#btn-drawer-merge").addEventListener("click", () => {
    const err = $("#drawer-merge-err");
    const ok = $("#drawer-merge-ok");
    const out = $("#drawer-merge-out");
    const copyBtn = $("#btn-drawer-merge-copy");
    err.textContent = "";
    ok.textContent = "";
    out.hidden = true;
    copyBtn.hidden = true;
    try {
      const res = mergeConfig($("#drawer-merge-in").value, "claude", $("#drawer-mcp-url").textContent);
      out.textContent = res.json;
      out.hidden = false;
      copyBtn.hidden = false;
      ok.textContent = res.fixes.length ? `안전하게 합쳤어요 (${res.fixes.join(", ")}).` : "기존 설정을 지키면서 안전하게 합쳤어요.";
    } catch (e) {
      err.textContent = e instanceof MergeError ? e.message : "설정을 합치지 못했어요.";
    }
  });
  $("#btn-drawer-merge-copy").addEventListener("click", (e) => copyText($("#drawer-merge-out").textContent, "합친 설정을 복사했어요.", e.currentTarget));

  // 브랜드 탐색기 검색 & 필터
  let searchTimer;
  $("#explore-q").addEventListener("input", (e) => {
    appState.exploreQuery = e.target.value.trim();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadBrands({ reset: true }), 180);
  });
  for (const btn of document.querySelectorAll("#trend-filter [data-trend]")) {
    btn.addEventListener("click", () => {
      appState.exploreTrend = btn.dataset.trend;
      for (const b of document.querySelectorAll("#trend-filter [data-trend]")) b.classList.toggle("is-active", b === btn);
      loadBrands({ reset: true });
    });
  }
  $("#btn-explore-more").addEventListener("click", () => loadBrands({ reset: false }));

  // 실시간 폴링 (탭이 보일 때만 8초마다 AI 비서 보고 확인)
  setInterval(() => {
    if (document.visibilityState === "visible" && appState.view === "board" && !appState.composing) {
      refreshWorkspace({ silent: true });
    }
  }, 8000);
}

bindEvents();
initHealth();
ensureWorkspace();
