// 내 계획 수첩 (AgentLint) — 초심플 시작 화면 · 2단 보드 · 브랜드 탐색기 · 통합 AI 비서 드로어.
import { $, copyText, el, loadHealth, toast } from "/app.js?v=v5";
import { MergeError, cliCommand, cursorDeepLink, fullConfig, mergeConfig } from "/config.js?v=v5";
import {
  PLAIN_AXIS,
  PLAIN_NEXT,
  PLAIN_PLAN_STATUS,
  PLAIN_STATUS,
  PLAIN_TASK_STATUS,
  PURPOSES,
  REGIONS,
  buildQuickTaskForBrand,
  buildSingleTaskCopyPrompt,
  inferDomain,
  mapLinksForBrand,
  plainCheckSentence,
  plainVerificationBadge,
  relativeTimeKo,
} from "/plain.js?v=v5";

const ORIGIN = location.origin;
const WS_STORAGE_KEY = "agentlint:workspace:v2";
const TONE_STORAGE_KEY = "agentlint:tone:v2";
const EXAMPLE_SENTENCE =
  "주말에 아내랑 명동 나가서 정관장에서 선물 사고 스타벅스 가서 커피 마신 뒤 올리브영 들러 핸드크림 살 예정";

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
function readSavedTone() {
  try {
    return localStorage.getItem(TONE_STORAGE_KEY) === "easy" ? "easy" : "concise";
  } catch {
    return "concise";
  }
}
function saveTone(tone) {
  try {
    localStorage.setItem(TONE_STORAGE_KEY, tone);
  } catch {}
}

