// 배포 직후 점검: 라이브 주소의 화면·자산·API가 제 상태코드와 content-type으로 오는지 본다.
// 자산이 application/octet-stream으로 오면 휴대폰에서 홈이 다운로드 파일로 뜬다(47cf7fb 사고). 하나라도 그러면 실패로 끝낸다.
// 사용: npm run check:deploy               → https://app.agentlint.workers.dev
//       npm run check:deploy -- <주소>      또는 DEPLOY_URL=<주소> npm run check:deploy
// npm run cf:deploy 가 끝나면 postcf:deploy 로 저절로 돈다.
import { pathToFileURL } from "node:url";

export const DEFAULT_URL = "https://app.agentlint.workers.dev";
export const TARGETS = [
  { path: "/", type: "text/html" },
  { path: "/connect", type: "text/html" },
  { path: "/cases", type: "text/html" },
  { path: "/style.css", type: "text/css" },
  { path: "/boot.js", type: "text/javascript" },
  { path: "/api/health", type: "application/json", json: true },
];
const TIMEOUT_MS = 15000;

/** 응답 하나를 판정한다. 문제가 없으면 빈 배열이다. */
export function problemsOf(target, { status, contentType = "", body = "" }) {
  const problems = [];
  const type = contentType.split(";")[0].trim().toLowerCase();
  if (status !== 200) problems.push(`상태코드 ${status} (200이어야 함)`);
  if (type === "application/octet-stream") problems.push("content-type이 application/octet-stream이에요 (자산 mime 사고)");
  else if (type !== target.type) problems.push(`content-type ${type || "(없음)"} (${target.type}이어야 함)`);
  if (target.json && status === 200 && type === target.type) {
    let ok = false;
    try {
      ok = JSON.parse(body)?.ok === true;
    } catch {}
    if (!ok) problems.push("응답 JSON의 ok가 true가 아니에요");
  }
  return problems;
}

async function probe(origin, target, fetchImpl) {
  const url = `${origin}${target.path}`;
  try {
    const res = await fetchImpl(url, {
      redirect: "follow",
      headers: { accept: target.type === "text/html" ? "text/html,*/*;q=0.8" : "*/*", "cache-control": "no-cache", "user-agent": "agentlint-deploy-check" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await res.text();
    const contentType = res.headers.get("content-type") ?? "";
    // 배포가 막 퍼지는 중이면 잠깐 5xx가 날 수 있다. 그때만 다시 본다. content-type이 틀린 것은 바로 실패다.
    return { url, status: res.status, contentType, problems: problemsOf(target, { status: res.status, contentType, body }), retry: res.status >= 500 };
  } catch (e) {
    return { url, status: 0, contentType: "", problems: [`요청 실패: ${e.message}`], retry: true };
  }
}

/**
 * @param base 점검할 주소(https://…)
 * @returns 대상마다 { url, status, contentType, problems }
 */
export async function checkDeploy(base, { fetchImpl = fetch, attempts = 3, waitMs = 5000, log = console.log } = {}) {
  const origin = new URL(base).origin;
  const results = [];
  for (const target of TARGETS) {
    let outcome;
    for (let i = 1; i <= attempts; i++) {
      outcome = await probe(origin, target, fetchImpl);
      if (!outcome.problems.length || !outcome.retry || i === attempts) break;
      await new Promise((r) => setTimeout(r, waitMs));
    }
    const { retry, ...result } = outcome;
    results.push(result);
    log(`${result.problems.length ? "FAIL" : "ok  "} ${String(result.status).padEnd(3)} ${target.path.padEnd(12)} ${result.contentType || "-"}${result.problems.length ? `\n     ${result.problems.join("\n     ")}` : ""}`);
  }
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = process.argv[2] || process.env.DEPLOY_URL || DEFAULT_URL;
  console.log(`배포 점검: ${base}`);
  const results = await checkDeploy(base);
  const failed = results.filter((r) => r.problems.length);
  if (failed.length) {
    console.error(`\n실패 ${failed.length}건 / ${results.length}건. 위 FAIL 줄을 확인해 주세요.`);
    process.exitCode = 1;
  } else {
    console.log(`\n모두 통과 (${results.length}건)`);
  }
}
