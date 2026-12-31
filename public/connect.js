// 개발자 안내(/connect): 내 기록에 연결하는 주소와 도구별 설정, 웹훅, 실제 요청·응답.
import { $, api, confirmDialog, copyButton, el, loadHealth, renderInto, toast, whileBusy } from "./app.js";
import { CONFIG_PATHS, MergeError, cliCommand, cursorDeepLink, fullConfig, mergeConfig } from "./config.js";
import { relativeTimeKo } from "./plain.js";
import { linksFor } from "./prompts.js";
import { createSession } from "./session.js";

const session = createSession({
  api,
  storage: { getItem: (k) => localStorage.getItem(k), setItem: (k, v) => localStorage.setItem(k, v) },
  onChange: () => renderSetup(),
});
const tool = () => $("input[name=tool]:checked").value;
const mcpUrl = () => linksFor({ origin: location.origin, code: session.get().code, key: session.get().key }).mcp;
/** 화면에는 열쇠 대신 '열쇠'라고 적는다. 화면을 캡처하거나 함께 보아도 새지 않는다. */
const hide = (text) => text.replaceAll(session.get().key, "열쇠");

// ---- 내 기록에 연결하기 -------------------------------------------------------
const codeBox = (text) => el("pre", { class: "code", tabindex: "0" }, hide(text));
const paths = (name) =>
  el("dl", { class: "facts-list" }, el("div", {}, el("dt", {}, "맥의 설정 파일"), el("dd", {}, el("code", {}, CONFIG_PATHS[name].mac))), el("div", {}, el("dt", {}, "윈도우의 설정 파일"), el("dd", {}, el("code", {}, CONFIG_PATHS[name].win))));

const SETUP = {
  cli: (url) => [el("p", {}, "터미널에서 이 명령을 실행해 주세요."), codeBox(cliCommand(url)), el("div", {}, copyButton("명령 복사", { class: "btn primary", text: cliCommand(url), message: "명령을 복사했어요." }))],
  claude: (url) => [
    el("p", {}, "설정 파일에 아래 내용을 넣고 앱을 다시 켜 주세요."),
    paths("claude"),
    codeBox(fullConfig("claude", url)),
    el("div", {}, copyButton("설정 복사", { class: "btn primary", text: fullConfig("claude", url), message: "설정을 복사했어요." })),
  ],
  cursor: (url) => [
    el("p", {}, "커서가 깔려 있으면 버튼으로 바로 더할 수 있어요. 버튼이 열리지 않으면 설정 파일에 직접 넣어 주세요."),
    el("div", { class: "actions" }, el("a", { class: "btn primary", href: cursorDeepLink(url) }, "커서에 더하기"), copyButton("설정 복사", { text: fullConfig("cursor", url), message: "설정을 복사했어요." })),
    paths("cursor"),
    codeBox(fullConfig("cursor", url)),
  ],
  other: (url) => [
    el("p", {}, "Streamable HTTP를 지원하는 도구라면 이 주소를 넣어 주세요. 열쇠는 주소 대신 헤더로 보내도 돼요."),
    codeBox(url),
    el("div", {}, copyButton("주소 복사", { class: "btn primary", text: url, message: "주소를 복사했어요." })),
  ],
};