// URL(/w/<code>) + 해시 라우팅(#/start, #/board, #/plan/<id>, #/explore + 선택적 #k=<key>)
function parseLocation() {
  const m = location.pathname.match(/^\/w\/([a-z]{8,20})\/?$/);
  const rawHash = location.hash.replace(/^#/, "");
  let route = "";
  let planId = "";
  let key = "";

  if (rawHash.startsWith("k=")) {
    key = new URLSearchParams(rawHash).get("k") || "";
  } else if (rawHash) {
    const [pathPart, qPart] = rawHash.split("?");
    if (qPart) key = new URLSearchParams(qPart).get("k") || "";
    const segs = pathPart.replace(/^\/+/, "").split("/").filter(Boolean);
    if (segs[0] === "board") route = "board";
    else if (segs[0] === "explore") route = "explore";
    else if (segs[0] === "start") route = "start";
    else if (segs[0] === "plan" && segs[1]) {
      route = "board";
      planId = segs[1];
    }
  }
  return { urlCode: m ? m[1] : "", key, route, planId };
}

const appState = {
  code: "",
  key: "",
  route: "start", // start | board | explore
  snapshot: null,
  lastSnapshotJson: "",
  selectedPlanId: "",
  selectedPurpose: "",
  tone: readSavedTone(),
  drawerTab: "open", // open | done | connect
  connSubTab: "everyday", // everyday | device
  // 브랜드 탐색 상태
  exploreLoaded: false,
  categories: [],
  exploreQuery: "",
  exploreCategory: "",
  exploreTrend: "",
  exploreOffset: 0,
  exploreItems: [],
  exploreUnlisted: [],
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

// ---- 라우팅 ---------------------------------------------------------------
function navigate(route, { planId = "", replace = false } = {}) {
  let target = `#/${route}`;
  if (route === "board" && planId) target = `#/plan/${planId}`;
  if (replace) history.replaceState(null, "", target);
  else if (location.hash !== target) location.hash = target;
  applyRoute(route, planId);
}

function applyRoute(route, planId = "") {
  const routeChanged = appState.route !== route || (planId && appState.selectedPlanId !== planId);
  appState.route = route;
  if (planId) appState.selectedPlanId = planId;

  $("#view-start").hidden = route !== "start";
  $("#view-board").hidden = route !== "board";
  $("#view-explore").hidden = route !== "explore";

  for (const btn of document.querySelectorAll(".nav-tab")) {
    btn.setAttribute("aria-selected", String(btn.dataset.route === route));
  }
  if (route === "board") {
    renderBoardRail();
    renderPlanViewer();
  }
  if (route === "explore") initExplore();
  if (routeChanged) window.scrollTo(0, 0);
}

// ---- 워크스페이스 초기화 & 동기화 -----------------------------------------
async function ensureWorkspace({ forceNew = false } = {}) {
  const loc = parseLocation();
  const saved = readSavedWs();

  if (!forceNew && loc.urlCode) {
    appState.code = loc.urlCode;
    appState.key = loc.key || (saved?.code === loc.urlCode ? saved.key : "");
    if (appState.key) saveWs(appState.code, appState.key);
    try {
      const snap = await api(`/api/w/${encodeURIComponent(appState.code)}`);
      applySnapshot(snap);
      // URL에 #k=만 있던 경우 깔끔하게 보드로 전환
      const initialRoute = loc.route || "board";
      navigate(initialRoute, { planId: loc.planId || appState.selectedPlanId, replace: true });
      return;
    } catch {
      toast("주소에 적힌 수첩을 찾지 못해 새 수첩을 열었어요.");
    }
  }

  if (!forceNew && saved?.code) {
    appState.code = saved.code;
    appState.key = saved.key || "";
    try {
      const snap = await api(`/api/w/${encodeURIComponent(appState.code)}`);
      applySnapshot(snap);
      applyRoute(loc.route || "start", loc.planId);
      return;
    } catch {}
  }

  const created = await api("/api/workspaces", {
    method: "POST",
    body: { title: "내 계획 수첩", preferred_agent: "pickle", seed_demo: true },
  });
  appState.code = created.workspace.code;
  appState.key = created.agent_key;
  saveWs(appState.code, appState.key);
  applySnapshot(created);
  applyRoute(loc.route || "start", loc.planId);
}

async function refreshWorkspace({ silent = true } = {}) {
  if (!appState.code) return;
  try {
    const snap = await api(`/api/w/${encodeURIComponent(appState.code)}`);
    const sig = JSON.stringify(snap);
    if (silent && sig === appState.lastSnapshotJson) return;
    applySnapshot(snap, sig);
    if (!silent) toast("최신 상태로 새로고침했어요.");
  } catch (e) {
    if (!silent) toast(e.message);
  }
}

function applySnapshot(snap, sig = JSON.stringify(snap)) {
  appState.snapshot = snap;
  appState.lastSnapshotJson = sig;
  if (!appState.selectedPlanId || !snap.plans.some((p) => p.id === appState.selectedPlanId)) {
    appState.selectedPlanId = snap.plans[0]?.id || "";
  }
  renderHeaderAgentPill();
  renderStartContinue();
  renderBoardRail();
  if (appState.route === "board") renderPlanViewer();
  renderDrawerContent();
}

function renderStartContinue() {
  const plans = appState.snapshot?.plans ?? [];
  const box = $("#start-continue");
  const btn = $("#btn-go-board");
  if (!box || !btn) return;
  box.hidden = plans.length === 0;
  btn.textContent = `내 수첩 보기 (${plans.length}건) →`;
}

// ---- 상단 단일 AI 비서 버튼 -----------------------------------------------
function renderHeaderAgentPill() {
  const ws = appState.snapshot?.workspace;
  const counts = appState.snapshot?.counts;
  const pill = $("#open-agent-drawer");
  const label = $("#agent-pill-label");
  if (!ws || !label) return;
  const openN = counts?.pending_tasks ?? 0;
  pill.classList.toggle("has-tasks", openN > 0);
  if (ws.monitoring_active) {
    pill.classList.add("is-live");
    label.textContent = openN > 0 ? `AI 감시 중 · 부탁 ${openN}건` : "AI 감시 중";
  } else if (ws.last_agent_name && ws.last_agent_at) {
    pill.classList.add("is-live");
    label.textContent = openN > 0 ? `내 AI 비서 · 부탁 ${openN}건` : `${ws.last_agent_name} 연결됨`;
  } else if (openN > 0) {
    pill.classList.remove("is-live");
    label.textContent = `내 AI 비서 · 부탁 ${openN}건`;
  } else {
    pill.classList.remove("is-live");
    label.textContent = "내 AI 비서";
  }
}

// ---- 좌측 레일 (계획 vs 브랜드 메모 계층 분리 + 정확한 개수 표기) ---------
function formatBrandSummary(brands) {
  if (!brands?.length) return "확인 대상 없음";
  if (brands.length === 1) return brands[0].name;
  return `${brands[0].name} 외 ${brands.length - 1}곳`;
}

function renderPlanListItems(ul, items) {
  if (!items.length) {
    ul.replaceChildren(el("li", { class: "empty-state" }, "저장된 계획이 없어요."));
    return;
  }
  ul.replaceChildren(
    ...items.map((p) => {
      const st = PLAIN_PLAN_STATUS[p.status] || PLAIN_PLAN_STATUS.needs_review;
      const selected = p.id === appState.selectedPlanId;
      const btn = el(
        "button",
        {
          type: "button",
          class: `plan-item${selected ? " is-selected" : ""}`,
          onclick: () => navigate("board", { planId: p.id }),
        },
        el("span", { class: "plan-item-title" }, p.title),
        el(
          "span",
          { class: "plan-item-meta" },
          el("span", { class: `status-inline ${st.tone}` }, st.label),
          el("span", {}, formatBrandSummary(p.result?.brands))
        )
      );
      return el("li", {}, btn);
    })
  );
}

function renderBoardRail() {
  const all = appState.snapshot?.plans ?? [];
  const plans = all.filter((p) => p.kind !== "memo");
  const memos = all.filter((p) => p.kind === "memo");
  renderPlanListItems($("#plan-list"), plans);
  const memoSec = $("#memo-section");
  memoSec.hidden = memos.length === 0;
  if (memos.length) renderPlanListItems($("#memo-list"), memos);
}

// ---- 중앙 집중 보드 (요약 바 + 기본 접힘 아코디언 + 구조화 보고 비교) -----
function reportPageUrl() {
  return `${ORIGIN}/w/${appState.code}/report${appState.key ? `?key=${encodeURIComponent(appState.key)}` : ""}`;
}

function renderPlanViewer() {
  const box = $("#plan-viewer");
  const openIds = new Set(
    [...box.querySelectorAll("details[open]")].map((d) => d.id || d.dataset.foldKey).filter(Boolean)
  );
  const plan = (appState.snapshot?.plans ?? []).find((p) => p.id === appState.selectedPlanId);
  if (!plan) {
    box.replaceChildren(
      el(
        "div",
        { class: "empty-state" },
        el("p", {}, "아직 열어 본 계획이 없어요."),
        el("button", { type: "button", class: "btn primary", onclick: () => navigate("start") }, "새 계획 확인하기")
      )
    );
    return;
  }

  const r = plan.result || {};
  const brands = r.brands ?? [];
  const next = PLAIN_NEXT[r.next_action] || PLAIN_NEXT.ASK_USER;
  const planSt = PLAIN_PLAN_STATUS[plan.status] || PLAIN_PLAN_STATUS.needs_review;
  const canEdit = Boolean(appState.key);
  const shareUrl = r.report_url || `${ORIGIN}/lint/${plan.id}`; // 읽기 전용 — key 절대 없음!

  // 포탈 자체 요약 건수 + 시각적 인디케이터 바 (SVG로 CSP 준수)
  const passN = brands.filter((b) => b.status === "PASS").length;
  const warnN = brands.filter((b) => b.status === "WARN").length;
  const unvN = brands.filter((b) => b.status === "UNVERIFIED").length;
  const totalN = Math.max(1, brands.length);
  const svgBar = buildKpiSvg(passN, warnN, unvN, totalN);

  // 목적 인라인 변경 드롭다운 (혼합 문장에서 목적 재조정 가능)
  const purposeSelect = el(
    "select",
    {
      class: "inline-select",
      "aria-label": "목적 변경",
      disabled: !canEdit || plan.is_sample,
      onchange: async (e) => {
        try {
          await api(`/api/w/${appState.code}/plans`, {
            method: "POST",
            auth: true,
            body: {
              id: plan.id,
              title: plan.title,
              kind: plan.kind,
              text: plan.plan_text || undefined,
              items: plan.plan_text ? undefined : brands.map((b) => ({ brand: b.name })),
              purpose: e.target.value,
              region: plan.region,
              author_ai: plan.author_ai,
            },
          });
          toast("목적을 바꿔 다시 확인했어요.");
          await refreshWorkspace();
        } catch (err) {
          toast(err.message);
        }
      },
    },
    el("option", { value: "", selected: !plan.purpose }, "목적: 지정 안 함"),
    ...Object.entries(PURPOSES).map(([k, lbl]) => el("option", { value: k, selected: plan.purpose === k }, `목적: ${lbl}`))
  );

  const banner = el(
    "div",
    { class: `verdict-banner ${next.tone}` },
    el(
      "div",
      { class: "verdict-meta" },
      el("span", { class: "verdict-plan-name" }, `${plan.title} · 총 ${brands.length}곳`),
      el("span", { class: `status-tag ${planSt.tone}` }, planSt.label)
    ),
    el("h2", { class: "verdict-title" }, next.headline),
    el("p", { class: "verdict-sub" }, next.sub),
    el(
      "div",
      { class: "kpi-strip" },
      el(
        "div",
        { class: "kpi-counts" },
        el("span", { class: "kpi-c-pass" }, `안심 ${passN}곳`),
        el("span", { class: "kpi-c-warn" }, `한 번 더 확인 ${warnN}곳`),
        el("span", { class: "kpi-c-unv" }, `직접 확인 ${unvN}곳`)
      ),
      svgBar
    ),
    el(
      "div",
      { class: "verdict-controls" },
      el(
        "div",
        { class: "verdict-controls-left" },
        purposeSelect,
        plan.region ? el("span", { class: "meta-note" }, `동네 · ${REGIONS[plan.region] || plan.region}`) : null
      ),
      el(
        "div",
        { class: "verdict-controls-right" },
        canEdit && plan.status !== "approved"
          ? el(
              "button",
              {
                type: "button",
                class: "btn soft sm",
                onclick: async () => {
                  await api(`/api/w/${appState.code}/plans/${plan.id}`, { method: "PATCH", body: { status: "approved" }, auth: true });
                  toast("준비 완료로 표시했어요.");
                  await refreshWorkspace();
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
            onclick: (e) => copyText(shareUrl, "읽기 전용 링크가 복사됐어요 (카카오톡에 붙여넣기)", e.currentTarget),
          },
          "가족·지인에게 결과 보내기"
        ),
        el("a", { class: "inline-link", href: shareUrl, target: "_blank", rel: "noopener" }, "미리보기 ↗"),
        canEdit
          ? el(
              "button",
              {
                type: "button",
                class: "text-action danger-action",
                onclick: async () => {
                  await api(`/api/w/${appState.code}/plans/${plan.id}`, { method: "DELETE", auth: true });
                  toast("수첩에서 지웠어요.");
                  await refreshWorkspace();
                },
              },
              "삭제"
            )
          : null
      )
    )
  );

  // 미수록·누락 안내 박스
  const unmatched = brands.filter((b) => !b.matched);
  let missingBox = null;
  if (unmatched.length || r.notice) {
    const names = unmatched.map((b) => b.name).join(", ");
    missingBox = el(
      "div",
      { class: "missing-box" },
      names
        ? el("p", { class: "mt-0 mb-sm" }, el("strong", {}, "기록이 없어 직접 확인이 필요한 곳: "), `${names} · 아직 추천 데이터에 등록되지 않아 ‘직접 확인’으로 표시했어요.`)
        : null,
      r.notice ? el("p", { class: "mt-0" }, r.notice) : null
    );
  }

  // 아코디언 브랜드 카드 (기본 접힘: 1줄 요약 + 단건 부탁 복사 + 지도 링크!)
  const brandRows = el("ul", { class: "brand-rows" });
  if (!brands.length) {
    brandRows.append(
      el("li", { class: "brand-row" }, el("p", { class: "notice" }, "글에서 가게나 브랜드 이름을 찾지 못했어요. 이름 앞뒤를 따옴표로 묶어 다시 확인해 보세요."))
    );
  } else {
    for (const b of brands) {
      const bSt = PLAIN_STATUS[b.status] || PLAIN_STATUS.UNVERIFIED;
      const domain = inferDomain(b, plan.purpose);
      const checks = (r.checks ?? []).filter((c) => c.brand_key === b.key);
      const maps = mapLinksForBrand(b.name, { region: plan.region, domain });
      const sug = buildQuickTaskForBrand(b, checks, { purpose: plan.purpose, region: plan.region, tone: appState.tone });

      const checkUl = el(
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
              el("p", { class: "check-a" }, plainCheckSentence(c, { purpose: plan.purpose, region: plan.region, domain }))
            )
          );
        })
      );

      // 1-클릭 단건 부탁 복사 (다른 대기 항목 섞이지 않음!)
      const copySingleBtn = el(
        "button",
        {
          type: "button",
          class: b.status === "PASS" ? "btn ghost sm" : "btn primary sm",
          onclick: (e) => {
            const singlePrompt = buildSingleTaskCopyPrompt({
              brandName: b.name,
              title: sug.title,
              instruction: sug.instruction,
              reportUrl: appState.key ? reportPageUrl() : "",
              tone: appState.tone,
            });
            copyText(singlePrompt, "복사됨 · 피클·뮤즈 채팅창에 붙여넣기만 하세요", e.currentTarget);
          },
        },
        "피클·AI 단건 복사"
      );

      // 작업함 담기 버튼 (규칙 통일: 기본 'AI 비서에게 부탁', 안심 '재확인 부탁')
      const queueBtn = el(
        "button",
        {
          type: "button",
          class: "btn soft sm",
          onclick: async (e) => {
            if (!appState.key) return toast("보기 전용 수첩에서는 부탁을 추가할 수 없어요.");
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
              const curSug = buildQuickTaskForBrand(b, checks, { purpose: plan.purpose, region: plan.region, tone: appState.tone });
              await api(`/api/w/${appState.code}/tasks`, {
                method: "POST",
                auth: true,
                body: { plan_id: plan.id, brand_name: b.name, kind: curSug.kind, title: curSug.title, instruction: curSug.instruction },
              });
              toast(`‘${b.name}’ 부탁을 우측 상단 ‘내 AI 비서’에 담았어요.`);
              await refreshWorkspace();
            } catch (err) {
              toast(err.message);
            } finally {
              btn.disabled = false;
            }
          },
        },
        b.status === "PASS" ? "재확인 부탁" : "AI 비서에게 부탁"
      );

      const details = el(
        "details",
        { class: "brand-acc", id: `brand-card-${b.key}` },
        el(
          "summary",
          {},
          el(
            "div",
            { class: "brand-acc-left" },
            el(
              "div",
              { class: "brand-title-line" },
              el("span", { class: "brand-name" }, b.name),
              b.category_label ? el("span", { class: "brand-cat" }, b.category_label) : null,
              el("span", { class: `status-inline ${bSt.tone}` }, bSt.label)
            ),
            b.verdict_reason ? el("p", { class: "brand-reason" }, b.verdict_reason) : null
          ),
          el("span", { class: "brand-toggle-txt", "aria-hidden": "true" })
        ),
        el(
          "div",
          { class: "brand-acc-body" },
          checkUl,
          el(
            "div",
            { class: "row mt-sm" },
            b.genrank_link ? el("a", { class: "inline-link", href: b.genrank_link, target: "_blank", rel: "noopener" }, "GenRank 원문 보기 ↗") : null
          )
        )
      );

      brandRows.append(
        el(
          "li",
          { class: "brand-row" },
          details,
          el(
            "div",
            { class: "brand-quick-actions" },
            el("div", { class: "brand-primary-actions" }, copySingleBtn, queueBtn),
            el(
              "div",
              { class: "brand-link-actions" },
              ...maps.map((m) => el("a", { class: "inline-link", href: m.href, target: "_blank", rel: "noopener" }, `${m.label} ↗`))
            )
          )
        )
      );
    }
  }

  // 이 계획에 대해 AI 비서가 올려둔 구조화 보고 비교 카드
  const planReports = (appState.snapshot?.tasks ?? []).filter(
    (t) => t.status === "done" && (t.plan_id === plan.id || brands.some((b) => b.name === t.brand_name))
  );
  let reportsSection = null;
  if (planReports.length) {
    reportsSection = el(
      "section",
      { class: "reports-section" },
      el("h3", {}, `내 AI 비서가 확인해 온 결과 비교 (${planReports.length}건)`),
      el(
        "div",
        { class: "report-compare-grid" },
        ...planReports.map((t) => {
          const meta = t.report_meta || {};
          const vBadge = plainVerificationBadge(t.verification);
          return el(
            "article",
            { class: "report-card" },
            el(
              "div",
              { class: "row-between" },
              el("strong", {}, t.brand_name || t.title),
              el(
                "div",
                { class: "row" },
                vBadge ? el("span", { class: `status-inline ${vBadge.tone}` }, vBadge.label) : null,
                t.attempt > 1 ? el("span", { class: "status-tag info" }, "보완 완료") : null,
                el("span", { class: "small muted" }, `${t.assigned_agent || "AI 비서"} · ${relativeTimeKo(t.updated_at)}`)
              )
            ),
            meta.price_hours || meta.reservation_stock
              ? el(
                  "dl",
                  { class: "report-dl" },
                  meta.price_hours ? el("dt", {}, "가격·시간") : null,
                  meta.price_hours ? el("dd", {}, meta.price_hours) : null,
                  meta.reservation_stock ? el("dt", {}, "예약·재고") : null,
                  meta.reservation_stock ? el("dd", {}, meta.reservation_stock) : null
                )
              : null,
            el("p", { class: "small mt-sm mb-sm" }, t.agent_report),
            t.proof_url ? el("a", { class: "small", href: t.proof_url, target: "_blank", rel: "noopener" }, "출처 링크 열기 →") : null
          );
        })
      )
    );
  }

  // 원문 하이라이트 접이식
  let sourceFold = null;
  if (r.segments?.length) {
    const byKey = new Map(brands.map((b) => [b.key, b]));
    const pre = el("pre", { class: "source-box" });
    for (const seg of r.segments) {
      if (!seg.k) pre.append(seg.t);
      else {
        const b = byKey.get(seg.k);
        pre.append(
          el(
            "span",
            {
              class: `u-brand ${b?.status || "UNVERIFIED"}`,
              onclick: () => {
                const det = document.getElementById(`brand-card-${seg.k}`);
                if (det) {
                  det.open = true;
                  det.scrollIntoView({ behavior: "smooth", block: "center" });
                }
              },
            },
            seg.t
          )
        );
      }
    }
    sourceFold = el(
      "details",
      { class: "fold", "data-fold-key": "source" },
      el("summary", {}, "원래 계획 글 보기"),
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

  // 전체 체크리스트 복사 접이식
  let checklistFold = null;
  if (r.patch?.reask_prompt) {
    checklistFold = el(
      "details",
      { class: "fold", "data-fold-key": "checklist" },
      el("summary", {}, "체크리스트 문구 복사하기"),
      el(
        "div",
        { class: "fold-body" },
        el("div", { class: "prompt-box" }, r.patch.reask_prompt),
        el(
          "button",
          {
            type: "button",
            class: "btn soft sm",
            onclick: (e) => copyText(r.patch.reask_prompt, "체크리스트를 복사했어요.", e.currentTarget),
          },
          "체크리스트 복사하기"
        )
      )
    );
  }

  box.replaceChildren(
    banner,
    ...(missingBox ? [missingBox] : []),
    brandRows,
    ...(reportsSection ? [reportsSection] : []),
    ...(sourceFold ? [sourceFold] : []),
    ...(checklistFold ? [checklistFold] : [])
  );
  if (openIds.size) {
    for (const d of box.querySelectorAll("details")) {
      const k = d.id || d.dataset.foldKey;
      if (k && openIds.has(k)) d.open = true;
    }
  }
}

/** CSP-safe SVG 요약 막대 (style 속성 없이 viewBox 비율로 렌더) */
function buildKpiSvg(passN, warnN, unvN, totalN) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 300 10");
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "10");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  const bg = document.createElementNS(NS, "rect");
  bg.setAttribute("width", "300");
  bg.setAttribute("height", "8");
  bg.setAttribute("rx", "4");
  bg.setAttribute("fill", "#e5e9f0");
  svg.setAttribute("viewBox", "0 0 300 8");
  svg.setAttribute("height", "8");
  svg.append(bg);

  let x = 0;
  for (const [n, color] of [
    [passN, "#10b981"],
    [warnN, "#f59e0b"],
    [unvN, "#94a3b8"],
  ]) {
    if (!n) continue;
    const w = (n / totalN) * 300;
    const r = document.createElementNS(NS, "rect");
    r.setAttribute("x", String(x));
    r.setAttribute("y", "0");
    r.setAttribute("width", String(Math.max(2, w - 1.5)));
    r.setAttribute("height", "8");
    r.setAttribute("rx", "4");
    r.setAttribute("fill", color);
    svg.append(r);
    x += w;
  }
  return svg;
}

