import { $, copyText, el, loadHealth } from "/app.js";

loadHealth();

// ---- 설정 탭 ------------------------------------------------------------
const tabs = [...document.querySelectorAll('[role="tab"]')];
for (const t of tabs) {
  t.addEventListener("click", () => {
    for (const o of tabs) {
      o.setAttribute("aria-selected", String(o === t));
      document.getElementById(o.getAttribute("aria-controls")).hidden = o !== t;
    }
  });
}
$("#copy-config").addEventListener("click", () => {
  const active = tabs.find((t) => t.getAttribute("aria-selected") === "true");
  copyText($(`#${active.getAttribute("aria-controls")}-code`).textContent, "설정을 복사했습니다");
});

// ---- 시나리오 문안 (샘플: 가상 브랜드) ---------------------------------
const BEFORE = `토요일 성수 데이트 코스를 짜 봤어요.

1. **카페 오르빗** — 오후에 브런치와 커피로 시작해요. 창가 자리가 예뻐서 사진 찍기 좋아요.
2. **갤러리 뷰** — 걸어서 갈 수 있는 전시 공간이에요. 요즘 성수에서 가장 인기 있는 곳이에요.
3. **모노키친 성수** — 저녁은 여기서 드세요. 분위기가 좋아서 기념일 데이트에 딱이에요.
4. **레코드바 소리** — 마무리는 LP 음악이 나오는 바에서 한잔하면 완벽해요.

예약은 미리 해 두는 걸 추천해요!`;

const AFTER = `토요일 성수 데이트 코스를 검수 결과에 맞춰 다시 정리했어요.

1. **카페 오르빗** — 오후에 브런치와 커피로 시작해요. 창가 자리가 예뻐서 사진 찍기 좋아요.
2. **갤러리 뷰** — 걸어서 갈 수 있는 전시 공간이에요. 최근 관측이 줄었다는 결과가 있어 이번 주 운영 여부를 확인해 주세요.
3. 저녁 식사 — 처음 추천한 곳은 데이트 목적 근거와 성수 매장 확인이 부족해 뺐어요. 선택 기준(데이트 후기, 성수 실제 매장, 예약 가능 여부)만 남길게요.
4. 마무리 — 처음 추천한 곳은 데이터로 확인되지 않아 '확인 불가'로 두었어요. 원하시면 근거를 찾아 볼게요.

예약 전에 남은 항목은 직접 확인해 주세요.`;

const ARGS = { author_ai: "chatgpt", purpose: "date", region: "seongsu" };
let seq = 0;
function request(kind) {
  seq += 1;
  if (kind === "initialize") {
    return { jsonrpc: "2.0", id: seq, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "agentlint-inspector", version: "0.1.0" } } };
  }
  if (kind === "tools/list") return { jsonrpc: "2.0", id: seq, method: "tools/list", params: {} };
  const plan_text = kind === "after" ? AFTER : BEFORE;
  return { jsonrpc: "2.0", id: seq, method: "tools/call", params: { name: "verify_plan", arguments: { plan_text, ...ARGS } } };
}

async function send(body) {
  const res = await fetch("/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, statusText: res.statusText, data, text };
}

for (const b of document.querySelectorAll("[data-rpc]")) {
  b.addEventListener("click", async () => {
    const body = request(b.getAttribute("data-rpc"));
    $("#rpc-req").textContent = JSON.stringify(body, null, 2);
    $("#rpc-res").textContent = "…";
    $("#rpc-status").textContent = "";
    try {
      const r = await send(body);
      $("#rpc-status").textContent = `HTTP ${r.status} ${r.statusText}`;
      $("#rpc-res").textContent = r.data ? JSON.stringify(r.data, null, 2) : r.text;
    } catch (e) {
      $("#rpc-res").textContent = String(e);
    }
  });
}

// ---- 줄 단위 diff (LCS) -------------------------------------------------
function lineDiff(a, b) {
  const A = a.split("\n");
  const B = b.split("\n");
  const dp = Array.from({ length: A.length + 1 }, () => new Array(B.length + 1).fill(0));
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0;
  let j = 0;
  while (i < A.length && j < B.length) {
    if (A[i] === B[j]) out.push(["same", A[i++]]), j++;
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push(["del", A[i++]]);
    else out.push(["add", B[j++]]);
  }
  while (i < A.length) out.push(["del", A[i++]]);
  while (j < B.length) out.push(["add", B[j++]]);
  return out;
}

function renderDiff() {
  $("#diff").replaceChildren(...lineDiff(BEFORE, AFTER).map(([k, line]) => el("div", { class: k }, line || " ")));
}
renderDiff();

function fillCompare(target, sc) {
  const dl = $(target);
  dl.replaceChildren(
    el("dt", {}, "next_action"),
    el("dd", {}, el("span", { class: `next ${sc.next_action}` }, sc.next_action_label || sc.next_action)),
    el("dt", {}, "이슈"),
    el("dd", {}, sc.issue_summary),
    el("dt", {}, "판정 대상"),
    el("dd", {}, sc.brands.map((b) => `${b.name}(${{ PASS: "통과", WARN: "확인 필요", UNVERIFIED: "판정 불가" }[b.status]})`).join(", ") || "없음"),
    el("dt", {}, "source"),
    el("dd", {}, sc.source)
  );
}

$("#run-diff").addEventListener("click", async () => {
  const btn = $("#run-diff");
  btn.disabled = true;
  try {
    const [before, after] = await Promise.all([send(request("before")), send(request("after"))]);
    fillCompare("#cmp-before", before.data.result.structuredContent);
    fillCompare("#cmp-after", after.data.result.structuredContent);
  } catch (e) {
    $("#cmp-after").replaceChildren(el("dd", { class: "error" }, String(e)));
  } finally {
    btn.disabled = false;
  }
});