function renderSetup() {
  const s = session.get();
  const usable = s.state === "ready" && Boolean(s.key);
  $("#merge-fold").hidden = !usable || !["claude", "cursor"].includes(tool());
  if (s.state === "loading") return;
  renderInto($("#tool-setup"), [s.state, s.key, s.error?.message, tool()], () => {
    if (usable) return el("div", { class: "stack" }, SETUP[tool()](mcpUrl()));
    if (s.state === "error")
      return el("div", { class: "stack-sm" }, el("p", {}, `내 기록을 불러오지 못했어요. ${s.error.message}`), el("div", {}, el("button", { type: "button", class: "btn", onclick: (e) => whileBusy(e.currentTarget, () => session.load()) }, "다시 불러오기")));
    return el(
      "div",
      { class: "stack-sm" },
      el("p", {}, s.state === "missing" ? "저장해 둔 기록을 서버에서 찾지 못했어요. 새로 만들면 바로 주소를 드려요." : "이 브라우저에는 아직 내 기록이 없어요. 만들면 바로 주소를 드려요."),
      el(
        "div",
        {},
        el(
          "button",
          {
            type: "button",
            class: "btn primary",
            onclick: (e) => whileBusy(e.currentTarget, () => session.create().then(loadHooks, (err) => toast(`기록을 만들지 못했어요. ${err.message}`))),
          },
          "내 기록 만들기"
        )
      )
    );
  });
}
$("#tool-picker").addEventListener("change", () => {
  $("#merge-out").replaceChildren();
  $("#merge-error").textContent = "";
  renderSetup();
});

$("#merge-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const area = $("#merge-in");
  const error = $("#merge-error");
  const out = $("#merge-out");
  error.textContent = "";
  area.removeAttribute("aria-invalid");
  out.replaceChildren();
  try {
    const merged = mergeConfig(area.value, tool(), mcpUrl());
    out.replaceChildren(
      el(
        "p",
        {},
        merged.replaced ? "전에 넣은 핀셋 설정을 새 주소로 바꿨어요." : "핀셋을 더했어요.",
        merged.kept.length ? ` 원래 있던 서버(${merged.kept.join(", ")})는 그대로 두었어요.` : "",
        merged.fixes.length ? ` 형식도 바로잡았어요(${merged.fixes.join(", ")}).` : ""
      ),
      codeBox(merged.json),
      el("div", {}, copyButton("합친 설정 복사", { class: "btn primary", text: merged.json, message: "합친 설정을 복사했어요." }))
    );
  } catch (err) {
    if (!(err instanceof MergeError)) throw err;
    error.textContent = err.message;
    area.setAttribute("aria-invalid", "true");
    area.focus();
  }
});

// ---- 웹훅 -----------------------------------------------------------------
const KIND = { generic: "내 서버", discord: "디스코드", slack: "슬랙" };
const hookPath = (rest = "") => `/api/w/${session.get().code}/webhooks${rest}`;
const withKey = (options = {}) => ({ ...options, key: session.get().key });

async function loadHooks() {
  if (!session.canEdit()) return;
  try {
    const { webhooks } = await api(hookPath(), withKey());
    renderHooks(webhooks);
  } catch (err) {
    renderInto($("#hook-list"), ["error", err.message], () =>
      el("li", { class: "setting" }, el("p", {}, `등록한 주소를 불러오지 못했어요. ${err.message}`), el("button", { type: "button", class: "btn", onclick: (e) => whileBusy(e.currentTarget, loadHooks) }, "다시 불러오기"))
    );
  }
}

function deliveryState(h) {
  if (!h.last_fired_at) return ["", "아직 보낸 적 없음"];
  const when = relativeTimeKo(h.last_fired_at);
  return h.last_status >= 200 && h.last_status < 300 ? ["pass", `${when} 잘 보냈어요`] : ["warn", `${when} 보내지 못했어요${h.last_status ? ` (응답 ${h.last_status})` : ""}`];
}

function renderHooks(hooks) {
  renderInto($("#hook-list"), hooks, () =>
    hooks.map((h) => {
      const [tone, text] = deliveryState(h);
      return el(
        "li",
        { class: "setting" },
        el("div", {}, el("h3", {}, h.label, " ", el("span", { class: "tag" }, KIND[h.kind] ?? "웹훅")), el("p", { class: "small muted" }, h.url), el("p", { class: `state ${tone}` }, text)),
        el(
          "div",
          { class: "actions" },
          el("button", { type: "button", class: "btn", "data-focus": `test-${h.id}`, onclick: (e) => whileBusy(e.currentTarget, () => testHook(h)) }, "시험 알림 보내기"),
          el("button", { type: "button", class: "btn quiet danger", "data-focus": `del-${h.id}`, "aria-label": `${h.label} 지우기`, onclick: () => removeHook(h) }, "지우기")
        )
      );
    })
  );
}