// ---- 화면 3: 다이어트된 가게·브랜드 찾기 (#/explore) ----------------------
async function initExplore() {
  if (appState.exploreLoaded) return;
  appState.exploreLoaded = true;
  try {
    const data = await api("/api/brands/categories");
    appState.categories = data.categories || [];
    const sel = $("#explore-cat");
    sel.replaceChildren(
      el("option", { value: "" }, "분야: 전체"),
      ...appState.categories.map((c) => el("option", { value: c.key }, c.label))
    );
    await loadBrands({ reset: true });
  } catch (e) {
    $("#explore-list").replaceChildren(el("li", { class: "empty-state" }, e.message));
  }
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
  appState.exploreUnlisted = data.unlisted_matches || [];
  appState.exploreHasMore = Boolean(data.has_more);
  appState.exploreOffset = appState.exploreItems.length;
  renderExploreList();
}

function renderExploreList() {
  const ul = $("#explore-list");
  $("#explore-more-wrap").hidden = !appState.exploreHasMore;

  if (!appState.exploreItems.length && appState.exploreUnlisted.length) {
    ul.replaceChildren(
      ...appState.exploreUnlisted.map((u) =>
        el(
          "li",
          { class: "sheet-body" },
          el(
            "div",
            { class: "row-between mb-sm" },
            el("div", {}, el("strong", {}, u.name), el("span", { class: "small muted" }, ` · ${u.category_label}`)),
            el("span", { class: "status-inline unv" }, "직접 확인")
          ),
          el("p", { class: "small muted mt-0 mb-sm" }, u.reason),
          el(
            "div",
            { class: "row" },
            el(
              "button",
              {
                type: "button",
                class: "btn primary sm",
                onclick: async () => {
                  if (!appState.key) return toast("보기 전용 수첩에서는 부탁을 추가할 수 없어요.");
                  await api(`/api/w/${appState.code}/tasks`, {
                    method: "POST",
                    auth: true,
                    body: {
                      brand_name: u.name,
                      kind: "check",
                      title: `${u.name} 최근 정보·후기 확인`,
                      instruction: `"${u.name}"(${u.category_label})의 최근 영업·가격·인기 제품과 실제 후기를 정리해 줘.`,
                    },
                  });
                  toast(`‘${u.name}’ 부탁을 ‘내 AI 비서’에 담았어요.`);
                  await refreshWorkspace();
                },
              },
              "AI 비서에게 부탁"
            ),
            ...mapLinksForBrand(u.name, { domain: u.domain }).map((m) =>
              el("a", { class: "inline-link", href: m.href, target: "_blank", rel: "noopener" }, `${m.label} ↗`)
            )
          )
        )
      )
    );
    return;
  }

  if (!appState.exploreItems.length) {
    ul.replaceChildren(el("li", { class: "empty-state" }, "찾으시는 이름과 맞는 브랜드가 없어요. 다른 키워드나 분야를 골라 보세요."));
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
          el("span", { class: `status-inline ${b.trend_tone}` }, b.trend_short)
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
    // 실시간 조회 결과로 목록 배지도 즉시 동기화 (목록 vs 상세 불일치 방지!)
    const hit = appState.exploreItems.find((x) => x.id === id);
    if (hit) {
      hit.trend_key = b.trend_key;
      hit.trend_short = b.trend_short;
      hit.trend_tone = b.trend_tone;
      hit.category_label = b.category_label;
      renderExploreList();
    }

    modePill.className = `status-inline ${b.data_mode === "live" ? "pass" : "unv"}`;
    modePill.textContent = b.data_mode === "live" ? "실시간 확인됨" : "사전 기준";

    const s = b.summary;
    const maps = mapLinksForBrand(b.name, { domain: b.domain });

    // 비파괴 '내 수첩에 담기' 선택 박스 (탭 유지!)
    const plans = (appState.snapshot?.plans ?? []).filter((p) => p.kind !== "memo" && !p.is_sample);
    const allPlans = (appState.snapshot?.plans ?? []).filter((p) => p.kind !== "memo");
    const targetPlans = plans.length ? plans : allPlans;

    const pickerBox = el("div", { class: "add-picker-box", hidden: true });
    const planSel = el(
      "select",
      { "aria-label": "담을 계획 고르기" },
      ...targetPlans.map((p) => el("option", { value: p.id }, p.title))
    );
    const addToPlanBtn = el(
      "button",
      {
        type: "button",
        class: "btn primary sm",
        onclick: async () => {
          if (!appState.key) return toast("보기 전용 수첩에서는 담을 수 없어요.");
          const pid = planSel.value;
          if (!pid) return;
          addToPlanBtn.disabled = true;
          try {
            const res = await api(`/api/w/${appState.code}/plans/${pid}/brands`, {
              method: "POST",
              auth: true,
              body: { brand_name: b.name },
            });
            await refreshWorkspace();
            toast(res.already_present ? `‘${b.name}’은(는) 이미 그 계획에 들어 있어요.` : `‘${b.name}’을(를) 선택한 계획에 담았어요.`);
            pickerBox.hidden = true;
          } catch (err) {
            toast(err.message);
          } finally {
            addToPlanBtn.disabled = false;
          }
        },
      },
      "이 계획에 추가"
    );
    const saveAsMemoBtn = el(
      "button",
      {
        type: "button",
        class: "btn soft sm",
        onclick: async () => {
          if (!appState.key) return toast("보기 전용 수첩에서는 담을 수 없어요.");
          saveAsMemoBtn.disabled = true;
          try {
            await api(`/api/w/${appState.code}/plans`, {
              method: "POST",
              auth: true,
              body: { title: `${b.name} 메모`, kind: "memo", items: [{ brand: b.name }] },
            });
            await refreshWorkspace();
            toast(`‘${b.name}’을(를) 브랜드 메모로 담아 두었어요.`);
            pickerBox.hidden = true;
          } catch (err) {
            toast(err.message);
          } finally {
            saveAsMemoBtn.disabled = false;
          }
        },
      },
      "새 브랜드 메모로 담기"
    );
    const goBoardBtn = el("button", { type: "button", class: "btn ghost sm", onclick: () => navigate("board") }, "수첩으로 이동");

    pickerBox.append(
      el("p", { class: "label mb-sm" }, "어디에 담아 둘까요? (현재 화면 유지)"),
      targetPlans.length ? el("div", { class: "row mb-sm" }, planSel, addToPlanBtn) : null,
      el("div", { class: "row" }, saveAsMemoBtn, goBoardBtn)
    );

    box.replaceChildren(
      el(
        "div",
        { class: "row-between mb-sm" },
        el("div", {}, el("h3", { class: "detail-brand-title" }, b.name), el("span", { class: "small muted" }, b.category_label)),
        el("span", { class: `status-inline ${s.trend_tone}` }, s.trend_short)
      ),
      el("div", { class: "detail-row" }, el("h4", {}, "여러 AI가 같이 추천하나요?"), el("p", {}, s.scope_text)),
      el("div", { class: "detail-row" }, el("h4", {}, "요즘도 꾸준히 추천되나요?"), el("p", {}, s.trend_label)),
      el(
        "div",
        { class: "detail-row" },
        el("h4", {}, "어떤 목적에 잘 어울리나요?"),
        el("p", {}, s.intent_labels.length ? s.intent_labels.join(" · ") : "특정 목적보다 일반적인 추천으로 다뤄지는 분야예요.")
      ),
      el("div", { class: "detail-row" }, el("h4", {}, b.domain === "product" ? "구매 전 안내" : "동네 매장 안내"), el("p", {}, s.local_text)),
      el(
        "div",
        { class: "row mt-sm" },
        ...maps.map((m) => el("a", { class: "inline-link", href: m.href, target: "_blank", rel: "noopener" }, `${m.label} ↗`)),
        el("a", { class: "inline-link", href: b.genrank_link, target: "_blank", rel: "noopener" }, "GenRank 원문 ↗")
      ),
      el(
        "div",
        { class: "detail-action-bar" },
        el(
          "div",
          { class: "row" },
          el(
            "button",
            {
              type: "button",
              class: "btn primary sm",
              onclick: async () => {
                if (!appState.key) return toast("보기 전용 수첩에서는 부탁을 추가할 수 없어요.");
                const sug = buildQuickTaskForBrand(
                  { name: b.name, domain: b.domain, category_label: b.category_label },
                  [],
                  { tone: appState.tone }
                );
                await api(`/api/w/${appState.code}/tasks`, {
                  method: "POST",
                  auth: true,
                  body: { brand_name: b.name, kind: sug.kind, title: sug.title, instruction: sug.instruction },
                });
                toast(`‘${b.name}’ 부탁을 ‘내 AI 비서’에 담았어요.`);
                await refreshWorkspace();
              },
            },
            "AI 비서에게 부탁"
          ),
          el(
            "button",
            {
              type: "button",
              class: "btn soft sm",
              onclick: () => {
                pickerBox.hidden = !pickerBox.hidden;
              },
            },
            "내 수첩에 담기 ▾"
          )
        )
      ),
      pickerBox
    );
  } catch (e) {
    modePill.textContent = "오류";
    box.replaceChildren(el("p", { class: "error" }, e.message));
  }
}

