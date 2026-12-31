// 홈 화면에 추가하는 방법. 휴대폰 브라우저로 처음 열면 한 번 띄우고, 홈 화면에 추가한 앱에서는 띄우지 않는다.
// 메뉴 이름은 Apple·Google·삼성 도움말을 따른다. 바뀌면 PHONES만 고치면 된다.
import { $, copyButton, el, icon, toast } from "./app.js";
import { phoneOf } from "./plain.js";
import { manifestFor } from "./prompts.js";

const SEEN_KEY = "agentlint:install-seen";
const phone = phoneOf(navigator);
const isApp = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;

const b = (text) => el("strong", {}, text);
const sign = (name) => icon(name, "sign");
/** 공유 버튼을 찾는 길. iOS 27은 페이지 메뉴, 26은 더 보기 안에 있고, 그 전에는 화면에 바로 있다. */
function findShare() {
  const direct = "를 고르세요. 공유 버튼이 바로 보이면 그 버튼을 누르세요.";
  const share = [b("공유"), sign("share")];
  if (phone.safari >= 27) return ["사파리에서 ", b("페이지 메뉴"), sign("page"), "를 누르고 ", share, direct];
  if (phone.safari === 26) return ["사파리에서 ", b("더 보기"), sign("more"), "를 누르고 ", share, direct];
  if (phone.kind === "iphone") return [phone.safari ? "사파리의 " : "브라우저의 ", share, " 버튼을 누르세요."];
  return ["사파리에서 ", b("페이지 메뉴"), sign("page"), "나 ", b("더 보기"), sign("more"), "를 누르고 ", share, direct];
}
const PHONES = {
  iphone: {
    label: "아이폰",
    steps: () => [
      findShare(),
      ["아래로 내려 ", b("홈 화면에 추가"), "를 누르세요."],
      phone.kind === "iphone" && phone.safari < 26 ? [b("추가"), "를 누르세요."] : [b("웹 앱으로 열기"), "를 켠 채로 ", b("추가"), "를 누르세요."],
    ],
  },
  android: {
    label: "안드로이드",
    steps: () => [
      ["크롬 주소창 옆의 ", b("더보기"), sign("kebab"), "를 누르세요."],
      [b("설치 및 바로가기 만들기"), "를 누르세요. ", b("홈 화면에 추가"), "로 보이기도 해요."],
      [b("설치"), "를 누르세요."],
    ],
    also: () => ["삼성 인터넷에서는 메뉴", sign("menu"), "에서 ", b("현재 페이지 추가"), "를 누르고 ", b("홈 화면"), "을 고르세요."],
  },
};

let installEvent = null; // 안드로이드 크롬이 주는 '바로 추가' 기회. 한 번만 쓸 수 있다.
let box = null;

/** 카카오톡 같은 앱 안의 브라우저에는 '홈 화면에 추가'가 없다. 먼저 바깥 브라우저로 열게 한다. */
function insideApp() {
  const home = `${location.origin}/`;
  const kakao = phone.app === "kakao";
  return [
    el("p", {}, `${kakao ? "카카오톡" : "지금 이 앱"} 안에서는 홈 화면에 추가할 수 없어요. ${phone.kind === "iphone" ? "사파리로" : "크롬으로"} 열면 추가하는 방법을 바로 알려 드려요.`),
    el(
      "div",
      { class: "actions" },
      kakao && el("a", { class: "btn primary", href: `kakaotalk://web/openExternal?url=${encodeURIComponent(home)}` }, "브라우저로 열기"),
      copyButton("주소 복사", { text: home, message: "주소를 복사했어요." })
    ),
    el("p", { class: "small muted" }, "열리지 않으면 주소를 복사해 브라우저에 붙여 넣으세요."),
  ];
}

