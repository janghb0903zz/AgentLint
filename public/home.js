// 핀셋 (Pincet) — 모바일 앱 기준 3단계 흐름 (① AI 비서 연결 → ② 연결 테스트 → ③ 요청·진행현황·Top 3 필터링)
import { $, copyText, el, loadHealth, toast } from "/app.js?v=v9";
import { MergeError, cliCommand, cursorDeepLink, fullConfig, mergeConfig } from "/config.js?v=v9";
import {
  PLAIN_STATUS,
  PURPOSES,
  REGIONS,
  buildExcludeReaskPrompt,
  buildQuickTaskForBrand,
  buildSingleTaskCopyPrompt,
  compactCheckItem,
  inferDomain,
  mapLinksForBrand,
  relativeTimeKo,
  unitForDomain,
} from "/plain.js?v=v9";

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

// 라우팅: #/connect-agent, #/test-agent, #/ask, #/plan/:id, #/explore(?cat=...&trend=...)
function parseLocation() {
  const m = location.pathname.match(/^\/w\/([a-z]{8,20})\/?$/);
  const rawHash = location.hash.replace(/^#/, "");
  let route = "";
  let planId = "";
  let key = "";
  let queryParams = new URLSearchParams();

  if (rawHash.startsWith("k=")) {
    key = new URLSearchParams(rawHash).get("k") || "";
  } else if (rawHash) {
    const [pathPart, qPart] = rawHash.split("?");
    if (qPart) {
      queryParams = new URLSearchParams(qPart);
      key = queryParams.get("k") || "";
    }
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
  return { urlCode: m ? m[1] : "", key, route, planId, queryParams };
}

const appState = {
  code: "",
  key: "",
  route: "connect", // connect | test | ask | plan | explore
  selectedAgent: "pickle", // pickle | muse | claude | webhook
  snapshot: null,
  lastSnapshotJson: "",
  lastCheckedAt: null,
  selectedPlanId: "",
  selectedPurpose: "",
  sharePreviewPlanId: "",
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
  selectedUnlistedName: "",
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
function navigate(route, { planId = "", query = "", replace = false } = {}) {
  let target = "#/ask";
  if (route === "connect") target = "#/connect-agent";
  else if (route === "test") target = "#/test-agent";
  else if (route === "explore") target = `#/explore${query ? `?${query}` : ""}`;
  else if (route === "plan" && planId) target = `#/plan/${planId}`;
  if (replace) history.replaceState(null, "", target);
  else if (location.hash !== target) location.hash = target;
  applyRoute(route, planId, query ? new URLSearchParams(query) : null);
}

function applyRoute(route, planId = "", queryParams = null) {
  const changed = appState.route !== route || (planId && appState.selectedPlanId !== planId);
  appState.route = route;
  if (planId) appState.selectedPlanId = planId;
  if (changed) appState.sharePreviewPlanId = "";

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
  if (route === "explore") {
    const cat = queryParams?.get("cat");
    const tr = queryParams?.get("trend");
    initExplore({ category: cat ?? null, trend: tr ?? null });
  }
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
      const defaultRoute = snap.workspace?.agent_verified ? "ask" : "connect";
      applyRoute(loc.route || defaultRoute, loc.planId, loc.queryParams);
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
  applyRoute(loc.route || "connect", loc.planId, loc.queryParams);
}

async function refreshWorkspace({ silent = true } = {}) {
  if (!appState.code) return;
  try {
    const snap = await api(`/api/w/${encodeURIComponent(appState.code)}`);
    appState.lastCheckedAt = new Date().toISOString();
    const sig = JSON.stringify(snap);
    if (silent && sig === appState.lastSnapshotJson) {
      updatePollTimestamps();
      return;
    }
    applySnapshot(snap, sig);
    if (!silent) toast("최신 상태로 새로고침했어요.");
  } catch (e) {
    if (!silent) toast(e.message);
  }
}

function updatePollTimestamps() {
  const when = appState.lastCheckedAt ? relativeTimeKo(appState.lastCheckedAt) : "방금 전";
  const testHint = $("#test-poll-hint");
  if (testHint && appState.route === "test" && !appState.snapshot?.workspace?.agent_verified) {
    testHint.textContent = `마지막 확인: ${when} · 자동 대기 중`;
  }
  const waitHint = $("#waiting-poll-pill");
  if (waitHint) {
    waitHint.textContent = `마지막 확인: ${when} · 자동 새로고침 중`;
  }
}

function applySnapshot(snap, sig = JSON.stringify(snap)) {
  appState.snapshot = snap;
  appState.lastSnapshotJson = sig;
  appState.lastCheckedAt = new Date().toISOString();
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

// ---- URL & 프롬프트 빌더 (일반 화면: 전문용어·모호한 API 언급 0건!) ------
function urls() {
  const keyQ = appState.key ? `?key=${encodeURIComponent(appState.key)}` : "";
  const keyAmp = appState.key ? `&key=${encodeURIComponent(appState.key)}` : "";
  return {
    report: `${ORIGIN}/w/${appState.code}/report${keyQ}`,
    brief: `${ORIGIN}/w/${appState.code}/brief.md${keyQ}`,
    inbox: `${ORIGIN}/api/w/${appState.code}/inbox?claim=true${keyAmp}`,
    ping: `${ORIGIN}/api/w/${appState.code}/ping?agent=${encodeURIComponent(agentDisplayName())}${keyAmp}`,
    mcp: appState.key ? `${ORIGIN}/mcp?w=${appState.code}&key=${encodeURIComponent(appState.key)}` : `${ORIGIN}/mcp`,
    privateWs: `${ORIGIN}/w/${appState.code}${appState.key ? `#k=${encodeURIComponent(appState.key)}` : ""}`,
  };
}

function agentDisplayName() {
  return { pickle: "피클", muse: "뮤즈", claude: "클로드", webhook: "웹훅" }[appState.selectedAgent] || "내 AI 비서";
}

function buildSetupMonitorSummary() {
  return [
    "• 5분마다 내 핀셋 보고 화면을 열어 새 요청이 있는지 확인",
    "• 새 요청이 있으면 후보 5~6곳·정확한 지점명·출처를 조사해 제출",
    "• 노란색 보완 요청이 뜨면 1회 교차 확인 후 다시 제출",
  ].join("\n");
}

/** 일반 사용자(피클·뮤즈)용 100% 쉬운 우리말 + 단일 보고 화면 제출 지시문 (API/has_work/title/영문 0건) */
function buildSetupMonitorPrompt() {
  const u = urls();
  return [
    "매 5분마다 내 핀셋 요청함을 확인하는 반복 작업을 실행해 줘.",
    "",
    `1) 내 보고 화면 열기: ${u.report}`,
    "2) '남은 부탁'이 없으면 조용히 끝내고 다음 차례에 다시 확인해 줘.",
    "3) '남은 부탁'이 있으면 요청에 맞는 후보 5~6곳을 조사하고, 어울리는 짧은 제목과 정확한 지점명·주소·가격·영업시간·출처 링크를 정리해서 같은 보고 화면의 입력칸에 올려 줘.",
    "4) 올린 뒤 화면에 노란색 보완 요청 안내가 뜨면 안내에 맞춰 한 번 더 교차 확인한 뒤 다시 올려 줘.",
  ].join("\n");
}

function buildPingTestPrompt() {
  const u = urls();
  return [
    "핀셋 연결 테스트야.",
    "아래 주소를 지금 한 번만 열어 주면 연결 확인이 끝나:",
    u.ping,
  ].join("\n");
}

function buildDirectRequestPrompt(plan, task) {
  const u = urls();
  const body =
    task?.instruction ||
    `요청: "${plan.request_prompt || plan.title}"\n조건에 맞는 후보 5~6곳과 어울리는 짧은 제목, 정확한 지점명·주소·가격·영업시간·출처 링크를 조사해 줘.`;
  return [
    `[핀셋 요청] 아래 내용을 조사해서 보고 화면에 올려 줘.`,
    "",
    body,
    "",
    `[결과 올리는 화면 (비공개)]`,
    u.report,
  ].join("\n");
}

function buildDevApiSpec() {
  return [
    `# 헤더 인증 권장: Authorization: Bearer ${appState.key || "<전용 키>"}`,
    `GET  ${ORIGIN}/api/w/${appState.code}/inbox?claim=true`,
    `POST ${ORIGIN}/api/w/${appState.code}/tasks/<task_id>/report`,
    `Body: {"agent_name":"Muse","plan_title":"깔끔한 제목","price_hours":"11:00~22:00","reservation_stock":"예약 불필요","agent_report":"후보 5~6곳 + 지점명·출처","proof_url":"https://..."}`,
    `# 응답 needs_revision === true 이면 revision_prompt 참고 후 1회 재제출`,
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

  $("#setup-chat-title").textContent = `${agentDisplayName()}에 아래 5분 감시 문장을 붙여넣어 주세요`;
  $("#connect-prompt-summary").textContent = buildSetupMonitorSummary();
  $("#connect-monitor-prompt").textContent = buildSetupMonitorPrompt();
  $("#ws-private-url").textContent = u.privateWs;
  $("#toggle-auto-revise").checked = ws?.auto_revise !== false;

  // 개발자용 고급 설정 내부 값 채우기
  $("#adv-mcp-url").textContent = u.mcp;
  $("#adv-brief-url").textContent = u.brief;
  $("#adv-inbox-url").textContent = u.inbox;
  $("#adv-api-spec").textContent = buildDevApiSpec();
  $("#adv-report-open").href = u.report;
  $("#adv-cursor-link").href = cursorDeepLink(u.mcp);
  $("#adv-cli-cmd").textContent = cliCommand(u.mcp);
  $("#adv-claude-json").textContent = fullConfig("claude", u.mcp);

  renderWebhookList();
}

const WH_KIND_LABEL = { generic: "AI 서버", discord: "디스코드", slack: "슬랙" };

function clientValidateWebhookUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "알림을 받을 HTTPS 주소를 입력해 주세요.";
  let u;
  try {
    u = new URL(s);
  } catch {
    return "올바른 웹 주소 형식이 아니에요. https:// 로 시작하는 주소를 넣어 주세요.";
  }
  if (u.protocol !== "https:") {
    return "보안을 위해 https:// 보안 연결 주소만 등록할 수 있어요.";
  }
  const h = u.hostname.toLowerCase();
  if (
    h === "localhost" ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h === "::1" ||
    h === "[::1]" ||
    /^127\./.test(h) ||
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^169\.254\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h)
  ) {
    return "내부·로컬 IP나 localhost 주소는 보안상 등록할 수 없어요.";
  }
  return "";
}

function renderWebhookList() {
  const ul = $("#webhook-list");
  const emptyHint = $("#wh-empty-hint");
  const nextBtn = $("#btn-go-step-test-wh");
  if (!ul) return;
  const hooks = appState.snapshot?.webhooks ?? [];
  if (emptyHint) emptyHint.hidden = hooks.length > 0;
  if (nextBtn) nextBtn.disabled = hooks.length === 0;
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
              class: "text-action danger-action touch-target",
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
  $("#btn-copy-ping-prompt").hidden = verified;
  $("#btn-test-webhook").hidden = verified || hooks.length === 0;
  $("#btn-test-continue").hidden = !verified;
  $("#btn-retest-copy").hidden = !verified;
  $("#btn-skip-test").hidden = verified; // 이미 연결 완료된 상태면 '건너뛰기' 숨김!

  if (verified) {
    const who = ws.last_poll_agent || ws.last_agent_name || "내 AI 비서";
    const when = relativeTimeKo(ws.agent_verified_at || ws.last_poll_at || ws.last_agent_at);
    $("#test-headline").textContent = "연결 확인 완료!";
    $("#test-sub").textContent = `${who}와 정상 연결됐어요 (${when}). 이제 원하는 선택을 요청해 보세요.`;
    $("#test-poll-hint").textContent = ws.monitoring_active ? "5분 주기 감시 신호가 활발해요." : `최근 확인: ${when}`;
  } else {
    $("#test-headline").textContent = "비서가 처음 접속할 때까지 기다리고 있어요";
    $("#test-sub").textContent = "감시를 켜 두셨다면 곧 자동으로 확인돼요. 바로 확인하려면 아래 버튼을 눌러 비서에게 보내 보세요.";
    updatePollTimestamps();
  }
}

// ---- STEP 3: 내 요청하기 & 요청 목록 (#/ask — 실제 요청만 표시!) ----------
function renderAskView() {
  const ul = $("#request-list");
  const ws = appState.snapshot?.workspace;
  const form = $("#ask-form");
  let banner = $("#ask-unverified-banner");
  if (ws && !ws.agent_verified) {
    if (!banner && form) {
      banner = el(
        "div",
        { class: "unverified-banner", id: "ask-unverified-banner" },
        el("span", {}, "아직 AI 비서가 연결되지 않았어요."),
        el("button", { type: "button", class: "btn primary sm", onclick: () => navigate("connect") }, "비서 연결하기 →")
      );
      form.before(banner);
    }
  } else if (banner) {
    banner.remove();
  }

  const userPlans = (appState.snapshot?.plans ?? []).filter((p) => p.kind !== "memo" && !p.is_sample);

  if (!userPlans.length) {
    ul.replaceChildren(el("li", { class: "empty-state" }, "아직 보낸 요청이 없어요. 위 입력창에 첫 요청을 적어 보세요."));
    return;
  }

  ul.replaceChildren(
    ...userPlans.map((p) => {
      const stage = p.stage || (p.result?.brands?.length ? "done" : "requested");
      const linkedRev = (appState.snapshot?.tasks ?? []).some((t) => t.plan_id === p.id && t.status === "needs_revision");
      const decision = p.decision;
      const unit = decision?.unit || unitForDomain(inferDomain({ category_label: p.result?.brands?.[0]?.category_label }, p.purpose));
      const topCount = decision?.top_picks?.length ?? 0;
      const exCount = decision?.excluded?.length ?? 0;

      let badge = { label: "요청 접수", tone: "warn" };
      if (linkedRev) badge = { label: "보완 요청 중", tone: "warn" };
      else if (stage === "agent_working") badge = { label: "AI 조사 중", tone: "info" };
      else if (stage === "verifying") badge = { label: "검증·필터 중", tone: "info" };
      else if (stage === "done") {
        badge =
          topCount === 0
            ? { label: "추가 확인 필요", tone: "warn" }
            : topCount >= 3
              ? { label: "Top 3 완료", tone: "pass" }
              : { label: `베스트 ${topCount}${unit}`, tone: "pass" };
      }

      const subText =
        stage === "done"
          ? topCount > 0
            ? `베스트 ${topCount}${unit} 추천${exCount > 0 ? ` · ${exCount}${unit} 제외` : ""}`
            : `후보 ${p.result?.brands?.length ?? 0}${unit} 모두 추가 확인 필요`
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

// ---- STEP 4: 요청 진행 현황 + 베스트 결정 화면 (#/plan/:id) ---------------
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

function buildStageStepper(stage, { topCount = 0, hasRevision = false, unit = "곳" } = {}) {
  const order = ["requested", "agent_working", "verifying", "done"];
  const curIdx = Math.max(0, order.indexOf(stage));
  let finalLabel = "베스트 선정";
  if (hasRevision) finalLabel = "보완 요청 중";
  else if (stage === "done") {
    finalLabel = topCount === 0 ? "추가 확인 필요" : topCount >= 3 ? "Top 3 완료" : `베스트 ${topCount}${unit}`;
  }
  const labels = ["요청 접수", "AI 조사", "검증·필터", finalLabel];

  return el(
    "ol",
    { class: "stage-stepper", "aria-label": "요청 진행 단계" },
    ...labels.map((lbl, idx) => {
      const isLast = idx === 3;
      const isWarnFinal = isLast && (hasRevision || (stage === "done" && topCount === 0));
      const done = !isWarnFinal && (idx < curIdx || stage === "done");
      const active = !done && !isWarnFinal && idx === curIdx;
      const cls = isWarnFinal ? " is-warn" : done ? " is-done" : active ? " is-active" : "";
      const glyph = isWarnFinal ? "!" : done ? "✓" : String(idx + 1);
      return el(
        "li",
        { class: `stage-step${cls}` },
        el("span", { class: "stage-node", "aria-hidden": "true" }, glyph),
        el("span", {}, lbl)
      );
    })
  );
}

function cleanDisplayTitle(plan) {
  if (plan.sample_key === "sample-parents-supplement") return "부모님 선물 영양제";
  return String(plan.title || "").replace(/^예시\s*·\s*/, "");
}

function exploreCategoryForPlan(plan, domain) {
  if (domain === "product" || plan.purpose === "gift" || plan.purpose === "health") return "products-health-vitamins";
  if (plan.purpose === "team") return "places-dining";
  if (plan.purpose === "date") return "places-cafes";
  return "";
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
  const linkedTasks = (appState.snapshot?.tasks ?? []).filter((t) => t.plan_id === plan.id && t.status !== "done");
  const linkedTask = linkedTasks[0] || null;
  const hasRevision = linkedTasks.some((t) => t.status === "needs_revision");
  const canEdit = Boolean(appState.key);
  const shareUrl = plan.result?.report_url || `${ORIGIN}/lint/${plan.id}`; // 읽기 전용 — key 0건!
  const displayTitle = cleanDisplayTitle(plan);

  const decision = plan.decision || { total_candidates: 0, domain: "place", unit: "곳", top_picks: [], extra_passed: [], excluded: [] };
  const topPicks = decision.top_picks || [];
  const excluded = decision.excluded || [];
  const planDomain = decision.domain || (plan.purpose === "gift" || plan.purpose === "health" ? "product" : "place");
  const unit = decision.unit || unitForDomain(planDomain);

  const isVerified = Boolean(appState.snapshot?.workspace?.agent_verified);
  // 단일 공유 버튼 (중복 제거!) + 읽기 전용 URL 원문 미리보기
  // 미연결 사용자가 예시 구경 후에는 자연스럽게 1단계(비서 연결)로 복귀!
  const topBar = el(
    "div",
    { class: "plan-topbar" },
    el(
      "button",
      {
        type: "button",
        class: "text-action muted-action touch-target",
        onclick: () => navigate(isVerified ? "ask" : "connect"),
      },
      isVerified ? "← 요청 목록" : "← 비서 연결로 돌아가기"
    ),
    el(
      "div",
      { class: "row" },
      stage === "done"
        ? el(
            "button",
            {
              type: "button",
              class: "text-action touch-target",
              onclick: (e) => {
                appState.sharePreviewPlanId = plan.id;
                copyText(shareUrl, `읽기 전용 링크 복사됨 (키 미포함): ${shareUrl}`, e.currentTarget);
                renderPlanView();
              },
            },
            "결과 공유"
          )
        : null,
      canEdit
        ? el(
            "button",
            {
              type: "button",
              class: "text-action danger-action touch-target",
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

  const sharePreview =
    appState.sharePreviewPlanId === plan.id
      ? el(
          "div",
          { class: "share-preview-bar" },
          el("span", { class: "status-inline pass" }, "읽기 전용 (비공개 키 미포함)"),
          el("code", {}, shareUrl)
        )
      : null;

  const stepper = buildStageStepper(stage, { topCount: topPicks.length, hasRevision, unit });

  // 진행 중 상태 (AI 비서 조사 대기 중!)
  if (stage !== "done") {
    const directPrompt = buildDirectRequestPrompt(plan, linkedTask);
    const waitingTitle =
      stage === "agent_working" ? `${linkedTask?.claimed_by || "내 AI 비서"}가 조사하고 있어요` : "AI 비서가 요청을 가져가길 기다리고 있어요";
    const waitingSub =
      stage === "agent_working"
        ? "후보를 모아 올리면 핀셋이 자동으로 걸러 베스트 선택지를 보여 드려요."
        : "5분 감시나 웹훅이 켜져 있으면 곧 시작돼요. 지금 바로 보내려면 아래 버튼을 눌러 주세요.";
    const checkedWhen = appState.lastCheckedAt ? relativeTimeKo(appState.lastCheckedAt) : "방금 전";

    const waitCard = el(
      "div",
      { class: "waiting-card" },
      el("div", { class: "beacon", "aria-hidden": "true" }),
      el("h2", {}, waitingTitle),
      el("p", { class: "small muted" }, waitingSub),
      el("p", { class: "poll-pill", id: "waiting-poll-pill" }, `마지막 확인: ${checkedWhen} · 자동 새로고침 중`),
      plan.request_prompt ? el("div", { class: "waiting-quote" }, plan.request_prompt) : null,
      el(
        "div",
        { class: "stack-sm" },
        el(
          "button",
          {
            type: "button",
            class: "btn primary lg full",
            onclick: (e) => copyText(directPrompt, "복사됨 · 비서 채팅창에 붙여넣어 주세요", e.currentTarget),
          },
          "지금 바로 AI에 보내기 (복사)"
        ),
        el(
          "details",
          { class: "subtle-fold left-align", "data-fold-key": "wait-copy-preview" },
          el("summary", {}, "복사 내용 보기"),
          el("div", { class: "prompt-box full-height" }, directPrompt)
        ),
        el("a", { class: "text-action touch-target", href: urls().report, target: "_blank", rel: "noopener" }, "AI 보고 화면 직접 열기 ↗")
      )
    );

    box.replaceChildren(
      topBar,
      el(
        "div",
        { class: "plan-head" },
        el("div", { class: "plan-title-row" }, plan.is_sample ? el("span", { class: "sample-tag" }, "예시") : null, el("h1", {}, displayTitle))
      ),
      stepper,
      waitCard
    );
    return;
  }

  // 완료 상태: 베스트 Top 3 + 별점 + 아주 짧은 한 줄 근거 + 제외된 후보 접힘!
  const r = plan.result || {};
  const checksAll = r.checks ?? [];

  const summaryLine = hasRevision
    ? `후보 ${decision.total_candidates}${unit} 중 확인 필요 항목이 있어 AI 비서에게 1회 보완을 요청했어요`
    : topPicks.length > 0
      ? `후보 ${decision.total_candidates}${unit} 중 ${excluded.length}${unit} 제외 · 베스트 ${topPicks.length === 3 ? "Top 3" : `${topPicks.length}${unit}`}`
      : `후보 ${decision.total_candidates}${unit} 모두 추가 확인이 필요해 제외됐어요`;

  const head = el(
    "div",
    { class: "plan-head" },
    el("div", { class: "plan-title-row" }, plan.is_sample ? el("span", { class: "sample-tag" }, "예시") : null, el("h1", {}, displayTitle)),
    el("p", { class: "plan-summary-line" }, summaryLine)
  );

  // Top 3 카드 (또는 0건 시 대안 탐색 유도!)
  const picksUl = el("ul", { class: "picks-list" });
  if (!topPicks.length) {
    const expCat = exploreCategoryForPlan(plan, planDomain);
    const expQuery = expCat ? `cat=${encodeURIComponent(expCat)}&trend=UP` : "trend=UP";
    picksUl.append(
      el(
        "li",
        { class: "pick-card empty-decision-card" },
        el(
          "p",
          { class: "mt-0 mb-sm" },
          hasRevision
            ? "AI 비서가 보완 결과를 다시 올리면 베스트 추천이 자동으로 갱신돼요."
            : "검증 기준을 깔끔하게 통과한 후보가 없었어요. 아래 제외 사유를 보거나 검증된 브랜드를 직접 둘러볼 수 있어요."
        ),
        el(
          "div",
          { class: "row" },
          el(
            "button",
            {
              type: "button",
              class: "btn primary sm",
              onclick: () => navigate("explore", { query: expQuery }),
            },
            planDomain === "product" ? "검증된 영양제·건강 브랜드 둘러보기 →" : "검증된 인기 브랜드 둘러보기 →"
          ),
          el("button", { type: "button", class: "btn ghost sm", onclick: () => navigate("ask") }, "다른 조건으로 다시 요청")
        )
      )
    );
  } else {
    for (const pick of topPicks) {
      const checks = checksAll.filter((c) => c.brand_key === pick.key);
      const domain = inferDomain(pick, plan.purpose);
      const maps = mapLinksForBrand(pick.name, { region: plan.region, domain });
      const practical = [pick.agent_meta?.price_hours, pick.agent_meta?.reservation_stock].filter(Boolean).join(" · ");

      // 4축 미니 아이콘 요약 바
      const miniBar =
        pick.axes_mini?.length > 0
          ? el(
              "div",
              { class: "axes-mini", "aria-label": "항목별 검증 요약" },
              ...pick.axes_mini.map((ax) => {
                const tone = ax.status === "PASS" ? "pass" : ax.status === "WARN" ? "warn" : "unv";
                return el("span", { class: `axis-chip ${tone}` }, ax.label);
              })
            )
          : null;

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
            { class: "compact-check-list" },
            ...checks.map((c) => {
              const cSt = PLAIN_STATUS[c.status] || PLAIN_STATUS.UNVERIFIED;
              const compact = compactCheckItem(c, { purpose: plan.purpose, region: plan.region, domain });
              return el(
                "li",
                { class: `compact-check-row${compact.highlight ? " is-strong" : ""}` },
                el("span", { class: `status-inline ${cSt.tone}` }, compact.label),
                el("span", { class: "compact-check-val" }, compact.value)
              );
            })
          ),
          el(
            "div",
            { class: "detail-footer-split" },
            el(
              "div",
              { class: "row" },
              ...maps.map((m) => el("a", { class: "inline-link touch-target", href: m.href, target: "_blank", rel: "noopener" }, `${m.label} ↗`)),
              pick.genrank_link ? el("a", { class: "inline-link touch-target", href: pick.genrank_link, target: "_blank", rel: "noopener" }, "출처 보기 ↗") : null
            ),
            el(
              "button",
              {
                type: "button",
                class: "btn soft sm",
                onclick: async (e) => {
                  const sug = buildQuickTaskForBrand(pick, checks, { purpose: plan.purpose, region: plan.region, tone: "concise" });
                  const prompt = buildSingleTaskCopyPrompt({
                    brandName: pick.name,
                    title: sug.title,
                    instruction: sug.instruction,
                    reportUrl: appState.key ? urls().report : "",
                  });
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
          miniBar,
          detailFold
        )
      );
    }
  }

  // 필터링 제외됨 (기본 접힘 + 구체적 보완 힌트 + 1-클릭 보완 요청 문구 복사!)
  let excludedFold = null;
  if (excluded.length) {
    excludedFold = el(
      "details",
      { class: "excluded-fold", "data-fold-key": "excluded" },
      el("summary", {}, `필터링으로 ${excluded.length}${unit} 제외됨`),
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
            ex.exclude_hint ? el("p", { class: "excluded-hint" }, ex.exclude_hint) : null,
            el(
              "details",
              { class: "pick-detail-fold", "data-fold-key": `ex-${ex.key}` },
              el("summary", {}, "제외 상세 보기"),
              el(
                "div",
                { class: "pick-detail-body" },
                el(
                  "ul",
                  { class: "compact-check-list" },
                  ...checks.map((c) => {
                    const cSt = PLAIN_STATUS[c.status] || PLAIN_STATUS.UNVERIFIED;
                    const compact = compactCheckItem(c, { purpose: plan.purpose, region: plan.region, domain });
                    return el(
                      "li",
                      { class: "compact-check-row" },
                      el("span", { class: `status-inline ${cSt.tone}` }, compact.label),
                      el("span", { class: "compact-check-val" }, compact.value)
                    );
                  })
                ),
                el(
                  "div",
                  { class: "detail-footer-split" },
                  el(
                    "div",
                    { class: "row" },
                    ...maps.map((m) => el("a", { class: "inline-link touch-target", href: m.href, target: "_blank", rel: "noopener" }, `${m.label} ↗`)),
                    ex.genrank_link ? el("a", { class: "inline-link touch-target", href: ex.genrank_link, target: "_blank", rel: "noopener" }, "출처 보기 ↗") : null
                  ),
                  el(
                    "button",
                    {
                      type: "button",
                      class: "btn soft sm",
                      onclick: (e) => {
                        const prompt = buildExcludeReaskPrompt({
                          brandName: ex.name,
                          excludeReason: ex.exclude_reason,
                          excludeHint: ex.exclude_hint,
                          region: plan.region,
                          domain,
                          reportUrl: appState.key ? urls().report : "",
                        });
                        copyText(prompt, "복사됨 · 비서에게 붙여넣어 보완 확인을 받아 보세요", e.currentTarget);
                      },
                    },
                    "보완 요청 문구 복사"
                  )
                )
              )
            )
          );
        })
      )
    );
  }

  // 하단 단일 주 CTA: 미연결 상태면 '비서 연결하고 시작하기 →', 연결 완료면 '새 요청하기'
  const foot = el(
    "div",
    { class: "decision-foot" },
    el(
      "button",
      { type: "button", class: "btn primary full", onclick: () => navigate(isVerified ? "ask" : "connect") },
      isVerified ? "새 요청하기" : "내 AI 비서 연결하고 시작하기 →"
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

  box.replaceChildren(
    topBar,
    ...(sharePreview ? [sharePreview] : []),
    head,
    stepper,
    picksUl,
    ...(excludedFold ? [excludedFold] : []),
    foot,
    ...(moreFold ? [moreFold] : [])
  );

  if (openKeys.size) {
    for (const d of box.querySelectorAll("details")) {
      if (d.dataset.foldKey && openKeys.has(d.dataset.foldKey)) d.open = true;
    }
  }
}

// ---- 브랜드 찾기 (#/explore — 0건/미등록 패널 동기화 + 별점·기준 주 통일) --
async function initExplore({ category = null, trend = null } = {}) {
  const applyPreset = () => {
    if (category !== null) {
      appState.exploreCategory = category;
      $("#explore-cat").value = category;
    }
    if (trend !== null) {
      appState.exploreTrend = trend;
      $("#explore-trend").value = trend;
    }
  };
  if (appState.exploreLoaded) {
    if (category !== null || trend !== null) {
      applyPreset();
      await loadBrands({ reset: true });
    }
    return;
  }
  appState.exploreLoaded = true;
  try {
    const data = await api("/api/brands/categories");
    appState.categories = data.categories || [];
    const sel = $("#explore-cat");
    sel.replaceChildren(el("option", { value: "" }, "분야: 전체"), ...appState.categories.map((c) => el("option", { value: c.key }, c.label)));
    applyPreset();
    await loadBrands({ reset: true });
  } catch (e) {
    $("#explore-list").replaceChildren(el("li", { class: "empty-state" }, e.message));
  }
}

function resetExploreDetail(message = "왼쪽에서 궁금한 브랜드를 눌러 보세요.", statusLabel = "골라 보세요") {
  const box = $("#brand-detail");
  const modePill = $("#detail-mode-pill");
  if (modePill) {
    modePill.className = "status-inline unv";
    modePill.textContent = statusLabel;
  }
  if (box) box.replaceChildren(el("p", { class: "empty-state" }, message));
}

function renderUnlistedDetail(u) {
  appState.selectedBrandId = "";
  appState.selectedUnlistedName = u.name;
  const box = $("#brand-detail");
  const modePill = $("#detail-mode-pill");
  modePill.className = "status-inline unv";
  modePill.textContent = "미등록 · 직접 확인";
  const maps = mapLinksForBrand(u.name, { domain: u.domain });
  box.replaceChildren(
    el(
      "div",
      { class: "row-between mb-sm" },
      el("div", {}, el("h3", { class: "detail-brand-title" }, u.name), el("span", { class: "small muted" }, u.category_label)),
      el("span", { class: "status-inline unv" }, "직접 확인")
    ),
    el("p", { class: "small muted mt-0 mb-md" }, u.reason),
    el(
      "div",
      { class: "row mb-sm" },
      ...maps.map((m) => el("a", { class: "inline-link touch-target", href: m.href, target: "_blank", rel: "noopener" }, `${m.label} ↗`))
    ),
    el(
      "button",
      {
        type: "button",
        class: "btn primary sm",
        onclick: () => {
          $("#ask-prompt").value = `${u.name} 최신 인기 정보와 실제 후기 정리해 줘`;
          navigate("ask");
        },
      },
      "AI 비서에게 조사 요청하기"
    )
  );
}

async function loadBrands({ reset = false } = {}) {
  if (reset) {
    appState.exploreOffset = 0;
    appState.exploreItems = [];
    appState.selectedBrandId = "";
    appState.selectedUnlistedName = "";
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

  // 미등록 유명 브랜드 (올리브영 등) — 클릭 시 우측 요약 패널 즉시 갱신!
  if (!appState.exploreItems.length && appState.exploreUnlisted.length) {
    ul.replaceChildren(
      ...appState.exploreUnlisted.map((u) =>
        el(
          "li",
          {},
          el(
            "button",
            {
              type: "button",
              class: `brand-explore-item${appState.selectedUnlistedName === u.name ? " is-selected" : ""}`,
              onclick: () => {
                renderUnlistedDetail(u);
                renderExploreList();
              },
            },
            el("div", {}, el("strong", {}, u.name), el("div", { class: "small muted" }, u.category_label)),
            el("span", { class: "status-inline unv" }, "직접 확인")
          )
        )
      )
    );
    if (!appState.selectedUnlistedName) renderUnlistedDetail(appState.exploreUnlisted[0]);
    return;
  }

  // 검색 결과 0건 — 좌·우 패널 상태 100% 동기화 + 검색어 지우기 버튼!
  if (!appState.exploreItems.length) {
    ul.replaceChildren(
      el(
        "li",
        { class: "empty-state" },
        el("p", { class: "mt-0 mb-sm" }, "검색 조건에 맞는 브랜드가 없어요."),
        el(
          "button",
          {
            type: "button",
            class: "btn ghost sm",
            onclick: () => {
              appState.exploreQuery = "";
              appState.exploreCategory = "";
              appState.exploreTrend = "";
              $("#explore-q").value = "";
              $("#explore-cat").value = "";
              $("#explore-trend").value = "";
              loadBrands({ reset: true });
            },
          },
          "검색어 지우기"
        )
      )
    );
    resetExploreDetail("검색 조건에 맞는 브랜드가 없어요. 검색어나 필터를 초기화해 보세요.", "결과 없음");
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
  appState.selectedUnlistedName = "";
  renderExploreList();
  const box = $("#brand-detail");
  const modePill = $("#detail-mode-pill");
  modePill.className = "status-inline info";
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
    modePill.textContent = `${b.data_mode === "live" ? "실시간 확인" : "사전 기준"}${b.week ? ` · 기준 주 ${b.week}` : ""}`;

    const s = b.summary;
    const maps = mapLinksForBrand(b.name, { domain: b.domain });
    box.replaceChildren(
      el(
        "div",
        { class: "row-between mb-sm" },
        el("div", {}, el("h3", { class: "detail-brand-title" }, b.name), el("span", { class: "small muted" }, b.category_label)),
        el("div", { class: "row" }, buildStarsSvg(b.stars || 3), el("span", { class: `status-inline ${s.trend_tone}` }, s.trend_short))
      ),
      el("div", { class: "detail-row" }, el("h4", {}, "여러 AI 추천"), el("p", {}, s.scope_text)),
      el("div", { class: "detail-row" }, el("h4", {}, "최근 흐름"), el("p", {}, s.trend_label)),
      el("div", { class: "detail-row" }, el("h4", {}, "어울리는 목적"), el("p", {}, s.intent_labels.length ? s.intent_labels.join(" · ") : "일반 추천")),
      el(
        "div",
        { class: "row mt-sm" },
        ...maps.map((m) => el("a", { class: "inline-link touch-target", href: m.href, target: "_blank", rel: "noopener" }, `${m.label} ↗`)),
        el("a", { class: "inline-link touch-target", href: b.genrank_link, target: "_blank", rel: "noopener" }, "출처 보기 ↗")
      )
    );
  } catch (e) {
    modePill.className = "status-inline danger";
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
    if (loc.route) applyRoute(loc.route, loc.planId, loc.queryParams);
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

  // STEP 1: 비서 선택 & 복사(다음 버튼 강조!) & 테스트 이동
  for (const card of document.querySelectorAll("#agent-picker [data-agent-pick]")) {
    card.addEventListener("click", () => {
      appState.selectedAgent = card.dataset.agentPick;
      renderConnectView();
    });
  }
  $("#btn-copy-setup-prompt").addEventListener("click", async (e) => {
    const ok = await copyText(buildSetupMonitorPrompt(), `복사됨 · ${agentDisplayName()} 채팅창에 붙여넣어 감시를 켜 주세요`, e.currentTarget);
    if (ok) {
      const nextBtn = $("#btn-go-step-test");
      nextBtn.classList.add("is-highlighted");
      setTimeout(() => nextBtn.classList.remove("is-highlighted"), 2600);
    }
  });
  $("#btn-go-step-test").addEventListener("click", () => navigate("test"));
  $("#btn-go-step-test-wh").addEventListener("click", () => navigate("test"));
  $("#btn-open-adv").addEventListener("click", () => {
    const adv = $("#dev-advanced");
    adv.open = true;
    adv.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  $("#btn-peek-sample").addEventListener("click", () => openSample("sample-seongsu-date"));

  // 웹훅 등록 (프론트 + 백엔드 양단 SSRF 차단!)
  $("#webhook-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("#wh-error");
    const submitBtn = $("#wh-submit");
    errEl.textContent = "";
    const urlVal = $("#wh-url").value.trim();
    const clientErr = clientValidateWebhookUrl(urlVal);
    if (clientErr) {
      errEl.textContent = clientErr;
      return;
    }
    if (!appState.key) {
      errEl.textContent = "보기 전용에서는 알림 주소를 등록할 수 없어요.";
      return;
    }
    submitBtn.disabled = true;
    try {
      const res = await api(`/api/w/${appState.code}/webhooks`, {
        method: "POST",
        auth: true,
        body: { label: $("#wh-label").value.trim() || "내 알림", url: urlVal },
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
      toast("새 키를 발급했어요. 기존 비서 감시·커넥터 주소를 새 주소로 다시 등록해 주세요.");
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
  const copyPing = (e) => copyText(buildPingTestPrompt(), "복사됨 · 비서 채팅창에 붙여넣으면 바로 연결이 확인돼요", e.currentTarget);
  $("#btn-copy-ping-prompt").addEventListener("click", copyPing);
  $("#btn-retest-copy").addEventListener("click", copyPing);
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

  // STEP 3: 요청 작성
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

  // 스마트 폴링: 연결 테스트(3초), 진행 중 요청(6초), 그 외(9초)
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