// ---- 통합 내 AI 비서 드로어 렌더링 ----------------------------------------
function buildBatchPrompt() {
  const rUrl = reportPageUrl();
  const openTasks = (appState.snapshot?.tasks ?? []).filter((t) => t.status === "pending" || t.status === "in_progress");
  const listText = openTasks.length
    ? openTasks.map((t, i) => `${i + 1}. ${t.title} — ${t.instruction}`).join("\n")
    : "내 계획 수첩에 올라온 계획을 확인하고 필요한 정보를 정리해 줘.";
  const styleLine =
    appState.tone === "easy"
      ? "어려운 용어 없이 누구나 편하게 읽을 수 있도록 쉬운 일상 우리말로 적어 올려 줘."
      : "가격·영업시간(또는 성분)·예약/재고 여부·출처 링크·확인 시각을 핵심만 간단히 적어 올려 줘.";

  return [
    "내 계획 수첩에 부탁해 둔 일을 확인해서 처리해 줘.",
    "",
    "[부탁 목록]",
    listText,
    "",
    "[결과 올리는 곳 (비공개 보고 전용)]",
    rUrl,
    "",
    styleLine,
    "확인할 수 없는 내용은 추측하지 말고 '확인 불가'라고 적어 줘.",
  ].join("\n");
}

