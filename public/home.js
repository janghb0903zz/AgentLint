// 홈: 요청·결과(방법 고르기 · 둘러보기), 요청 하나의 진행과 결과, 예시, 비서 연결, 브랜드 찾기. 주소(#/…)에 따라 화면을 바꾼다.
import { $, announce, api, confirmDialog, copyButton, copyText, el, focusHeading, icon, loadHealth, renderInto, toast, whileBusy } from "./app.js";
import { createExplore } from "./explore.js";
import { carryRecord, openInstallGuide, welcomeInstall } from "./install.js";
import { AGENTS, PURPOSES, REGIONS, findingText, josa, relativeTimeKo, weekLabel } from "./plain.js";
import { CHECK_EVERY, linksFor, monitorPrompt, pingPrompt, renamePrompt, requestPrompt, revisionPrompt } from "./prompts.js";
import { renderResult } from "./result.js";
import { createSession, isRequest, parseUrl } from "./session.js";
import { createTourBack } from "./tour-back.js";

const MAX_REQUEST = 1200; // 서버의 LIMITS.MAX_REQUEST_CHARS
const MAX_ANSWER = 4000; // 서버의 LIMITS.MAX_TEXT_CHARS
const FIRST_ROWS = 5;

const session = createSession({
  api,
  storage: { getItem: (k) => localStorage.getItem(k), setItem: (k, v) => localStorage.setItem(k, v) },
  onChange: () => {
    update();
    if (!timer) schedule(); // 이 화면에서 기록을 처음 만든 때에도 주기 새로고침을 시작한다
  },
});

const VIEW = { ask: "ask", plan: "plan", example: "plan", explore: "explore", connect: "connect", test: "connect" };
const NAV = { ask: "ask", plan: "ask", example: "ask", explore: "explore", connect: "connect", test: "connect" };
let here = parseUrl(location);

const canEdit = () => session.canEdit();
const plans = () => (session.get().snapshot?.plans ?? []).filter((p) => isRequest(p) && !leaving.has(p.id));
const openTasks = (planId) => (session.get().snapshot?.tasks ?? []).filter((t) => t.plan_id === planId && t.status !== "done" && t.status !== "dismissed");
const workspace = () => session.get().snapshot?.workspace ?? null;
/** 결과에 남아 있는 '한 번 더 확인' 부탁. running이면 비서가 실제로 다시 보고 있거나 곧 가져간다. */
function recheckOf(planId) {
  const task = openTasks(planId).find((t) => t.revision_note);
  return task ? { task, running: task.status === "in_progress" || Boolean(workspace()?.monitoring_active) } : null;
}
/** 서버가 짧게 줄인 제목은 요청 전체를 보여 줄 수 있는 큰 제목에서만 다시 편다. */
function fullTitle(plan) {
  const cut = plan.title.endsWith("…") && plan.request_prompt.replace(/\s+/g, " ").startsWith(plan.title.slice(0, -1));
  return cut && plan.request_prompt.length <= 60 ? plan.request_prompt : plan.title;
}
const links = () => linksFor({ origin: location.origin, code: session.get().code, key: session.get().key });
/** 서버에 저장된 비서. 아직 고른 적이 없으면 "" */
const savedAgent = () => {
  const saved = workspace()?.preferred_agent;
  return AGENTS[saved] ? saved : saved ? "other" : "";
};
let choosing = 0; // 비서를 고르고 서버에 저장하는 중인 횟수. 그동안에는 방금 고른 비서를 먼저 쓴다.
const agentKey = () => (choosing ? "" : savedAgent()) || $("input[name=agent]:checked").value;
/** 비서가 이 기록에 한 번이라도 들어왔는지. 앱을 켰을 때 연결 화면부터 열지 정하는 데만 쓴다. */
const connected = () => Boolean(workspace()?.agent_verified);
/** 비서가 지금 새 요청을 스스로 확인하고 있는지. 메뉴의 점과 요청 화면의 연결 안내가 이 한 가지 기준을 함께 본다. */
const live = () => Boolean(workspace()?.monitoring_active);
/** 내 기록을 실제로 확인하고 있는 비서의 이름 */
const agentName = () => workspace()?.last_poll_agent || workspace()?.last_agent_name || AGENTS[agentKey()];

const retryNote = (text, run = () => session.load()) =>
  el("div", { class: "note warn" }, el("p", {}, text), el("div", { class: "actions" }, el("button", { type: "button", class: "btn", onclick: (e) => whileBusy(e.currentTarget, run) }, "다시 불러오기")));

// ---- 주소와 화면 -----------------------------------------------------------
const scrolls = new Map(); // 주소별로 읽던 위치. 뒤로 가기 때 되돌린다.
let forward = false; // 링크나 버튼으로 옮겨 가는 중이면 참, 뒤로·앞으로 가기면 거짓
// 둘러보기의 예시에서 연 예시 결과는 뒤로 가기로 둘러보기의 같은 단계에 돌아온다. 이 탭의 저장소에 남겨 새로 고쳐도 이어진다.
const tourBack = createTourBack({
  history,
  storage: { getItem: (k) => sessionStorage.getItem(k), setItem: (k, v) => sessionStorage.setItem(k, v), removeItem: (k) => sessionStorage.removeItem(k) },
});

/** 화면을 바로 바꾼다. 돌아온 뒤에는 새 화면이 그려져 있으므로 이어서 초점을 옮겨도 된다. state는 새 방문 기록에 함께 적는다. */
function go(hash, state = null) {
  forward = true;
  if (location.hash !== hash) history.pushState(state, "", hash);
  moveTo();
}

function moveTo() {
  const before = here;
  here = parseUrl(location);
  // 둘러보기는 연 화면에 딸려 있다. 다른 화면으로 옮겨 가면(뒤로·앞으로 가기 포함) 닫되 남겨 둔 것은 지우지 않는다. 돌아오면 아래에서 다시 연다.
  if (tour.open) tour.close();
  if (VIEW[here.route] !== "connect") watching = false; // 연결 화면을 떠나면 연결되는 순간을 지켜보지 않는다(연결 완료 팝업)
  pickMode();
  const back = forward ? null : (scrolls.get(location.hash) ?? 0);
  forward = false;
  if (before.route === "explore" && here.route !== "explore") explore.leave();
  update();
  schedule();
  // 브랜드 찾기 안에서 시트를 열고 닫는 것은 화면을 옮긴 것이 아니다. 보던 목록을 그대로 둔다.
  if (before.route === "explore" && here.route === "explore") return;
  // #/test-agent는 연결 단계를 숨기고 점검 목록만 맨 위에 보여 주므로 따로 굴리지 않는다.
  window.scrollTo(0, back ?? 0);
  focusHeading();
  // 뒤로·앞으로 가기(back이 있음)로 둘러보기를 보던 화면에 돌아왔으면 같은 단계로 다시 연다. 링크·버튼으로 연 화면에는 띄우지 않는다.
  // 제목에 초점을 둔 뒤에 열어야 둘러보기를 닫을 때 초점이 이 화면의 제목으로 돌아온다.
  if (back !== null) reopenTour();
}

// 연결 없이 쓰기로 했는지. 이 기기에만 남긴다.
const ALONE_KEY = "agentlint:alone";
// 첫 그림의 data-linked는 비서가 지금 확인하고 있으면 "yes"가 먼저라, 연결 없이 쓰기로 한 것은 저장소에서 따로 읽는다.
let alone = (() => {
  try {
    return Boolean(localStorage.getItem(ALONE_KEY));
  } catch {
    return document.documentElement.dataset.linked === "alone";
  }
})();
function setAlone(on) {
  alone = on;
  try {
    if (on) localStorage.setItem(ALONE_KEY, "1");
    else localStorage.removeItem(ALONE_KEY);
  } catch {}
}
/**
 * 연결 없이 쓰기로 한다. 요청 화면 맨 위의 방법 고르기 두 장이 다음에 열 때도 한 줄로 줄어 있고,
 * '받은 AI 답변 바로 검수하기' 탭이 골라진 채로 열린다(새로 고쳐도 같다. renderAsk·boot.js).
 */
function chooseAlone() {
  setAlone(true);
  mode = "check";
  picked = true;
  setAfterLink(false);
}
function useAlone() {
  chooseAlone();
  go("#/ask");
}
// 이번에 방법을 골랐는지(카드나 탭을 누름). 단계 표시가 '방법 고르기'에서 둘째 단계로 넘어간다.
let picked = false;
// '비서 연결'을 골라 연결 화면으로 간 참인지. 연결이 확인되면 '질문 만들기'가 골라진 요청 화면으로 이어 준다.
// 비서 앱에 연결 문장을 붙여 넣고 돌아오는 사이 휴대폰이 탭을 새로 열 수 있어서, 이 탭의 저장소(sessionStorage)에도 남긴다.
const AFTER_KEY = "agentlint:after-link";
let afterLink = (() => {
  try {
    return Boolean(sessionStorage.getItem(AFTER_KEY));
  } catch {
    return false;
  }
})();
function setAfterLink(on) {
  afterLink = on;
  try {
    if (on) sessionStorage.setItem(AFTER_KEY, "1");
    else sessionStorage.removeItem(AFTER_KEY);
  } catch {}
}
/** 비서 연결을 마쳤다. 연결 화면으로 이어 주던 표시를 지우고, 연결 없이 쓰던 사람도 이제 연결해서 쓰는 것으로 본다. */
function linkDone() {
  setAfterLink(false);
  setAlone(false);
}

