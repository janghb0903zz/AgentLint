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

export async function copyText(text, done = "복사했습니다") {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = el("textarea", { class: "sr-only" });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  toast(done);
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
  if (target) copyText(target.value ?? target.textContent);
});