function howTo() {
  const panels = Object.entries(PHONES).map(([kind, { label, steps, also }]) =>
    el("div", { class: "how", "data-kind": kind, role: "group", "aria-label": label }, el("ol", { class: "how-steps" }, steps().map((s) => el("li", {}, el("p", {}, s)))), also && el("p", { class: "small muted" }, also()))
  );
  const show = (kind) => panels.forEach((p) => p.classList.toggle("on", p.dataset.kind === kind));
  const first = phone.kind || "iphone";
  show(first);
  return [
    el("p", { class: "muted" }, phone.kind ? "주소를 찾지 않아도 아이콘을 눌러 바로 열 수 있어요." : `휴대폰 브라우저에서 ${location.host} 주소를 연 다음 따라 하세요.`),
    el(
      "fieldset",
      {},
      el("legend", { class: "sr-only" }, "휴대폰 종류"),
      el("div", { class: "choices" }, Object.entries(PHONES).map(([kind, { label }]) => el("label", { class: "choice" }, el("input", { type: "radio", name: "phone", value: kind, checked: kind === first, onchange: () => show(kind) }), el("span", {}, label))))
    ),
    el("div", { class: "how-stack" }, panels),
    el("p", { class: "note" }, "추가한 뒤에는 홈 화면의 핀셋을 열어 비서를 연결해 주세요."),
  ];
}

async function addNow() {
  const event = installEvent;
  installEvent = null;
  offerNow();
  event.prompt();
  const { outcome } = await event.userChoice;
  if (outcome === "accepted") box?.close();
}

/** 바로 추가할 수 있게 되면 버튼을 더한다. '닫기'의 왼쪽에 놓아, 누르려던 버튼이 움직이지 않는다. */
function offerNow() {
  if (!box) return;
  $("#install-now", box)?.remove();
  if (installEvent) $("#install-close", box).before(el("button", { type: "button", class: "btn primary", id: "install-now", onclick: addNow }, "바로 추가하기"));
}

export function openInstallGuide() {
  if (box) return;
  const close = () => box.close();
  box = el(
    "dialog",
    { class: "dialog guide", "aria-labelledby": "install-title" },
    el(
      "div",
      { class: "guide-top" },
      el("img", { src: "/icon-192.png", alt: "", width: 40, height: 40 }),
      el("h2", { id: "install-title", tabindex: -1, autofocus: true }, "홈 화면에 추가하는 방법"),
      el("button", { type: "button", class: "sheet-close", "aria-label": "닫기", onclick: close }, icon("close"))
    ),
    el("div", { class: "stack-sm" }, phone.app ? insideApp() : howTo()),
    el("p", { class: "small muted" }, "나중에 '비서 연결' 화면 아래에서 다시 볼 수 있어요."),
    el("div", { class: "actions end" }, el("button", { type: "button", class: "btn", id: "install-close", onclick: close }, "닫기"))
  );
  box.addEventListener("click", (e) => e.target === box && close());
  box.addEventListener("close", () => {
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {}
    box.remove();
    box = null;
  });
  offerNow();
  document.body.append(box);
  box.showModal();
}

let carried = "";
/**
 * 아이폰의 홈 화면 앱은 사파리와 저장 공간이 달라서 빈 상태로 시작한다. 비서를 이미 연결했어도 처음부터 다시 하게 된다.
 * 그래서 홈 화면에 추가하는 아이콘이 쓰던 기록의 전용 링크를 열게 한다. 링크는 이 휴대폰 안에만 남는다.
 */
export async function carryRecord(owner) {
  if (phone.kind !== "iphone" || isApp() || owner === carried) return;
  carried = owner;
  try {
    const manifest = await (await fetch("/manifest.webmanifest")).json();
    $("link[rel=manifest]").href = `data:application/manifest+json,${encodeURIComponent(JSON.stringify(manifestFor(manifest, { origin: location.origin, owner })))}`;
  } catch {
    carried = ""; // 받지 못하면 아이콘은 첫 화면을 연다. 다음에 다시 해 본다.
  }
}

/** 휴대폰 브라우저로 처음 열었을 때만 띄운다. 이미 무언가 적고 있으면 방해하지 않고 다음에 띄운다. */
export function welcomeInstall() {
  if (!phone.kind || isApp() || document.activeElement?.matches("input, textarea, select")) return;
  try {
    if (localStorage.getItem(SEEN_KEY)) return;
  } catch {
    return; // 본 적이 있는지 남길 수 없으면 열 때마다 뜨게 되므로 띄우지 않는다
  }
  openInstallGuide();
}

addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installEvent = e;
  offerNow();
});
addEventListener("appinstalled", () => {
  installEvent = null;
  box?.close();
  toast("홈 화면에 추가했어요. 이제 홈 화면의 핀셋으로 열어 주세요.");
});