/** 지금 화면의 주소에서 열쇠만 뺀 것 */
function cleanHash() {
  const query = String(here.params) && `?${here.params}`;
  const path = { connect: "connect-agent", test: "test-agent" }[here.route] ?? here.route;
  return `#/${path}${here.id ? `/${encodeURIComponent(here.id)}` : ""}${query}`;
}

function setTitle(text) {
  const next = `${text} · 핀셋`;
  if (document.title !== next) document.title = next;
}

/** 지금 화면을 상태에 맞게 다시 그린다. 바뀐 것이 없으면 아무 일도 하지 않는다. */
function update() {
  const s = session.get();
  document.documentElement.dataset.view = VIEW[here.route];
  // 같은 연결 화면이라도 #/test-agent는 지금 연결 상태만 본다(연결 단계는 #/connect-agent). 첫 그림 전에는 boot.js가 정한다.
  if (here.route === "test") document.documentElement.dataset.sub = "test";
  else delete document.documentElement.dataset.sub;
  for (const a of document.querySelectorAll("[data-nav]")) {
    if (a.dataset.nav === NAV[here.route]) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  const known = s.state === "ready" || s.state === "none";
  const active = known && live();
  for (const n of document.querySelectorAll("[data-dot]")) {
    n.classList.toggle("known", known);
    n.classList.toggle("on", active);
  }
  for (const n of document.querySelectorAll("[data-dot-text]")) n.textContent = !known ? "" : active ? " (연결됨)" : " (연결 안 됨)";
  // 요청 화면의 연결 안내는 메뉴의 점과 같은 기준(active)만 본다. 비서가 주소를 한 번 열었을 뿐이면 '연결됐어요'라고 하지 않는다.
  let stay = false;
  if (known) {
    const { dataset } = document.documentElement;
    const linked = active ? "yes" : alone ? "alone" : "";
    // 요청 화면에서 안내를 보고 있을 때 연결되면, 다른 화면으로 갈 때까지 자리를 남겨 요청 칸이 튀지 않게 한다.
    stay = linked === "yes" && !dataset.linked && VIEW[here.route] === "ask";
    if (linked && !stay) dataset.linked = linked;
    else delete dataset.linked;
  }
  // 기록을 바꾸거나 다시 불러오는 동안에도 앞 기록의 '연결됐어요'가 남지 않게, 모를 때는 늘 끈다.
  $("#ask-link").classList.toggle("done", stay);
  $("#offline").hidden = !(s.state === "ready" && s.failures >= 2);
  if (canEdit()) carryRecord(links().owner);
  // 왼쪽 위 뒤로 가기: 둘러보기의 예시에서 연 예시 결과면 그 둘러보기로 돌아가고, 아니면(요청 하나, 주소로 바로 연 예시) 요청·결과로 간다.
  const backText = here.route === "example" && tourBack.canReturn() ? "예시로 돌아가기" : "요청·결과";
  if ($("#plan-back").textContent !== backText) $("#plan-back").textContent = backText;

  if (here.route === "ask") renderAsk();
  else if (here.route === "plan") renderPlan();
  else if (here.route === "example") renderExample();
  else if (here.route === "explore") {
    setTitle("브랜드 찾기");
    explore.show();
  } else renderConnect();
  noticeArrivals();
}

// ---- 요청 화면 -------------------------------------------------------------
/** 요청 하나의 상태를 목록과 화면에서 같은 말로 쓴다. */
function planState(plan) {
  if (plan.stage !== "done") {
    if (openTasks(plan.id).some((t) => t.status === "in_progress")) return { label: "조사하는 중", tone: "" };
    if (!canEdit()) return { label: "답을 기다리는 중", tone: "" };
    return workspace()?.monitoring_active ? { label: "비서가 곧 가져가요", tone: "" } : { label: "비서에게 보내 주세요", tone: "warn" };
  }
  if (recheckOf(plan.id)?.running) return { label: "한 번 더 확인 중", tone: "" };
  const d = plan.decision;
  if (!d?.total_candidates) return { label: "답 확인 필요", tone: "warn", mark: "bang" };
  return d.top_picks.length ? { label: "결과 나옴", tone: "pass", mark: "check" } : { label: "확인 더 필요", tone: "warn", mark: "bang" };
}

let showAll = false;
function renderAsk() {
  const s = session.get();
  setTitle("요청·결과");
  const viewOnly = session.viewOnly();
  const lost = s.state === "missing";
  document.documentElement.toggleAttribute("data-only", viewOnly);
  if (s.keyRejected) $("#ask-only-text").textContent = "링크에 든 열쇠가 바뀌어서 보기 전용으로 열었어요. 새 전용 링크로 다시 열어 주세요.";
  const blocked = lost && Boolean(here.code);
  $("#ask-next").hidden = $("#ask-start").hidden = blocked;
  // '비서 연결'을 골라 연결하고 돌아왔으면 '질문 만들기'가 골라진 채로 연다(연결 화면의 toAsk와 같은 일).
  if (afterLink && live()) {
    linkDone();
    mode = "ask";
    picked = true;
  }
  // 탭을 직접 고르지 않았으면 연결 없이 쓰는 중일 때 '받은 AI 답변 바로 검수하기', 아니면 '원하는 조건으로 질문 만들기'를 골라 둔다.
  // 연결 없이 쓰기는 이 기기에 남으므로 다시 와도, 새로 고쳐도 같다. 기록을 불러오는 동안에는 첫 그림(boot.js의 data-tab)을 그대로 둔다.
  if (!picked && (s.state === "ready" || s.state === "none")) mode = alone && !live() ? "check" : "ask";
  showMode(blocked);

  renderInto($("#ask-notice"), [lost, here.code], () => {
    if (lost && here.code) {
      return el("div", { class: "note warn" }, el("p", {}, "이 주소의 기록을 찾지 못했어요. 링크가 잘리지 않았는지 확인해 주세요."), el("p", {}, el("a", { class: "link", href: "/" }, "내 기록으로 가기")));
    }
    return lost ? el("p", { class: "note warn" }, "저장해 둔 기록을 서버에서 찾지 못했어요. 새로 요청하면 빈 기록으로 시작해요.") : null;
  });

  $("#ask-next").textContent =
    mode === "check"
      ? "요청문을 복사하지 않아도 돼요. 붙여 넣은 답을 바로 추천 기록과 맞춰 봐요. 가입하지 않아도 돼요."
      : live()
        ? `${josa(agentName(), "이", "가")} ${CHECK_EVERY} 새 요청을 확인하고 있어요. 조건을 적으면 스스로 가져가서 검수까지 이어져요.`
        : "누르면 AI에게 보낼 질문을 만들어 드려요. 가입하지 않아도 돼요.";

  $("#mine-title").textContent = viewOnly ? "요청" : "내 요청";
  const list = plans();
  const waiting = s.state === "loading";
  const failed = s.state === "error";
  if (!waiting) document.documentElement.removeAttribute("data-rows"); // 자리 잡기는 불러올 때까지만
  $("#mine").classList.toggle("on", waiting ? Boolean(document.documentElement.dataset.rows) : failed || list.length > 0);
  if (waiting) {
    const n = Number(document.documentElement.dataset.rows ?? 0);
    renderInto($("#mine-list"), ["loading", n], () => el("div", { "aria-hidden": "true" }, Array.from({ length: n }, () => el("div", { class: "skeleton row" }))));
    return;
  }
  if (failed) {
    renderInto($("#mine-list"), ["error", s.error.message], () => retryNote(`내 요청을 불러오지 못했어요. 지워진 것은 아니에요. ${s.error.message}`));
    return;
  }
  const rows = (showAll ? list : list.slice(0, FIRST_ROWS)).map((p) => ({ id: p.id, title: p.title, sub: p.stage === "done" ? findingText(p.decision) : p.request_prompt, state: planState(p) }));
  renderInto($("#mine-list"), [rows, list.length], () => [
    el(
      "ul",
      { class: "rows" },
      rows.map((r) =>
        el(
          "li",
          {},
          el(
            "a",
            { class: "row-link", href: `#/plan/${r.id}`, "data-focus": r.id },
            el("span", {}, el("strong", { class: "clip" }, r.title), el("span", { class: "sub clip" }, r.sub)),
            el("span", { class: `state ${r.state.tone}` }, r.state.mark && icon(r.state.mark, "mark"), r.state.label)
          )
        )
      )
    ),
    list.length > rows.length &&
      el(
        "button",
        {
          type: "button",
          class: "btn quiet",
          "data-focus": "more",
          onclick: () => {
            showAll = true;
            renderAsk();
          },
        },
        "이전 요청 모두 보기"
      ),
  ]);
}

/** 글자 수를 세고, 넘치면 자르지 않고 알린다. */
function countChars(area, out, max) {
  const show = () => {
    const n = area.value.trim().length;
    out.textContent = `${n.toLocaleString("ko-KR")} / ${max.toLocaleString("ko-KR")}`;
    out.classList.toggle("over", n > max);
  };
  area.addEventListener("input", show);
  show();
  return show;
}

function fieldError(area, out, message) {
  out.textContent = message;
  if (message) area.setAttribute("aria-invalid", "true");
  else area.removeAttribute("aria-invalid");
  if (message) area.focus();
}

const showRequestCount = countChars($("#ask-prompt"), $("#ask-count"), MAX_REQUEST);
$("#ask-prompt").addEventListener("input", () => $("#ask-error").textContent && fieldError($("#ask-prompt"), $("#ask-error"), ""));
$("#ask-region").append(...Object.entries(REGIONS).map(([value, label]) => el("option", { value }, label)));

function prefill({ prompt = "", purpose = "", region = "" }) {
  $("#ask-prompt").value = prompt;
  $("#ask-form").elements.purpose.value = purpose in PURPOSES ? purpose : "";
  $("#ask-region").value = region in REGIONS ? region : "";
  showRequestCount();
  mode = "ask"; // 조건을 채운 칸이 보이게 '질문 만들기' 갈래로 연다
  picked = true;
  go("#/ask");
  $("#ask-prompt").focus();
}

$("#ask-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const area = $("#ask-prompt");
  const error = $("#ask-error");
  const prompt = area.value.trim();
  if (prompt.length < 4) return fieldError(area, error, "어떤 곳을 찾는지 조금만 더 적어 주세요.");
  if (prompt.length > MAX_REQUEST) return fieldError(area, error, "글이 길어요. 꼭 필요한 조건만 남겨 주세요.");
  fieldError(area, error, "");
  await whileBusy($("#ask-submit"), async () => {
    try {
      // 아직 불러오는 중이면 끝날 때까지 기다렸다가 보낸다.
      const s = await session.ensure();
      const { plan, task } = await api(`/api/w/${s.code}/requests`, { method: "POST", key: s.key, body: { prompt, purpose: e.target.elements.purpose.value, region: $("#ask-region").value } });
      e.target.reset();
      showRequestCount();
      s.snapshot.plans.unshift(plan);
      s.snapshot.tasks.unshift(task);
      go(`#/plan/${plan.id}`);
      session.load();
    } catch (err) {
      error.textContent = err.message;
    }
  });
});