function buildMonitorPrompt() {
  const keyQ = appState.key ? `&key=${encodeURIComponent(appState.key)}` : "";
  const inboxUrl = `${ORIGIN}/api/w/${appState.code}/inbox?claim=1${keyQ}`;
  const rUrl = reportPageUrl();
  return [
    "매 5분마다 내 계획 수첩을 확인하는 반복 작업을 실행해 줘.",
    `1) 먼저 아래 감시 주소를 확인해 새 부탁이나 자동 보완 요청이 있는지 봐 줘: ${inboxUrl}`,
    "2) 새 부탁이 없으면(has_work가 false면) 조용히 끝내고 다음 차례에 다시 확인해 줘.",
    `3) 부탁이 있으면 직접 조사해서 가격·영업시간·예약/재고·출처 링크를 정리한 뒤 결과 보고 화면(${rUrl}) 또는 API로 올려 줘.`,
    "4) 포탈 자동 검증에서 보완 요청이 돌아오면 한 번 더 교차 확인해서 다시 올려 줘.",
  ].join("\n");
}

function renderDrawerContent() {
  if (!appState.code) return;
  const ws = appState.snapshot?.workspace;
  const tasks = appState.snapshot?.tasks ?? [];
  const open = tasks.filter((t) => t.status === "pending" || t.status === "in_progress" || t.status === "needs_revision");
  const done = tasks.filter((t) => t.status === "done");

  $("#dtab-open").textContent = `부탁한 일 (${open.length})`;
  $("#dtab-done").textContent = `완료된 결과 (${done.length})`;

  const autoRev = $("#toggle-auto-revise");
  if (autoRev) autoRev.checked = ws?.auto_revise !== false;

  // 톤 선택 버튼 동기화
  for (const b of document.querySelectorAll("#tone-picker [data-tone]")) {
    b.classList.toggle("is-active", b.dataset.tone === appState.tone);
  }

  // 대기 작업 목록
  const openUl = $("#task-open-list");
  if (!open.length) {
    openUl.replaceChildren(el("li", { class: "empty-state" }, "부탁한 일이 없어요. 위 입력칸에 적거나 계획 화면에서 ‘AI 비서에게 부탁’을 눌러 보세요."));
  } else {
    openUl.replaceChildren(...open.map((t) => renderTaskCard(t)));
  }

  // 완료 결과 목록
  const doneUl = $("#task-done-list");
  if (!done.length) {
    doneUl.replaceChildren(el("li", { class: "empty-state" }, "AI 비서가 확인 결과를 올리거나 직접 기록하면 여기에 정리돼요."));
  } else {
    doneUl.replaceChildren(...done.map((t) => renderTaskCard(t)));
  }

  // 최근 활동 기록
  const events = appState.snapshot?.events ?? [];
  const evSec = $("#events-section");
  evSec.hidden = events.length === 0;
  if (events.length) {
    $("#event-list").replaceChildren(
      ...events.slice(0, 8).map((ev) =>
        el(
          "li",
          { class: "event-item" },
          el("strong", {}, ev.agent_name),
          ` · ${ev.summary} `,
          el("span", { class: "muted" }, relativeTimeKo(ev.created_at))
        )
      )
    );
  }

  // 실시간 감시·연결 상태 배지
  const connBar = $("#drawer-conn-status");
  const connTitle = $("#conn-status-title");
  const connSub = $("#conn-status-sub");
  const connected = Boolean(ws?.monitoring_active || ws?.last_agent_at || ws?.last_tools_list_at || ws?.last_read_at);
  connBar.classList.toggle("is-live", connected);
  if (ws?.monitoring_active) {
    connTitle.textContent = `AI 비서 감시 중 · ${relativeTimeKo(ws.last_poll_at)} 확인${ws.last_poll_agent ? ` (${ws.last_poll_agent})` : ""}`;
    connSub.textContent = "새 부탁이나 자동 보완 요청이 올라오면 주기 감시로 자동 처리돼요.";
  } else if (connected) {
    const lastAt = ws.last_agent_at || ws.last_read_at || ws.last_tools_list_at;
    connTitle.textContent = `최근 연결됨 · ${relativeTimeKo(lastAt)}${ws.last_agent_name ? ` (${ws.last_agent_name})` : ""}`;
    const details = [
      ws.last_poll_at ? `최근 감시 ${relativeTimeKo(ws.last_poll_at)}` : null,
      ws.last_read_at ? `최근 읽기 ${relativeTimeKo(ws.last_read_at)}` : null,
      ws.last_agent_at ? `최근 쓰기 ${relativeTimeKo(ws.last_agent_at)}` : null,
      ws.last_tools_list_at ? "도구 목록 확인됨" : null,
    ].filter(Boolean);
    connSub.textContent = details.join(" · ") || "정상적으로 연결되어 있어요.";
  } else {
    connTitle.textContent = "대기 중 · 아직 AI 비서 연결 기록 없음";
    connSub.textContent = "부탁 문구를 보내거나 ‘자동 감시 · 알림’을 설정하면 연결 상태가 바로 표시돼요.";
  }

  // 웹훅 목록 렌더링
  renderWebhookList();

  // URL들 갱신
  const keyQ = appState.key ? `?key=${encodeURIComponent(appState.key)}` : "";
  const rUrl = `${ORIGIN}/w/${appState.code}/report${keyQ}`;
  const briefUrl = `${ORIGIN}/w/${appState.code}/brief.md${keyQ}`;
  const inboxUrl = `${ORIGIN}/api/w/${appState.code}/inbox?claim=1${appState.key ? `&key=${encodeURIComponent(appState.key)}` : ""}`;
  const mcpUrl = appState.key ? `${ORIGIN}/mcp?w=${appState.code}&key=${encodeURIComponent(appState.key)}` : `${ORIGIN}/mcp`;
  const personalWsUrl = `${ORIGIN}/w/${appState.code}${appState.key ? `#k=${encodeURIComponent(appState.key)}` : ""}`;

  $("#link-open-report").href = rUrl;
  $("#drawer-everyday-prompt").textContent = buildBatchPrompt();
  $("#drawer-monitor-prompt").textContent = buildMonitorPrompt();
  $("#drawer-inbox-url").textContent = inboxUrl;
  $("#drawer-report-url").textContent = rUrl;
  $("#drawer-report-open").href = rUrl;
  $("#drawer-mcp-url").textContent = mcpUrl;
  $("#drawer-brief-url").textContent = briefUrl;
  $("#drawer-cursor-link").href = cursorDeepLink(mcpUrl);
  $("#drawer-cli-cmd").textContent = cliCommand(mcpUrl);
  $("#drawer-claude-json").textContent = fullConfig("claude", mcpUrl);
  $("#drawer-ws-url").textContent = personalWsUrl;
}

