// 화면끼리, 그리고 화면과 서버가 같은 말을 하는지. 한쪽만 고치면 사용자가 보는 내용이 어긋나는 것들을 모았다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { CASES } from "../src/content/cases.js";
import { SAMPLES } from "../src/data/samples.js";
import { AXES as SERVER_AXES, LIMITS } from "../src/lib/constants.js";
import { buildAgentReportHtml } from "../src/lib/brief.js";
import { ASSETS } from "../scripts/dev.mjs";
import { handleRequest } from "../src/worker.js";
import { AXES, AXIS_PLAIN, answerClaims, checkLabel, findingText, koCount, meterText, phoneOf } from "../public/plain.js";
import { curatedSeedBrands } from "../src/data/curation.js";
import { MAX_CANDIDATES, manifestFor, monitorPrompt, linksFor, requestPrompt } from "../public/prompts.js";

const root = new URL("../public/", import.meta.url);
const read = async (name) => (await readFile(new URL(name, root), "utf8")).replaceAll("\r\n", "\n");
const PAGES = ["index.html", "lint.html", "connect.html", "404.html", ...(await readdir(new URL("cases/", root))).map((f) => `cases/${f}`)];
const SCRIPTS = (await readdir(root)).filter((f) => f.endsWith(".js"));
const reportPage = buildAgentReportHtml(
  { workspace: { code: "abcdefghij" }, plans: [], tasks: [{ id: "tka", plan_id: "pla", title: "t", instruction: "i", status: "pending", created_at: "" }] },
  { agentKey: "k" }
);

test("every page has the same header, menu and footer", async () => {
  const shell = async (name) => {
    const html = await read(name);
    return [/<header class="top">[\s\S]*?<\/header>/, /<footer class="foot">[\s\S]*?<\/footer>/].map((re) => html.match(re)?.[0]);
  };
  const home = await shell("index.html");
  assert.ok(home.every(Boolean));
  for (const p of PAGES) assert.deepEqual(await shell(p), home, `${p}: 홈의 머리말·꼬리말과 다르다. cases는 npm run build:cases로 다시 만든다`);
});