// ---- 시작하는 두 갈래: 조건으로 질문 만들기(ask) · 받은 답 바로 검수하기(check) -----------
// 이미 AI 답을 받은 사람은 조건 적기와 요청문 복사를 건너뛴다. 주소 #/ask?mode=check로도 바로 연다.
// 처음 고른 탭은 첫 그림(boot.js의 data-tab)과 같다. 연결 없이 쓰는 중이면 check다.
let mode = document.documentElement.dataset.tab === "check" ? "check" : "ask";
const modeTabs = [...document.querySelectorAll("[data-mode]")];

/** 주소에 mode가 있으면 그 갈래로 연다. 화면을 옮길 때만 읽으므로, 탭을 바꾼 뒤 주기 새로고침이 와도 되돌리지 않는다. */
function pickMode() {
  if (here.route !== "ask" || !here.params.has("mode")) return;
  mode = here.params.get("mode") === "check" ? "check" : "ask";
  picked = true;
}

/**
 * 고른 갈래의 탭과 입력 칸만 보인다. 단계 표시는 방법 고르기 → 조건 적기(바로 검수면 답 붙여 넣기) → 실행 전 검수.
 * 방법을 아직 고르지 않은 처음 온 사람에게만 '방법 고르기'가 지금 할 단계다.
 */
function showMode(blocked = false) {
  document.documentElement.dataset.tab = mode; // 고른 탭. 첫 그림 전에는 boot.js가 정한다(style.css).
  for (const t of modeTabs) {
    const on = t.dataset.mode === mode;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
  }
  $("#ask-modes").hidden = blocked;
  $("#ask-form").hidden = blocked || mode !== "ask";
  $("#direct-form").hidden = blocked || mode !== "check";
  const fill = mode === "check" ? "답 붙여 넣기" : "조건 적기";
  if ($("#flow-fill").textContent !== fill) $("#flow-fill").textContent = fill;
  const now = picked || alone || live() ? 1 : 0;
  document.querySelectorAll(".flow li").forEach((li, i) => (i === now ? li.setAttribute("aria-current", "step") : li.removeAttribute("aria-current")));
}

function setMode(next) {
  mode = next === "check" ? "check" : "ask";
  picked = true;
  renderAsk();
}
for (const t of modeTabs) {
  t.addEventListener("click", () => setMode(t.dataset.mode));
  // 탭 목록은 화살표로 옮겨 다닌다
  t.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const i = modeTabs.indexOf(t);
    const next = modeTabs[e.key === "Home" ? 0 : e.key === "End" ? modeTabs.length - 1 : (i + step + modeTabs.length) % modeTabs.length];
    setMode(next.dataset.mode);
    next.focus();
  });
}

/** 다른 답을 바로 검수하러 요청 화면으로 간다 */
function startCheck() {
  mode = "check";
  picked = true;
  go("#/ask");
  $("#direct-text").focus();
}

// ---- 1단계 방법 고르기: 비서 연결 / 연결 없이 --------------------------------------
// '연결 없이'는 연결 없이 쓰기로 정하고(다음에는 한 줄로 줄어 있다) 받은 답을 붙여 넣는 칸을 바로 연다.
function pickPaste() {
  chooseAlone();
  startCheck();
  $("#direct-form").scrollIntoView({ block: "nearest" });
}
$("#ask-check-go").addEventListener("click", pickPaste);
// '비서 연결'은 연결 화면으로 가기 전에 두 단계를 예시로 먼저 보여 준다(둘러보기). 다 보거나 건너뛰면 연결 화면으로 간다.
$("#ask-link-go").addEventListener("click", () => openTour("connect"));
$("#start-link").addEventListener("click", () => openTour("connect"));
$("#tour-open").addEventListener("click", () => openTour(""));

/** 연결 화면으로 간다. 연결이 확인되면 '질문 만들기'가 골라진 요청 화면으로 이어 준다(toAsk). */
function goConnect() {
  picked = true;
  setAfterLink(true);
  go("#/connect-agent");
}

/**
 * 연결을 마치고 요청 화면으로. '원하는 조건으로 질문 만들기' 탭이 골라진 채로 열고, 탭을 한 번 살짝 반짝여 눈에 띄게 한다.
 * 초점도 그 탭에 둔다. 화면 읽기 프로그램이 '골라진 탭'이라고 읽어 주고, 키보드로는 바로 아래 조건 칸으로 넘어간다.
 */
function toAsk() {
  linkDone();
  mode = "ask";
  picked = true;
  go("#/ask");
  const tab = $("#mode-ask");
  tab.classList.remove("nudge");
  void tab.offsetWidth; // 같은 움직임을 다시 시작한다
  tab.classList.add("nudge");
  $("#ask-modes").scrollIntoView({ block: "nearest" });
  tab.focus({ preventScroll: true });
}
$("#mode-ask").addEventListener("animationend", (e) => e.currentTarget.classList.remove("nudge"));

// ---- 연결 완료 팝업(#linked): 연결이 확인되면 저절로 옮기지 않고 '원하는 조건으로 질문 만들기'로 넘어갈지 묻는다 ----
// 요청 화면에서 '비서 연결'을 골라 왔거나(afterLink) 연결 화면에서 연결 전 상태를 본 뒤에 연결됐을 때 한 번만 띄운다.
// 이미 연결된 사람이 메뉴로 연결 화면에 들어오면 띄우지 않는다. 나중에 하기·닫기(×)·Esc·바깥 누르기로 닫으면 연결 화면에 남는다.
const linkedBox = $("#linked");
let watching = false; // 연결 화면에서 아직 연결되지 않은 상태를 봤는지. 연결되는 순간을 알아본다.

function offerAsk() {
  if ($("dialog[open]")) return; // 다른 창(둘러보기·확인 창·홈 화면 추가)이 떠 있으면 닫힌 뒤 다음 새로고침 때 띄운다
  watching = false;
  linkDone();
  const name = agentName();
  $("#linked-title").textContent = `${josa(name, "과", "와")} 연결됐어요`;
  $("#linked-text").textContent = `이제 원하는 조건을 적으면 ${josa(name, "이", "가")} 스스로 가져가서 검수까지 이어져요.`;
  linkedBox.showModal();
  $("#linked-go").focus(); // 가장 할 만한 일에 초점. Enter 한 번으로 넘어간다.
}
$("#linked-go").addEventListener("click", () => {
  linkedBox.close();
  toAsk();
});
$("#linked-later").addEventListener("click", () => linkedBox.close());
$("#linked-close").addEventListener("click", () => linkedBox.close());
linkedBox.addEventListener("click", (e) => e.target === linkedBox && linkedBox.close()); // 바깥 어두운 곳. Esc는 브라우저가 닫는다.

