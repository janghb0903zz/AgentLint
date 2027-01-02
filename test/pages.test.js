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
import { AXES, checkLabel, findingText, koCount, meterText, phoneOf } from "../public/plain.js";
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
  assert.deepEqual(boot("/", { ...visited, "agentlint:alone": 1 }, app), { launch: "", view: "ask", app: "", linked: "alone" });
  assert.deepEqual(boot("/", { "agentlint:alone": 1 }, app), { launch: "", view: "ask", app: "", linked: "alone" });
  // 아이폰의 아이콘은 쓰던 기록의 전용 링크를 연다. 저장 공간이 비어 있어도 연결 화면으로 보내지 않는다.
  assert.deepEqual(boot("/w/abcdefghij#k=secret", {}, app), { launch: "", view: "ask", app: "", rows: 3 });
  assert.deepEqual(boot("/w/abcdefghij#k=secret", notYet, app), { launch: "", view: "connect", app: "", rows: 6 });
  assert.deepEqual(boot("/w/abcdefghij", {}, { app: true, ios: true }), { launch: "", view: "connect", app: "" }, "링크에서 열쇠가 빠졌으면 처음처럼 시작한다");
  assert.deepEqual(boot("/#/plan/x", mine, app), { view: "plan", app: "", rows: 6 }, "알림 링크는 그 요청을 연다");
  assert.deepEqual(boot("/", linked), { view: "ask", linked: "yes" });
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
  const why = [...box.matchAll(/<li><span>([^<]+)<\/span><span class="muted">([^<]+)<\/span><\/li>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(why.map(([name]) => name), decision.excluded.map((b) => b.name));
  for (const [i, [, label]] of why.entries()) {
    const b = decision.excluded[i];
    const shown = b.matched ? of(b.key).filter((c) => c.status === "WARN").map((c) => checkLabel(c, input)) : ["추천 기록 없음"];
    assert.ok(shown.includes(label), `${b.name}: ${label}`);
  }
});

test("the first screen names the four checks, and sample chips open an example that shows the AI's own answer", async () => {
  const home = await read("index.html");
  // 네 가지 확인의 이름: 서버와 같은 순서, 홈 예시와 결과 화면(result.js가 쓰는 plain.js)이 같은 이름
  assert.deepEqual(AXES.map(([axis]) => axis), SERVER_AXES.map((a) => a.axis));
  const box = home.match(/<section class="example[\s\S]*?<\/section>/)[0];
  const axes = box.match(/<p class="axes-list">([\s\S]*?)<\/p>/)[1];
  assert.deepEqual([...axes.matchAll(/<span>([^<]+)<\/span>/g)].map((m) => m[1]), AXES.map(([, name]) => name));
  assert.ok((await read("result.js")).includes("axesNote()"), "결과 화면에도 네 가지 이름을 보여 준다");

  // 예시 칩 → 예시 결과. 예시의 원래 답은 원문 조각을 이은 것이라 샘플 답과 같아야 한다.
  const chips = [...home.matchAll(/data-start="([\w-]+)"/g)].map((m) => m[1]);
  assert.ok(chips.length > 0);
  assert.ok((await read("home.js")).includes("go(`#/example/${b.dataset.start}`)"));
  for (const id of chips) {
    assert.ok(id in SAMPLES, id);
    const data = await (await handleRequest(new Request(`https://x.example/api/lint/${id}`), {})).json();
    assert.equal(data.segments.map((s) => s.t).join("").trim(), SAMPLES[id].text.trim(), id);
  }

  // 세 단계 요약과, 연결 안내의 두 갈래(비서 연결 / 연결 없이 붙여 넣기)
  const flow = [...home.match(/<ol class="flow"[^>]*>([\s\S]*?)<\/ol>/)[1].matchAll(/<li([^>]*)>([^<]+)<\/li>/g)];
  assert.deepEqual(flow.map((m) => m[2]), ["조건 적기", "AI 답 받기", "실행 전 검수"]);
  assert.deepEqual(flow.map((m) => m[1].includes('aria-current="step"')), [true, false, false], "처음에는 첫 단계 '조건 적기'만 지금 할 단계로 보인다");
  const css = await read("style.css");
  assert.match(css, /\.flow \[aria-current="step"\] \{/, "지금 할 단계의 강조는 순서(nth-child)가 아니라 aria-current로 정한다");
  assert.ok(!/\.flow[^{]*:nth-(?:child|of-type)/.test(css), "단계 강조를 순서로 정하면 가운데 단계가 먼저인 것처럼 보일 수 있다");
  const tip = home.match(/<ul class="tip-ways"[\s\S]*?<\/ul>/)[0];
  assert.ok(tip.includes("비서 연결") && tip.includes("연결 없이") && tip.includes("붙여 넣"));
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
