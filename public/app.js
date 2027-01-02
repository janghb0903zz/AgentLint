// 모든 화면이 함께 쓰는 도우미: DOM, 서버 요청, 알림, 확인 창, 복사.
import { weekLabel } from "./plain.js";

export function $(sel, root = document) {
  return root.querySelector(sel);
}

/** class·on이벤트·속성·자식을 한 번에 넣는다. null/undefined/false 속성은 건너뛴다. */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) if (c !== null && c !== undefined && c !== false) node.append(c instanceof Node ? c : String(c));
  return node;
}

// ---- 아이콘 ----------------------------------------------------------------
const ICONS = {
  check: ["M5 12.5l4.6 4.5L19 7.5"],
  bang: ["M12 3.5L22 20.5H2Z", "M12 10v4.5", "M12 17.3v.1"],
  minus: ["M7 12h10"],
  out: ["M9 7h8v8", "M17 7L7.5 16.5"],
  close: ["M6.5 6.5l11 11", "M17.5 6.5l-11 11"],
  chevron: ["M9.5 6l6 6-6 6"],
  share: ["M12 14.5V3.5", "M8 7l4-3.7L16 7", "M7.5 11H5v9.5h14V11h-2.5"],
  more: ["M5 12h.1", "M12 12h.1", "M19 12h.1"],
  kebab: ["M12 5v.1", "M12 12v.1", "M12 19v.1"],
  menu: ["M4 7h16", "M4 12h16", "M4 17h16"],
  page: ["M4 7h16", "M4 12h16", "M4 17h10"],
  add: ["M7.5 4h9A3.5 3.5 0 0 1 20 7.5v9a3.5 3.5 0 0 1-3.5 3.5h-9A3.5 3.5 0 0 1 4 16.5v-9A3.5 3.5 0 0 1 7.5 4z", "M12 8.5v7", "M8.5 12h7"],
};
const SVG = "http://www.w3.org/2000/svg";
export function icon(name, cls = "icon") {
  const svg = document.createElementNS(SVG, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2.4", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: cls })) svg.setAttribute(k, v);
  for (const d of ICONS[name]) {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

// ---- 서버 요청 -------------------------------------------------------------
class ApiError extends Error {
  constructor(message, { status = 0, code = "" } = {}) {
    super(message);
    this.status = status; // 0이면 서버에 닿지 못한 것
    this.code = code;
  }
}

export async function api(path, { method = "GET", body, key = "", keepalive = false } = {}) {
  const headers = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (key) headers["x-agent-key"] = key;
  let res;
  try {
    res = await fetch(path, {
      method,
      headers,
      keepalive,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: method === "GET" ? AbortSignal.timeout(15000) : undefined,
    });
  } catch (e) {
    throw new ApiError(e?.name === "TimeoutError" ? "서버 응답이 늦어지고 있어요. 잠시 뒤 다시 시도해 주세요." : "서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.", {
      code: "NETWORK",
    });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = res.status >= 500 ? "서버에서 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요." : data?.error?.message;
    throw new ApiError(message || "요청을 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.", { status: res.status, code: data?.error?.code || "" });
  }
  return data;
}

// ---- 알림 ------------------------------------------------------------------
// 읽어 주는 영역과 보이는 알림을 나눈다. 보이는 쪽은 popover로 띄워 확인 창 위에서도 보인다.
let live;
let box;
let timer;
let closing = null; // 지금 떠 있는 알림을 닫을 때 부를 함수

export function announce(message) {
  live ??= document.body.appendChild(el("div", { class: "sr-only", role: "status" }));
  live.textContent = "";
  requestAnimationFrame(() => (live.textContent = message));
}

function hideToast(byAction = false) {
  clearTimeout(timer);
  const done = closing;
  closing = null;
  // 되돌리기 버튼에 초점이 있었다면 사라지기 전에 지금 화면의 제목으로 옮긴다.
  if (box?.contains(document.activeElement)) focusHeading();
  box?.classList.remove("on");
  if (!byAction) done?.();
}

/** 지금 보이는 화면의 큰 제목으로 초점을 옮긴다. 화면이 바뀐 것을 화면 읽기 프로그램도 알 수 있다. */
export function focusHeading() {
  const h = [...document.querySelectorAll("main h1")].find((n) => n.getClientRects().length);
  if (!h) return;
  h.tabIndex = -1;
  h.focus({ preventScroll: true });
}

/**
 * action({ label, run })이 있으면 버튼을 함께 보여 준다. 마우스나 초점이 올라가 있는 동안은 사라지지 않는다.
 * onClose는 버튼을 누르지 않고 닫혔을 때만 부른다. focus가 참이면(키보드로 실행했을 때) 버튼으로 초점을 옮긴다.
 */
export function toast(message, { action = null, onClose = null, focus = false, ms = action ? 8000 : 3000 } = {}) {
  hideToast();
  if (!box) {
    box = document.body.appendChild(el("div", { class: "toast", popover: "manual" }));
    const hold = () => clearTimeout(timer);
    const resume = () => arm(2500);
    box.addEventListener("pointerenter", hold);
    box.addEventListener("pointerleave", resume);
    box.addEventListener("focusin", hold);
    box.addEventListener("focusout", (e) => box.contains(e.relatedTarget) || resume());
  }
  const button =
    action &&
    el(
      "button",
      {
        type: "button",
        onclick: () => {
          hideToast(true);
          action.run();
        },
      },
      action.label
    );
  box.replaceChildren(...[el("span", {}, message), button].filter(Boolean));
  if (box.showPopover) {
    if (box.matches(":popover-open")) box.hidePopover();
    box.showPopover();
  }
  void box.offsetWidth; // 시작 모습을 먼저 그려야 나타나는 움직임이 보인다
  box.classList.add("on");
  closing = onClose ?? (() => {});
  announce(action ? `${message} ${action.label} 버튼을 쓸 수 있어요.` : message);
  arm(ms);
  if (focus) button?.focus();
}
function arm(ms) {
  clearTimeout(timer);
  if (closing) timer = setTimeout(hideToast, ms);
}

// ---- 확인 창 ---------------------------------------------------------------
/**
 * 되돌릴 수 없는 일을 하기 전에 묻는다. 확인을 누르면 true, 닫으면 false.
 * extra: 확인 전에 해 둘 일을 담은 버튼({ label, done, run }). 눌러도 창은 닫히지 않는다.
 */
export function confirmDialog({ title, body = [], confirm, cancel = "그만두기", danger = true, extra = null }) {
  return new Promise((resolve) => {
    const box = el(
      "dialog",
      { class: "dialog", "aria-labelledby": "confirm-title" },
      el(
        "form",
        { method: "dialog", class: "stack" },
        el("h2", { id: "confirm-title" }, title),
        [body].flat().map((p) => el("p", {}, p)),
        extra && el("div", {}, copyButton(extra.label, { class: "btn", run: extra.run, done: extra.done })),
        el(
          "div",
          { class: "actions end" },
          el("button", { class: "btn", value: "no", autofocus: true }, cancel),
          el("button", { class: `btn ${danger ? "danger" : "primary"}`, value: "yes" }, confirm)
        )
      )
    );
    box.addEventListener("click", (e) => e.target === box && box.close("no"));
    box.addEventListener("close", () => {
      resolve(box.returnValue === "yes");
      box.remove();
    });
    document.body.append(box);
    box.showModal();
  });
}

// ---- 복사 ------------------------------------------------------------------
async function writeClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 클립보드 권한이 없는 브라우저용. 열린 확인 창 안에서도 선택되도록 그 안에 붙인다.
    const ta = el("textarea", { class: "sr-only", readonly: true, "aria-hidden": "true" });
    ta.value = text;
    ($("dialog[open]") ?? document.body).append(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {}
    ta.remove();
    return ok;
  }
}

const doneTimers = new WeakMap();
/** 버튼 글자를 잠시 '복사했어요'로 바꾼다. 두 글자를 겹쳐 두므로 버튼 크기는 변하지 않는다. */
function flashDone(button) {
  button.classList.add("is-done");
  clearTimeout(doneTimers.get(button));
  doneTimers.set(button, setTimeout(() => button.classList.remove("is-done"), 2000));
}

export async function copyText(text, message, button = null) {
  const ok = await writeClipboard(text);
  if (!ok) {
    toast("복사하지 못했어요. 글을 길게 눌러 직접 복사해 주세요.");
    return false;
  }
  if (button?.classList.contains("swap")) flashDone(button);
  toast(message);
  return true;
}

/** 누르면 복사하고 글자가 '복사했어요'로 바뀌는 버튼. text가 함수면 누르는 순간 부르며, 기다려야 하는 값이어도 된다. */
export function copyButton(label, { class: cls = "btn", text, message = "복사했어요.", done = "복사했어요", run, ...attrs }) {
  return el(
    "button",
    {
      type: "button",
      class: `${cls} swap`,
      "data-done": done,
      ...attrs,
      onclick: async (e) => {
        const button = e.currentTarget;
        if (run) return run(button);
        await whileBusy(button, async () => {
          try {
            await copyText(typeof text === "function" ? await text() : text, message, button);
          } catch (err) {
            toast(`복사하지 못했어요. ${err.message}`);
          }
        });
      },
    },
    el("span", {}, label)
  );
}

/** 일이 끝날 때까지 버튼을 막는다. 글자를 바꾸지 않아 크기가 그대로다. */
export async function whileBusy(button, run) {
  if (button.getAttribute("aria-busy") === "true") return undefined;
  button.setAttribute("aria-busy", "true");
  try {
    return await run();
  } finally {
    button.removeAttribute("aria-busy");
  }
}

// ---- 다시 그리기 -----------------------------------------------------------
const drawn = new WeakMap();
/**
 * data가 그대로면 화면을 건드리지 않는다. 다시 그릴 때는 펼쳐 둔 항목(data-fold)과
 * 키보드 초점(data-focus)을 되살린다. 주기 새로고침이 읽던 자리를 빼앗지 않게 하려는 것이다.
 */
export function renderInto(box, data, build) {
  const sig = JSON.stringify(data);
  if (drawn.get(box) === sig) return false;
  drawn.set(box, sig);
  const open = [...box.querySelectorAll("details[data-fold][open]")].map((d) => d.dataset.fold);
  const active = box.contains(document.activeElement) ? document.activeElement : null;
  const focusKey = active?.closest("[data-focus]")?.dataset.focus;
  box.replaceChildren(...[build()].flat(Infinity).filter((n) => n instanceof Node));
  for (const d of box.querySelectorAll("details[data-fold]")) if (open.includes(d.dataset.fold)) d.open = true;
  if (active) {
    const next = (focusKey && box.querySelector(`[data-focus="${CSS.escape(focusKey)}"]`)) || box.querySelector("h1, h2");
    if (next?.matches("h1, h2")) next.tabIndex = -1;
    next?.focus({ preventScroll: true });
  }
  return true;
}

// ---- 데이터 기준 주 --------------------------------------------------------
/**
 * 추천 기록의 기준 주와 갱신 주기. GenRank 기록은 매주 한 번 모으는 주간 배치라, 실시간 정보로 읽히지 않게 늘 함께 적는다.
 * 결과 화면·공유 화면·브랜드 상세가 같은 글을 쓴다(index.html의 브랜드 찾기 안내와도 같다).
 */
export function freshLine(result) {
  const week = weekLabel(result?.data_week);
  return el("p", { class: "fresh" }, week && el("span", {}, "추천 기록 기준 ", el("strong", {}, week)), el("span", {}, "매주 한 번 모아 갱신"), el("span", {}, "실시간 정보가 아니에요"));
}

function showWeek(week) {
  const text = weekLabel(week);
  if (text) for (const n of document.querySelectorAll("[data-week]")) n.textContent = text;
}

export async function loadHealth() {
  try {
    const h = await api("/api/health");
    showWeek(h.data_week);
  } catch {
    for (const n of document.querySelectorAll("[data-week]")) n.textContent = "불러오지 못했어요";
  }
}

document.addEventListener("click", (e) => {
  const btn = e.target.closest?.("[data-copy-target]");
  const target = btn && document.getElementById(btn.dataset.copyTarget);
  if (target) copyText(target.value ?? target.textContent, btn.dataset.copyMessage || "복사했어요.", btn);
});