// ---- 둘러보기: 연결하기 전에 두 단계를 '다음'으로 넘기며 예시로 본다 ----------------------
// 1 조건을 적으면 검수용 질문이 만들어진다 → 2 비서가 가져가서 찾아 오면 검수 결과가 온다.
// then이 "connect"면 마지막 '연결하러 가기'나 '건너뛰기'가 연결 화면으로 간다. 닫기(×, Esc)는 고르지 않은 것으로 보고 그 자리에 둔다.
// 둘째 단계의 예시 링크로 예시 결과에 갔다가 뒤로 가기(왼쪽 위 링크든 브라우저든)로 오면 같은 단계, 같은 then으로 다시 연다(tourBack).
const tour = $("#tour");
const tourSteps = [...tour.querySelectorAll(".tour-step")];
let tourAt = 0;
let tourThen = "";

function showTourStep(i, focus = true) {
  tour.dataset.dir = i < tourAt ? "back" : "next";
  tourAt = i;
  tourSteps.forEach((s, n) => (s.hidden = n !== i));
  $("#tour-count").textContent = `${i + 1} / ${tourSteps.length}`;
  tour.querySelectorAll(".tour-dots i").forEach((d, n) => d.classList.toggle("on", n === i));
  $("#tour-prev").hidden = i === 0;
  const last = i === tourSteps.length - 1;
  $("#tour-next").textContent = !last ? "다음" : tourThen === "connect" ? "연결하러 가기" : "다 봤어요";
  $("#tour-body").scrollTop = 0;
  if (focus) tourSteps[i].querySelector("h2").focus({ preventScroll: true });
}

/** at: 처음 보여 줄 단계. 뒤로 가기로 돌아와 다시 열 때만 0이 아니다. */
function openTour(then, at = 0) {
  if (tour.open) return;
  tourThen = then;
  $("#tour-skip").textContent = then === "connect" ? "건너뛰고 연결하기" : "건너뛰기";
  tourAt = at;
  showTourStep(at, false);
  tour.showModal();
  tourSteps[at].querySelector("h2").focus({ preventScroll: true });
}

/** 뒤로 가기로 둘러보기를 보던 화면에 돌아왔으면, 남겨 둔 단계와 then, 읽던 위치 그대로 다시 연다. */
function reopenTour() {
  const back = tourBack.restore();
  if (!back || $("dialog[open]")) return;
  openTour(back.then, tourSteps[back.at] ? back.at : 0);
  $("#tour-body").scrollTop = back.top;
}

/** 사용자가 닫았다(×·바깥). 남겨 둔 것을 지워 뒤로 가기로 되살리지 않는다. */
function closeTour() {
  tourBack.forget();
  tour.close();
}

/** 다 봤거나 건너뛰었다. 닫으면 브라우저가 초점을 연 버튼으로 돌려주고, 연결 화면으로 가면 그 화면의 제목으로 옮긴다. */
function finishTour() {
  const then = tourThen;
  tourBack.forget(); // 연결 화면에서 뒤로 가기를 눌러도 둘러보기를 되살리지 않는다
  tour.close();
  if (then === "connect") goConnect();
}
$("#tour-next").addEventListener("click", () => (tourAt < tourSteps.length - 1 ? showTourStep(tourAt + 1) : finishTour()));
$("#tour-prev").addEventListener("click", () => showTourStep(Math.max(0, tourAt - 1)));
$("#tour-skip").addEventListener("click", finishTour);
$("#tour-close").addEventListener("click", closeTour);
tour.addEventListener("cancel", () => tourBack.forget()); // Esc·안드로이드 뒤로 가기로 닫을 때
tour.addEventListener("close", () => tour.open || (tourThen = "")); // close는 늦게 온다. 그사이 뒤로 가기로 다시 열었으면 그대로 둔다.
tour.addEventListener("click", (e) => {
  if (e.target === tour) return closeTour(); // 바깥 어두운 곳
  // 예시 결과 보기(#/example/…): 지금 단계와 then, 읽던 위치를 남기고 둘러보기를 닫은 뒤 그 주소로 간다.
  // tourThen은 close 때 지워지므로 닫기 전에 남긴다. 새 탭으로 여는 클릭은 브라우저에 맡긴다.
  const a = e.target.closest?.('a[href^="#/"]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  const state = tourBack.leave({ then: tourThen, at: tourAt, top: $("#tour-body").scrollTop });
  tour.close();
  go(a.hash, state);
});
tour.addEventListener("keydown", (e) => {
  if (e.target.closest("a, button, input, textarea, select")) return;
  const next = tourAt + ({ ArrowRight: 1, ArrowLeft: -1 }[e.key] ?? 0);
  if (next !== tourAt && next >= 0 && next < tourSteps.length) showTourStep(next);
});

// 붙여 넣은 답을 요청 없이 바로 확인한다. 기존 붙여 넣기와 같은 주소(/plans, manual)를 쓰고, 결과는 요청 하나의 화면이 그대로 그린다.
const directArea = $("#direct-text");
const showDirectCount = countChars(directArea, $("#direct-count"), MAX_ANSWER);
directArea.addEventListener("input", () => $("#direct-error").textContent && fieldError(directArea, $("#direct-error"), ""));
$("#direct-region").append(...Object.entries(REGIONS).map(([value, label]) => el("option", { value }, label)));
$("#direct-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const error = $("#direct-error");
  const text = directArea.value.trim();
  if (!text) return fieldError(directArea, error, "AI에게 받은 답을 붙여 넣어 주세요.");
  if (text.length > MAX_ANSWER) return fieldError(directArea, error, "글이 길어요. 후보 이름과 설명이 있는 부분만 남겨 주세요.");
  fieldError(directArea, error, "");
  await whileBusy($("#direct-submit"), async () => {
    try {
      const s = await session.ensure();
      const { plan } = await api(`/api/w/${s.code}/plans`, { method: "POST", key: s.key, body: { text, purpose: e.target.elements.purpose.value, region: $("#direct-region").value, manual: true } });
      e.target.reset();
      showDirectCount();
      s.snapshot.plans.unshift(plan);
      go(`#/plan/${plan.id}`);
      announce(findingText(plan.decision));
      session.load();
    } catch (err) {
      error.textContent = err.message;
    }
  });
});

// ---- 요청 하나 -------------------------------------------------------------
const drafts = new Map(); // 붙여 넣다 만 답. 다른 요청을 보고 와도 남아 있게 한다.
let pasteFor = "";

const facts = (pairs) => el("dl", { class: "facts-list" }, pairs.filter(([, v]) => v).map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v))));

/** 요청이 길면 앞부분만 보여 준다. 아래 버튼들이 화면 밖으로 밀려나지 않는다. */
function requestText(text) {
  if (text.length <= 160) return text;
  return [el("p", { class: "excerpt" }, `${text.slice(0, 120).trim()}…`), el("details", { class: "fold", "data-fold": "request" }, el("summary", { "data-focus": "request" }, "요청 전체 보기"), el("p", {}, text))];
}

/** 목적·지역을 사용자가 고른 것인지, 글에서 짐작한 것인지 함께 보여 준다. */
function choiceText(label, source) {
  if (!label) return "";
  return source === "auto" ? `${label} (글에서 짐작했어요)` : label;
}

/** mode: send(직접 보내기) · auto(비서가 가져갔거나 곧 가져감) · retry(답을 다시 받기) · 빈 값이면 숨긴다 */
function showWait(mode) {
  const wait = $("#plan-wait");
  const fold = $("#wait-fold");
  if (!mode && wait.contains(document.activeElement)) focusHeading(); // 답이 도착해 입력칸이 없어져도 초점을 잃지 않게 한다
  wait.hidden = !mode;
  if (!mode || (wait.dataset.mode === mode && wait.dataset.plan === here.id)) return;
  // 보고 있던 화면에서는 저절로 접지 않는다. 쓰던 답과 초점이 함께 사라진다.
  if (mode !== "auto") fold.open = true;
  else if (wait.dataset.plan !== here.id) fold.open = Boolean(drafts.get(here.id));
  wait.dataset.mode = mode;
  wait.dataset.plan = here.id;
}

const skeleton = () => el("div", { class: "stack loading", "aria-hidden": "true" }, el("div", { class: "skeleton line" }), ...Array.from({ length: 3 }, () => el("div", { class: "skeleton row" })));

function planMessage(title, body) {
  $("#plan-title").textContent = title;
  setTitle(title);
  showWait("");
  renderInto($("#plan-result"), ["message", title], () => body());
  renderInto($("#plan-side"), "", () => null);
}

let repasting = ""; // 결과가 있어도 답을 다시 붙여 넣겠다고 한 요청