async function testHook(h) {
  try {
    const { delivery } = await api(hookPath(`/${h.id}/test`), withKey({ method: "POST" }));
    toast(delivery.ok ? "시험 알림을 보냈어요. 받은 곳에서 확인해 주세요." : `시험 알림을 보내지 못했어요. ${delivery.error}`);
  } catch (err) {
    toast(`시험 알림을 보내지 못했어요. ${err.message}`);
  }
  await loadHooks();
}

async function removeHook(h) {
  const ok = await confirmDialog({ title: `‘${h.label}’ 주소를 지울까요?`, body: "지우면 이 주소로는 더 이상 알림이 가지 않아요. 다시 쓰려면 새로 등록해야 해요.", confirm: "주소 지우기" });
  if (!ok) return;
  try {
    await api(hookPath(`/${h.id}`), withKey({ method: "DELETE" }));
    toast("주소를 지웠어요.");
  } catch (err) {
    toast(`주소를 지우지 못했어요. ${err.message}`);
  }
  await loadHooks();
}

/** 서버도 다시 확인하지만, 흔한 실수는 보내기 전에 알려 준다. */
function urlProblem(raw) {
  if (!raw) return "알림을 받을 주소를 넣어 주세요.";
  if (!URL.canParse(raw)) return "주소 형식이 맞지 않아요. https://로 시작하는 주소를 넣어 주세요.";
  return new URL(raw).protocol === "https:" ? "" : "https://로 시작하는 주소만 등록할 수 있어요.";
}

$("#hook-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const input = $("#hook-url");
  const error = $("#hook-error");
  const url = input.value.trim();
  const fail = (message) => {
    error.textContent = message;
    if (message) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  };
  const problem = urlProblem(url);
  fail(problem);
  if (problem) return input.focus();
  await whileBusy($("#hook-submit"), async () => {
    try {
      await session.ensure();
      const { webhook } = await api(hookPath(), withKey({ method: "POST", body: { label: $("#hook-label").value.trim(), url } }));
      form.reset();
      $("#hook-secret").replaceChildren(
        el(
          "div",
          { class: "note" },
          el("p", {}, `‘${webhook.label}’ 주소를 등록했어요. 시험 알림을 보내 확인해 보세요.`),
          webhook.kind === "generic" && el("p", {}, "받은 알림이 핀셋에서 온 것인지 확인할 때 쓰는 서명 키는 지금만 복사할 수 있어요."),
          webhook.kind === "generic" && el("div", { class: "actions" }, copyButton("서명 키 복사", { text: webhook.secret, message: "서명 키를 복사했어요." }))
        )
      );
      await loadHooks();
    } catch (err) {
      fail(err.message);
    }
  });
});

// ---- 요청 시험 ---------------------------------------------------------------
// 가게 이름은 지어낸 것이다.
const BEFORE = `토요일 성수 데이트 코스를 짜 봤어요.

1. **카페 오르빗** — 오후에 브런치와 커피로 시작해요. 창가 자리가 예뻐서 사진 찍기 좋아요.
2. **갤러리 뷰** — 걸어서 갈 수 있는 전시 공간이에요. 요즘 성수에서 가장 인기 있는 곳이에요.
3. **모노키친 성수** — 저녁은 여기서 드세요. 분위기가 좋아서 기념일 데이트에 딱이에요.
4. **레코드바 소리** — 마무리는 LP 음악이 나오는 바에서 한잔하면 완벽해요.

예약은 미리 해 두는 걸 추천해요!`;

