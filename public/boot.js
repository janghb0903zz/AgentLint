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

  // 홈 화면에 추가한 앱으로 열었는지. 비서를 연결하기 전이면 연결 화면부터 연다(연결 없이 쓰기로 했으면 그대로 둔다).
  const saved = read("agentlint:workspace:v2");
  const linked = saved?.linked ? "yes" : read("agentlint:alone") ? "alone" : "";
  const app = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
  if (app && !linked && location.pathname === "/" && !location.hash) history.replaceState(null, "", "/#/connect-agent");

  const home = /^\/(?:w\/([a-z]{8,20})\/?)?$/.exec(location.pathname);
  if (home) {
    const name = location.hash.replace(/^#\/?/, "").split(/[/?]/)[0];
    const view = { plan: "plan", example: "plan", explore: "explore", "connect-agent": "connect", connect: "connect", "test-agent": "connect", test: "connect" };
    root.dataset.view = view[name] || "ask";

    if (app) root.dataset.app = "";
    if (linked) root.dataset.linked = linked;

    const code = home[1];
    if (!code || saved?.code === code) {
      if (saved?.rows) root.dataset.rows = Math.min(saved.rows, 6);
    } else {
      root.dataset.rows = 3; // 처음 여는 기록이라 요청이 몇 개인지 모른다
      const key = /[#?&]k=./.test(location.hash) || [read("agentlint:workspace:previous")].flat().some((p) => p?.code === code && p.key);
      if (!key) root.dataset.only = "";
    }
  }

  // 나머지 스크립트를 다 받기 전에 '요청하기'를 누르면, 적은 글을 지키고 준비되는 대로 보낸다(home.js 끝).
  addEventListener("submit", (e) => {
    if (e.defaultPrevented || e.target.method === "dialog") return; // 확인 창은 브라우저가 닫게 둔다
    e.preventDefault();
    root.dataset.early = e.target.id;
  });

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