/** 답에 있었지만 이름을 읽지 못한 항목. 말없이 빠뜨리지 않고, 다시 받을 길을 함께 보여 준다. */
function unreadNote(plan) {
  const { unread } = plan.result;
  return el(
    "div",
    { class: "note" },
    el("p", {}, el("strong", {}, "이름을 읽지 못해 확인하지 않은 항목이 있어요")),
    el("ul", { class: "unread" }, unread.map((u) => el("li", {}, u))),
    canEdit() && el("p", {}, "비서에게 이름만 따로 적어 달라고 부탁하면 확인할 수 있어요."),
    canEdit() &&
      el(
        "div",
        { class: "actions" },
        copyButton("부탁할 문장 복사", { "data-focus": "rename", text: () => renamePrompt({ unread, plan, links: links(), agentKey: agentKey() }), message: "복사했어요. 비서 채팅창에 붙여 넣어 주세요." }),
        el(
          "button",
          {
            type: "button",
            class: "btn",
            "data-focus": "repaste",
            onclick: () => {
              repasting = plan.id;
              renderPlan();
              pasteArea.focus();
            },
          },
          "받은 답 붙여 넣기"
        )
      )
  );
}

function renderPlan() {
  const s = session.get();
  if (s.state === "loading") {
    $("#plan-title").textContent = "요청을 불러오고 있어요";
    showWait("");
    renderInto($("#plan-result"), "loading", skeleton);
    renderInto($("#plan-side"), "", () => null);
    return;
  }
  if (s.state === "error") return planMessage("요청을 불러오지 못했어요", () => retryNote(`지워진 것은 아니에요. ${s.error.message}`));
  const plan = plans().find((p) => p.id === here.id);
  if (!plan) {
    return planMessage("요청을 찾지 못했어요", () => el("div", { class: "stack-sm" }, el("p", { class: "muted" }, "지웠거나 다른 기록에 있는 요청이에요."), el("p", {}, el("a", { class: "btn", href: "#/ask" }, "내 요청 보기"))));
  }

  $("#plan-title").textContent = fullTitle(plan);
  setTitle(fullTitle(plan));
  const found = Boolean(plan.decision?.total_candidates);

  if (plan.stage === "done") {
    const again = recheckOf(plan.id);
    const name = again?.task.claimed_by || agentName();
    renderInto($("#plan-result"), [plan.id, plan.result, plan.decision, plan.plan_text, again?.task.revision_note, again?.running, name, canEdit()], () => [
      again?.running && el("div", { class: "note" }, el("strong", {}, `${josa(name, "이", "가")} 한 번 더 확인하고 있어요`), el("p", {}, "새 답이 올라오면 결과가 바뀌어요. 지금 결과로 골라도 괜찮아요.")),
      ...renderResult(plan.result, plan.decision),
      // 후보를 하나도 찾지 못했어도 읽지 못한 줄은 보여 준다. 말없이 사라지면 왜 결과가 비었는지 알 수 없다.
      plan.result?.unread?.length > 0 && unreadNote(plan),
      again &&
        !again.running &&
        plan.decision?.excluded.length > 0 &&
        canEdit() &&
        el(
          "div",
          { class: "note" },
          el("p", {}, `확인이 더 필요한 ${plan.decision?.unit === "개" ? "것" : "곳"}은 비서에게 한꺼번에 다시 물어볼 수 있어요. 새 답이 올라오면 결과가 바뀌어요.`),
          el("div", { class: "actions" }, copyButton("다시 물어볼 문장 복사", { "data-focus": "again-all", text: () => revisionPrompt({ task: again.task, links: links(), agentKey: agentKey() }), message: "복사했어요. 비서 채팅창에 붙여 넣어 주세요." }))
        ),
      plan.plan_text && el("details", { class: "fold", "data-fold": "answer" }, el("summary", { "data-focus": "answer" }, "비서가 준 답 그대로 보기"), el("pre", { class: "quote-box", tabindex: "0" }, plan.plan_text)),
    ]);
    showWait((!found || repasting === plan.id) && canEdit() ? "retry" : "");
  } else {
    renderInto($("#plan-result"), "", () => null);
    renderWait(plan, openTasks(plan.id)[0] ?? null);
  }
  // 요청 없이 답만 붙여 넣은 결과(바로 검수)에는 보낼 요청문이 없다. 요청문 복사와 보내기 단계를 숨기고 붙여 넣기만 남긴다.
  const direct = !plan.request_prompt;
  $("#step-copy").hidden = $("#step-send").hidden = direct;
  $("#wait-summary").textContent = direct ? "받은 답 다시 붙여 넣기" : "직접 보내거나 받은 답 붙여 넣기";
  showPaste(plan.id, found);
  renderSide(plan);
}

function renderWait(plan, task) {
  const ws = workspace();
  const auto = canEdit() && (task?.status === "in_progress" || ws.monitoring_active);
  let title = "비서에게 보내 주세요";
  let sub = "요청을 저장했어요. 아래 순서대로 보내면 돼요.";
  if (!canEdit()) {
    title = "비서의 답을 기다리고 있어요";
    sub = "답이 올라오면 이 화면이 결과로 바뀌어요.";
  } else if (task?.status === "in_progress") {
    const late = Date.now() - Date.parse(task.updated_at) > 15 * 60 * 1000;
    title = `${josa(task.claimed_by || agentName(), "이", "가")} 조사하고 있어요`;
    sub = late ? `${relativeTimeKo(task.updated_at)}에 시작했어요. 너무 오래 걸리면 아래에서 요청문을 다시 보내 주세요.` : "답이 올라오면 이 화면이 결과로 바뀌어요. 창을 닫았다가 나중에 와도 돼요.";
  } else if (ws.monitoring_active) {
    title = `${josa(agentName(), "이", "가")} 곧 가져가요`;
    sub = `${CHECK_EVERY} 새 요청을 확인하고 있어요. 기다리지 않으려면 아래에서 바로 보낼 수 있어요.`;
  }
  // 같은 글을 다시 넣으면 화면 읽기 프로그램이 되풀이해 읽는다. 바뀐 때만 넣는다.
  if ($("#wait-title").textContent !== title) $("#wait-title").textContent = title;
  if ($("#wait-sub").textContent !== sub) $("#wait-sub").textContent = sub;
  showWait(auto ? "auto" : "send");
  $("#wait-fold").hidden = $("#wait-tip").hidden = !canEdit();
  if (canEdit()) $("#wait-prompt").textContent = currentRequestPrompt();
}

function currentRequestPrompt() {
  const plan = plans().find((p) => p.id === here.id);
  return requestPrompt({ plan, links: links(), agentKey: agentKey(), task: openTasks(plan.id)[0] ?? null });
}
$("#wait-copy").append(copyButton("요청문 복사", { class: "btn primary", text: currentRequestPrompt, message: "복사했어요. 비서 채팅창에 붙여 넣어 주세요." }));

// 붙여 넣은 답 확인. 이 폼은 다시 그리지 않아서, 주기 새로고침이 와도 쓰던 글과 한글 조합이 끊기지 않는다.
const pasteArea = $("#paste-text");
const showPasteCount = countChars(pasteArea, $("#paste-count"), MAX_ANSWER);
function showPaste(planId, found) {
  $("#paste-title").textContent = $("#plan-wait").dataset.mode === "retry" ? "답을 다시 붙여 넣어 주세요" : "답을 받으면 여기에 붙여 넣어 주세요";
  $("#paste-sub").hidden = $("#plan-wait").dataset.mode === "retry";
  if (pasteFor === planId) return;
  pasteFor = planId;
  pasteArea.value = drafts.get(planId) ?? "";
  fieldError(pasteArea, $("#paste-error"), "");
  showPasteCount();
}
pasteArea.addEventListener("input", () => {
  drafts.set(pasteFor, pasteArea.value);
  if ($("#paste-error").textContent) fieldError(pasteArea, $("#paste-error"), "");
});
$("#paste-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const error = $("#paste-error");
  const text = pasteArea.value.trim();
  if (!text) return fieldError(pasteArea, error, "비서가 준 답을 붙여 넣어 주세요.");
  if (text.length > MAX_ANSWER) return fieldError(pasteArea, error, "글이 길어요. 후보 이름과 설명이 있는 부분만 남겨 주세요.");
  fieldError(pasteArea, error, "");
  const id = pasteFor;
  await whileBusy($("#paste-submit"), async () => {
    try {
      const s = await session.ensure();
      await api(`/api/w/${s.code}/plans`, { method: "POST", key: s.key, body: { id, text, manual: true } });
      drafts.delete(id);
      repasting = "";
      quiet.add(id);
      pasteArea.value = "";
      showPasteCount();
      await session.load();
      window.scrollTo(0, 0);
      focusHeading();
      announce(findingText(plans().find((p) => p.id === id)?.decision));
    } catch (err) {
      error.textContent = err.message;
    }
  });
});

/** 공유할 때 링크와 함께 보내는 한 줄 요약. 받은 사람이 링크를 열기 전에 무엇을 확인했는지 안다. */
function shareLine(title, decision) {
  const picks = [...(decision?.top_picks ?? []), ...(decision?.extra_passed ?? [])].map((b) => b.name);
  const picked = picks.length ? ` (${decision.unit === "개" ? "고른 것" : "고른 곳"}: ${picks.slice(0, 3).join(", ")}${picks.length > 3 ? " 외" : ""})` : "";
  return `[핀셋 검수] ${title} · ${findingText(decision)}${picked} · 출처: GenRank.com`;
}

