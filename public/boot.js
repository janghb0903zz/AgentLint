// 첫 화면을 그리기 전에 실행된다. 어느 화면을 열지와 내 요청이 몇 개인지를 미리 표시해,
// 화면이 한 번 그려진 뒤 다른 화면으로 바뀌거나 아래로 밀리는 일을 막는다.
(() => {
  const root = document.documentElement;
  const read = (name) => {
    try {
      return JSON.parse(localStorage.getItem(name));
    } catch {
      return null; // 저장소를 쓸 수 없으면 빈 상태로 시작한다.
    }
  };

  const saved = read("agentlint:workspace:v2");
  // 연결 안내는 메뉴의 점과 같은 기준(live: 비서가 지금 스스로 확인하고 있음)으로만 숨긴다. 한 번 들어왔을 뿐(linked)이면 안내를 그대로 둔다.
  const linked = saved?.live ? "yes" : read("agentlint:alone") ? "alone" : "";
  const app = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;

  // 홈 화면의 아이콘으로 앱을 켰는지. 아이폰의 아이콘은 쓰던 기록의 전용 링크를 연다(install.js의 carryRecord).
  // 비서를 연결한 적이 없을 때만 연결 화면부터 연다. 아직 모르면 요청 화면을 열고, 기록을 받은 뒤에 home.js가 정한다.
  let link = /^\/w\/([a-z]{8,20})\/?$/.exec(location.pathname)?.[1];
  if (navigator.standalone === true && link && !location.hash && saved?.code !== link) {
    history.replaceState(null, "", "/"); // 링크에서 열쇠가 빠졌다
    link = "";
  }
  const launched = app && (location.pathname === "/" ? !location.hash : link && /^#k=./.test(location.hash));
  const fresh = saved ? saved.linked === false && (!link || saved.code === link) : !link;
  if (launched) root.dataset.launch = "";
  if (launched && !linked && fresh) history.replaceState(null, "", "/#/connect-agent");

  const home = /^\/(?:w\/([a-z]{8,20})\/?)?$/.exec(location.pathname);
  if (home) {
    const name = location.hash.replace(/^#\/?/, "").split(/[/?]/)[0];
    const view = { plan: "plan", example: "plan", explore: "explore", "connect-agent": "connect", connect: "connect", "test-agent": "connect", test: "connect" };
    root.dataset.view = view[name] || "ask";
    // #/test-agent는 연결 화면 가운데 지금 연결 상태만 보여 준다(style.css). 연결 단계가 먼저 그려졌다 사라지지 않게 미리 정한다.
    if (name === "test-agent" || name === "test") root.dataset.sub = "test";

    if (app) root.dataset.app = "";
    if (linked) root.dataset.linked = linked;
    // 연결 없이 쓰는 중이면 '받은 AI 답변 바로 검수하기' 탭이 골라진 채로 연다. 주소에 mode가 있으면 그것을 따른다(home.js의 pickMode).
    // 새로 고쳐도 같은 탭이 먼저 그려진다. 그다음에는 home.js가 고른 탭을 data-tab에 적는다.
    const mode = /[?&]mode=(\w+)/.exec(location.hash)?.[1];
    if (mode ? mode === "check" : linked === "alone") root.dataset.tab = "check";

    const code = home[1];
    if (!code || saved?.code === code) {
      if (saved?.rows) root.dataset.rows = Math.min(saved.rows, 6);
    } else {
      root.dataset.rows = 3; // 처음 여는 기록이라 요청이 몇 개인지 모른다
      const key = /[#?&]k=./.test(location.hash) || [read("agentlint:workspace:previous")].flat().some((p) => p?.code === code && p.key);
      if (!key) root.dataset.only = "";
    }
  }

  // 나머지 스크립트를 다 받기 전에 '검수용 질문 만들기'를 누르면, 적은 글을 지키고 준비되는 대로 보낸다(home.js 끝).
  addEventListener("submit", (e) => {
    if (e.defaultPrevented || e.target.method === "dialog") return; // 확인 창은 브라우저가 닫게 둔다
    e.preventDefault();
    root.dataset.early = e.target.id;
  });

  // 휴대폰 키보드가 올라와 있는지 html의 kb-open으로 알린다. style.css가 그동안 아래에 떠 있는 메뉴를 숨긴다.
  // 글을 적는 칸에 초점이 있고, 보이는 화면 높이가 평소보다 크게 줄었을 때만 키보드로 본다(주소창이 접히는 정도는 무시).
  // 안드로이드는 viewport 메타의 interactive-widget=resizes-content로 창 높이까지 줄어드니, 창 높이가 아니라 평소 높이와 견준다.
  const vv = globalThis.visualViewport;
  if (vv && root.classList) {
    let width = vv.width;
    let full = vv.height * vv.scale;
    const keyboard = () => {
      const seen = vv.height * vv.scale; // 확대해도 키보드로 착각하지 않게 배율을 되돌린다
      if (vv.width !== width) [width, full] = [vv.width, seen]; // 화면을 돌리면 평소 높이를 새로 잰다
      const typing = document.activeElement?.matches?.("textarea, select, [contenteditable], input:not([type=checkbox], [type=radio], [type=button], [type=submit])");
      if (!typing) full = Math.max(full, seen);
      root.classList.toggle("kb-open", Boolean(typing) && full - seen > 150);
    };
    vv.addEventListener("resize", keyboard);
    addEventListener("focusin", keyboard);
    addEventListener("focusout", () => setTimeout(keyboard)); // 초점이 다른 칸으로 옮겨 가는 중이면 그 칸을 보고 정한다
  }

  // 스크립트를 받지 못하면 화면이 '불러오는 중'에 멈춘다. 까닭과 할 일을 알린다.
  const broken = () => {
    const bar = document.createElement("p");
    bar.className = "offline";
    bar.setAttribute("role", "alert");
    bar.textContent = "화면을 다 불러오지 못했어요. 인터넷 연결을 확인하고 새로고침해 주세요.";
    document.body.append(bar);
  };
  addEventListener(
    "error",
    (e) => {
      if (e.target.tagName !== "SCRIPT") return;
      if (document.readyState === "loading") addEventListener("DOMContentLoaded", broken);
      else broken();
    },
    true
  );
})();