const WH_KIND_LABEL = { generic: "AI 비서 서버", discord: "디스코드", slack: "슬랙" };

function renderWebhookList() {
  const ul = $("#webhook-list");
  if (!ul) return;
  const hooks = appState.snapshot?.webhooks ?? [];
  if (!hooks.length) {
    ul.replaceChildren(el("li", { class: "small muted mt-sm" }, "아직 등록된 알림 주소가 없어요."));
    return;
  }
  ul.replaceChildren(
    ...hooks.map((h) => {
      const okStatus = h.last_status >= 200 && h.last_status < 300;
      const statusPill = h.last_fired_at
        ? el("span", { class: `status-inline ${okStatus ? "pass" : "danger"}` }, okStatus ? `성공 (${h.last_status})` : `실패 (${h.last_error || h.last_status})`)
        : el("span", { class: "status-inline unv" }, "미발송");
      return el(
        "li",
        { class: "wh-item" },
        el(
          "div",
          { class: "row-between" },
          el("div", { class: "row" }, el("strong", {}, h.label), el("span", { class: "status-tag info" }, WH_KIND_LABEL[h.kind] || "웹훅")),
          statusPill
        ),
        el("div", { class: "wh-url" }, h.url),
        el(
          "div",
          { class: "row" },
          el(
            "button",
            {
              type: "button",
              class: "btn soft sm",
              onclick: async (e) => {
                const btn = e.currentTarget;
                btn.disabled = true;
                try {
                  const res = await api(`/api/w/${appState.code}/webhooks/${h.id}/test`, { method: "POST", auth: true });
                  await refreshWorkspace();
                  toast(res.delivery.ok ? `테스트 알림 전송 성공 (HTTP ${res.delivery.status})` : `전송 실패: ${res.delivery.error}`);
                } catch (err) {
                  toast(err.message);
                } finally {
                  btn.disabled = false;
                }
              },
            },
            "테스트 보내기"
          ),
          el(
            "button",
            {
              type: "button",
              class: "btn ghost sm",
              onclick: async () => {
                await api(`/api/w/${appState.code}/webhooks/${h.id}`, { method: "DELETE", auth: true });
                toast("알림 주소를 삭제했어요.");
                await refreshWorkspace();
              },
            },
            "삭제"
          )
        )
      );
    })
  );
}