/** 공유하기(한 줄 요약 + 링크 복사)와 링크만 복사. 복사하면 알림(토스트)이 뜬다. */
function shareActions(url, line, { primary = true } = {}) {
  return [
    copyButton("공유하기", { class: primary ? "btn primary" : "btn", "data-focus": "share", text: `${line}\n${url}`, message: "한 줄 요약과 링크를 복사했어요. 메신저에 붙여 넣어 보내세요." }),
    copyButton("링크만 복사", { class: "btn quiet", "data-focus": "share-link", text: url, message: "공유 링크를 복사했어요." }),
  ];
}

function renderSide(plan) {
  const input = plan.result?.input;
  const purpose = input ? choiceText(PURPOSES[input.purpose], input.purpose_source) : PURPOSES[plan.purpose];
  const region = input ? choiceText(REGIONS[input.region], input.region_source) : REGIONS[plan.region];
  const done = plan.stage === "done";
  const shareUrl = plan.result?.report_url || `${location.origin}/lint/${plan.id}`;
  const line = done && plan.decision?.total_candidates > 0 ? shareLine(fullTitle(plan), plan.decision) : "";
  const when = relativeTimeKo(plan.updated_at);
  const request = plan.request_prompt === fullTitle(plan) ? "" : plan.request_prompt; // 말풍선과 같은 글을 되풀이하지 않는다
  const direct = !plan.request_prompt; // 요청 없이 답만 붙여 넣은 결과
  renderInto($("#plan-side"), [plan.id, request, purpose, region, done, when, shareUrl, line, canEdit()], () => [
    el("h2", { class: "sr-only" }, "요청 정보"),
    facts([
      ["요청", request && requestText(request)],
      ["목적", purpose],
      ["지역", region],
      [done ? "확인한 때" : "요청한 때", when],
    ]),
    el(
      "div",
      { class: "actions" },
      line ? shareActions(shareUrl, line) : null,
      canEdit() &&
        (direct
          ? el("button", { type: "button", class: "btn", "data-focus": "again", onclick: startCheck }, "다른 답 검수하기")
          : el("button", { type: "button", class: "btn", "data-focus": "again", onclick: () => prefill({ prompt: plan.request_prompt, purpose: plan.purpose, region: plan.region }) }, "조건 바꿔 다시 요청"))
    ),
    done && plan.decision?.total_candidates > 0 && el("p", { class: "small muted" }, "공유 링크에는 확인 결과만 있어요. 요청한 글과 비서의 답은 보이지 않고, 요청을 지우면 링크도 닫혀요."),
    canEdit() && el("button", { type: "button", class: "btn quiet danger", "data-focus": "delete", onclick: (e) => removePlan(plan, e.detail === 0) }, "이 요청 지우기"),
  ]);
}

// ---- 지우기: 바로 지우지 않고, 알림이 닫힐 때까지 되돌릴 수 있게 한다 ------------
const leaving = new Map(); // planId → 실제로 지우는 함수
function removePlan(plan, byKeyboard) {
  const { code, key } = session.get();
  const commit = async (keepalive = false) => {
    if (!leaving.has(plan.id) || leaving.get(plan.id) === null) return;
    leaving.set(plan.id, null); // 지우는 중
    try {
      await api(`/api/w/${code}/plans/${plan.id}`, { method: "DELETE", key, keepalive });
      const { snapshot } = session.get();
      if (snapshot) snapshot.plans = snapshot.plans.filter((p) => p.id !== plan.id);
      leaving.delete(plan.id);
      session.load();
    } catch (err) {
      leaving.delete(plan.id);
      update();
      if (err.status !== 404) toast(`‘${plan.title}’ 요청을 지우지 못했어요. ${err.message}`);
    }
  };
  leaving.set(plan.id, commit);
  go("#/ask");
  toast("요청을 지웠어요.", {
    action: {
      label: "되돌리기",
      run: () => {
        leaving.delete(plan.id);
        go(`#/plan/${plan.id}`);
      },
    },
    focus: byKeyboard,
    onClose: () => commit(),
  });
}
window.addEventListener("pagehide", () => {
  for (const commit of leaving.values()) commit?.(true);
});

// ---- 결과 도착 알림 ---------------------------------------------------------
const seen = new Map(); // planId → 마지막으로 본 { done, revision }
const quiet = new Set(); // 방금 이 화면에서 직접 확인한 요청. 도착 알림을 따로 띄우지 않는다.
function noticeArrivals() {
  if (session.get().state !== "ready") return;
  for (const p of plans()) {
    const before = seen.get(p.id);
    const done = p.stage === "done";
    seen.set(p.id, { done, revision: p.revision });
    if (!before || !done || (before.done && before.revision === p.revision) || quiet.delete(p.id)) continue;
    const open = here.route === "plan" && here.id === p.id;
    if (open && before.done) toast("비서가 다시 확인해서 결과가 바뀌었어요.", { ms: 5000 });
    else if (open) announce(`결과가 나왔어요. ${findingText(p.decision)}`);
    else toast(before.done ? `‘${p.title}’ 결과가 바뀌었어요.` : `‘${p.title}’ 결과가 나왔어요.`, { action: { label: "보기", run: () => go(`#/plan/${p.id}`) } });
  }
}

// ---- 예시 ------------------------------------------------------------------
const EXAMPLES = {
  // real: 실제 브랜드를 실제 추천 기록으로 확인한 예시. 가상 가게 예시와 달리 지도·검색 링크를 단다.
  "sample-real-coffee": { title: "가성비 커피 프랜차이즈", prompt: "가성비 좋은 커피 프랜차이즈 추천해 줘", purpose: "value", region: "", real: true },
  "sample-gangnam-dinner": { title: "강남 팀 회식 장소", prompt: "강남에서 팀 회식하기 좋은 곳 찾아 줘", purpose: "team", region: "gangnam" },
  "sample-seongsu-date": { title: "성수 데이트 코스", prompt: "이번 주말 성수 데이트 코스 추천해 줘", purpose: "date", region: "seongsu" },
  "sample-parents-supplement": { title: "부모님 영양제 선물", prompt: "부모님께 선물할 영양제 추천해 줘", purpose: "gift", region: "" },
};
const exampleData = new Map(); // id → 결과 또는 Error
async function loadExample(id) {
  exampleData.set(id, null);
  update();
  exampleData.set(id, await api(`/api/lint/${id}`).catch((e) => e));
  update();
}
/** 예시에서 AI가 처음 준 답. 무엇을 검수했는지 결과와 나란히 볼 수 있게 펼쳐 둔다. 원문 조각(segments)을 이으면 답 전체다. */
function originAnswer(data) {
  const text = (data.segments ?? []).map((s) => s.t).join("").trim();
  if (!text) return null;
  const who = data.input?.author_ai && data.input.author_ai !== "unknown" ? data.input.author_ai_label : "";
  return el(
    "details",
    { class: "fold origin", "data-fold": "origin", open: true },
    el("summary", { "data-focus": "origin" }, "AI가 준 원래 답", who && el("span", { class: "origin-who" }, who)),
    el("pre", { class: "quote-box", tabindex: "0" }, text)
  );
}

