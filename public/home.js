// 핀셋 (Pincet) — 모바일 앱 기준 3단계 흐름 (① AI 비서 연결 → ② 연결 테스트 → ③ 요청·진행현황·Top 3 필터링)
import { $, copyText, el, loadHealth, toast } from "/app.js?v=v8";
import { MergeError, cliCommand, cursorDeepLink, fullConfig, mergeConfig } from "/config.js?v=v8";
import {
  PLAIN_AXIS,
  PLAIN_STATUS,
  PURPOSES,
  REGIONS,
  buildQuickTaskForBrand,
  buildSingleTaskCopyPrompt,
  inferDomain,
  mapLinksForBrand,
  plainCheckSentence,
  relativeTimeKo,
} from "/plain.js?v=v8";

const ORIGIN = location.origin;
const WS_STORAGE_KEY = "agentlint:workspace:v2";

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

// 라우팅: #/connect-agent, #/test-agent, #/ask, #/plan/:id, #/explore (구 #/start, #/board 호환)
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
    if (segs[0] === "connect-agent" || segs[0] === "connect") route = "connect";
    else if (segs[0] === "test-agent" || segs[0] === "test") route = "test";
    else if (segs[0] === "ask" || segs[0] === "start" || segs[0] === "board") route = "ask";
    else if (segs[0] === "explore") route = "explore";
    else if (segs[0] === "plan" && segs[1]) {
      route = "plan";
      planId = segs[1];
    }
  }
  return { urlCode: m ? m[1] : "", key, route, planId };
}

const appState = {
  code: "",
  key: "",
  route: "connect", // connect | test | ask | plan | explore
  selectedAgent: "pickle", // pickle | muse | claude | webhook
  snapshot: null,
  lastSnapshotJson: "",
  selectedPlanId: "",
  selectedPurpose: "",
  // 브랜드 찾기 상태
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
  let target = "#/ask";
  if (route === "connect") target = "#/connect-agent";
  else if (route === "test") target = "#/test-agent";
  else if (route === "explore") target = "#/explore";
  else if (route === "plan" && planId) target = `#/plan/${planId}`;
  if (replace) history.replaceState(null, "", target);
  else if (location.hash !== target) location.hash = target;
  applyRoute(route, planId);
}

function applyRoute(route, planId = "") {
  const changed = appState.route !== route || (planId && appState.selectedPlanId !== planId);
  appState.route = route;
  if (planId) appState.selectedPlanId = planId;

  $("#view-connect").hidden = route !== "connect";
  $("#view-test").hidden = route !== "test";
  $("#view-ask").hidden = route !== "ask";
  $("#view-plan").hidden = route !== "plan";
  $("#view-explore").hidden = route !== "explore";

  const activeNav = route === "test" ? "connect" : route === "plan" ? "ask" : route;
  for (const btn of document.querySelectorAll(".nav-tab")) {
    btn.setAttribute("aria-selected", String(btn.dataset.route === activeNav));
  }

  if (route === "connect") renderConnectView();
  if (route === "test") renderTestView();
  if (route === "ask") renderAskView();
  if (route === "plan") renderPlanView();
  if (route === "explore") initExplore();
  if (changed) window.scrollTo(0, 0);
}

// ---- 워크스페이스 초기화 & 자동 동기화 ------------------------------------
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
      const startRoute = loc.route || (snap.workspace?.agent_verified ? "ask" : "connect");
      navigate(startRoute, { planId: loc.planId || appState.selectedPlanId, replace: true });
      return;
    } catch {
      toast("주소에 적힌 공간을 찾지 못해 새로 시작했어요.");
    }
  }

  if (!forceNew && saved?.code) {
    appState.code = saved.code;
    appState.key = saved.key || "";
    try {
      const snap = await api(`/api/w/${encodeURIComponent(appState.code)}`);
      applySnapshot(snap);
      // 처음 연 미연결 사용자는 무조건 1단계(비서 연결)로, 연결 완료 사용자는 바로 3단계(요청)로!
      const defaultRoute = snap.workspace?.agent_verified ? "ask" : "connect";
      applyRoute(loc.route || defaultRoute, loc.planId);
      return;
    } catch {}
  }

  const created = await api("/api/workspaces", {
    method: "POST",
    body: { title: "핀셋", preferred_agent: "pickle", seed_demo: true },
  });
  appState.code = created.workspace.code;
  appState.key = created.agent_key;
  saveWs(appState.code, appState.key);
  applySnapshot(created);
  applyRoute(loc.route || "connect", loc.planId);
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
  renderHeaderStatus();
  if (appState.route === "connect") renderConnectView();
  if (appState.route === "test") renderTestView();
  if (appState.route === "ask") renderAskView();
  if (appState.route === "plan") renderPlanView();
}

// ---- 상단 상태 버튼 -------------------------------------------------------
function renderHeaderStatus() {
  const ws = appState.snapshot?.workspace;
  const btn = $("#open-agent-status");
  const label = $("#agent-pill-label");
  if (!ws || !btn || !label) return;
  if (ws.monitoring_active) {
    btn.classList.add("is-live");
    label.textContent = "5분 감시 중";
  } else if (ws.agent_verified) {
    btn.classList.add("is-live");
    label.textContent = `${ws.last_agent_name || "비서"} 연결됨`;
  } else {
    btn.classList.remove("is-live");
    label.textContent = "비서 미연결";
  }
}

