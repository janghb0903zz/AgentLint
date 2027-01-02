// 배포 직후 점검 스크립트(scripts/check-deploy.mjs)가 제대로 된 배포는 통과시키고, octet-stream 자산은 실패로 잡는지.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ASSETS } from "../scripts/dev.mjs";
import { TARGETS, checkDeploy, problemsOf } from "../scripts/check-deploy.mjs";
import { handleRequest } from "../src/worker.js";

const quiet = () => {};
const local = (url, init) => handleRequest(new Request(url, init), { ASSETS });

test("the deploy check covers home, /connect, /cases, style.css, boot.js and /api/health", () => {
  assert.deepEqual(
    TARGETS.map((t) => [t.path, t.type]),
    [
      ["/", "text/html"],
      ["/connect", "text/html"],
      ["/cases", "text/html"],
      ["/style.css", "text/css"],
      ["/boot.js", "text/javascript"],
      ["/api/health", "application/json"],
    ]
  );
});

test("the worker as deployed passes every check", async () => {
  const results = await checkDeploy("https://x.example/", { fetchImpl: local, attempts: 1, log: quiet });
  assert.equal(results.length, TARGETS.length);
  for (const r of results) assert.deepEqual(r.problems, [], `${r.url} ${r.status} ${r.contentType}`);
});

test("an asset served as octet-stream fails at once, without waiting for retries", async () => {
  const calls = new Map();
  const broken = async (url, init) => {
    const { pathname } = new URL(url);
    calls.set(pathname, (calls.get(pathname) ?? 0) + 1);
    if (pathname === "/style.css") return new Response("body{}", { headers: { "content-type": "application/octet-stream" } });
    return local(url, init);
  };
  const results = await checkDeploy("https://x.example", { fetchImpl: broken, attempts: 3, waitMs: 0, log: quiet });
  const css = results.find((r) => r.url.endsWith("/style.css"));
  assert.match(css.problems.join(" "), /octet-stream/);
  assert.equal(calls.get("/style.css"), 1);
  assert.equal(results.filter((r) => r.problems.length).length, 1);
});

test("status codes, wrong types and a failing health are reported; 5xx and network errors are retried", async () => {
  const html = TARGETS[0];
  assert.deepEqual(problemsOf(html, { status: 200, contentType: "text/html; charset=utf-8" }), []);
  assert.equal(problemsOf(html, { status: 404, contentType: "text/html" }).length, 1);
  assert.equal(problemsOf(html, { status: 200, contentType: "" }).length, 1);
  assert.equal(problemsOf({ path: "/boot.js", type: "text/javascript" }, { status: 200, contentType: "text/plain" }).length, 1);
  const health = TARGETS.find((t) => t.json);
  assert.equal(problemsOf(health, { status: 200, contentType: "application/json", body: '{"ok":false}' }).length, 1);
  assert.equal(problemsOf(health, { status: 200, contentType: "application/json", body: "<html>" }).length, 1);

  // 배포가 퍼지는 중: 처음 한 번은 503이거나 연결이 끊기고, 다시 보면 괜찮다.
  const failedOnce = new Set();
  const flaky = async (url, init) => {
    const { pathname } = new URL(url);
    if (!failedOnce.has(pathname)) {
      failedOnce.add(pathname);
      if (pathname === "/") return new Response("", { status: 503 });
      if (pathname === "/connect") throw new Error("connection reset");
    }
    return local(url, init);
  };
  const results = await checkDeploy("https://x.example", { fetchImpl: flaky, attempts: 2, waitMs: 0, log: quiet });
  for (const r of results) assert.deepEqual(r.problems, [], r.url);
});