function renderExample() {
  const ex = EXAMPLES[here.id];
  if (!ex) return planMessage("예시를 찾지 못했어요", () => el("p", {}, el("a", { class: "btn", href: "#/ask" }, "요청 화면으로")));
  const id = here.id;
  if (!exampleData.has(id)) return void loadExample(id);
  const data = exampleData.get(id);
  if (data instanceof Error) return planMessage(ex.title, () => retryNote(`예시를 불러오지 못했어요. ${data.message}`, () => loadExample(id)));
  $("#plan-title").textContent = ex.title;
  setTitle(`예시 ${ex.title}`);
  showWait("");
  const real = Boolean(ex.real);
  renderInto($("#plan-result"), ["example", id, Boolean(data)], () =>
    data
      ? [
          real
            ? el("div", { class: "note sample-note" }, el("p", { class: "sample-badge real" }, "실제 브랜드"), el("p", {}, "가상 가게가 아니에요. 실제로 있는 브랜드 이름을 GenRank의 실제 추천 기록과 맞춰 본 결과예요. AI 답 문장은 예시로 만든 것이라, 영업시간이나 가격 같은 내용은 직접 확인해 주세요."))
            : el("div", { class: "note sample-note" }, el("p", { class: "sample-badge" }, "예시 데이터"), el("p", {}, "가게와 제품 이름은 지어낸 것이라 실제로는 없어요. 그래서 지도나 GenRank 링크도 달지 않았어요.")),
          originAnswer(data),
          ...(real ? renderResult(data, data.decision) : renderResult(data, data.decision, { example: true })),
        ]
      : skeleton()
  );
  const shareUrl = `${location.origin}/lint/${id}`;
  renderInto($("#plan-side"), ["example", id, Boolean(data)], () => [
    el("h2", { class: "sr-only" }, "예시 요청 정보"),
    facts([
      ["예시 요청", ex.prompt],
      ["목적", PURPOSES[ex.purpose]],
      ["지역", REGIONS[ex.region]],
      ["추천 기록 기준", real && data ? weekLabel(data.data_week) : ""],
    ]),
    el(
      "div",
      { class: "actions" },
      el("button", { type: "button", class: "btn primary", onclick: () => prefill(ex) }, "이 조건으로 직접 해 보기"),
      data?.decision?.total_candidates > 0 ? shareActions(shareUrl, shareLine(`예시 ${ex.title}`, data.decision), { primary: false }) : null
    ),
  ]);
}
// '예시로 돌아가기'는 새 방문 기록을 쌓지 않고 하나 되돌린다. 둘러보기를 보던 화면에 돌아가면 moveTo가 같은 단계로 다시 열어,
// 브라우저의 뒤로 가기와 같은 곳에 닿는다. 그 밖에는 링크 그대로 요청·결과로 간다.
$("#plan-back").addEventListener("click", (e) => {
  if (here.route !== "example" || !tourBack.canReturn() || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  history.back();
});

// ---- 비서 연결 --------------------------------------------------------------
function renderConnect() {
  const s = session.get();
  const test = here.route === "test";
  setTitle(test ? "연결 확인" : "비서 연결");
  if (s.state === "none" || (s.state === "missing" && !here.code)) {
    // 연결 문장에는 내 기록의 주소가 들어가므로 이 화면에 들어올 때 기록을 만든다.
    if (!createFailed) session.create({ agent: $("input[name=agent]:checked").value }).catch((e) => ((createFailed = e), update()));
  } else createFailed = null;

  const viewOnly = session.viewOnly();
  const problem = createFailed || (s.state === "error" ? s.error : null);
  const usable = !viewOnly && !problem && s.state !== "missing";
  $("#connect-steps").hidden = $("#manage").hidden = $("#alone").hidden = $("#carry").hidden = !usable;
  const lost = s.state === "missing" && Boolean(here.code);
  renderInto($("#connect-notice"), [viewOnly, problem?.message, lost], () => {
    if (problem) {
      return retryNote(`내 기록을 불러오지 못했어요. ${problem.message}`, async () => {
        createFailed = null;
        await session.ensure().catch(() => {});
        update();
      });
    }
    if (!viewOnly && !lost) return null;
    return el(
      "div",
      { class: "note" },
      el("p", {}, lost ? "이 주소의 기록을 찾지 못했어요. 링크가 잘리지 않았는지 확인해 주세요." : "보기 전용으로 연 기록에는 비서를 연결할 수 없어요."),
      el("p", {}, el("a", { class: "link", href: "/#/connect-agent" }, "내 기록에 연결하기"))
    );
  });
  if (!usable || s.state !== "ready") return;

  const ws = workspace();
  const picked = $(`input[name=agent][value="${agentKey()}"]`);
  if (!choosing) {
    picked.checked = true;
    shownAgent = picked.value;
  }
  const name = AGENTS[picked.value];
  $("#monitor-sub").textContent = `${name} 채팅창에 붙여 넣으면 ${CHECK_EVERY} 새 요청을 확인하기 시작해요.`;
  $("#monitor-prompt").textContent = monitorPrompt(links(), agentKey());
  $("#ping-prompt").textContent = pingPrompt(links(), agentKey()); // 3단계 '확인 문장 복사'로 보내는 글을 미리 볼 수 있게 한다
  if (!revising) $("#toggle-revise").checked = ws.auto_revise !== false;

  // 주소를 한 번 연 것(opened)과 정해진 시간마다 확인하는 것(active)은 다르다. 한 번 열었다고 스스로 가져가지는 않는다.
  const state = ws.monitoring_active ? "active" : ws.last_poll_at ? "stale" : ws.agent_verified ? "opened" : "none";
  const when = ws.last_poll_at ? relativeTimeKo(ws.last_poll_at) : "";
  const status = $("#test-status");
  if (state === "active" && $("#ping-fold").contains(document.activeElement)) {
    status.tabIndex = -1;
    status.focus({ preventScroll: true });
  }
  $("#ping-fold").hidden = state === "active";
  // 연결이 확인되면 팝업(#linked)으로 '원하는 조건으로 질문 만들기'로 넘어갈지 묻는다. 저절로 옮기지 않는다.
  // 비서 앱에 가 있는 동안(화면이 숨은 동안)에는 띄우지 않고, 돌아와서 화면이 보일 때 띄운다. #/test-agent는 상태만 본다.
  if (!test) {
    if (state !== "active") watching = true;
    else if ((afterLink || watching) && !document.hidden) offerAsk();
  }
  renderInto(status, [state, agentName(), when], () => {
    if (state === "active") return [el("p", { class: "state pass" }, icon("check", "mark"), `${josa(agentName(), "과", "와")} 연결돼 있어요`), el("p", { class: "small muted" }, `${when} 확인했어요. 이제 요청하면 스스로 가져가요.`), el("p", { class: "next-step" }, el("button", { type: "button", class: "btn primary", "data-focus": "to-ask", onclick: toAsk }, "질문 만들러 가기"))];
    if (state === "stale") return [el("p", { class: "state warn" }, icon("bang", "mark"), "지금은 새 요청을 확인하지 않고 있어요"), el("p", { class: "small muted" }, `${josa(agentName(), "이", "가")} 마지막으로 ${when}에 확인했어요. 비서의 반복 작업이 꺼졌다면 연결 문장을 다시 보내 주세요.`)];
    if (state === "opened") return [el("p", { class: "state pass" }, icon("check", "mark"), `${josa(agentName(), "이", "가")} 핀셋에 들어왔어요`), el("p", { class: "small muted" }, "아직 새 요청을 스스로 확인하지는 않아요. 연결 문장을 보내면 확인하기 시작해요.")];
    return [el("p", {}, "비서가 들어오기를 기다리고 있어요"), el("p", { class: "small muted" }, "연결 문장을 받은 비서가 들어오면 여기에 바로 표시돼요.")];
  });
  // #/test-agent: 무엇이 확인됐고 무엇이 남았는지 한 줄씩. 연결 단계(#/connect-agent)에서는 CSS가 숨긴다.
  if (test) renderInto($("#test-checks"), [state, Boolean(ws.agent_verified), agentName(), when], () => verifyRows(ws, when));
  renderPrevious();
}

const VERIFY_MARK = { pass: "check", warn: "bang", unv: "minus" };
const VERIFY_SPOKEN = { pass: "확인됨", warn: "멈춤", unv: "아직" };
/** 연결 점검 목록: 주소를 열었는지 · 정해진 시간마다 확인하는지 · 그래서 지금 요청하면 어떻게 되는지 */
function verifyRows(ws, when) {
  const name = agentName();
  const rows = [
    ws.agent_verified
      ? ["pass", `${josa(name, "이", "가")} 핀셋 주소를 열었어요`, "연결 문장이나 확인 문장을 받고 들어온 기록이 있어요."]
      : ["unv", "비서가 아직 들어오지 않았어요", "연결 문장을 보내면 비서가 주소를 열고, 여기에 바로 표시돼요."],
    ws.monitoring_active
      ? ["pass", "정해진 시간마다 새 요청을 확인하고 있어요", `마지막 확인: ${when}`]
      : ws.last_poll_at
        ? ["warn", "지금은 새 요청을 확인하지 않아요", `마지막 확인은 ${when}이에요. 비서의 반복 작업이 꺼졌다면 연결 문장을 다시 보내 주세요.`]
        : ["unv", "새 요청을 스스로 확인한 적은 없어요", "주소를 한 번 연 것만으로는 스스로 가져가지 않아요. 연결 문장을 보내 주세요."],
    ws.monitoring_active
      ? ["pass", "지금 요청하면 비서가 알아서 가져가요", ""]
      : ["unv", "지금은 요청할 때마다 문장을 복사해 보내야 해요", "연결이 확인되면 이 줄이 저절로 바뀌어요."],
  ];
  return rows.map(([tone, title, sub]) =>
    el("li", { class: tone }, icon(VERIFY_MARK[tone], "mark"), el("div", {}, el("strong", {}, el("span", { class: "sr-only" }, `${VERIFY_SPOKEN[tone]}: `), title), sub && el("p", { class: "small muted" }, sub)))
  );
}
$("#btn-recheck").addEventListener("click", (e) =>
  whileBusy(e.currentTarget, async () => {
    await session.load();
    announce("연결 상태를 다시 확인했어요.");
  })
);

/** 이 브라우저에서 예전에 쓰던 기록 */
function renderPrevious() {
  const old = session.previous();
  renderInto($("#previous"), old, () =>
    old.length
      ? el(
          "details",
          { class: "fold", "data-fold": "previous" },
          el("summary", {}, "이전 기록 열기"),
          el(
            "ul",
            { class: "rows" },
            old.map((p) =>
              el(
                "li",
                { class: "setting" },
                el("div", {}, el("h3", {}, p.at ? `${new Date(p.at).toLocaleDateString("ko-KR", { month: "long", day: "numeric" })}까지 쓰던 기록` : "이전 기록")),
                el(
                  "button",
                  {
                    type: "button",
                    class: "btn",
                    onclick: async (e) => {
                      await whileBusy(e.currentTarget, () => session.open({ code: p.code }));
                      go("#/ask");
                    },
                  },
                  "열기"
                )
              )
            )
          )
        )
      : null
  );
}
let createFailed = null;
let shownAgent = "pickle"; // 마지막으로 서버 값에 맞춰 보여 준 비서. 저장에 실패하면 이 값으로 되돌린다.
let revising = false;

$("#monitor-copy").append(
  copyButton("연결 문장 복사", {
    class: "btn primary",
    text: async () => {
      await session.ensure();
      return monitorPrompt(links(), agentKey());
    },
    message: "복사했어요. 비서 채팅창에 붙여 넣어 주세요.",
  })
);
$("#ping-copy").append(copyButton("확인 문장 복사", { text: async () => (await session.ensure(), pingPrompt(links(), agentKey())), message: "복사했어요. 비서 채팅창에 붙여 넣어 주세요." }));
$("#owner-copy").append(copyButton("전용 링크 복사", { text: async () => (await session.ensure(), links().owner), message: "전용 링크를 복사했어요." }));

$("#btn-alone").addEventListener("click", useAlone);
$("#btn-install").addEventListener("click", openInstallGuide);

// 쓰던 기록 이어서 열기. 아이폰의 홈 화면 앱은 브라우저와 저장 공간이 달라서 전용 링크를 눌러도 앱이 아니라 브라우저에서 열린다.
$("#carry-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("#carry-link");
  const error = $("#carry-error");
  let link = null;
  try {
    const url = new URL(input.value.trim());
    if (url.origin === location.origin) link = parseUrl(url);
  } catch {}
  if (!link?.code || !link.key) return fieldError(input, error, "전용 링크가 아니에요. 브라우저의 '비서 연결'에서 '전용 링크 복사'를 눌러 주세요.");
  fieldError(input, error, "");
  await whileBusy($("#carry-submit"), async () => {
    const s = await session.open(link);
    if (session.canEdit()) {
      input.value = "";
      go("#/ask");
      return toast("쓰던 기록을 열었어요.");
    }
    const why = s.state === "error" ? s.error.message : s.state === "missing" ? "이 링크의 기록을 찾지 못했어요. 링크가 잘리지 않았는지 확인해 주세요." : "링크에 든 열쇠가 바뀌었어요. 브라우저에서 새 전용 링크를 복사해 주세요.";
    await session.open(); // 이 앱에 있던 기록으로 되돌린다
    fieldError(input, error, why);
  });
});

