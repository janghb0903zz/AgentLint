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
    const msg = $("[data-databar-msg]", bar);
    if (msg) {
      msg.textContent =
        data_mode === "live"
          ? "GenRank 실시간 추천 데이터와 연결되어 있어요."
          : data_mode === "seed"
            ? "GenRank 실데이터 사전으로 바로 확인하고 있어요."
            : "예시 데이터로 미리 보고 있어요.";
    } else {
      $(".wrap", bar).textContent = data_notice;
    }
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