function renderTaskCard(t) {
  const st = PLAIN_TASK_STATUS[t.status] || PLAIN_TASK_STATUS.pending;
  const isDone = t.status === "done";
  const meta = t.report_meta || {};

  const manualForm = el("form", { class: "manual-done-form", hidden: true });
  const priceIn = el("input", { type: "text", placeholder: "가격 · 영업시간 또는 성분 (선택)" });
  const resvIn = el("input", { type: "text", placeholder: "예약 · 재고 여부 (선택)" });
  const manualTa = el("textarea", { placeholder: "핵심 확인 내용을 짧게 적어 주세요.", required: true });
  const manualSave = el("button", { type: "submit", class: "btn primary sm" }, "완료로 저장");
  manualForm.append(priceIn, resvIn, manualTa, manualSave);
  manualForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!manualTa.value.trim()) return;
    manualSave.disabled = true;
    try {
      await api(`/api/w/${appState.code}/tasks/${t.id}/report`, {
        method: "POST",
        auth: true,
        body: {
          agent_name: "직접 기록",
          status: "done",
          price_hours: priceIn.value.trim(),
          reservation_stock: resvIn.value.trim(),
          agent_report: manualTa.value.trim(),
        },
      });
      toast("확인 결과를 저장했어요.");
      await refreshWorkspace();
    } catch (err) {
      toast(err.message);
      manualSave.disabled = false;
    }
  });

  const vBadge = plainVerificationBadge(t.verification);
  const statusText = t.status === "in_progress" && t.claimed_by ? `${t.claimed_by} 확인 중` : st.label;

  return el(
    "li",
    { class: `task-item${isDone ? " is-done" : ""}` },
    el(
      "div",
      { class: "row-between" },
      el(
        "div",
        { class: "row" },
        el("span", { class: `status-inline ${st.tone}` }, statusText),
        vBadge && isDone ? el("span", { class: `status-inline ${vBadge.tone}` }, vBadge.label) : null,
        t.attempt > 1 && isDone ? el("span", { class: "status-tag info" }, "보완 완료") : null
      ),
      t.brand_name ? el("span", { class: "small muted" }, t.brand_name) : null
    ),
    el("p", { class: "task-title" }, t.title),
    el("p", { class: "task-desc" }, t.instruction),
    t.status === "needs_revision" && t.revision_note
      ? el("div", { class: "warn-note" }, el("strong", {}, "포탈 자동 검증 보완 요청: "), t.revision_note)
      : null,
    isDone
      ? el(
          "div",
          { class: "task-report" },
          el("div", { class: "small muted mb-sm" }, `${t.assigned_agent || "AI 비서"} · ${relativeTimeKo(t.updated_at)}`),
          meta.price_hours ? el("div", { class: "small" }, el("strong", {}, "가격·시간: "), meta.price_hours) : null,
          meta.reservation_stock ? el("div", { class: "small mb-sm" }, el("strong", {}, "예약·재고: "), meta.reservation_stock) : null,
          t.agent_report || "완료됨",
          t.proof_url ? el("div", { class: "mt-sm" }, el("a", { href: t.proof_url, target: "_blank", rel: "noopener", class: "small" }, "출처 링크 열기")) : null
        )
      : null,
    el(
      "div",
      { class: "row mt-sm" },
      !isDone
        ? el(
            "button",
            {
              type: "button",
              class: "btn soft sm",
              onclick: (e) => {
                const prompt = buildSingleTaskCopyPrompt({
                  brandName: t.brand_name,
                  title: t.title,
                  instruction: t.instruction,
                  reportUrl: appState.key ? reportPageUrl() : "",
                  tone: appState.tone,
                });
                copyText(prompt, "복사됨 · 피클·뮤즈 채팅창에 붙여넣기만 하세요", e.currentTarget);
              },
            },
            "단건 문구 복사"
          )
        : null,
      !isDone && appState.key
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
      appState.key
        ? el(
            "button",
            {
              type: "button",
              class: "btn ghost sm",
              onclick: async () => {
                await api(`/api/w/${appState.code}/tasks/${t.id}`, { method: "DELETE", auth: true });
                await refreshWorkspace();
              },
            },
            "지우기"
          )
        : null
    ),
    manualForm
  );
}

// ---- 예시 열기 (이미 있으면 중복 생성 없이 바로 열기 + 연타 방지!) ------
const SAMPLE_WORDS = {
  "sample-seongsu-date": ["성수", "데이트"],
  "sample-parents-supplement": ["부모님", "영양제"],
  "sample-gangnam-dinner": ["강남", "회식"],
};
let sampleInFlight = false;

async function openSample(sampleKey) {
  if (sampleInFlight) return;
  const words = SAMPLE_WORDS[sampleKey] || [];
  const localHit = (appState.snapshot?.plans ?? []).find(
    (p) => p.sample_key === sampleKey || (p.is_sample && words.length > 0 && words.every((w) => p.title.includes(w)))
  );
  if (localHit) {
    appState.selectedPlanId = localHit.id;
    navigate("board", { planId: localHit.id });
    toast("이미 저장된 예시를 열었어요.");
    return;
  }
  if (!appState.key) return toast("보기 전용 수첩에서는 예시를 열 수 없어요.");
  sampleInFlight = true;
  try {
    const res = await api(`/api/w/${appState.code}/plans`, {
      method: "POST",
      auth: true,
      body: { sample: sampleKey },
    });
    appState.selectedPlanId = res.plan.id;
    await refreshWorkspace();
    navigate("board", { planId: res.plan.id });
    toast(res.existed ? "이미 저장된 예시를 열었어요." : "예시 계획을 열었어요.");
  } catch (err) {
    toast(err.message);
  } finally {
    sampleInFlight = false;
  }
}

