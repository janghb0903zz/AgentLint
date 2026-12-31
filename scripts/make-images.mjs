// 공유 이미지(og.png)와 앱 아이콘을 만든다. 화면과 같은 style.css로 그려 색과 글꼴이 따로 놀지 않는다.
// 사용: npm run build:images  (크롬이 있어야 한다. 다른 곳에 있으면 CHROME_PATH로 알려 준다)
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const publicDir = fileURLToPath(new URL("../public/", import.meta.url));
const chrome = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((p) => p && existsSync(p));
if (!chrome) {
  console.log("images: 크롬을 찾지 못해 건너뛰었습니다. 저장소에 있는 이미지를 그대로 씁니다.");
  process.exit(0);
}

const css = readFileSync(join(publicDir, "style.css"), "utf8");
const favicon = readFileSync(join(publicDir, "favicon.svg"), "utf8");
const page = (body, style) => `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fontsource/jua@5.3.1/400.css">
<style>${css}
html { overflow: hidden; } body { padding: 0; overflow: hidden; } ${style}</style></head><body>${body}</body></html>`;

// 앱 아이콘은 운영체제가 모서리를 깎으므로 바탕을 네모로 꽉 채운다. 그림은 가운데 안전 영역 안에 둔다.
const icon = page(favicon.replace(/ rx="[^"]*"/, "").replace("<svg ", '<svg id="icon" '), "#icon { width: 100vw; height: 100vh; }");

// 메신저에서는 작게 보인다. 글자는 크게, 순위나 점수로 보일 숫자는 넣지 않는다.
const pick = (name, passed, text) => `<li class="cand"><span class="rank"></span><div class="cand-body"><h3>${name}</h3><p class="meter"><span class="meter-bar">${[0, 1, 2, 3].map((i) => `<i class="${i < passed ? "pass" : ""}"></i>`).join("")}</span>${text}</p></div></li>`;
const og = page(
  `<div class="og">
  <div class="say"><p class="logo">${favicon}핀셋</p><h1>AI가 추천한 곳,<br>골라 드려요</h1><p class="sub">추천 기록과 하나씩 맞춰 보고<br>고를 만한 곳만 집어 드려요.</p><p class="src">출처: GenRank.com</p></div>
  <div class="example"><p class="ask">강남에서 팀 회식하기 좋은 곳 찾아 줘</p><p class="result">후보 네 곳 중 두 곳을 골랐어요</p><ol class="cands">${pick("한우명가 소담", 4, "네 가지 모두 확인")}${pick("포차 빌리지", 2, "네 가지 중 두 가지 확인")}</ol></div>
</div>`,
  `.og { display: grid; grid-template-columns: 1fr 500px; align-items: center; gap: 48px; height: 630px; padding: 0 60px 0 72px; }
.logo { display: flex; align-items: center; gap: 14px; font-family: var(--round); font-size: 40px; }
.logo svg { width: 52px; height: 52px; }
.og h1 { margin-top: 32px; font-size: 68px; line-height: 1.25; }
.sub { margin-top: 22px; color: var(--ink-2); font-size: 28px; line-height: 1.5; }
.src { margin-top: 36px; color: var(--muted); font-size: 20px; }
.og .example { margin: 0; }
.og .ask { max-width: none; margin-top: 0; font-size: 22px; }
.og .result { margin-top: 28px; font-size: 30px; }
.og .cands { grid-template-columns: 1fr; margin-top: 16px; }
.og .cand { grid-column: auto; padding: 24px 26px 22px; }
.og .cand h3 { font-size: 30px; }
.og .rank { top: 22px; right: 22px; width: 46px; height: 46px; font-size: 24px; }
.og .meter { font-size: 21px; }
.og .meter-bar i { width: 17px; height: 17px; }`
);

// ---- 크롬에 파이프로 명령을 보낸다(DevTools Protocol). 외부 패키지를 쓰지 않는다. ----
const profile = mkdtempSync(join(tmpdir(), "pincet-images-"));
const browser = spawn(chrome, ["--headless=new", "--remote-debugging-pipe", "--no-first-run", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
const [, , , out, back] = browser.stdio;
const waiting = new Map();
let buffer = "";
let seq = 0;
back.setEncoding("utf8").on("data", (chunk) => {
  buffer += chunk;
  for (let end = buffer.indexOf("\0"); end >= 0; end = buffer.indexOf("\0")) {
    const message = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    const done = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) done?.reject(new Error(message.error.message));
    else done?.resolve(message.result);
  }
});
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    out.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
  });

try {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const tab = (method, params) => send(method, params, sessionId);
  await tab("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  const { frameTree } = await tab("Page.getFrameTree");

  for (const [name, html, width, height] of [
    ["og.png", og, 1200, 630],
    ["icon-512.png", icon, 512, 512],
    ["icon-192.png", icon, 192, 192],
    ["apple-touch-icon.png", icon, 180, 180],
  ]) {
    await tab("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await tab("Page.setDocumentContent", { frameId: frameTree.frame.id, html });
    // 스타일과 글꼴을 다 받은 뒤에 찍는다.
    await tab("Runtime.evaluate", {
      awaitPromise: true,
      expression: `Promise.all([...document.querySelectorAll("link")].map((l) => l.sheet || new Promise((ok) => (l.onload = l.onerror = ok)))).then(() => document.body.offsetWidth && document.fonts.ready).then(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))))`,
    });
    const { data } = await tab("Page.captureScreenshot", { format: "png" });
    const png = Buffer.from(data, "base64");
    writeFileSync(join(publicDir, name), png);
    console.log(`images: ${name} (${png.length} bytes)`);
  }
  await send("Browser.close");
} finally {
  if (browser.exitCode === null) await new Promise((ok) => (browser.once("exit", ok), setTimeout(() => browser.kill(), 3000).unref()));
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