// ---- URL & 프롬프트 빌더 --------------------------------------------------
function urls() {
  const keyQ = appState.key ? `?key=${encodeURIComponent(appState.key)}` : "";
  const keyAmp = appState.key ? `&key=${encodeURIComponent(appState.key)}` : "";
  return {
    report: `${ORIGIN}/w/${appState.code}/report${keyQ}`,
    brief: `${ORIGIN}/w/${appState.code}/brief.md${keyQ}`,
    inbox: `${ORIGIN}/api/w/${appState.code}/inbox?claim=1${keyAmp}`,
    ping: `${ORIGIN}/api/w/${appState.code}/ping?agent=${encodeURIComponent(agentDisplayName())}${keyAmp}`,
    mcp: appState.key ? `${ORIGIN}/mcp?w=${appState.code}&key=${encodeURIComponent(appState.key)}` : `${ORIGIN}/mcp`,
    privateWs: `${ORIGIN}/w/${appState.code}${appState.key ? `#k=${encodeURIComponent(appState.key)}` : ""}`,
  };
}

function agentDisplayName() {
  return { pickle: "피클", muse: "뮤즈", claude: "클로드", webhook: "웹훅" }[appState.selectedAgent] || "내 AI 비서";
}

function buildSetupMonitorPrompt() {
  const u = urls();
  const who = agentDisplayName();
  return [
    `매 5분마다 내 핀셋(Pincet) 요청함을 확인하는 반복 작업을 실행해 줘.`,
    `1) 감시 주소 열기: ${u.inbox}&agent=${encodeURIComponent(who)}`,
    `2) 새 요청이 없으면(has_work: false) 조용히 끝내고 다음 차례에 다시 확인해 줘.`,
    `3) 새 요청이 있으면 후보 5~6곳과 깔끔한 짧은 제목(title), 가격·영업시간·예약/재고·출처 링크를 정리해서 보고 화면(${u.report}) 또는 API로 올려 줘.`,
    `4) 포탈 자동 검증에서 보완 요청이 돌아오면 한 번 더 교차 확인해서 다시 올려 줘.`,
  ].join("\n");
}

function buildPingTestPrompt() {
  const u = urls();
  return [
    `핀셋(Pincet) 연결 테스트야.`,
    `아래 주소를 지금 한 번만 열어 주면 연결 확인이 완료돼:`,
    u.ping,
  ].join("\n");
}

function buildDirectRequestPrompt(plan, task) {
  const u = urls();
  const body = task?.instruction || `요청: "${plan.request_prompt || plan.title}"\n후보 5~6곳과 깔끔한 제목, 가격·영업시간·예약/재고·출처를 정리해 줘.`;
  return [
    `[핀셋 요청] 아래 내용을 조사해서 결과를 올려 줘.`,
    "",
    body,
    "",
    `[결과 올리는 곳 (비공개)]`,
    u.report,
  ].join("\n");
}

// ---- STEP 1: 비서 연결 화면 -----------------------------------------------
function renderConnectView() {
  if (!appState.code) return;
  const u = urls();
  const ws = appState.snapshot?.workspace;

  for (const card of document.querySelectorAll("#agent-picker [data-agent-pick]")) {
    const on = card.dataset.agentPick === appState.selectedAgent;
    card.classList.toggle("is-selected", on);
    card.setAttribute("aria-checked", String(on));
  }

  const mode = appState.selectedAgent === "webhook" ? "webhook" : appState.selectedAgent === "claude" ? "dev" : "chat";
  for (const p of document.querySelectorAll("[data-setup-panel]")) {
    p.hidden = p.dataset.setupPanel !== mode;
  }

  $("#setup-chat-title").textContent = `${agentDisplayName()}에 아래 5분 감시 지시를 붙여넣어 주세요`;
  $("#connect-monitor-prompt").textContent = buildSetupMonitorPrompt();
  $("#ws-private-url").textContent = u.privateWs;
  $("#toggle-auto-revise").checked = ws?.auto_revise !== false;

  // 개발자용 고급 설정 내부 값 채우기
  $("#adv-mcp-url").textContent = u.mcp;
  $("#adv-brief-url").textContent = u.brief;
  $("#adv-inbox-url").textContent = u.inbox;
  $("#adv-report-open").href = u.report;
  $("#adv-cursor-link").href = cursorDeepLink(u.mcp);
  $("#adv-cli-cmd").textContent = cliCommand(u.mcp);
  $("#adv-claude-json").textContent = fullConfig("claude", u.mcp);

  renderWebhookList();
}

const WH_KIND_LABEL = { generic: "AI 서버", discord: "디스코드", slack: "슬랙" };