test("local files that pages point to exist, and none carries a version query", async () => {
  for (const p of [...PAGES, "manifest.webmanifest"]) {
    const body = await read(p);
    for (const [, path] of body.matchAll(/(?:href|src)"?[=:]\s*"\/([\w./-]+\.\w+)"/g)) assert.ok(existsSync(new URL(path, root)), `${p} → /${path}`);
  }
  // 파일마다 버전이 다르면 같은 모듈이 두 번 실행된다. 새 파일을 받는 일은 ETag가 맡는다.
  for (const f of [...PAGES, ...SCRIPTS]) assert.ok(!/\.(?:js|css)\?v=/.test(await read(f)), f);
  assert.ok(!/\?v=/.test(reportPage));
});

test("scripts only look up elements that are on their page", async () => {
  for (const [html, scripts] of [
    [await read("index.html"), ["home.js", "explore.js"]],
    [await read("lint.html"), ["lint.js"]],
    [await read("connect.html"), ["connect.js"]],
    [reportPage, ["agent-report.js"]],
  ]) {
    for (const s of scripts) {
      const ids = new Set([...(await read(s)).matchAll(/\$\("#([\w-]+)"\)/g)].map((m) => m[1]));
      assert.ok(ids.size > 0, s);
      for (const id of ids) assert.ok(html.includes(`id="${id}"`), `${s} uses #${id}`);
    }
  }
});

test("before the first paint: the right view, room for the list, and no form on a view-only record", async () => {
  const source = await read("boot.js");
  const boot = (path, stored = {}, { app = false, ios = false } = {}) => {
    let url = new URL(path, "https://x.example");
    const dataset = {};
    on = {};
    vm.runInNewContext(source, {
      location: {
        get pathname() {
          return url.pathname;
        },
        get hash() {
          return url.hash;
        },
      },
      history: { replaceState: (a, b, to) => (url = new URL(to, url)) },
      navigator: { standalone: ios },
      matchMedia: () => ({ matches: app }),
      localStorage: { getItem: (k) => (k in stored ? JSON.stringify(stored[k]) : null) },
      document: { documentElement: { dataset } },
      addEventListener: (type, fn) => (on[type] = fn),
    });
    return { ...dataset };
  };
  let on;
  const mine = { "agentlint:workspace:v2": { code: "abcdefghij", key: "k", rows: 9 } };
  assert.deepEqual(boot("/"), { view: "ask" });
  assert.deepEqual(boot("/#/plan/x", mine), { view: "plan", rows: 6 });
  assert.deepEqual(boot("/w/abcdefghij", mine), { view: "ask", rows: 6 });
  assert.deepEqual(boot("/w/bbbbbbbbbb", mine), { view: "ask", rows: 3, only: "" });
  assert.deepEqual(boot("/w/bbbbbbbbbb#k=secret", mine), { view: "ask", rows: 3 });
  assert.deepEqual(boot("/w/bbbbbbbbbb#/explore?q=a&k=secret"), { view: "explore", rows: 3 });
  assert.deepEqual(boot("/w/bbbbbbbbbb", { "agentlint:workspace:previous": [{ code: "bbbbbbbbbb", key: "k" }] }), { view: "ask", rows: 3 });
  assert.deepEqual(boot("/connect", mine), {}, "홈이 아닌 화면의 메뉴 표시는 건드리지 않는다");
  for (const path of ["/connect", "/lint/abcdef", "/w/abcdefghij/report?key=k"]) assert.deepEqual(boot(path, {}), {}, `저장된 기록이 없는 사람이 ${path}를 열어도 오류가 없다`);

  // 홈 화면에 추가한 앱: 연결하기 전이면 연결부터. 연결했거나, 연결 없이 쓰기로 했거나, 다른 주소로 열었으면 그대로 둔다.
  const app = { app: true };
  const linked = { "agentlint:workspace:v2": { code: "abcdefghij", key: "k", rows: 0, linked: true, live: true } };
  const visited = { "agentlint:workspace:v2": { code: "abcdefghij", key: "k", rows: 0, linked: true, live: false } };
  const notYet = { "agentlint:workspace:v2": { code: "abcdefghij", key: "k", rows: 9, linked: false } };
  assert.deepEqual(boot("/", {}, app), { launch: "", view: "connect", app: "" });
  assert.deepEqual(boot("/", notYet, app), { launch: "", view: "connect", app: "", rows: 6 }, "요청한 적이 있어도 연결 전이면 연결부터 보인다");
  assert.deepEqual(boot("/", mine, app), { launch: "", view: "ask", app: "", rows: 6 }, "연결했는지 모르면 다시 연결하라고 하지 않는다");
  assert.deepEqual(boot("/", linked, app), { launch: "", view: "ask", app: "", linked: "yes" });
  // 비서가 한 번 들어왔을 뿐 지금 확인하지 않으면(메뉴의 점이 꺼짐) 연결 안내를 숨기지 않는다. 연결 화면으로 되돌리지도 않는다.
  assert.deepEqual(boot("/", visited, app), { launch: "", view: "ask", app: "" });
  // 연결 없이 쓰는 중이면 '받은 AI 답변 바로 검수하기' 탭(data-tab="check")이 골라진 채로 먼저 그려진다
  assert.deepEqual(boot("/", { ...visited, "agentlint:alone": 1 }, app), { launch: "", view: "ask", app: "", linked: "alone", tab: "check" });
  assert.deepEqual(boot("/", { "agentlint:alone": 1 }, app), { launch: "", view: "ask", app: "", linked: "alone", tab: "check" });
  // 아이폰의 아이콘은 쓰던 기록의 전용 링크를 연다. 저장 공간이 비어 있어도 연결 화면으로 보내지 않는다.
  assert.deepEqual(boot("/w/abcdefghij#k=secret", {}, app), { launch: "", view: "ask", app: "", rows: 3 });
  assert.deepEqual(boot("/w/abcdefghij#k=secret", notYet, app), { launch: "", view: "connect", app: "", rows: 6 });
  assert.deepEqual(boot("/w/abcdefghij", {}, { app: true, ios: true }), { launch: "", view: "connect", app: "" }, "링크에서 열쇠가 빠졌으면 처음처럼 시작한다");
  assert.deepEqual(boot("/#/plan/x", mine, app), { view: "plan", app: "", rows: 6 }, "알림 링크는 그 요청을 연다");
  assert.deepEqual(boot("/", linked), { view: "ask", linked: "yes" });

  // 고른 탭: 연결 없이 쓰는 중이면 새로 고쳐도, 다른 화면에서 돌아와도 바로 검수 탭. 주소의 mode가 먼저고, 비서가 지금 확인하고 있으면 질문 만들기.
  const alone = { "agentlint:alone": 1 };
  assert.deepEqual(boot("/", alone), { view: "ask", linked: "alone", tab: "check" }, "새로 고쳐도 연결 없이 쓰는 중이면 바로 검수 탭");
  assert.deepEqual(boot("/#/ask", { ...mine, ...alone }), { view: "ask", rows: 6, linked: "alone", tab: "check" });
  assert.deepEqual(boot("/#/ask?mode=ask", alone), { view: "ask", linked: "alone" }, "주소에 mode=ask가 있으면 질문 만들기");
  assert.deepEqual(boot("/#/ask?mode=check"), { view: "ask", tab: "check" }, "주소에 mode=check가 있으면 처음 온 사람도 바로 검수");
  assert.deepEqual(boot("/", { ...linked, ...alone }), { view: "ask", linked: "yes" }, "비서가 지금 확인하고 있으면 질문 만들기");
  assert.deepEqual(boot("/", visited), { view: "ask" }, "처음 온 사람과 연결 없이 쓰기를 고르지 않은 사람은 질문 만들기");
  assert.equal(JSON.parse(await read("manifest.webmanifest")).start_url, "/", "boot.js가 '/'로 열린 것을 앱을 켠 것으로 본다");

  // 나머지 스크립트를 받기 전에 누르면 페이지가 새로 열려 적은 글이 사라진다. 확인 창(method=dialog)은 막지 않는다.
  const submit = (target, defaultPrevented = false) => {
    let stopped = false;
    on.submit({ target, defaultPrevented, preventDefault: () => (stopped = true) });
    return stopped;
  };
  assert.equal(submit({ id: "ask-form", method: "get" }), true);
  assert.equal(submit({ id: "", method: "dialog" }), false, "막으면 확인 창의 버튼이 듣지 않는다");
  for (const p of ["index.html", "lint.html", "connect.html"]) assert.ok((await read(p)).includes('<script src="/boot.js"></script>'), p);
  assert.ok(reportPage.includes('<script src="/boot.js"></script>'));
});

test("the home-screen guide knows which phone it is on, and when it is inside another app", () => {
  const ios = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
  const android = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36";
  const of = (userAgent, maxTouchPoints = 5) => Object.values(phoneOf({ userAgent, maxTouchPoints })).join("/");
  assert.equal(of(ios), "iphone//26");
  assert.equal(of(ios.replace("Version/26.0", "Version/27.1")), "iphone//27");
  assert.equal(of(ios.replace("Version/26.0", "CriOS/142.0.0.0")), "iphone//0", "아이폰 크롬");
  assert.equal(of(mac), "iphone//26", "아이패드");
  assert.equal(of(mac, 0), "//0", "맥에서는 띄우지 않는다");
  assert.equal(of(android), "android//0");
  assert.equal(of("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/142.0.0.0 Safari/537.36", 10), "//0", "터치되는 컴퓨터");
  assert.equal(of(`${ios} KAKAOTALK 25.9.0`), "iphone/kakao/0");
  assert.equal(of(`${android} KAKAOTALK 25.9.0`), "android/kakao/0");
  assert.equal(of(`${ios} NAVER(inapp; search; 2000; 12.14.0; 16)`), "iphone/other/0");
  assert.equal(of("Mozilla/5.0 (Linux; Android 15; SM-S938N; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/142.0.0.0 Mobile Safari/537.36 Instagram 400.0"), "android/other/0");
});

test("an iPhone home-screen icon opens the record the person already uses", async () => {
  const origin = "https://x.example";
  const { owner } = linksFor({ origin, code: "abcdefghij", key: "k" });
  const made = manifestFor(JSON.parse(await read("manifest.webmanifest")), { origin, owner });
  assert.equal(made.start_url, "https://x.example/w/abcdefghij#k=k");
  assert.equal(made.scope, "https://x.example/", "범위를 적지 않으면 /w/ 밖의 화면이 앱이 아니라 브라우저에서 열린다");
  assert.ok(made.icons.every((i) => i.src.startsWith(`${origin}/icon-`)), "본문이 주소 안에 들어가서 상대 주소를 쓸 수 없다");
  const res = await handleRequest(new Request(`${origin}/w/abcdefghij`), { ASSETS });
  assert.match(res.headers.get("content-security-policy"), /manifest-src 'self' data:/);
});

test("limits on screen match the server", async () => {
  const home = await read("home.js");
  assert.equal(Number(home.match(/MAX_REQUEST = (\d+)/)[1]), LIMITS.MAX_REQUEST_CHARS);
  assert.equal(Number(home.match(/MAX_ANSWER = (\d+)/)[1]), LIMITS.MAX_TEXT_CHARS);
  assert.equal(MAX_CANDIDATES, LIMITS.MAX_CANDIDATES);
  assert.equal(koCount(MAX_CANDIDATES, "곳"), "다섯 곳");
  const links = linksFor({ origin: "https://x.example", code: "abcdefghij", key: "k" });
  for (const text of [monitorPrompt(links), requestPrompt({ plan: { id: "pla", title: "t", request_prompt: "p" }, links })]) assert.ok(text.includes(`${LIMITS.MAX_CANDIDATES}곳까지`), text);
});

test("the example on the first screen is the real result of that sample", async () => {
  const box = (await read("index.html")).match(/<section class="example[\s\S]*?<\/section>/)[0];
  const res = await handleRequest(new Request("https://x.example/api/lint/sample-gangnam-dinner"), {});
  const { decision, checks, input } = await res.json();
  const of = (key) => checks.filter((c) => c.brand_key === key);
  const texts = (re) => [...box.matchAll(re)].map((m) => m[1]);

  assert.equal(texts(/<p class="result">([^<]+)</g)[0], findingText(decision));
  const picks = [...decision.top_picks, ...decision.extra_passed];
  assert.deepEqual(texts(/<h3>([^<]+)<\/h3><p class="meter">/g), picks.map((b) => b.name));
  assert.deepEqual(texts(/<\/span>([^<]+)<\/p><\/div><\/li>/g), picks.map((b) => meterText(of(b.key))));
  // 확인이 더 필요한 곳도 AI가 추천한 후보라는 것이 보이게 카드·배지·이유로 그린다
  const why = [...box.matchAll(/<li class="alt"><span class="alt-badge">AI 추천<\/span><span class="alt-name">([^<]+)<\/span><span class="alt-why">([^<]+)<\/span><\/li>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(why.map(([name]) => name), decision.excluded.map((b) => b.name));
  for (const [i, [, label]] of why.entries()) {
    const b = decision.excluded[i];
    const shown = b.matched ? of(b.key).filter((c) => c.status === "WARN").map((c) => checkLabel(c, input)) : ["추천 기록 없음"];
    assert.ok(shown.includes(label), `${b.name}: ${label}`);
  }
});

test("the first screen names the four checks, and sample chips open an example that shows the AI's own answer", async () => {
  const home = await read("index.html");
  // 네 가지 확인의 이름: 서버와 같은 순서, 둘러보기의 예시와 결과 화면(result.js가 쓰는 plain.js)이 같은 이름
  assert.deepEqual(AXES.map(([axis]) => axis), SERVER_AXES.map((a) => a.axis));
  const box = home.match(/<section class="example[\s\S]*?<\/section>/)[0];
  const axes = box.match(/<p class="axes-list">([\s\S]*?)<\/p>/)[1];
  assert.deepEqual([...axes.matchAll(/<span>([^<]+)<\/span>/g)].map((m) => m[1]), AXES.map(([, name]) => name));
  assert.ok((await read("result.js")).includes("axesNote()"), "결과 화면에도 네 가지 이름을 보여 준다");

  // 예시 알약 → 예시 결과(#/example/…). 예시의 원래 답은 원문 조각을 이은 것이라 샘플 답과 같아야 한다.
  const chips = [...home.matchAll(/<a class="pill[^"]*" href="#\/example\/([\w-]+)" data-open-sample="([\w-]+)">/g)];
  assert.deepEqual(chips.map((m) => m[2]).sort(), Object.keys(SAMPLES).sort(), "샘플마다 예시 결과로 가는 알약이 하나씩 있다");
  for (const [, href, id] of chips) {
    assert.equal(href, id);
    const data = await (await handleRequest(new Request(`https://x.example/api/lint/${id}`), {})).json();
    assert.equal(data.segments.map((s) => s.t).join("").trim(), SAMPLES[id].text.trim(), id);
  }

  // 세 단계 요약(방법 고르기 → 조건 적기 → 실행 전 검수)과, 방법 고르기의 두 갈래(비서 연결 / 연결 없이 붙여 넣기)
  const flow = [...home.match(/<ol class="flow"[^>]*>([\s\S]*?)<\/ol>/)[1].matchAll(/<li([^>]*)>([^<]+)<\/li>/g)];
  assert.deepEqual(flow.map((m) => m[2]), ["방법 고르기", "조건 적기", "실행 전 검수"]);
  assert.deepEqual(flow.map((m) => m[1].includes('aria-current="step"')), [true, false, false], "처음에는 첫 단계 '방법 고르기'만 지금 할 단계로 보인다");
  const css = await read("style.css");
  assert.match(css, /\.flow \[aria-current="step"\] \{/, "지금 할 단계의 강조는 순서(nth-child)가 아니라 aria-current로 정한다");
  assert.ok(!/\.flow[^{]*:nth-(?:child|of-type)/.test(css), "단계 강조를 순서로 정하면 가운데 단계가 먼저인 것처럼 보일 수 있다");
  const tip = home.match(/<ul class="tip-ways"[\s\S]*?<\/ul>/)[0];
  assert.ok(tip.includes("비서 연결") && tip.includes("연결 없이") && tip.includes("붙여 넣"));
  // 두 갈래는 카드 두 장: 카드마다 아이콘, 제목 한 줄, 설명 한 줄, 작은 버튼 하나
  const ways = [...tip.matchAll(/<li class="way [\w-]+">([\s\S]*?)<\/li>/g)].map((m) => m[1]);
  assert.equal(ways.length, 2);
  for (const w of ways) {
    for (const part of ['class="way-icon"', 'class="way-title"', 'class="way-text"', 'class="way-go']) assert.equal(w.split(part).length - 1, 1, part);
    assert.ok(w.includes('class="app-logo"'), "카드마다 앱 로고가 있다");
  }
  const js = await read("home.js");
  assert.ok(js.includes('$("#ask-check-go").addEventListener("click", pickPaste)'), "'연결 없이' 카드의 버튼은 바로 검수 칸을 연다");
  assert.match(js, /function pickPaste\(\) \{\n\s+chooseAlone\(\);\n\s+startCheck\(\);/, "연결 없이 쓰기로 정하고(다음에는 한 줄로) 붙여 넣는 칸을 연다");
  assert.ok(js.includes('$("#flow-fill").textContent = fill'), "바로 검수면 둘째 단계가 '답 붙여 넣기'로 바뀐다");
});

test("the test-agent address shows the live connection check, not the setup steps", async () => {
  const home = await read("index.html");
  const js = await read("home.js");
  const css = await read("style.css");
  // boot.js가 첫 그림 전에, home.js가 주소가 바뀔 때마다 data-sub="test"를 정한다
  assert.ok((await read("boot.js")).includes('if (name === "test-agent" || name === "test") root.dataset.sub = "test";'));
  assert.ok(js.includes('if (here.route === "test") document.documentElement.dataset.sub = "test";'));
  // 연결 단계·관리·개발 도구는 숨기고, 점검 목록과 다시 확인 버튼만 보인다
  assert.match(css, /:root\[data-sub="test"\] #view-connect :is\([^)]*#connect-steps > li:not\(#view-test\)[^)]*\)/);
  assert.match(home, /<ul class="verify-list test-only" id="test-checks"/);
  assert.match(home, /<h1 id="connect-title"><span class="connect-only">AI 비서 연결<\/span><span class="test-only">연결 확인<\/span><\/h1>/);
  assert.ok(js.includes('setTitle(test ? "연결 확인" : "비서 연결")'));
});

test("weekly data is labelled as weekly, not real-time, on every screen that shows it", async () => {
  for (const p of PAGES) assert.ok((await read(p)).includes("매주 한 번 갱신(실시간 아님)"), `${p}: 꼬리말`);
  assert.match(await read("index.html"), /<p class="fresh"><span>추천 기록 기준 <strong data-week>확인 중<\/strong><\/span><span>매주 한 번 모아 갱신<\/span><span>실시간 정보가 아니에요<\/span><\/p>/);
  assert.ok((await read("result.js")).includes("freshLine(result)"), "결과 화면에도 기준 주와 갱신 주기");
  assert.ok((await read("explore.js")).includes("freshLine({ data_week: data.week })"), "브랜드 상세에도 기준 주와 갱신 주기");
});

test("an empty brand search clears both the list and the detail pane", async () => {
  const js = await read("explore.js");
  assert.ok(js.includes("const none = found.state === \"ready\" && !found.items.length && !found.unlisted.length;"));
  assert.ok(js.includes("if (none && sp.get(\"brand\"))"), "고른 브랜드가 있어도 결과가 없으면 지운다");
  assert.ok(js.includes("emptyDetail(sp.get(\"q\") ?? \"\")"), "오른쪽 칸도 빈 상태 안내로 바뀐다");
});

test("the first screen says it checks AI answers, names the button by what it does, and keeps private words folded", async () => {
  const home = await read("index.html");
  const ask = home.match(/<section class="view" id="view-ask"[\s\S]*?<\/section>\n/)[0];
  assert.match(ask, /<h1 id="ask-title">[^<]*검증[^<]*<\/h1>/, "첫 제목에서 검수 서비스임이 드러난다");
  assert.match(ask, /<button class="btn primary" id="ask-submit" type="submit">검수용 질문 만들기<\/button>/);
  assert.match(home.match(/<title>([^<]+)<\/title>/)[1], /검증|검수/);
  assert.match(home.match(/<meta property="og:title" content="([^"]+)"/)[1], /검증|검수/);
  // 화면에 보이는 글에는 '비공개 주소'나 agent= 같은 주소 조각이 없다. 주소는 접힌 요청문(pre) 안에만 있다.
  const visible = home.replace(/<pre[\s\S]*?<\/pre>/g, "").replace(/<[^>]+>/g, " ");
  assert.ok(!visible.includes("비공개 주소"), "비공개 주소");
  assert.ok(!/agent=/.test(visible), "agent=");
  // 앱 이름 옆 로고: 있는 파일이고, 이름을 글로 함께 적으니 그림은 꾸밈(alt="")이다
  const logos = [...home.matchAll(/<img class="app-logo" src="\/logos\/([\w.-]+)" alt="" width="18" height="18">([^<]+)/g)].map((m) => [m[1], m[2].trim()]);
  for (const [file, name] of [["pickle.png", "피클"], ["muse.svg", "뮤즈"], ["chatgpt.svg", "챗GPT"], ["gemini.svg", "제미나이"]]) {
    assert.ok(logos.some(([f, n]) => f === file && n.startsWith(name)), `${name} 옆에 ${file}`);
    assert.ok(existsSync(new URL(`logos/${file}`, root)), file);
  }
  // 예시는 예시라고 눈에 띄게 적는다
  assert.ok(home.match(/<section class="example[\s\S]*?<\/section>/)[0].includes('<p class="sample-badge">예시 데이터</p>'));
  for (const f of ["home.js", "lint.js"]) assert.ok((await read(f)).includes('"예시 데이터"'), `${f}의 예시 결과에도 배지가 있다`);
});

test("the first screen offers two starts: make a question, or check an answer you already have", async () => {
  const home = await read("index.html");
  const js = await read("home.js");
  // 두 갈래 탭과, 각 탭이 가리키는 입력 칸
  const tabs = [...home.matchAll(/<button type="button" class="mode" role="tab" id="([\w-]+)" data-mode="(\w+)" aria-selected="(\w+)" aria-controls="([\w-]+)"[^>]*>([^<]+)<\/button>/g)];
  assert.deepEqual(tabs.map((m) => m[5]), ["원하는 조건으로 질문 만들기", "받은 AI 답변 바로 검수하기"]);
  assert.deepEqual(tabs.map((m) => m[3]), ["true", "false"], "처음에는 질문 만들기가 골라져 있다");
  for (const [, id, , , panel] of tabs) assert.match(home, new RegExp(`<form class="composer" id="${panel}" role="tabpanel" aria-labelledby="${id}"`));
  // 바로 검수: 요청문 복사 없이 기존 붙여 넣기 주소(/plans, manual)로 보내고, 결과는 요청 하나의 화면이 그린다
  assert.match(home, /<button class="btn primary" id="direct-submit" type="submit">답 확인하기<\/button>/);
  assert.match(js, /api\(`\/api\/w\/\$\{s\.code\}\/plans`, \{ method: "POST", key: s\.key, body: \{ text, purpose: e\.target\.elements\.purpose\.value, region: \$\("#direct-region"\)\.value, manual: true \} \}\)/);
  assert.ok(js.includes("go(`#/plan/${plan.id}`)"));
  assert.ok(js.includes('$("#step-copy").hidden = $("#step-send").hidden = direct'), "요청 없이 붙여 넣은 결과에는 요청문 복사 단계가 없다");
  // 1단계 방법 고르기: 두 장(비서 연결 / 연결 없이)을 접지 않고 제목 아래, 입력 칸보다 위에 펼쳐 둔다
  const ask = home.match(/<section class="view" id="view-ask"[\s\S]*?<div class="side">/)[0];
  assert.ok(!ask.includes("<details"), "두 장을 접힌 칸 안에 숨기지 않는다");
  const at = (s) => ask.indexOf(s);
  assert.ok(at('id="ask-title"') < at('id="ask-start"'), "제목 아래");
  assert.ok(at('id="ask-start"') < at('id="ask-modes"') && at('id="ask-link"') < at('id="ask-form"'), "탭과 입력 칸보다 위");
  assert.ok(at('id="ask-link-go"') > 0 && at('id="ask-check-go"') > 0);
  // 고른 뒤(비서가 확인하고 있음 yes / 연결 없이 alone)에는 두 장이 첫 화면을 차지하지 않고 한 줄로 줄어든다
  const css = await read("style.css");
  assert.match(css, /:root\[data-linked\] #ask-link,\n:root:not\(\[data-linked\]\) \.start-line,/);
  assert.match(ask, /<div class="start-line" id="start-line">[\s\S]*class="line-yes"[\s\S]*class="line-alone"[\s\S]*id="start-link"/);
  // 예시는 요청 화면에 늘 펼쳐 두지 않고 둘러보기 안에만 둔다. 내 요청은 그대로 있다.
  const view = home.match(/<section class="view" id="view-ask"[\s\S]*?<\/div><\/section>/)[0];
  assert.ok(!view.includes('class="example'), "요청 화면 옆의 상시 예시는 없앴다");
  assert.ok(view.includes('<section id="mine"'), "내 요청은 남는다");
  assert.ok(!view.includes('class="ideas"') && !js.includes("data-start"), "예시 칩 줄은 둘러보기로 바뀌었다");
  assert.match(view, /<button type="button" class="btn quiet" id="tour-open">예시로 둘러보기<\/button>/, "둘러보기를 다시 볼 수 있다");
  // 홈 화면 추가 안내는 지금처럼 휴대폰에서 요청 화면을 열 때 띄운다
  assert.ok(js.includes('else if (here.route === "ask" && !here.code) welcomeInstall();'));
});

test("choosing 'connect an assistant' shows a two-step tour first, with skip, then the connect screen, then the question tab", async () => {
  const home = await read("index.html");
  const js = await read("home.js");
  // 둘러보기: 접근성 있는 대화 상자, 두 단계, 단계 표시, 건너뛰기·이전·다음
  const tour = home.match(/<dialog class="dialog guide tour" id="tour" aria-labelledby="tour-label">[\s\S]*?<\/dialog>/)?.[0];
  assert.ok(tour, "둘러보기는 dialog다");
  const steps = [...tour.matchAll(/<section class="tour-step" aria-labelledby="(tour-\w+)"( hidden)?>/g)];
  assert.deepEqual(steps.map((m) => m[1]), ["tour-one", "tour-two"]);
  assert.deepEqual(steps.map((m) => Boolean(m[2])), [false, true], "처음에는 첫째 단계만 보인다");
  for (const [, id] of steps) assert.match(tour, new RegExp(`<h2 id="${id}" tabindex="-1"><span class="sr-only">두 단계 중 [^<]+</span>`), "단계마다 제목에 몇 번째인지 읽어 준다");
  assert.match(tour, /id="tour-count"/);
  for (const [id, label] of [["tour-skip", "건너뛰기"], ["tour-prev", "이전"], ["tour-next", "다음"]]) assert.match(tour, new RegExp(`<button type="button" class="btn[\\w ]*" id="${id}"( hidden)?>${label}</button>`), id);
  assert.match(tour, /id="tour-close" aria-label="닫기"/);
  // 첫째 단계는 조건으로 질문 만들기, 둘째 단계는 비서가 가져가서 검수 결과가 오는 예시(홈 예시를 그대로 옮김)
  assert.ok(tour.indexOf("원하는 조건") < tour.indexOf('class="example"'));
  // '비서 연결' → 둘러보기 → (다 보거나 건너뛰면) 연결 화면 → 연결이 확인되면 질문 만들기 탭
  assert.ok(js.includes('$("#ask-link-go").addEventListener("click", () => openTour("connect"))'));
  assert.ok(js.includes('$("#tour-skip").addEventListener("click", finishTour)'));
  assert.match(js, /function finishTour\(\) \{[\s\S]*?tour\.close\(\);\n\s+if \(then === "connect"\) goConnect\(\);/);
  assert.match(js, /function goConnect\(\) \{[\s\S]*?setAfterLink\(true\);\n\s+go\("#\/connect-agent"\);/);
  assert.match(js, /function toAsk\(\) \{\n\s+linkDone\(\);\n\s+mode = "ask";/, "연결 뒤에는 '원하는 조건으로 질문 만들기' 탭을 골라 둔다");
  assert.ok(js.includes('else if ((afterLink || watching) && !document.hidden) offerAsk();'), "연결이 확인되면 팝업으로 이어 준다");
  assert.ok(js.includes('"질문 만들러 가기"'), "연결 화면에 다음 단계 버튼이 나타난다");
  // 예시 결과로 가는 링크를 누르면 둘러보기를 닫고 그 주소로 간다(돌아오는 길은 tour-back.test.js). Esc·바깥 누르기·닫기 버튼으로도 닫힌다.
  assert.match(js, /const a = e\.target\.closest\?\.\('a\[href\^="#\/"\]'\);[\s\S]*?tour\.close\(\);\n\s+go\(a\.hash, state\);/);
  // 움직임은 짧게, 움직임 줄이기 설정이면 끈다
  const css = await read("style.css");
  const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  for (const sel of [".way", ".start-line", "#view-ask .composer", ".mode.nudge", ".tour-step:not([hidden])", ".tour .example"]) assert.ok(reduced.includes(sel), `움직임 줄이기: ${sel}`);
});

test("once the assistant connects, a popup offers the question tab instead of moving on its own", async () => {
  const home = await read("index.html");
  const js = await read("home.js");
  const css = await read("style.css");
  // 팝업: 접근성 있는 대화 상자. 제목·설명을 읽어 주고, 넘어가기·나중에 하기·닫기(×)가 있다.
  const box = home.match(/<dialog class="dialog guide linked" id="linked" aria-labelledby="linked-title" aria-describedby="linked-text">[\s\S]*?<\/dialog>/)?.[0];
  assert.ok(box, "연결 완료 팝업은 dialog다");
  assert.match(box, /<h2 id="linked-title">[^<]*연결됐어요<\/h2>/);
  assert.match(box, /<p class="guide-say" id="linked-text">/);
  assert.match(box, /<button type="button" class="btn primary" id="linked-go">원하는 조건으로 질문 만들기<\/button>/, "넘어가는 버튼은 탭과 같은 이름");
  assert.match(box, /<button type="button" class="btn" id="linked-later">나중에 하기<\/button>/);
  assert.match(box, /id="linked-close" aria-label="닫기"/);
  assert.ok(box.indexOf('id="linked-go"') < box.indexOf('id="linked-later"'), "넘어가는 버튼이 먼저");
  assert.ok(!/\d/.test(box.replace(/<[^>]+>/g, "")), "보이는 글에 숫자가 없다");

  // 저절로 옮기던 타이머(약 1.2초)는 없다. 연결이 확인되면 팝업을 띄우고, 누를 때만 옮긴다.
  assert.ok(!/setTimeout\([\s\S]{0,200}toAsk\(\)/.test(js), "연결 뒤 저절로 요청 화면으로 옮기지 않는다");
  assert.ok(!js.includes("moving"), "옮기기를 기다리던 상태가 남아 있지 않다");
  assert.match(js, /if \(!test\) \{\n\s+if \(state !== "active"\) watching = true;\n\s+else if \(\(afterLink \|\| watching\) && !document\.hidden\) offerAsk\(\);/, "#/test-agent가 아닌 연결 화면에서, 연결되는 순간에만 띄운다");
  assert.match(js, /function offerAsk\(\) \{\n\s+if \(\$\("dialog\[open\]"\)\) return;/, "다른 창이 떠 있으면 겹쳐 띄우지 않는다");
  assert.match(js, /function offerAsk\(\) \{[\s\S]*?linkedBox\.showModal\(\);\n\s+\$\("#linked-go"\)\.focus\(\);/, "열면 넘어가는 버튼에 초점");
  assert.ok(js.includes('if (VIEW[here.route] !== "connect") watching = false;'), "연결 화면을 떠나면 지켜보지 않는다");
  // 누르면 팝업을 닫고 '원하는 조건으로 질문 만들기' 탭이 골라진(aria-selected) 요청 화면으로. 탭에 초점도 준다.
  assert.match(js, /\$\("#linked-go"\)\.addEventListener\("click", \(\) => \{\n\s+linkedBox\.close\(\);\n\s+toAsk\(\);\n\}\);/);
  assert.match(js, /function toAsk\(\) \{[\s\S]*?go\("#\/ask"\);[\s\S]*?tab\.focus\(\{ preventScroll: true \}\);\n\}/);
  assert.match(js, /function showMode\(blocked = false\) \{[\s\S]*?t\.setAttribute\("aria-selected", String\(on\)\);/, "고른 탭은 aria-selected로 눌린 모습이 된다");
  // 나중에 하기·닫기·바깥 누르기로 닫는다. Esc는 dialog가 스스로 닫는다(showModal).
  assert.ok(js.includes('$("#linked-later").addEventListener("click", () => linkedBox.close());'));
  assert.ok(js.includes('$("#linked-close").addEventListener("click", () => linkedBox.close());'));
  assert.ok(js.includes("linkedBox.addEventListener(\"click\", (e) => e.target === linkedBox && linkedBox.close());"));
  assert.ok(!/linkedBox\.addEventListener\("cancel"/.test(js), "Esc를 막지 않는다");
  // 둘러보기와 같은 판(휴대폰에서는 아래에서 올라오는 시트)
  assert.match(css, /\n\.linked > \.sheet-close \{/);
  assert.match(css, /\n\.linked-mark \{/);
});

test("without an assistant the check-an-answer tab is picked, and stays picked after a reload", async () => {
  const home = await read("index.html");
  const js = await read("home.js");
  const css = await read("style.css");
  // 연결 없이 쓰기로 정하면(요청 화면의 '연결 없이' 카드나 연결 화면의 '연결 없이 쓰기') 바로 검수 탭을 고르고 이 기기에 남긴다
  assert.match(js, /function chooseAlone\(\) \{\n\s+setAlone\(true\);\n\s+mode = "check";/);
  assert.match(js, /function setAlone\(on\) \{[\s\S]*?localStorage\.setItem\(ALONE_KEY, "1"\)/);
  assert.match(js, /function useAlone\(\) \{\n\s+chooseAlone\(\);/);
  // 다시 오거나 새로 고치면: 탭을 직접 고르지 않았을 때 연결 없이 쓰는 중이면 check, 비서가 지금 확인하고 있으면 ask
  assert.ok(js.includes('if (!picked && (s.state === "ready" || s.state === "none")) mode = alone && !live() ? "check" : "ask";'));
  assert.ok(js.includes('let mode = document.documentElement.dataset.tab === "check" ? "check" : "ask";'), "처음 고른 탭은 첫 그림과 같다");
  assert.ok(js.includes("document.documentElement.dataset.tab = mode;"), "고른 탭을 html에 적는다");
  assert.ok(js.includes("const ALONE_KEY = \"agentlint:alone\";") && (await read("boot.js")).includes('read("agentlint:alone")'), "boot.js와 같은 저장 이름");
  // 비서를 연결하면 연결 없이 쓰기에서 벗어난다
  assert.match(js, /function linkDone\(\) \{\n\s+setAfterLink\(false\);\n\s+setAlone\(false\);/);
  // 첫 그림: 스크립트가 그리기 전에도 고른 칸만 보인다. 바로 검수 칸은 hidden 대신 data-tab으로 숨긴다([hidden]은 !important라 CSS로 되살릴 수 없다).
  assert.match(home, /<form class="composer" id="direct-form" role="tabpanel" aria-labelledby="mode-check" novalidate>/);
  assert.match(css, /\n:root:not\(\[data-tab\]\) #direct-form,\n:root\[data-tab="check"\] #ask-form \{\n\s+display: none;/);
  assert.match(css, /\n\.mode\[aria-selected="true"\],\n:root\[data-tab="check"\] #mode-check \{/);
  assert.match(css, /\n:root\[data-tab="check"\] #mode-ask \{/);
  // 탭 목록은 [data-mode]로 찾는다. html에 같은 이름을 쓰면 탭 목록에 html이 끼어든다.
  assert.ok(!(await read("boot.js")).includes("dataset.mode"));
  assert.ok(js.includes('const modeTabs = [...document.querySelectorAll("[data-mode]")];'));
});

test("the add-to-home-screen popup still opens only in a phone browser", async () => {
  const install = await read("install.js");
  assert.match(install, /export function welcomeInstall\(\) \{\n\s+if \(!phone\.kind \|\| isApp\(\) \|\|/, "휴대폰이 아니거나 이미 앱이면 띄우지 않는다");
  assert.ok((await read("home.js")).includes('else if (here.route === "ask" && !here.code) welcomeInstall();'));
});

test("the four checks sit in a two-by-two grid, the other examples fit one row, and the old note about dots is gone", async () => {
  const css = await read("style.css");
  const rule = (sel) => css.match(new RegExp(`\\n${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`))?.[1] ?? "";
  assert.match(rule(".axes-list"), /display: grid;\s+grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/, "같은 너비 두 칸씩");
  assert.match(rule(".axes-list > .axes-title"), /grid-column: 1 \/ -1;/, "제목은 한 줄로 위에");
  assert.match(rule(".pills"), /flex-wrap: nowrap;/, "다른 예시 알약은 줄을 바꾸지 않는다");
  assert.match(rule(".pills > .pill"), /white-space: nowrap;/);
  const home = await read("index.html");
  assert.match(home, /<p class="pills-label" id="pills-label">다른 예시<\/p>\s*<p class="pills" role="group" aria-labelledby="pills-label">/, "이름은 위에, 알약 세 개는 한 줄");
  for (const f of ["index.html", "result.js"]) assert.ok(!(await read(f)).includes("동그라미 하나가 확인 항목 하나예요"), `${f}: 아래 설명 문장은 없앴다`);
});

test("the developer link is called the developer page everywhere", async () => {
  const old = ["개발자", "안내"].join(" "); // 예전 이름. 이 파일도 grep에 걸리지 않게 나눠 적는다.
  const files = [...PAGES, ...SCRIPTS, "SKILL.md", "style.css", "../README.md", "../src/lib/mcp.js", "../scripts/build-cases.mjs"];
  for (const f of files) assert.ok(!(await read(f)).includes(old), `${f}: 예전 이름이 남아 있다`);
  for (const p of PAGES) assert.ok((await read(p)).includes('<a class="link" href="/connect">개발자 페이지</a>'), `${p}: 꼬리말`);
  const connect = await read("connect.html");
  assert.match(connect, /<h1 id="dev-title">개발자 페이지<\/h1>/);
  assert.match(connect, /<title>개발자 페이지 · /);
});

test("the four checks carry everyday words, and pasted answers split what Pincet checked from what to check yourself", async () => {
  const box = (await read("index.html")).match(/<section class="example[\s\S]*?<\/section>/)[0];
  const pairs = [...box.matchAll(/<span class="axis-pair"><span>([^<]+)<\/span><small>([^<]+)<\/small><\/span>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(pairs, AXES.map(([axis, name]) => [name, AXIS_PLAIN[axis]]), "홈 예시와 결과 화면이 같은 일상어를 쓴다");
  assert.deepEqual(Object.values(AXIS_PLAIN), ["여러 AI 추천", "분위기·목적 일치", "최근 인기", "지역 일치"]);

  // 실제 브랜드 예시의 답에서 영업시간·예약·메뉴 같은 주장을 찾고, 문장에 든 이름을 잇는다
  const real = SAMPLES["sample-real-coffee"];
  const claims = answerClaims(real.text, ["컴포즈커피", "메가커피", "빽다방", "스타벅스"]);
  const kinds = new Set(claims.flatMap((c) => c.kinds));
  for (const k of ["영업시간", "예약·대기", "메뉴·가격", "좌석·시설"]) assert.ok(kinds.has(k), k);
  assert.equal(claims.find((c) => c.kinds.includes("예약·대기"))?.name, "스타벅스", "같은 줄의 이름 없는 둘째 문장은 그 줄의 이름을 잇는다");
  assert.equal(claims.find((c) => c.kinds.includes("영업시간"))?.name, "", "'대부분 매장'은 한 브랜드의 말이 아니다");
  // 다른 줄의 이름은 잇지 않는다: 회식 예시의 마지막 줄 '미리 예약해 두세요'는 노래방 이야기가 아니다
  const dinner = answerClaims(SAMPLES["sample-gangnam-dinner"].text, ["한우명가 소담", "이자카야 하루", "포차 빌리지", "노래연습장 별"]);
  assert.equal(dinner.at(-1).name, "");
  assert.deepEqual(answerClaims("1. **카페 오르빗** — 사진 찍기 좋아요.", ["카페 오르빗"]), [], "구체적인 주장이 없으면 안내도 없다");
  const result = await read("result.js");
  assert.ok(result.includes("핀셋이 확인한 것") && result.includes("직접 확인할 것"));
});

test("the real-brand example is marked as real, uses listed brands, and keeps the three fictional ones", async () => {
  const home = await read("index.html");
  const js = await read("home.js");
  const listed = new Set(curatedSeedBrands().flatMap((b) => [b.name, ...b.aliases]));
  const real = Object.entries(SAMPLES).filter(([, s]) => s.real);
  assert.ok(real.length >= 1);
  assert.equal(Object.keys(SAMPLES).length - real.length, 3, "가상 샘플 세 가지는 그대로다");
  for (const [id, s] of real) {
    assert.ok(home.includes(`data-open-sample="${id}"`), `${id}: 둘러보기의 예시 알약`);
    for (const [, name] of s.text.matchAll(/\*\*([^*]+)\*\*/g)) assert.ok(listed.has(name), `${id}: ${name}은 GenRank 목록에 있는 실제 브랜드`);
    assert.ok(!/\d/.test(s.text.replace(/^\d+\.\s/gm, "")), `${id}: 예시 답에 가격·시각 같은 숫자를 지어 넣지 않는다`);
  }
  assert.ok(js.includes('"실제 브랜드"') && (await read("lint.js")).includes('"실제 브랜드"'), "실제 브랜드 예시에는 가상이 아니라는 배지가 있다");
  assert.ok(js.includes("renderResult(data, data.decision)"), "실제 브랜드 예시는 지도·검색 링크를 단다");
});

test("sharing a result copies a one-line summary with the link, and copy buttons show what they copy", async () => {
  const js = await read("home.js");
  assert.ok(js.includes('copyButton("공유하기"') && js.includes('copyButton("링크만 복사"'));
  assert.match(js, /text: `\$\{line\}\\n\$\{url\}`/, "공유하기는 한 줄 요약과 링크를 함께 복사한다");
  assert.ok(js.includes("출처: GenRank.com"), "한 줄 요약에도 출처가 있다");
  // 3단계 '확인 문장 복사'에는 보낼 글을 미리 볼 수 있는 접힘이 있다
  const home = await read("index.html");
  assert.match(home, /<div class="actions" id="ping-copy"><\/div>\s*<details class="fold"><summary>확인 문장 보기<\/summary><pre class="quote-box" id="ping-prompt" tabindex="0"><\/pre><\/details>/);
  assert.ok(js.includes('$("#ping-prompt").textContent = pingPrompt('));
  // 개발자 페이지의 HTTP 주소 표는 행마다 복사할 수 있다
  const connect = await read("connect.html");
  assert.deepEqual([...connect.matchAll(/<li data-http="(\w+)">/g)].map((m) => m[1]), ["ping", "inbox", "report", "brief", "page"]);
  const cjs = await read("connect.js");
  for (const k of ["ping", "inbox", "report", "brief", "page"]) assert.match(cjs, new RegExp(`\\b${k}: \`\\$\\{base\\}`), k);
});

test("the developer inspector sends real listed brands, and the before/after comparison is built from real replies", async () => {
  const cjs = await read("connect.js");
  const listed = new Set(curatedSeedBrands().flatMap((b) => [b.name, ...b.aliases]));
  const before = cjs.match(/const BEFORE = `([\s\S]*?)`;/)[1];
  const names = [...before.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1]);
  assert.ok(names.length >= 3);
  for (const n of names) assert.ok(listed.has(n), `${n}은 실제 목록에 있는 브랜드`);
  for (const [, n] of cjs.matchAll(/brand: "([^"]+)"/g)) assert.ok(listed.has(n), n);
  assert.ok(!/const AFTER = `/.test(cjs), "수정안을 미리 적어 두지 않는다. 실제 응답과 어긋난다");
  assert.ok(cjs.includes("draft = { sc, after: reviseDraft(sc) }"));
  // 클로드 데스크톱: Node.js 안내와, 기록이 없어도 쓸 수 있는 안전 병합기
  assert.ok(cjs.includes("Node.js가 필요해요"));
  assert.ok(cjs.includes('$("#merge-fold").hidden = !["claude", "cursor"].includes(tool());'));
  const connect = await read("connect.html");
  assert.ok(connect.includes("이 브라우저 안에서만 처리하고 서버로 보내지 않아요"));
});

test("fictional example shops get no map or GenRank links, and every page links the source", async () => {
  const result = await read("result.js");
  assert.match(result, /export function renderResult\(result, decision, \{ example = false \} = \{\}\)/);
  assert.match(result, /function outLinks\(item, \{ ctx, domain, example \}\) \{\n\s+if \(example\) return null;/, "예시면 지도·GenRank·출처 링크를 그리지 않는다");
  assert.ok(!/mapLinks\(item\.name/.test(result.replace(/function outLinks[\s\S]*?\n}\n/, "")), "후보의 지도 링크는 outLinks 한 곳에서만 만든다");
  assert.ok((await read("home.js")).includes("renderResult(data, data.decision, { example: true })"), "홈의 예시 결과");
  assert.ok((await read("lint.js")).includes("renderResult(data, decision, { example })"), "공유 화면의 샘플 결과");
  for (const p of PAGES) {
    const foot = (await read(p)).match(/<footer class="foot">[\s\S]*?<\/footer>/)[0];
    assert.ok(foot.includes('<a class="link" href="https://www.genrank.com" target="_blank" rel="noopener">출처: GenRank.com</a>'), `${p}: 꼬리말의 출처가 GenRank로 이어진다`);
  }
});

test("case pages are built from the current text and quote labels the result screen really shows", async () => {
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const result = await read("result.js");
  const reasons = ["BROAD_OBSERVATION", "NARROW_OBSERVATION", "INTENT_OBSERVED", "OTHER_CONTEXT_ONLY", "WEEKLY_RISE", "WEEKLY_STABLE", "WEEKLY_DECLINE", "LOCAL_STORE_MATCHED", "NATIONAL_ONLY", "OUT_OF_REGION"];
  const labels = new Set([...reasons.map((reason_code) => checkLabel({ reason_code }, { purpose: "date", region: "seongsu" })), "추천 기록 없음", "확인이 더 필요한 곳", "확인 못 함"]);
  assert.ok(result.includes("추천 기록 없음") && result.includes("확인이 더 필요한"));
  for (const c of CASES) {
    const html = await read(`cases/${c.slug}.html`);
    for (const k of ["title", "summary", "example", "signal", "why", "reask", "limit"]) assert.ok(html.includes(esc(c[k])), `${c.slug}.${k}: npm run build:cases를 다시 실행해야 한다`);
    for (const [, quoted] of c.signal.matchAll(/‘([^’]+)’/g)) assert.ok(labels.has(quoted), `${c.slug}: 화면에 없는 표현 ‘${quoted}’`);
  }
});

test("colours come from the shared tokens, and theme colours match them", async () => {
  const css = await read("style.css");
  const token = () => css.match(/--bg: (#\w+)/)[1]; // 이 안은 밝기 설정과 관계없이 한 가지 색조만 쓴다
  assert.ok(!css.includes("prefers-color-scheme"));
  for (const html of [...(await Promise.all(PAGES.map(read))), reportPage]) {
    for (const scheme of ["light", "dark"]) assert.ok(html.includes(`media="(prefers-color-scheme: ${scheme})" content="${token(scheme)}"`));
    assert.ok(!/user-scalable=no|maximum-scale/.test(html), "확대를 막지 않는다");
  }
  const manifest = JSON.parse(await read("manifest.webmanifest"));
  assert.equal(manifest.theme_color, token("light"));
  assert.equal(manifest.background_color, token("light"));
  // 직접 적은 색은 토큰 구역과 배경 그림 안에만 있어야 한다. 그래야 어두운 화면에서도 맞는다.
  const rules = css.slice(css.indexOf("/* ---- 바탕")).replace(/url\([^)]*\)/g, "");
  assert.deepEqual(rules.match(/#[0-9a-f]{3,8}\b(?=[;\s])/gi) ?? [], []);
  assert.ok(existsSync(fileURLToPath(new URL("og.png", root))));
});