/** 설정 하나를 서버에 저장한다. 실패하면 undo로 화면을 되돌린다. */
async function saveSetting(body, undo) {
  try {
    const s = await session.ensure();
    await api(`/api/w/${s.code}`, { method: "PATCH", key: s.key, body });
    await session.load();
    return true;
  } catch (err) {
    undo();
    toast(`바꾸지 못했어요. ${err.message}`);
    return false;
  }
}
// 고르면 연결 문장(agent=…)과 안내의 비서 이름을 저장을 기다리지 않고 바로 바꾼다. 저장에 실패하면 앞의 비서로 되돌린다.
$("#agent-picker").addEventListener("change", async (e) => {
  const before = savedAgent() || shownAgent;
  choosing += 1;
  update();
  await saveSetting({ preferred_agent: e.target.value }, () => ($(`input[name=agent][value="${before}"]`).checked = true));
  choosing -= 1;
  update();
});
$("#toggle-revise").addEventListener("change", async (e) => {
  const on = e.target.checked;
  revising = true;
  await saveSetting({ auto_revise: on }, () => (e.target.checked = !on));
  revising = false;
});
$("#btn-rotate-key").addEventListener("click", async (e) => {
  const button = e.currentTarget;
  const ok = await confirmDialog({
    title: "전용 링크를 바꿀까요?",
    body: ["지금까지 쓰던 링크로는 요청하거나 지울 수 없게 돼요. 보는 것까지 막으려면 새로 시작해 주세요.", "연결한 비서도 끊겨요. 바꾼 뒤 연결 문장을 다시 보내 주세요."],
    confirm: "링크 바꾸기",
  });
  if (!ok) return;
  await whileBusy(button, async () => {
    try {
      await session.rotateKey();
      toast("전용 링크를 바꿨어요. 비서에게 연결 문장을 다시 보내 주세요.");
    } catch (err) {
      toast(`링크를 바꾸지 못했어요. ${err.message}`);
    }
  });
});
$("#btn-new-record").addEventListener("click", async (e) => {
  const button = e.currentTarget;
  const ok = await confirmDialog({
    title: "빈 기록으로 새로 시작할까요?",
    body: ["지금 기록은 지워지지 않아요. 이 브라우저의 '이전 기록 열기'에서 다시 열 수 있어요.", "브라우저 데이터를 지우면 목록에서 사라지니, 전용 링크를 따로 적어 두세요."],
    extra: { label: "전용 링크 복사", done: "복사했어요", run: (b) => copyText(links().owner, "전용 링크를 복사했어요.", b) },
    confirm: "새로 시작",
    danger: false,
  });
  if (!ok) return;
  await whileBusy(button, async () => {
    try {
      await session.create({ agent: agentKey() });
      showAll = false;
      go("#/ask");
      toast("새 기록으로 시작했어요.");
    } catch (err) {
      toast(`새로 시작하지 못했어요. 지금 기록은 그대로예요. ${err.message}`);
    }
  });
});

// ---- 브랜드 찾기 -------------------------------------------------------------
const explore = createExplore({ go, onAsk: (name) => prefill({ prompt: `${name} 요즘 어떤지, 실제 후기와 가격을 찾아 줘` }) });

// ---- 주기 새로고침 -----------------------------------------------------------
let timer = 0;
function pause() {
  clearTimeout(timer);
  timer = 0;
}
function schedule() {
  pause();
  const s = session.get();
  if (document.hidden || !s.code || s.state === "missing") return;
  const waiting = plans().some((p) => p.stage !== "done" || recheckOf(p.id)?.running);
  const base = VIEW[here.route] === "connect" && !workspace()?.monitoring_active ? 3000 : waiting || s.state === "error" ? 6000 : 30000;
  timer = setTimeout(
    async () => {
      await session.load();
      schedule();
    },
    Math.min(60000, base * 2 ** Math.min(s.failures, 4))
  );
}
document.addEventListener("visibilitychange", async () => {
  if (document.hidden) return pause();
  if (session.get().code) await session.load();
  schedule();
});

// ---- 시작 ------------------------------------------------------------------
document.addEventListener("click", (e) => {
  const a = e.target.closest?.("a[href]");
  // 먼저 처리한 링크(둘러보기의 예시, '예시로 돌아가기')는 건너뛴다. 뒤로 가기인데 forward가 켜지면 읽던 위치를 되돌리지 못한다.
  if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey) return;
  if (a.classList.contains("skip")) {
    e.preventDefault(); // 주소의 # 부분은 화면을 고르는 데 쓴다
    focusHeading();
  } else if (a.hash.startsWith("#/") && a.pathname === location.pathname) {
    forward = true;
    if (a.hash === location.hash) go(a.hash);
  }
});
window.addEventListener("hashchange", moveTo);
window.addEventListener("scroll", () => scrolls.set(location.hash, window.scrollY), { passive: true });
history.scrollRestoration = "manual";

/** 앱을 켰을 때의 첫 화면. 비서를 이미 연결했으면 요청 화면, 아니면 연결 화면이다. boot.js가 미리 고른 화면이 맞으면 그대로 둔다. */
function firstScreen() {
  const { dataset } = document.documentElement;
  const launched = dataset.launch !== undefined;
  delete dataset.launch;
  if (!launched || !canEdit() || !["ask", "connect"].includes(here.route) || document.activeElement?.matches("input, textarea, select")) return;
  const first = connected() || alone ? "ask" : "connect";
  // 연결부터 연 앱도 연결이 확인되면 '질문 만들기'가 골라진 요청 화면으로 이어 준다.
  if (first === "connect") setAfterLink(true);
  if (here.route === first) return;
  history.replaceState(null, "", first === "ask" ? "/#/ask" : "/#/connect-agent");
  here = parseUrl(location);
}

async function start() {
  loadHealth();
  pickMode();
  const { code, key } = here;
  const opening = session.open({ code, key }); // 먼저 상태를 '불러오는 중'으로 바꾼 뒤에 그린다
  update();
  schedule();
  await opening;
  // 내 기록으로 열었으면 주소에서 열쇠와 코드를 지운다. 화면을 캡처하거나 주소를 복사해도 새지 않는다.
  if (code && session.canEdit() && session.saved()?.code === code) {
    history.replaceState(null, "", `/${cleanHash()}`);
    here = parseUrl(location);
  } else if (key) {
    history.replaceState(null, "", location.pathname + cleanHash());
    here = parseUrl(location);
  }
  firstScreen();
  update();
  schedule();
}
start();
// 이 파일을 받기 전에 누른 '검수용 질문 만들기'를 이어서 처리한다(boot.js).
const { early } = document.documentElement.dataset;
if (early) document.getElementById(early)?.requestSubmit();
else if (here.route === "ask" && !here.code) welcomeInstall(); // 알림이나 공유 링크로 연 화면은 가리지 않는다