function renderWebhookList() {
  const ul = $("#webhook-list");
  if (!ul) return;
  const hooks = appState.snapshot?.webhooks ?? [];
  if (!hooks.length) {
    ul.replaceChildren();
    return;
  }
  ul.replaceChildren(
    ...hooks.map((h) => {
      const okStatus = h.last_status >= 200 && h.last_status < 300;
      const statusEl = h.last_fired_at
        ? el("span", { class: `status-inline ${okStatus ? "pass" : "danger"}` }, okStatus ? "연결됨" : `실패 (${h.last_status})`)
        : el("span", { class: "status-inline unv" }, "테스트 전");
      return el(
        "li",
        { class: "wh-item" },
        el(
          "div",
          { class: "row-between" },
          el("div", { class: "row" }, el("strong", {}, h.label), el("span", { class: "status-tag info" }, WH_KIND_LABEL[h.kind] || "웹훅")),
          statusEl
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
                  toast(res.delivery.ok ? "테스트 성공 · 연결이 확인됐어요!" : `전송 실패: ${res.delivery.error}`);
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
              class: "text-action danger-action",
              onclick: async () => {
                await api(`/api/w/${appState.code}/webhooks/${h.id}`, { method: "DELETE", auth: true });
                toast("알림 주소를 지웠어요.");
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

// ---- STEP 2: 연결 테스트 화면 ---------------------------------------------
function renderTestView() {
  if (!appState.code) return;
  const ws = appState.snapshot?.workspace;
  const hooks = appState.snapshot?.webhooks ?? [];
  const verified = Boolean(ws?.agent_verified);
  const card = $("#test-status-card");

  card.classList.toggle("is-verified", verified);
  $("#test-ping-prompt").textContent = buildPingTestPrompt();
  $("#test-ping-prompt").hidden = verified;
  $("#btn-copy-ping-prompt").hidden = verified;
  $("#btn-test-webhook").hidden = verified || hooks.length === 0;
  $("#btn-test-continue").hidden = !verified;

  if (verified) {
    const who = ws.last_poll_agent || ws.last_agent_name || "내 AI 비서";
    const when = relativeTimeKo(ws.agent_verified_at || ws.last_poll_at || ws.last_agent_at);
    $("#test-headline").textContent = "연결 확인 완료!";
    $("#test-sub").textContent = `${who}와 정상 연결됐어요 (${when}). 이제 원하는 선택을 요청해 보세요.`;
    $("#test-poll-hint").textContent = ws.monitoring_active ? "5분 주기 감시 신호가 활발해요." : "연결 신호가 확인됐어요.";
  } else {
    $("#test-headline").textContent = "연결 신호를 기다리고 있어요";
    $("#test-sub").textContent = "5분 감시를 켜 두셨다면 곧 자동으로 확인돼요. 바로 확인하려면 아래 문구를 비서에게 보내 보세요.";
    $("#test-poll-hint").textContent = "3초마다 연결 신호를 자동 확인하는 중…";
  }
}

// ---- STEP 3: 내 요청하기 & 요청 목록 (#/ask) ------------------------------
const STAGE_BADGE = {
  requested: { label: "요청 접수", tone: "warn" },
  agent_working: { label: "AI 조사 중", tone: "info" },
  verifying: { label: "검증·필터 중", tone: "info" },
  done: { label: "Top 3 완료", tone: "pass" },
};

function renderAskView() {
  const ul = $("#request-list");
  const all = (appState.snapshot?.plans ?? []).filter((p) => p.kind !== "memo");
  const userPlans = all.filter((p) => !p.is_sample);
  const shown = userPlans.length ? userPlans : all;

  if (!shown.length) {
    ul.replaceChildren(el("li", { class: "empty-state" }, "아직 보낸 요청이 없어요. 위 입력창에 첫 요청을 적어 보세요."));
    return;
  }

  ul.replaceChildren(
    ...shown.map((p) => {
      const stage = p.stage || (p.result?.brands?.length ? "done" : "requested");
      const badge = STAGE_BADGE[stage] || STAGE_BADGE.done;
      const topCount = p.decision?.top_picks?.length ?? 0;
      const exCount = p.decision?.excluded?.length ?? 0;
      const subText =
        stage === "done"
          ? topCount > 0
            ? `베스트 ${topCount}곳 추천${exCount > 0 ? ` · ${exCount}곳 제외` : ""}`
            : `후보 ${p.result?.brands?.length ?? 0}곳 확인 완료`
          : p.request_prompt || "내 AI 비서 응답을 기다리고 있어요";

      return el(
        "li",
        {},
        el(
          "button",
          {
            type: "button",
            class: "request-row",
            onclick: () => navigate("plan", { planId: p.id }),
          },
          el(
            "div",
            { class: "request-row-main" },
            el("span", { class: "request-row-title" }, p.title),
            el("span", { class: "request-row-sub" }, subText)
          ),
          el("span", { class: `status-inline ${badge.tone}` }, badge.label)
        )
      );
    })
  );
}

// ---- STEP 4: 요청 진행 현황 + 베스트 Top 3 결정 화면 (#/plan/:id) ---------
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

function buildStageStepper(stage) {
  const order = ["requested", "agent_working", "verifying", "done"];
  const curIdx = Math.max(0, order.indexOf(stage));
  const labels = ["요청 접수", "AI 조사", "검증·필터", "Top 3 완료"];
  return el(
    "ol",
    { class: "stage-stepper", "aria-label": "요청 진행 단계" },
    ...labels.map((lbl, idx) => {
      const done = idx < curIdx || stage === "done";
      const active = !done && idx === curIdx;
      return el(
        "li",
        { class: `stage-step${done ? " is-done" : active ? " is-active" : ""}` },
        el("span", { class: "stage-node", "aria-hidden": "true" }, done ? "✓" : String(idx + 1)),
        el("span", {}, lbl)
      );
    })
  );
}

function renderPlanView() {
  const box = $("#plan-viewer");
  const openKeys = new Set([...box.querySelectorAll("details[open]")].map((d) => d.dataset.foldKey).filter(Boolean));
  const plan = (appState.snapshot?.plans ?? []).find((p) => p.id === appState.selectedPlanId);

  if (!plan) {
    box.replaceChildren(
      el(
        "div",
        { class: "empty-state" },
        el("p", {}, "열어 볼 요청을 찾지 못했어요."),
        el("button", { type: "button", class: "btn primary", onclick: () => navigate("ask") }, "새 요청 만들기")
      )
    );
    return;
  }

  const stage = plan.stage || (plan.result?.brands?.length ? "done" : "requested");
  const linkedTask = (appState.snapshot?.tasks ?? []).find((t) => t.plan_id === plan.id && t.status !== "done");
  const canEdit = Boolean(appState.key);
  const shareUrl = plan.result?.report_url || `${ORIGIN}/lint/${plan.id}`;

  const topBar = el(
    "div",
    { class: "plan-topbar" },
    el("button", { type: "button", class: "text-action muted-action", onclick: () => navigate("ask") }, "← 요청 목록"),
    el(
      "div",
      { class: "row" },
      stage === "done"
        ? el(
            "button",
            {
              type: "button",
              class: "text-action",
              onclick: (e) => copyText(shareUrl, "읽기 전용 공유 링크를 복사했어요.", e.currentTarget),
            },
            "공유"
          )
        : null,
      canEdit
        ? el(
            "button",
            {
              type: "button",
              class: "text-action danger-action",
              onclick: async () => {
                await api(`/api/w/${appState.code}/plans/${plan.id}`, { method: "DELETE", auth: true });
                toast("요청을 지웠어요.");
                await refreshWorkspace();
                navigate("ask");
              },
            },
            "삭제"
          )
        : null
    )
  );

  const stepper = buildStageStepper(stage);

  // 진행 중 상태 (AI 비서 조사 대기 중!)
  if (stage !== "done") {
    const waitingTitle = stage === "agent_working" ? `${linkedTask?.claimed_by || "내 AI 비서"}가 조사하고 있어요` : "AI 비서가 요청을 가져가길 기다리고 있어요";
    const waitingSub =
      stage === "agent_working"
        ? "후보를 모아 올리면 핀셋이 자동으로 걸러 베스트 Top 3를 보여 드려요."
        : "5분 주기 감시나 웹훅이 켜져 있으면 곧 시작돼요. 지금 바로 보내려면 아래 버튼을 눌러 주세요.";

    const waitCard = el(
      "div",
      { class: "waiting-card" },
      el("div", { class: "beacon", "aria-hidden": "true" }),
      el("h2", {}, waitingTitle),
      el("p", { class: "small muted" }, waitingSub),
      plan.request_prompt ? el("div", { class: "waiting-quote" }, plan.request_prompt) : null,
      el(
        "div",
        { class: "stack-sm" },
        el(
          "button",
          {
            type: "button",
            class: "btn primary lg full",
            onclick: (e) =>
              copyText(buildDirectRequestPrompt(plan, linkedTask), "복사됨 · 피클·뮤즈 채팅창에 바로 붙여넣어 주세요", e.currentTarget),
          },
          "지금 바로 AI에 보내기 (복사)"
        ),
        el("a", { class: "text-action", href: urls().report, target: "_blank", rel: "noopener" }, "AI 보고 화면 직접 열기 ↗")
      )
    );

    box.replaceChildren(
      topBar,
      el("div", { class: "plan-head" }, el("h1", {}, plan.title)),
      stepper,
      waitCard
    );
    return;
  }

  // 완료 상태: 베스트 Top 3 + 별점 + 아주 짧은 한 줄 근거 + 제외된 후보 접힘!
  const r = plan.result || {};
  const decision = plan.decision || { total_candidates: 0, top_picks: [], extra_passed: [], excluded: [] };
  const topPicks = decision.top_picks || [];
  const excluded = decision.excluded || [];
  const checksAll = r.checks ?? [];

  const summaryLine =
    topPicks.length > 0
      ? `후보 ${decision.total_candidates}곳 중 ${excluded.length}곳 제외 · 베스트 ${topPicks.length === 3 ? "Top 3" : `${topPicks.length}곳`}`
      : `후보 ${decision.total_candidates}곳 모두 추가 확인이 필요해 제외됐어요`;

  const head = el(
    "div",
    { class: "plan-head" },
    el("h1", {}, plan.title),
    el("p", { class: "plan-summary-line" }, summaryLine)
  );

  // Top 3 카드
  const picksUl = el("ul", { class: "picks-list" });
  if (!topPicks.length) {
    picksUl.append(
      el(
        "li",
        { class: "pick-card" },
        el("p", { class: "mt-0 mb-0 muted" }, "검증 기준을 통과한 후보가 아직 없어요. 아래 ‘제외됨’을 열어 이유를 보거나 AI 비서에게 다른 후보를 다시 요청해 보세요.")
      )
    );
  } else {
    for (const pick of topPicks) {
      const checks = checksAll.filter((c) => c.brand_key === pick.key);
      const domain = inferDomain(pick, plan.purpose);
      const maps = mapLinksForBrand(pick.name, { region: plan.region, domain });
      const practical = [pick.agent_meta?.price_hours, pick.agent_meta?.reservation_stock].filter(Boolean).join(" · ");

      const detailFold = el(
        "details",
        { class: "pick-detail-fold", "data-fold-key": `pick-${pick.key}` },
        el("summary", {}, "상세 보기"),
        el(
          "div",
          { class: "pick-detail-body" },
          pick.agent_meta?.agent_report ? el("p", { class: "small mt-0 mb-sm" }, pick.agent_meta.agent_report) : null,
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
                  el("p", { class: "check-a" }, plainCheckSentence(c, { purpose: plan.purpose, region: plan.region, domain }))
                )
              );
            })
          ),
          el(
            "div",
            { class: "row-between mt-sm" },
            el(
              "div",
              { class: "row" },
              ...maps.map((m) => el("a", { class: "inline-link", href: m.href, target: "_blank", rel: "noopener" }, `${m.label} ↗`)),
              pick.genrank_link ? el("a", { class: "inline-link", href: pick.genrank_link, target: "_blank", rel: "noopener" }, "GenRank ↗") : null
            ),
            el(
              "button",
              {
                type: "button",
                class: "text-action",
                onclick: async (e) => {
                  const sug = buildQuickTaskForBrand(pick, checks, { purpose: plan.purpose, region: plan.region, tone: "concise" });
                  const prompt = buildSingleTaskCopyPrompt({ brandName: pick.name, title: sug.title, instruction: sug.instruction, reportUrl: appState.key ? urls().report : "" });
                  copyText(prompt, "복사됨 · 비서 채팅창에 붙여넣어 확인하세요", e.currentTarget);
                },
              },
              "최신 정보 재확인 복사"
            )
          )
        )
      );

      picksUl.append(
        el(
          "li",
          { class: `pick-card${pick.rank === 1 ? " is-first" : ""}` },
          el(
            "div",
            { class: "pick-top" },
            el(
              "div",
              { class: "pick-title-group" },
              el("span", { class: "rank-badge" }, String(pick.rank)),
              el("div", {}, el("span", { class: "pick-name" }, pick.name), pick.category_label ? el("span", { class: "pick-cat" }, pick.category_label) : null)
            ),
            buildStarsSvg(pick.stars)
          ),
          el("p", { class: "pick-reason" }, pick.short_reason),
          practical ? el("p", { class: "pick-practical" }, practical) : null,
          detailFold
        )
      );
    }
  }

  // 필터링 제외됨 (기본 접힘!)
  let excludedFold = null;
  if (excluded.length) {
    excludedFold = el(
      "details",
      { class: "excluded-fold", "data-fold-key": "excluded" },
      el("summary", {}, `필터링으로 ${excluded.length}곳 제외됨`),
      el(
        "ul",
        { class: "excluded-list" },
        ...excluded.map((ex) => {
          const checks = checksAll.filter((c) => c.brand_key === ex.key);
          const domain = inferDomain(ex, plan.purpose);
          const maps = mapLinksForBrand(ex.name, { region: plan.region, domain });
          return el(
            "li",
            { class: "excluded-item" },
            el(
              "div",
              { class: "row-between" },
              el("span", { class: "excluded-name" }, ex.name),
              el("span", { class: "excluded-reason" }, ex.exclude_reason)
            ),
            el(
              "details",
              { class: "pick-detail-fold", "data-fold-key": `ex-${ex.key}` },
              el("summary", {}, "제외 상세 보기"),
              el(
                "div",
                { class: "pick-detail-body" },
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
                        el("p", { class: "check-a" }, plainCheckSentence(c, { purpose: plan.purpose, region: plan.region, domain }))
                      )
                    );
                  })
                ),
                el(
                  "div",
                  { class: "row-between mt-sm" },
                  el("div", { class: "row" }, ...maps.map((m) => el("a", { class: "inline-link", href: m.href, target: "_blank", rel: "noopener" }, `${m.label} ↗`))),
                  el(
                    "button",
                    {
                      type: "button",
                      class: "text-action",
                      onclick: async (e) => {
                        if (!appState.key) return toast("보기 전용에서는 요청할 수 없어요.");
                        const sug = buildQuickTaskForBrand(ex, checks, { purpose: plan.purpose, region: plan.region, tone: "concise" });
                        await api(`/api/w/${appState.code}/tasks`, {
                          method: "POST",
                          auth: true,
                          body: { plan_id: plan.id, brand_name: ex.name, kind: sug.kind, title: sug.title, instruction: sug.instruction },
                        });
                        toast(`‘${ex.name}’ 재확인을 AI 비서에게 보냈어요.`);
                        await refreshWorkspace();
                      },
                    },
                    "그래도 AI에게 재확인"
                  )
                )
              )
            )
          );
        })
      )
    );
  }

  // 하단 간단 액션 + 원문 숨김
  const foot = el(
    "div",
    { class: "decision-foot" },
    el("button", { type: "button", class: "btn primary sm", onclick: () => navigate("ask") }, "새 요청하기"),
    el(
      "button",
      {
        type: "button",
        class: "btn ghost sm",
        onclick: (e) => copyText(shareUrl, "읽기 전용 결과 링크를 복사했어요.", e.currentTarget),
      },
      "결과 링크 공유"
    )
  );

  let moreFold = null;
  if (plan.plan_text || plan.request_prompt) {
    moreFold = el(
      "details",
      { class: "more-fold", "data-fold-key": "source" },
      el("summary", {}, "AI 원본 답변 · 요청 원문 보기 ▾"),
      plan.request_prompt ? el("pre", { class: "source-box" }, `요청: ${plan.request_prompt}`) : null,
      plan.plan_text ? el("pre", { class: "source-box" }, plan.plan_text) : null
    );
  }

  box.replaceChildren(topBar, head, stepper, picksUl, ...(excludedFold ? [excludedFold] : []), foot, ...(moreFold ? [moreFold] : []));

  if (openKeys.size) {
    for (const d of box.querySelectorAll("details")) {
      if (d.dataset.foldKey && openKeys.has(d.dataset.foldKey)) d.open = true;
    }
  }
}

