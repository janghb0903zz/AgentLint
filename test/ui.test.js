// UI 회귀 점검(정적): 입력창과 예시 분리, 링크형 요소의 호버·터치·눌림 피드백, 모바일 키보드·safe-area 대응.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleRequest } from "../src/worker.js";
import { SAMPLES } from "../src/data/samples.js";
import { ASSETS } from "../scripts/dev.mjs";

const ORIGIN = "http://localhost:8787";
const get = async (path) => (await handleRequest(new Request(`${ORIGIN}${path}`), { ASSETS })).text();

test("input: labelled field, short placeholder, examples live outside the textarea as fill chips", async () => {
  const home = await get("/");
  const tag = home.match(/<textarea[^>]*id="text"[^>]*>/)?.[0];
  assert.ok(tag, "paste textarea exists");
  const placeholder = tag.match(/placeholder="([^"]*)"/)?.[1] ?? "";
  assert.ok(placeholder.length > 0 && placeholder.length <= 30, "placeholder is one short action line");
  assert.ok(!/예\)|&#10;|\*\*/.test(placeholder), "no example plan inside the placeholder");
  assert.match(home, /<label class="field-label" for="text">/);
  assert.match(tag, /aria-describedby="text-hint/);
  for (const id of Object.keys(SAMPLES)) assert.ok(home.includes(`data-fill="${id}"`), `fill chip ${id}`);

  const js = await get("/home.js");
  for (const [id, s] of Object.entries(SAMPLES)) assert.ok(js.includes(s.text), `home.js example for ${id} matches src/data/samples.js`);

  const css = await get("/style.css");
  assert.match(css, /caret-color/);
  assert.match(css, /::placeholder/);
});

test("link-like elements: hover only on hover-capable devices, pressed state for touch", async () => {
  const css = await get("/style.css");
  assert.match(css, /@media \(hover: hover\)/);
  for (const re of [/\.chip:active/, /\.fill-chip:active/, /a\.go:active/, /summary:active/, /\.btn-block:not\(:disabled\):active/, /\.u-brand:active/]) assert.match(css, re);
  assert.ok(!/gradient\(/.test(css), "no gradients");

  const home = await get("/");
  assert.match(home, /<a class="go" href="\/lint\/sample-seongsu-date">/);
  const app = await get("/app.js");
  assert.match(app, /touchstart/, "iOS needs a touchstart listener to paint :active");
});

test("mobile keyboard: visualViewport watcher, fixed-bottom rules, safe-area, no vh, 16px inputs on touch", async () => {
  const app = await get("/app.js");
  assert.match(app, /visualViewport/);
  assert.match(app, /dataset\.kb/);
  assert.match(app, /--vv-top/);

  const css = await get("/style.css");
  assert.match(css, /html\[data-kb="open"\] \.toast/);
  assert.match(css, /env\(safe-area-inset-bottom/);
  assert.ok(!/\d+(d|s|l)?vh\b/.test(css), "no vh/dvh heights (they jump with mobile toolbars and keyboards)");
  assert.match(css, /@media \(pointer: coarse\)[^}]*font-size: 16px/);

  for (const path of ["/", "/connect", "/lint/sample-seongsu-date", "/cases", "/cases/narrow-observation"]) {
    assert.match(await get(path), /viewport-fit=cover/, path);
  }
});
