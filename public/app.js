// 공통: 데이터 모드 표기(샘플/실연동), 측정 주, 복사 도우미.
export const SOURCE = "출처: GenRank.com";

export function $(sel, root = document) {
  return root.querySelector(sel);
}

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined) node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return node;
}

let toastTimer;
export function toast(message) {
  let t = $(".toast");
  if (!t) {
    t = el("div", { class: "toast", role: "status", "aria-live": "polite" });
    document.body.append(t);
  }
  t.textContent = message;
  t.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("on"), 1600);
}

// 스크린리더용 알림(시각 토스트와 별개)
let live;
function announce(message) {
  if (!live) {
    live = el("div", { class: "sr-only", role: "status", "aria-live": "polite" });
    document.body.append(live);
  }
  live.textContent = "";
  setTimeout(() => (live.textContent = message), 30);
}

/** 버튼 자체에 '복사됨' 피드백을 잠시 보여 준다. */
export function flashButton(button, label = "복사됨") {
  if (!button) return;
  if (!button.classList.contains("is-copied")) button.dataset.label = button.textContent;
  button.textContent = label;
  button.classList.add("is-copied");
  clearTimeout(button._flashTimer);
  button._flashTimer = setTimeout(() => {
    button.textContent = button.dataset.label;
    button.classList.remove("is-copied");
  }, 1800);
}

/** 클립보드 복사. button을 주면 버튼에 '복사됨'을 표시하고, 없으면 토스트를 띄운다. 성공 여부를 돌려준다. */
export async function copyText(text, done = "복사했습니다", button = null) {
  let ok = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    try {
      const ta = el("textarea", { class: "sr-only", readonly: true });
      ta.value = text;
      document.body.append(ta);
      ta.select();
      ok = document.execCommand("copy");
      ta.remove();
    } catch {
      ok = false;
    }
  }
  if (!ok) {
    toast("복사하지 못했습니다. 내용을 직접 선택해 복사해 주세요.");
    return false;
  }
  if (button) {
    flashButton(button);
    announce(done);
  } else {
    toast(done);
  }
  return true;
}

export function applyDataMode({ data_mode, data_notice, data_week }) {
  const bar = $("[data-databar]");
  if (bar && data_notice) {
    bar.classList.toggle("live", data_mode === "live");
    $(".wrap", bar).textContent = data_notice;
  }
  for (const w of document.querySelectorAll("[data-week]")) w.textContent = data_week;
}

export async function loadHealth() {
  try {
    const res = await fetch("/api/health");
    if (!res.ok) return null;
    const h = await res.json();
    applyDataMode(h);
    return h;
  } catch {
    return null;
  }
}

document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-copy-target]");
  if (!btn) return;
  const target = document.getElementById(btn.getAttribute("data-copy-target"));
  if (target) copyText(target.value ?? target.textContent, "복사했습니다", btn);
});

// iOS Safari는 touchstart 리스너가 없으면 터치할 때 :active(눌림 상태)를 그리지 않는다.
document.addEventListener("touchstart", () => {}, { passive: true });

// ---- 모바일 키보드 · visualViewport --------------------------------------------
// iOS Safari와 Android Chrome(기본 resizes-visual)은 키보드가 뜨면 보이는 영역(visual viewport)만 줄이고
// layout viewport는 그대로 둔다. position: fixed; bottom 요소는 layout viewport 기준이라 키보드 뒤에 숨었다가
// 스크롤할 때 어중간하게 따라 올라온다. 키보드가 열린 동안 <html data-kb="open">과 --vv-top(보이는 영역의 위쪽
// 좌표)을 갱신해 CSS가 하단 고정 요소를 숨기거나 보이는 영역 위쪽으로 옮기게 한다(style.css 참고).
const TEXT_ENTRY =
  'textarea:not([readonly]), select, input:not([readonly]):not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="range"]):not([type="color"]):not([type="file"]), [contenteditable]:not([contenteditable="false"])';
const KEYBOARD_MIN_PX = 120; // 주소창이 접히고 펴지는 정도(수십 px)와 키보드를 구분한다

function watchKeyboard() {
  const root = document.documentElement;
  const vv = window.visualViewport;
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  let baseWidth = 0;
  let baseHeight = 0;
  let frame = 0;
  let lastTop = "";
  const update = () => {
    frame = 0;
    // layout viewport 크기. 화면을 돌리면 기준을 새로 잡고, 그 밖에는 가장 큰 높이를 기준으로 둔다
    // (키보드가 layout viewport까지 줄이는 resizes-content 브라우저에서도 가려진 높이를 잴 수 있게).
    const width = root.clientWidth;
    const height = root.clientHeight;
    if (width !== baseWidth) {
      baseWidth = width;
      baseHeight = height;
    } else if (height > baseHeight) baseHeight = height;
    const typing = document.activeElement?.matches?.(TEXT_ENTRY) ?? false;
    // 핀치 확대 중에는 vv.height가 줄어드므로 scale을 곱해 키보드가 가린 높이만 남긴다.
    const covered = vv ? baseHeight - vv.height * vv.scale : 0;
    // 화상 키보드는 터치 기기에서만 뜬다(데스크톱에서 창 높이를 줄인 경우를 키보드로 오인하지 않게).
    const open = typing && coarse && (vv ? covered > KEYBOARD_MIN_PX : true);
    const state = open ? "open" : "closed";
    if (root.dataset.kb !== state) root.dataset.kb = state;
    const top = `${open && vv ? Math.max(0, Math.round(vv.offsetTop)) : 0}px`;
    if (top !== lastTop) {
      root.style.setProperty("--vv-top", top);
      lastTop = top;
    }
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  vv?.addEventListener("resize", schedule);
  vv?.addEventListener("scroll", schedule);
  window.addEventListener("resize", schedule);
  window.addEventListener("orientationchange", schedule);
  document.addEventListener("focusin", schedule);
  document.addEventListener("focusout", schedule);
  update();
}
watchKeyboard();