// ---- 브랜드 찾기 (#/explore) ----------------------------------------------
async function initExplore() {
  if (appState.exploreLoaded) return;
  appState.exploreLoaded = true;
  try {
    const data = await api("/api/brands/categories");
    appState.categories = data.categories || [];
    const sel = $("#explore-cat");
    sel.replaceChildren(el("option", { value: "" }, "분야: 전체"), ...appState.categories.map((c) => el("option", { value: c.key }, c.label)));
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
          el("div", { class: "row-between mb-sm" }, el("strong", {}, u.name), el("span", { class: "status-inline unv" }, "직접 확인")),
          el("p", { class: "small muted mt-0 mb-sm" }, u.reason),
          el("div", { class: "row" }, ...mapLinksForBrand(u.name, { domain: u.domain }).map((m) => el("a", { class: "inline-link", href: m.href, target: "_blank", rel: "noopener" }, `${m.label} ↗`)))
        )
      )
    );
    return;
  }

  if (!appState.exploreItems.length) {
    ul.replaceChildren(el("li", { class: "empty-state" }, "맞는 브랜드가 없어요."));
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
  box.replaceChildren(el("div", { class: "skeleton" }), el("div", { class: "skeleton" }));

  try {
    const b = await api(`/api/brands/${encodeURIComponent(id)}`);
    const hit = appState.exploreItems.find((x) => x.id === id);
    if (hit) {
      hit.trend_key = b.trend_key;
      hit.trend_short = b.trend_short;
      hit.trend_tone = b.trend_tone;
      hit.category_label = b.category_label;
      renderExploreList();
    }
    modePill.className = `status-inline ${b.data_mode === "live" ? "pass" : "unv"}`;
    modePill.textContent = b.data_mode === "live" ? "실시간 확인" : "사전 기준";

    const s = b.summary;
    const maps = mapLinksForBrand(b.name, { domain: b.domain });
    box.replaceChildren(
      el(
        "div",
        { class: "row-between mb-sm" },
        el("div", {}, el("h3", { class: "detail-brand-title" }, b.name), el("span", { class: "small muted" }, b.category_label)),
        el("span", { class: `status-inline ${s.trend_tone}` }, s.trend_short)
      ),
      el("div", { class: "detail-row" }, el("h4", {}, "여러 AI 추천"), el("p", {}, s.scope_text)),
      el("div", { class: "detail-row" }, el("h4", {}, "최근 흐름"), el("p", {}, s.trend_label)),
      el("div", { class: "detail-row" }, el("h4", {}, "어울리는 목적"), el("p", {}, s.intent_labels.length ? s.intent_labels.join(" · ") : "일반 추천")),
      el(
        "div",
        { class: "row mt-sm" },
        ...maps.map((m) => el("a", { class: "inline-link", href: m.href, target: "_blank", rel: "noopener" }, `${m.label} ↗`)),
        el("a", { class: "inline-link", href: b.genrank_link, target: "_blank", rel: "noopener" }, "GenRank ↗")
      )
    );
  } catch (e) {
    modePill.textContent = "오류";
    box.replaceChildren(el("p", { class: "error" }, e.message));
  }
}