// ---- 이벤트 바인딩 --------------------------------------------------------
function bindEvents() {
  // 스크롤 시 헤더 음영 분리
  const topbar = $("#topbar");
  if (topbar) {
    const onScroll = () => topbar.classList.toggle("is-scrolled", window.scrollY > 8);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  window.addEventListener("hashchange", () => {
    const loc = parseLocation();
    if (loc.route) applyRoute(loc.route, loc.planId);
  });

  // 상단 탭 클릭 시 항상 하위 상태 초기화 후 해당 메인 뷰로 복귀
  for (const btn of document.querySelectorAll(".nav-tab")) {
    btn.addEventListener("click", () => navigate(btn.dataset.route));
  }
  $("#brand-home-link").addEventListener("click", (e) => {
    e.preventDefault();
    navigate("start");
  });
  $("#btn-go-board").addEventListener("click", () => navigate("board"));
  $("#btn-rail-new").addEventListener("click", () => navigate("start"));

  // 시작 화면: 예시 문장 바로 채우기
  $("#btn-fill-example").addEventListener("click", () => {
    $("#start-text").value = EXAMPLE_SENTENCE;
    $("#start-error").textContent = "";
    $("#start-text").focus();
    toast("예시 문장을 채웠어요. 아래 ‘계획 확인하기’를 눌러 보세요.");
  });

  // 목적 칩 선택
  for (const btn of document.querySelectorAll("#purpose-picker [data-purpose]")) {
    btn.addEventListener("click", () => {
      appState.selectedPurpose = btn.dataset.purpose;
      for (const b of document.querySelectorAll("#purpose-picker [data-purpose]")) {
        b.classList.toggle("is-active", b === btn);
      }
    });
  }

  // 시작 화면 계획 제출
  $("#start-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("#start-error");
    const submitBtn = $("#start-submit");
    errEl.textContent = "";
    const text = $("#start-text").value.trim();
    if (!text) {
      errEl.textContent = "확인할 계획 글을 넣어 주세요. 위 ‘예시 문장 바로 채우기’를 눌러 볼 수도 있어요.";
      return;
    }
    if (!appState.key) {
      errEl.textContent = "이 수첩은 보기 전용이에요. ‘내 AI 비서 → 비서 연결 → 폰에서도 열기’에서 새 수첩을 만들어 주세요.";
      return;
    }
    submitBtn.disabled = true;
    submitBtn.textContent = "확인하는 중…";
    try {
      const data = await api(`/api/w/${appState.code}/plans`, {
        method: "POST",
        auth: true,
        body: {
          title: $("#start-title").value.trim(),
          text,
          purpose: appState.selectedPurpose,
          region: $("#start-region").value,
          author_ai: $("#start-ai").value,
        },
      });
      $("#start-form").reset();
      appState.selectedPurpose = "";
      for (const b of document.querySelectorAll("#purpose-picker [data-purpose]")) {
        b.classList.toggle("is-active", b.dataset.purpose === "");
      }
      appState.selectedPlanId = data.plan.id;
      await refreshWorkspace();
      navigate("board", { planId: data.plan.id });
      toast("확인을 마치고 내 계획 수첩에 저장했어요.");
    } catch (err) {
      errEl.textContent = err.message;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "계획 확인하기";
    }
  });

  // 예시 버튼들 (시작 화면 + 보드 좌측 레일 공통, 중복 생성 방지!)
  for (const btn of document.querySelectorAll("[data-open-sample]")) {
    btn.addEventListener("click", () => openSample(btn.dataset.openSample));
  }

  // 통합 드로어 열기/닫기 & 탭 전환
  const drawer = $("#agent-drawer");
  const openDrawer = (tab = null) => {
    if (tab) setDrawerTab(tab);
    renderDrawerContent();
    if (typeof drawer.showModal === "function") drawer.showModal();
    else drawer.setAttribute("open", "");
  };
  const setDrawerTab = (tab) => {
    appState.drawerTab = tab;
    for (const t of document.querySelectorAll("#drawer-main-tabs [data-drawer-tab]")) {
      const on = t.dataset.drawerTab === tab;
      t.classList.toggle("is-active", on);
      t.setAttribute("aria-selected", String(on));
    }
    for (const p of document.querySelectorAll("[data-drawer-panel]")) {
      p.hidden = p.dataset.drawerPanel !== tab;
    }
  };

  $("#open-agent-drawer").addEventListener("click", () => openDrawer());
  $("#close-agent-drawer").addEventListener("click", () => drawer.close());
  drawer.addEventListener("click", (e) => {
    if (e.target === drawer) drawer.close();
  });
  $("#btn-drawer-refresh").addEventListener("click", () => refreshWorkspace({ silent: false }));

  for (const t of document.querySelectorAll("#drawer-main-tabs [data-drawer-tab]")) {
    t.addEventListener("click", () => setDrawerTab(t.dataset.drawerTab));
  }
  for (const t of document.querySelectorAll("#connect-subtabs [data-conn-tab]")) {
    t.addEventListener("click", () => {
      appState.connSubTab = t.dataset.connTab;
      for (const b of document.querySelectorAll("#connect-subtabs [data-conn-tab]")) {
        const on = b === t;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-selected", String(on));
      }
      for (const p of document.querySelectorAll("[data-conn-panel]")) {
        p.hidden = p.dataset.connPanel !== appState.connSubTab;
      }
    });
  }

  // 프롬프트 톤 선택 (핵심 요약 / 쉬운 설명)
  for (const b of document.querySelectorAll("#tone-picker [data-tone]")) {
    b.addEventListener("click", () => {
      appState.tone = b.dataset.tone;
      saveTone(appState.tone);
      renderDrawerContent();
      toast(appState.tone === "easy" ? "쉬운 설명 스타일로 바꿨어요." : "핵심 요약 스타일로 바꿨어요.");
    });
  }

  // 드로어 내 커스텀 부탁 추가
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
      toast("부탁한 일에 추가했어요.");
      await refreshWorkspace();
    } catch (err) {
      toast(err.message);
    }
  });

  // 자동 1회 보완 요청 토글
  $("#toggle-auto-revise").addEventListener("change", async (e) => {
    if (!appState.key) {
      e.target.checked = !e.target.checked;
      return toast("보기 전용 수첩에서는 설정을 바꿀 수 없어요.");
    }
    try {
      await api(`/api/w/${appState.code}`, { method: "PATCH", auth: true, body: { auto_revise: e.target.checked } });
      await refreshWorkspace();
      toast(e.target.checked ? "자동 1회 보완 요청을 켰어요." : "자동 보완 요청을 껐어요. 첫 답변에 검증 표시만 바로 붙여 드려요.");
    } catch (err) {
      e.target.checked = !e.target.checked;
      toast(err.message);
    }
  });

  // 주기 감시 문구 & 감시 주소 복사 + 웹훅 등록 폼
  $("#btn-copy-monitor-prompt").addEventListener("click", (e) =>
    copyText(buildMonitorPrompt(), "주기 감시 문구를 복사했어요. AI 비서 예약 작업에 붙여넣어 보세요.", e.currentTarget)
  );
  $("#btn-copy-inbox-url").addEventListener("click", (e) =>
    copyText($("#drawer-inbox-url").textContent, "비공개 감시 주소를 복사했어요.", e.currentTarget)
  );
  $("#webhook-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("#wh-error");
    const submitBtn = $("#wh-submit");
    errEl.textContent = "";
    if (!appState.key) {
      errEl.textContent = "보기 전용 수첩에서는 알림 주소를 등록할 수 없어요.";
      return;
    }
    submitBtn.disabled = true;
    try {
      const res = await api(`/api/w/${appState.code}/webhooks`, {
        method: "POST",
        auth: true,
        body: { label: $("#wh-label").value.trim() || "내 알림", url: $("#wh-url").value.trim() },
      });
      $("#webhook-form").reset();
      await refreshWorkspace();
      toast(`‘${res.webhook.label}’ 알림 주소를 등록했어요. 테스트 보내기를 눌러 확인해 보세요.`);
    } catch (err) {
      errEl.textContent = err.message;
    } finally {
      submitBtn.disabled = false;
    }
  });

  // 드로어 복사 버튼들 (명칭·동작 통일!)
  const copyBatch = (e) => copyText(buildBatchPrompt(), "복사됨 · 피클·뮤즈 채팅창에 붙여넣기만 하세요", e.currentTarget);
  $("#btn-copy-all-tasks").addEventListener("click", copyBatch);
  $("#btn-drawer-copy-everyday").addEventListener("click", copyBatch);
  $("#btn-copy-report-url").addEventListener("click", (e) => copyText($("#drawer-report-url").textContent, "비공개 AI 보고 주소를 복사했어요.", e.currentTarget));
  $("#btn-copy-mcp-url").addEventListener("click", (e) => copyText($("#drawer-mcp-url").textContent, "개인 자동 연동 주소를 복사했어요.", e.currentTarget));
  $("#btn-copy-brief-url").addEventListener("click", (e) => copyText($("#drawer-brief-url").textContent, "문서 주소를 복사했어요.", e.currentTarget));
  $("#btn-copy-cli-cmd").addEventListener("click", (e) => copyText($("#drawer-cli-cmd").textContent, "명령을 복사했어요.", e.currentTarget));
  $("#btn-copy-claude-json").addEventListener("click", (e) => copyText($("#drawer-claude-json").textContent, "설정을 복사했어요.", e.currentTarget));
  $("#btn-drawer-copy-ws").addEventListener("click", (e) => copyText($("#drawer-ws-url").textContent, "비공개 전용 링크를 복사했어요. 본인만 보관하세요.", e.currentTarget));

  // 기존 주소 폐기 및 새 키 발급 (rotate)
  $("#btn-rotate-key").addEventListener("click", async (e) => {
    if (!appState.key) return toast("보기 전용 수첩에서는 키를 바꿀 수 없어요.");
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const res = await api(`/api/w/${appState.code}/rotate-key`, { method: "POST", auth: true });
      appState.key = res.agent_key;
      saveWs(appState.code, appState.key);
      renderDrawerContent();
      toast("예전 주소를 폐기하고 새 키를 발급했어요.");
    } catch (err) {
      toast(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  // 새 수첩 만들기
  $("#btn-new-workspace").addEventListener("click", async () => {
    await ensureWorkspace({ forceNew: true });
    drawer.close();
    toast("새 수첩을 열었어요 (기존 수첩 기록은 그대로 남아 있어요).");
  });

  // Claude JSON 안전 병합기 (개발자용 고급 설정 내부)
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
      ok.textContent = res.fixes.length ? `안전하게 합쳤어요 (${res.fixes.join(", ")}).` : "기존 설정을 지키면서 합쳤어요.";
    } catch (e) {
      err.textContent = e instanceof MergeError ? e.message : "설정을 합치지 못했어요.";
    }
  });
  $("#btn-drawer-merge-copy").addEventListener("click", (e) => copyText($("#drawer-merge-out").textContent, "합친 설정을 복사했어요.", e.currentTarget));

  // 브랜드 탐색기 검색 & 2개 드롭다운 필터
  let searchTimer;
  $("#explore-q").addEventListener("input", (e) => {
    appState.exploreQuery = e.target.value.trim();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadBrands({ reset: true }), 180);
  });
  $("#explore-cat").addEventListener("change", (e) => {
    appState.exploreCategory = e.target.value;
    loadBrands({ reset: true });
  });
  $("#explore-trend").addEventListener("change", (e) => {
    appState.exploreTrend = e.target.value;
    loadBrands({ reset: true });
  });
  $("#btn-explore-more").addEventListener("click", () => loadBrands({ reset: false }));

  // 실시간 폴링 (탭이 보일 때만 8초마다 AI 비서 보고 확인)
  setInterval(() => {
    if (document.visibilityState === "visible" && appState.code) {
      refreshWorkspace({ silent: true });
    }
  }, 8000);
}

bindEvents();
loadHealth();
ensureWorkspace();