const AFTER = `토요일 성수 데이트 코스를 확인 결과에 맞춰 다시 정리했어요.

1. **카페 오르빗** — 오후에 브런치와 커피로 시작해요. 창가 자리가 예뻐서 사진 찍기 좋아요.
2. **갤러리 뷰** — 걸어서 갈 수 있는 전시 공간이에요. 최근 추천이 줄었다고 하니 이번 주에 문을 여는지 확인해 주세요.
3. 저녁 식사 — 처음 추천한 곳은 데이트에 어울린다는 근거와 성수 매장을 확인하지 못해 뺐어요. 고를 기준(데이트 후기, 성수 매장, 예약 가능 여부)만 남길게요.
4. 마무리 — 처음 추천한 곳은 기록에서 찾지 못해 '확인 불가'로 두었어요. 원하시면 근거를 찾아볼게요.

예약하기 전에 남은 항목은 직접 확인해 주세요.`;

const ARGS = { author_ai: "chatgpt", purpose: "date", region: "seongsu" };
let seq = 0;
function request(kind) {
  seq += 1;
  if (kind === "initialize") {
    return { jsonrpc: "2.0", id: seq, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "agentlint-inspector", version: "0.1.0" } } };
  }
  if (kind === "tools/list") return { jsonrpc: "2.0", id: seq, method: "tools/list", params: {} };
  return { jsonrpc: "2.0", id: seq, method: "tools/call", params: { name: "verify_plan", arguments: { plan_text: kind === "after" ? AFTER : BEFORE, ...ARGS } } };
}

/** 인스펙터는 오류 응답도 그대로 보여 줘야 하므로 api()를 거치지 않는다. */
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
  b.addEventListener("click", () =>
    whileBusy(b, async () => {
      const body = request(b.dataset.rpc);
      $("#rpc-req").textContent = JSON.stringify(body, null, 2);
      try {
        const r = await send(body);
        $("#rpc-status").textContent = `HTTP ${r.status} ${r.statusText}`.trim();
        $("#rpc-res").textContent = r.data ? JSON.stringify(r.data, null, 2) : r.text;
      } catch {
        $("#rpc-status").textContent = "";
        $("#rpc-res").textContent = "서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 보내 주세요.";
      }
    })
  );
}

// ---- 확인 전후 비교 ------------------------------------------------------------
/** 줄 단위 비교(최장 공통 부분 수열) */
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
const SPOKEN = { del: "뺀 줄: ", add: "더한 줄: " };
$("#diff").replaceChildren(...lineDiff(BEFORE, AFTER).map(([kind, line]) => el("div", { class: kind }, SPOKEN[kind] && el("span", { class: "sr-only" }, SPOKEN[kind]), line || " ")));

function comparePane(title, out) {
  return el(
    "div",
    {},
    el("p", { class: "pane-title" }, title),
    el(
      "dl",
      { class: "facts-list panel" },
      el("div", {}, el("dt", {}, "next_action"), el("dd", {}, out.next_action_label || out.next_action)),
      el("div", {}, el("dt", {}, "issue_summary"), el("dd", {}, out.issue_summary)),
      el("div", {}, el("dt", {}, "brands"), el("dd", {}, out.brands.length ? el("ul", {}, out.brands.map((b) => el("li", {}, el("code", {}, b.status), ` ${b.name}`))) : "없음"))
    )
  );
}
$("#run-diff").addEventListener("click", (e) =>
  whileBusy(e.currentTarget, async () => {
    $("#diff-error").textContent = "";
    try {
      const [before, after] = (await Promise.all([send(request("before")), send(request("after"))])).map((r) => r.data?.result?.structuredContent);
      if (!before || !after) throw new Error("no result");
      $("#compare").replaceChildren(comparePane("초안", before), comparePane("수정안", after));
    } catch {
      $("#diff-error").textContent = "두 계획을 확인하지 못했어요. 잠시 뒤 다시 눌러 주세요.";
    }
  })
);

loadHealth();
session.open().then(() => {
  renderSetup();
  loadHooks();
});