// ---- 예시 열기 (중복 생성 방지) -------------------------------------------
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
    navigate("plan", { planId: localHit.id });
    return;
  }
  if (!appState.key) return toast("보기 전용에서는 예시를 열 수 없어요.");
  sampleInFlight = true;
  try {
    const res = await api(`/api/w/${appState.code}/plans`, { method: "POST", auth: true, body: { sample: sampleKey } });
    appState.selectedPlanId = res.plan.id;
    await refreshWorkspace();
    navigate("plan", { planId: res.plan.id });
  } catch (err) {
    toast(err.message);
  } finally {
    sampleInFlight = false;
  }
}

// ---- 이벤트 바인딩 --------------------------------------------------------
function bindEvents() {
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

  for (const btn of document.querySelectorAll(".nav-tab")) {
    btn.addEventListener("click", () => navigate(btn.dataset.route));
  }
  $("#brand-home-link").addEventListener("click", (e) => {
    e.preventDefault();
    navigate(appState.snapshot?.workspace?.agent_verified ? "ask" : "connect");
  });
  $("#open-agent-status").addEventListener("click", () => {
    navigate(appState.snapshot?.workspace?.agent_verified ? "connect" : "test");
  });

  // STEP 1: 비서 선택 & 복사 & 테스트 이동
  for (const card of document.querySelectorAll("#agent-picker [data-agent-pick]")) {
    card.addEventListener("click", () => {
      appState.selectedAgent = card.dataset.agentPick;
      renderConnectView();
    });
  }
  $("#btn-copy-setup-prompt").addEventListener("click", (e) =>
    copyText(buildSetupMonitorPrompt(), `복사됨 · ${agentDisplayName()} 채팅창에 붙여넣어 감시를 켜 주세요`, e.currentTarget)
  );
  $("#btn-go-step-test").addEventListener("click", () => navigate("test"));
  $("#btn-go-step-test-wh").addEventListener("click", () => navigate("test"));
  $("#btn-open-adv").addEventListener("click", () => {
    const adv = $("#dev-advanced");
    adv.open = true;
    adv.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  $("#btn-peek-sample").addEventListener("click", () => openSample("sample-seongsu-date"));

  // 웹훅 등록
  $("#webhook-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("#wh-error");
    const submitBtn = $("#wh-submit");
    errEl.textContent = "";
    if (!appState.key) {
      errEl.textContent = "보기 전용에서는 알림 주소를 등록할 수 없어요.";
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
      toast(`‘${res.webhook.label}’ 등록 완료 · 연결 테스트를 진행해 보세요.`);
    } catch (err) {
      errEl.textContent = err.message;
    } finally {
      submitBtn.disabled = false;
    }
  });

  // 보안 링크 · 키 재발급 · 새로 시작 · 자동 보완 토글
  $("#btn-copy-ws-url").addEventListener("click", (e) => copyText(urls().privateWs, "본인 전용 링크를 복사했어요.", e.currentTarget));
  $("#btn-rotate-key").addEventListener("click", async (e) => {
    if (!appState.key) return toast("보기 전용에서는 키를 바꿀 수 없어요.");
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const res = await api(`/api/w/${appState.code}/rotate-key`, { method: "POST", auth: true });
      appState.key = res.agent_key;
      saveWs(appState.code, appState.key);
      renderConnectView();
      toast("기존 링크를 폐기하고 새 키를 발급했어요.");
    } catch (err) {
      toast(err.message);
    } finally {
      btn.disabled = false;
    }
  });
  $("#btn-new-workspace").addEventListener("click", async () => {
    await ensureWorkspace({ forceNew: true });
    navigate("connect");
    toast("새 공간으로 시작했어요.");
  });
  $("#toggle-auto-revise").addEventListener("change", async (e) => {
    if (!appState.key) {
      e.target.checked = !e.target.checked;
      return;
    }
    try {
      await api(`/api/w/${appState.code}`, { method: "PATCH", auth: true, body: { auto_revise: e.target.checked } });
      await refreshWorkspace();
      toast(e.target.checked ? "자동 보완 요청을 켰어요." : "자동 보완 요청을 껐어요.");
    } catch {
      e.target.checked = !e.target.checked;
    }
  });

  // 개발자용 고급 설정 복사 & 병합
  $("#btn-copy-mcp-url").addEventListener("click", (e) => copyText(urls().mcp, "개인 연동 주소를 복사했어요.", e.currentTarget));
  $("#btn-copy-brief-url").addEventListener("click", (e) => copyText(urls().brief, "작업 지시서 주소를 복사했어요.", e.currentTarget));
  $("#btn-copy-inbox-url").addEventListener("click", (e) => copyText(urls().inbox, "감시 주소를 복사했어요.", e.currentTarget));
  $("#btn-copy-cli-cmd").addEventListener("click", (e) => copyText($("#adv-cli-cmd").textContent, "명령을 복사했어요.", e.currentTarget));
  $("#btn-copy-claude-json").addEventListener("click", (e) => copyText($("#adv-claude-json").textContent, "설정을 복사했어요.", e.currentTarget));
  $("#btn-adv-merge").addEventListener("click", () => {
    const err = $("#adv-merge-err");
    const ok = $("#adv-merge-ok");
    const out = $("#adv-merge-out");
    const copyBtn = $("#btn-adv-merge-copy");
    err.textContent = "";
    ok.textContent = "";
    out.hidden = true;
    copyBtn.hidden = true;
    try {
      const res = mergeConfig($("#adv-merge-in").value, "claude", urls().mcp);
      out.textContent = res.json;
      out.hidden = false;
      copyBtn.hidden = false;
      ok.textContent = res.fixes.length ? `안전하게 합쳤어요 (${res.fixes.join(", ")}).` : "기존 설정을 지키면서 합쳤어요.";
    } catch (e) {
      err.textContent = e instanceof MergeError ? e.message : "설정을 합치지 못했어요.";
    }
  });
  $("#btn-adv-merge-copy").addEventListener("click", (e) => copyText($("#adv-merge-out").textContent, "합친 설정을 복사했어요.", e.currentTarget));

  // STEP 2: 연결 테스트 액션
  $("#btn-copy-ping-prompt").addEventListener("click", (e) =>
    copyText(buildPingTestPrompt(), "복사됨 · 비서 채팅창에 붙여넣으면 바로 연결이 확인돼요", e.currentTarget)
  );
  $("#btn-test-webhook").addEventListener("click", async (e) => {
    const first = appState.snapshot?.webhooks?.[0];
    if (!first) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const res = await api(`/api/w/${appState.code}/webhooks/${first.id}/test`, { method: "POST", auth: true });
      await refreshWorkspace();
      toast(res.delivery.ok ? "웹훅 테스트 성공 · 연결 확인 완료!" : `전송 실패: ${res.delivery.error}`);
    } catch (err) {
      toast(err.message);
    } finally {
      btn.disabled = false;
    }
  });
  $("#btn-test-continue").addEventListener("click", () => navigate("ask"));
  $("#btn-test-refresh").addEventListener("click", () => refreshWorkspace({ silent: false }));
  $("#btn-back-connect").addEventListener("click", () => navigate("connect"));
  $("#btn-skip-test").addEventListener("click", () => navigate("ask"));

  // STEP 3: 요청 작성 (전용 흐름!)
  for (const btn of document.querySelectorAll("#purpose-picker [data-purpose]")) {
    btn.addEventListener("click", () => {
      appState.selectedPurpose = btn.dataset.purpose;
      for (const b of document.querySelectorAll("#purpose-picker [data-purpose]")) {
        b.classList.toggle("is-active", b === btn);
      }
    });
  }
  $("#ask-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("#ask-error");
    const submitBtn = $("#ask-submit");
    errEl.textContent = "";
    const prompt = $("#ask-prompt").value.trim();
    if (prompt.length < 4) {
      errEl.textContent = "AI 비서에게 알아봐 달라고 할 내용을 짧게 적어 주세요.";
      return;
    }
    if (!appState.key) {
      errEl.textContent = "보기 전용에서는 요청할 수 없어요. 비서 연결에서 새로 시작해 주세요.";
      return;
    }
    submitBtn.disabled = true;
    submitBtn.textContent = "요청 보내는 중…";
    try {
      const res = await api(`/api/w/${appState.code}/requests`, {
        method: "POST",
        auth: true,
        body: { prompt, purpose: appState.selectedPurpose, region: $("#ask-region").value },
      });
      $("#ask-form").reset();
      appState.selectedPurpose = "";
      for (const b of document.querySelectorAll("#purpose-picker [data-purpose]")) {
        b.classList.toggle("is-active", b.dataset.purpose === "");
      }
      appState.selectedPlanId = res.plan.id;
      await refreshWorkspace();
      navigate("plan", { planId: res.plan.id });
      toast("요청을 접수했어요. AI 비서가 조사하면 자동으로 정리돼요.");
    } catch (err) {
      errEl.textContent = err.message;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "AI 비서에게 요청하기";
    }
  });
  $("#btn-ask-refresh").addEventListener("click", () => refreshWorkspace({ silent: false }));

  for (const btn of document.querySelectorAll("[data-open-sample]")) {
    btn.addEventListener("click", () => openSample(btn.dataset.openSample));
  }

  // 브랜드 찾기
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

  // 스마트 폴링: 연결 테스트(3초), 진행 중 요청(5초), 그 외(10초)
  let tick = 0;
  setInterval(() => {
    if (document.visibilityState !== "visible" || !appState.code) return;
    tick += 1;
    const isTest = appState.route === "test";
    const curPlan = (appState.snapshot?.plans ?? []).find((p) => p.id === appState.selectedPlanId);
    const isWaitingPlan = appState.route === "plan" && curPlan && curPlan.stage !== "done";
    if (isTest || (isWaitingPlan && tick % 2 === 0) || tick % 3 === 0) {
      refreshWorkspace({ silent: true });
    }
  }, 3000);
}

bindEvents();
loadHealth();
ensureWorkspace();
