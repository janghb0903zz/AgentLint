// 둘러보기의 예시에서 예시 결과로 갔다가 뒤로 가기로 같은 단계에 돌아오는 길(public/tour-back.js)과, home.js가 그 길을 잇는 자리.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { TOUR_BACK_KEY, createTourBack } from "../public/tour-back.js";

const read = async (name) => (await readFile(new URL(`../public/${name}`, import.meta.url), "utf8")).replaceAll("\r\n", "\n");
const home = await read("index.html");
const js = await read("home.js");
const tourHtml = home.match(/<dialog class="dialog guide tour" id="tour"[\s\S]*?<\/dialog>/)[0];
// 둘러보기에 있는 예시 결과 링크: 고른 이유 보기와 다른 예시 세 가지
const LINKS = [...tourHtml.matchAll(/<a class="pill[^"]*" href="(#\/example\/[\w-]+)"/g)].map((m) => m[1]);
const STEP_TWO = 1; // 둘째 단계(2 / 2)

/** 브라우저의 방문 기록. 기록마다 state가 따로 있고, 새 기록을 쌓으면 앞으로 갈 기록은 사라진다. */
function browserHistory(first) {
  const entries = [{ url: first, state: null }];
  let i = 0;
  return {
    get state() {
      return entries[i].state;
    },
    get url() {
      return entries[i].url;
    },
    get length() {
      return entries.length;
    },
    pushState(state, _, url) {
      entries.splice(i + 1, Infinity, { url, state: structuredClone(state) });
      i += 1;
    },
    replaceState(state, _, url = entries[i].url) {
      entries[i] = { url, state: structuredClone(state) };
    },
    back: () => (i = Math.max(0, i - 1)),
    forward: () => (i = Math.min(entries.length - 1, i + 1)),
  };
}

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
}

/**
 * home.js가 하는 일을 그대로 옮긴 화면. 둘러보기(dialog)와 주소만 흉내 낸다.
 * - 화면을 옮기면(moveTo) 열린 둘러보기를 닫되 남긴 것은 그대로 둔다. 뒤로·앞으로 가기로 남긴 둘러보기가 있는 화면에 돌아오면 같은 단계로 다시 연다.
 * - 왼쪽 위 뒤로 가기는 둘러보기에서 온 예시 결과면 '예시로 돌아가기'(history.back), 아니면 '요청·결과'(#/ask로 간다)다.
 */
function app({ first = "#/ask", storage = memoryStorage() } = {}) {
  const history = browserHistory(first);
  let trail = createTourBack({ history, storage });
  const tour = { open: false, then: "", at: 0, top: 0 };
  const moved = (traversal) => {
    tour.open = false;
    const back = traversal && trail.restore();
    if (back) Object.assign(tour, back, { open: true });
  };
  // 링크·버튼으로 옮겨 가기(go). 같은 주소면 기록을 쌓지 않는다.
  const go = (url, state = null) => {
    if (history.url !== url) history.pushState(state, "", url);
    moved(false);
  };
  const s = {
    history,
    tour,
    go,
    get url() {
      return history.url;
    },
    /** '비서 연결'(then: connect)이나 '예시로 둘러보기'(then: "") */
    openTour: (then) => Object.assign(tour, { open: true, then, at: 0, top: 0 }),
    /** '다음'을 눌러 둘째 단계로 가서 예시 링크까지 내려 읽는다 */
    next: () => Object.assign(tour, { at: STEP_TWO, top: 640 }),
    /** 둘러보기 안의 예시 링크 */
    pick(url) {
      assert.ok(tour.open, "둘러보기 안에 있는 링크다");
      const state = trail.leave({ then: tour.then, at: tour.at, top: tour.top });
      tour.open = false;
      go(url, state);
    },
    /** ×·바깥 누르기·Esc */
    close() {
      trail.forget();
      tour.open = false;
    },
    /** 건너뛰기·다 봤어요. then이 connect면 '건너뛰고 연결하기'·'연결하러 가기'라서 연결 화면으로 간다. */
    finish() {
      const then = tour.then;
      trail.forget();
      tour.open = false;
      if (then === "connect") go("#/connect-agent");
    },
    backText: () => (history.url.startsWith("#/example/") && trail.canReturn() ? "예시로 돌아가기" : "요청·결과"),
    backLink: () => (s.backText() === "예시로 돌아가기" ? s.back() : go("#/ask")),
    back() {
      history.back();
      moved(true);
    },
    forward() {
      history.forward();
      moved(true);
    },
    /** 새로 고침. 방문 기록의 state와 이 탭의 저장소는 남고, 둘러보기는 닫힌 채로 시작한다. */
    reload() {
      trail = createTourBack({ history, storage });
      tour.open = false;
    },
  };
  return s;
}

test("tour back: all four example links sit in step two of the tour", () => {
  assert.equal(LINKS.length, 4, "고른 이유 보기와 다른 예시 세 가지");
  const steps = tourHtml.split('<section class="tour-step"').slice(1);
  assert.equal(steps.length, 2);
  for (const url of LINKS) assert.ok(steps[STEP_TWO].includes(`href="${url}"`), url);
  assert.ok(tourHtml.includes('href="#/example/sample-gangnam-dinner" data-open-sample="sample-gangnam-dinner">고른 이유 보기</a>'));
});

test("tour back: from any example link, the top-left back link returns to step two of the tour with the same next step", () => {
  for (const url of LINKS) {
    for (const then of ["connect", ""]) {
      const s = app();
      s.openTour(then);
      s.next();
      s.pick(url);
      assert.equal(s.url, url);
      assert.equal(s.tour.open, false, "예시 결과를 가리지 않는다");
      assert.equal(s.backText(), "예시로 돌아가기");
      s.backLink();
      assert.equal(s.url, "#/ask");
      assert.deepEqual({ ...s.tour }, { open: true, then, at: STEP_TWO, top: 640 }, `${url}: 같은 단계, 같은 then(${then || "다 봤어요"}), 읽던 위치`);
      assert.equal(s.history.length, 2, "새 방문 기록을 쌓지 않아 브라우저의 뒤로 가기와 어긋나지 않는다");
    }
  }
});

test("tour back: the browser's back and forward agree with the back link", () => {
  const s = app({ first: "#/plan/p1" });
  s.go("#/ask");
  s.openTour("connect");
  s.next();
  s.pick(LINKS[0]);
  s.back();
  assert.equal(s.url, "#/ask");
  assert.deepEqual({ ...s.tour }, { open: true, then: "connect", at: STEP_TWO, top: 640 });
  s.forward();
  assert.equal(s.url, LINKS[0]);
  assert.equal(s.tour.open, false, "앞으로 가기로 예시 결과에 가면 둘러보기가 닫힌다");
  assert.equal(s.backText(), "예시로 돌아가기");
  s.back();
  assert.equal(s.tour.open, true, "다시 뒤로 가면 또 열린다");
  assert.equal(s.tour.then, "connect");
  // 다시 연 둘러보기를 닫지 않고 더 뒤로 가면 닫히고, 앞으로 가기로 오면 다시 열린다
  s.back();
  assert.equal(s.url, "#/plan/p1");
  assert.equal(s.tour.open, false);
  s.forward();
  assert.equal(s.tour.open, true);
});

test("tour back: once the person closes the tour, back and forward never bring it back", () => {
  // ×·바깥·Esc
  const x = app();
  x.openTour("connect");
  x.next();
  x.pick(LINKS[0]);
  x.back();
  x.close();
  x.forward();
  assert.equal(x.url, LINKS[0]);
  assert.equal(x.backText(), "요청·결과", "닫은 둘러보기로는 돌아가지 않는다");
  x.back();
  assert.equal(x.url, "#/ask");
  assert.equal(x.tour.open, false);

  // 건너뛰고 연결하기·연결하러 가기 → 연결 화면. 뒤로 가도 둘러보기는 없다.
  const c = app();
  c.openTour("connect");
  c.next();
  c.pick(LINKS[1]);
  c.backLink();
  c.finish();
  assert.equal(c.url, "#/connect-agent");
  c.back();
  assert.equal(c.url, "#/ask");
  assert.equal(c.tour.open, false);

  // 다 봤어요·건너뛰기 → 그 자리에 남는다
  const d = app();
  d.openTour("");
  d.next();
  d.pick(LINKS[2]);
  d.backLink();
  d.finish();
  assert.equal(d.url, "#/ask");
  d.forward();
  assert.equal(d.backText(), "요청·결과");
  d.back();
  assert.equal(d.tour.open, false);

  // 다른 요청·결과 화면에서 새로 연 둘러보기를 닫아도 앞의 둘러보기까지 끝난다
  const n = app();
  n.openTour("connect");
  n.next();
  n.pick(LINKS[0]);
  n.go("#/ask"); // 메뉴의 요청·결과
  n.openTour("");
  n.close();
  n.back();
  assert.equal(n.url, LINKS[0]);
  assert.equal(n.backText(), "요청·결과");
  n.back();
  assert.equal(n.tour.open, false);
});

test("tour back: an example opened without the tour, and a request, still go back to requests", () => {
  // 주소 입력·공유 링크로 연 예시 결과
  const s = app({ first: LINKS[0] });
  assert.equal(s.backText(), "요청·결과");
  s.backLink();
  assert.equal(s.url, "#/ask");
  assert.equal(s.history.length, 2, "기존처럼 요청·결과로 간다");
  assert.equal(s.tour.open, false);

  // 둘러보기를 남겨 둔 탭이라도 주소창에 직접 적어 연 예시 결과나 요청 하나는 그 둘러보기에서 온 것이 아니다
  const t = app();
  t.openTour("connect");
  t.next();
  t.pick(LINKS[0]);
  t.go(LINKS[1]);
  assert.equal(t.backText(), "요청·결과");
  t.go("#/plan/p1");
  assert.equal(t.backText(), "요청·결과");
});

test("tour back: another example after coming back, and other screens in between, still lead back to the tour", () => {
  const s = app();
  s.openTour("connect");
  s.next();
  s.pick(LINKS[0]);
  s.backLink();
  s.pick(LINKS[1]); // 돌아와서 다른 예시
  assert.equal(s.backText(), "예시로 돌아가기");
  s.back();
  assert.deepEqual({ ...s.tour }, { open: true, then: "connect", at: STEP_TWO, top: 640 });
  s.forward();
  assert.equal(s.url, LINKS[1], "앞으로 가기는 마지막에 고른 예시");
  assert.equal(s.history.length, 2, "여러 번 오가도 방문 기록이 쌓이지 않는다");

  // 예시 결과에서 다른 화면으로 갔다가 돌아와도 왼쪽 위 뒤로 가기는 둘러보기로 간다
  s.go("#/explore");
  assert.equal(s.tour.open, false);
  s.back();
  assert.equal(s.url, LINKS[1]);
  assert.equal(s.backText(), "예시로 돌아가기");
  // '이 조건으로 직접 해 보기'나 메뉴로 연 요청·결과에는 둘러보기가 뜨지 않는다
  s.go("#/ask");
  assert.equal(s.tour.open, false);
  s.back();
  s.backLink();
  assert.equal(s.url, "#/ask");
  assert.equal(s.tour.open, true);
});

test("tour back: reloading the example keeps the way back; blocked storage still works until a reload", () => {
  const storage = memoryStorage();
  const s = app({ storage });
  s.openTour("connect");
  s.next();
  s.pick(LINKS[3]);
  assert.ok(storage.getItem(TOUR_BACK_KEY), "이 탭의 저장소에 남긴다");
  s.reload();
  assert.equal(s.backText(), "예시로 돌아가기");
  s.backLink();
  assert.deepEqual({ ...s.tour }, { open: true, then: "connect", at: STEP_TWO, top: 640 });
  s.close();
  assert.equal(storage.getItem(TOUR_BACK_KEY), null, "닫으면 지운다");

  const fail = () => {
    throw new Error("blocked");
  };
  const b = app({ storage: { getItem: fail, setItem: fail, removeItem: fail } });
  b.openTour("");
  b.next();
  b.pick(LINKS[0]);
  assert.equal(b.backText(), "예시로 돌아가기");
  b.backLink();
  assert.deepEqual({ ...b.tour }, { open: true, then: "", at: STEP_TWO, top: 640 });
  // 새로 고치면 잊는다. 그래도 왼쪽 위 링크와 브라우저의 뒤로 가기가 같은 곳(둘러보기 없는 요청·결과)으로 간다.
  b.reload();
  b.forward();
  assert.equal(b.backText(), "요청·결과");
  b.back();
  assert.equal(b.tour.open, false);
});

test("tour back: only back and forward reopen the tour, not a link to the page already shown", () => {
  const s = app();
  s.openTour("connect");
  s.next();
  s.pick(LINKS[0]);
  s.backLink();
  s.reload(); // 다시 연 둘러보기를 띄운 채 새로 고침: 둘러보기는 닫힌 채 시작한다
  assert.equal(s.tour.open, false);
  s.go("#/ask"); // 메뉴의 요청·결과나 로고(같은 주소)
  assert.equal(s.tour.open, false, "링크나 버튼으로는 둘러보기를 되살리지 않는다");
  s.forward();
  assert.equal(s.backText(), "예시로 돌아가기", "닫은 것은 아니라 예시 결과에서는 여전히 돌아갈 수 있다");
  s.backLink();
  assert.deepEqual({ ...s.tour }, { open: true, then: "connect", at: STEP_TWO, top: 640 });
});

test("tour back: home.js wires the way back into the tour, the address changes and the top-left back link", () => {
  // 뒤로 가기 링크: 처음 글은 요청·결과. 둘러보기의 예시에서 온 예시 결과에서만 '예시로 돌아가기'가 되고, 누르면 방문 기록을 하나 되돌린다.
  assert.match(home, /<a class="back" id="plan-back" href="#\/ask">요청·결과<\/a>/);
  assert.ok(js.includes('const backText = here.route === "example" && tourBack.canReturn() ? "예시로 돌아가기" : "요청·결과";'));
  assert.match(js, /\$\("#plan-back"\)\.addEventListener\("click", \(e\) => \{\n\s+if \(here\.route !== "example" \|\| !tourBack\.canReturn\(\)[^\n]*\) return;\n\s+e\.preventDefault\(\);\n\s+history\.back\(\);/);
  // 둘러보기의 예시 링크: 닫기 전에(close가 tourThen을 지운다) 단계·then·읽던 위치를 남기고, 예시 결과의 방문 기록에 어디서 왔는지 적는다. 새 탭으로 여는 클릭은 건드리지 않는다.
  assert.match(
    js,
    /const a = e\.target\.closest\?\.\('a\[href\^="#\/"\]'\);\n\s+if \(!a \|\| e\.metaKey \|\| e\.ctrlKey \|\| e\.shiftKey\) return;\n\s+e\.preventDefault\(\);\n\s+const state = tourBack\.leave\(\{ then: tourThen, at: tourAt, top: \$\("#tour-body"\)\.scrollTop \}\);\n\s+tour\.close\(\);\n\s+go\(a\.hash, state\);/
  );
  assert.match(js, /function go\(hash, state = null\) \{\n\s+forward = true;\n\s+if \(location\.hash !== hash\) history\.pushState\(state, "", hash\);/);
  // 화면을 옮기면 둘러보기를 닫고, 뒤로·앞으로 가기(back이 있음)일 때만 새 화면의 제목에 초점을 둔 뒤 남긴 둘러보기를 같은 단계로 다시 연다
  assert.match(js, /function moveTo\(\) \{\n\s+const before = here;\n\s+here = parseUrl\(location\);\n(?:\s*\/\/[^\n]*\n)?\s+if \(tour\.open\) tour\.close\(\);/);
  assert.ok(js.includes("const back = forward ? null : (scrolls.get(location.hash) ?? 0);"), "링크·버튼으로 옮기면 back이 null");
  assert.match(js, /focusHeading\(\);\n(?:\s*\/\/[^\n]*\n)*\s+if \(back !== null\) reopenTour\(\);\n\}/);
  assert.match(js, /function reopenTour\(\) \{\n\s+const back = tourBack\.restore\(\);\n\s+if \(!back \|\| \$\("dialog\[open\]"\)\) return;\n\s+openTour\(back\.then, [^;]*;\n\s+\$\("#tour-body"\)\.scrollTop = back\.top;/);
  assert.match(js, /function openTour\(then, at = 0\) \{[\s\S]*?tourAt = at;\n\s+showTourStep\(at, false\);[\s\S]*?tourSteps\[at\]\.querySelector\("h2"\)\.focus/, "다시 열 때 첫 단계로 되돌리지 않고, 그 단계의 제목에 초점을 둔다");
  // 사용자가 닫으면(×·바깥·Esc·건너뛰기·다 봤어요) 남긴 것을 지운다. 연결 화면으로 가기 전에 지워야 거기서 뒤로 가도 되살아나지 않는다.
  assert.match(js, /function closeTour\(\) \{\n\s+tourBack\.forget\(\);\n\s+tour\.close\(\);/);
  assert.match(js, /function finishTour\(\) \{\n\s+const then = tourThen;\n\s+tourBack\.forget\(\);[^\n]*\n\s+tour\.close\(\);\n\s+if \(then === "connect"\) goConnect\(\);/);
  assert.ok(js.includes('$("#tour-close").addEventListener("click", closeTour);'));
  assert.ok(js.includes("if (e.target === tour) return closeTour();"));
  assert.ok(js.includes('tour.addEventListener("cancel", () => tourBack.forget());'));
  assert.ok(js.includes('tour.addEventListener("close", () => tour.open || (tourThen = ""));'), "늦게 온 close가 다시 연 둘러보기의 then을 지우지 않는다");
  // 먼저 처리한 링크 클릭은 주소 처리에서 건너뛴다. 아니면 뒤로 가기인데 읽던 위치를 되돌리지 못한다.
  assert.match(js, /const a = e\.target\.closest\?\.\("a\[href\]"\);\n(?:\s*\/\/[^\n]*\n)?\s+if \(!a \|\| e\.defaultPrevented \|\|/);
  // 이 탭의 저장소(sessionStorage)에만 남긴다. 다른 탭이나 다음 방문으로 이어지지 않는다.
  assert.match(js, /createTourBack\(\{\n\s+history,\n\s+storage: \{ getItem: \(k\) => sessionStorage\.getItem\(k\)/);
});
