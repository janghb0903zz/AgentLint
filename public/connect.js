// 개발자 페이지(/connect): 내 기록에 연결하는 주소와 도구별 설정, 웹훅, 실제 요청·응답.
import { $, api, confirmDialog, copyButton, copyText, el, loadHealth, renderInto, toast, whileBusy } from "./app.js";
import { CONFIG_PATHS, MergeError, cliCommand, cursorDeepLink, fullConfig, mergeConfig } from "./config.js";
import { koCount, relativeTimeKo } from "./plain.js";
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
const hide = (text) => (session.get().key ? text.replaceAll(session.get().key, "열쇠") : text); // 열쇠가 없을 때 빈 글자로 바꾸면 글자마다 '열쇠'가 끼어든다

// ---- 내 기록에 연결하기 -------------------------------------------------------
const codeBox = (text) => el("pre", { class: "code", tabindex: "0" }, hide(text));
const paths = (name) =>
  el("dl", { class: "facts-list" }, el("div", {}, el("dt", {}, "맥의 설정 파일"), el("dd", {}, el("code", {}, CONFIG_PATHS[name].mac))), el("div", {}, el("dt", {}, "윈도우의 설정 파일"), el("dd", {}, el("code", {}, CONFIG_PATHS[name].win))));

const SETUP = {
  cli: (url) => [el("p", {}, "터미널에서 이 명령을 실행해 주세요."), codeBox(cliCommand(url)), el("div", {}, copyButton("명령 복사", { class: "btn primary", text: cliCommand(url), message: "명령을 복사했어요." }))],
  claude: (url) => [
    el("p", {}, "설정 파일에 아래 내용을 넣고 앱을 다시 켜 주세요. 쓰던 설정 파일이 있으면 아래 '쓰던 설정 파일에 안전하게 합치기'를 써 주세요."),
    // 클로드 데스크톱은 npx로 mcp-remote 브리지를 띄운다. Node.js가 없으면 설정을 넣어도 연결되지 않는다.
    el(
      "div",
      { class: "note" },
      el("p", {}, el("strong", {}, "Node.js가 필요해요")),
      el("p", {}, "클로드 데스크톱은 이 설정의 npx mcp-remote로 핀셋에 이어져요. 컴퓨터에 Node.js(LTS 버전)가 깔려 있어야 해요. 터미널에서 node -v를 실행해 버전이 나오면 준비된 거예요. 나오지 않으면 Node.js를 설치한 뒤 앱을 다시 켜 주세요."),
      el("p", {}, el("a", { class: "link", href: "https://nodejs.org/", target: "_blank", rel: "noopener" }, "Node.js 내려받기"))
    ),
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
  // 병합기는 내 기록이 없어도 쓸 수 있다. 그때는 공용 주소(계획 확인 전용)를 넣고 그렇다고 알린다.
  $("#merge-fold").hidden = !["claude", "cursor"].includes(tool());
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
  if (tool() === "claude") $("#merge-fold").open = true; // 클로드 데스크톱은 쓰던 설정 파일이 있는 경우가 많아 병합기를 펼쳐 둔다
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
        merged.fixes.length ? ` 형식도 바로잡았어요(${merged.fixes.join(", ")}).` : "",
        session.get().key ? "" : " 아직 내 기록이 없어 공용 주소(계획 확인 전용)를 넣었어요. 위에서 내 기록을 만든 뒤 다시 합치면 내 기록 주소로 바뀌어요."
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

// ---- HTTP 주소: 행마다 복사 ----------------------------------------------------
// API 주소는 헤더로 열쇠를 보내므로 주소에 넣지 않는다. 브라우저로 여는 작업 지시서·보고 화면만 열쇠를 넣는다.
function httpUrl(kind) {
  const { code, key } = session.get();
  const base = location.origin;
  const c = code || "<code>";
  const k = key ? encodeURIComponent(key) : "<key>";
  return {
    ping: `${base}/api/w/${c}/ping?agent=<name>`,
    inbox: `${base}/api/w/${c}/inbox?claim=true`,
    report: `${base}/api/w/${c}/tasks/<task_id>/report`,
    brief: `${base}/w/${c}/brief.md?key=${k}`,
    page: `${base}/w/${c}/report?key=${k}`,
  }[kind];
}
for (const row of document.querySelectorAll("#http-rows [data-http]")) {
  const kind = row.dataset.http;
  const secret = kind === "brief" || kind === "page";
  // 누르는 때의 기록으로 주소와 알림 글을 정한다. 기록은 이 화면을 연 뒤에 만들어질 수 있다.
  const message = () => (!session.get().code ? "주소 모양을 복사했어요. 내 기록을 만들면 실제 주소로 복사돼요." : secret ? "열쇠가 든 주소를 복사했어요. 내 비서에게만 주세요." : "주소를 복사했어요. 열쇠는 헤더로 보내 주세요.");
  row.append(copyButton("복사", { class: "btn quiet", "aria-label": `${row.firstElementChild.textContent} 주소 복사`, run: (button) => copyText(httpUrl(kind), message(), button) }));
}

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
// GenRank 목록에 있는 실제 브랜드로 쓴 초안이다. 그 주 실제 추천 기록에 따라 PROCEED·REVISE·ASK_USER가 갈린다.
// 계획 문장은 예시로 만든 것이라 가격·영업시간 같은 구체적인 숫자는 넣지 않는다.
// 지역을 넣으면 전국 체인은 동네 매장 확인이 남아 모두 REVISE가 되기 쉬워서, 분기 차이가 보이게 목적(가성비)만 보낸다.
const BEFORE = `가성비 카페 코스를 짜 봤어요.

1. **스타벅스** — 아침에 커피 한 잔으로 시작해요. 매장이 넓어 오래 머물기 좋아요.
2. **이디야** — 점심 뒤에 가볍게 들르기 좋아요.
3. **컴포즈커피** — 큰 사이즈 아메리카노가 부담 없어요.
4. **메가커피** — 오후에는 달달한 음료로 마무리해요.

가까운 매장은 지도에서 확인해 주세요.`;

const ARGS = { author_ai: "chatgpt", purpose: "value" };
const ITEMS = [{ brand: "컴포즈커피" }, { brand: "메가커피" }, { brand: "빽다방" }];

/** 초안을 실제로 확인한 결과와, 그 결과대로 고친 수정안. 수정안은 늘 실제 응답에서 만든다. */
let draft = null;

/**
 * 초안의 확인 결과(structuredContent)대로 고친 수정안. 확인 필요(WARN)가 나온 곳은 빼고, 기록이 모자란 곳(UNVERIFIED)은 '확인 불가'로 표시한다.
 * 뺀 곳은 번호 목록에 남기지 않는다. 남기면 그 줄 머리가 새 후보 이름으로 읽힌다.
 */
function reviseDraft(sc) {
  const out = ["가성비 카페 코스를 확인 결과에 맞춰 다시 정리했어요.", ""];
  let n = 0;
  let kept = 0;
  let dropped = 0;
  for (const line of BEFORE.split("\n")) {
    const m = /^\d+\. \*\*([^*]+)\*\* — (.*)$/.exec(line);
    if (!m) continue;
    const brand = sc.brands.find((b) => b.name && (b.name.includes(m[1]) || m[1].includes(b.name))) ?? sc.brands[n];
    n += 1;
    if (brand?.status === "WARN") {
      dropped += 1;
      continue;
    }
    kept += 1;
    out.push(`${kept}. **${m[1]}** — ${m[2]}${brand?.status === "UNVERIFIED" ? " 다만 추천 기록이 모자라 '확인 불가'로 표시해요." : ""}`);
  }
  if (dropped) out.push("", `처음 추천한 곳 가운데 ${koCount(dropped, "곳")}은 확인이 필요하다고 나와서 뺐어요. 최근 후기와 가까운 매장을 기준으로 다시 고를게요.`);
  out.push("", "가기 전에 남은 항목은 직접 확인해 주세요.");
  return out.join("\n");
}

let seq = 0;
function request(kind) {
  seq += 1;
  if (kind === "initialize") {
    return { jsonrpc: "2.0", id: seq, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "agentlint-inspector", version: "0.1.0" } } };
  }
  if (kind === "tools/list") return { jsonrpc: "2.0", id: seq, method: "tools/list", params: {} };
  const args = kind === "items" ? { items: ITEMS, ...ARGS } : { plan_text: kind === "after" ? draft.after : BEFORE, ...ARGS };
  return { jsonrpc: "2.0", id: seq, method: "tools/call", params: { name: "verify_plan", arguments: args } };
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

/** 초안을 실제로 확인하고, 그 응답대로 수정안을 만든다. */
async function checkDraft() {
  const sc = (await send(request("before"))).data?.result?.structuredContent;
  if (!sc) throw new Error("no result");
  draft = { sc, after: reviseDraft(sc) };
  return draft;
}

for (const b of document.querySelectorAll("[data-rpc]")) {
  b.addEventListener("click", () =>
    whileBusy(b, async () => {
      try {
        // 수정안은 초안의 실제 응답에서 만든다. 아직 초안을 확인하지 않았으면 먼저 확인한다.
        if (b.dataset.rpc === "after" && !draft) await checkDraft();
        const body = request(b.dataset.rpc);
        $("#rpc-req").textContent = JSON.stringify(body, null, 2);
        const r = await send(body);
        const verdict = r.data?.result?.structuredContent?.next_action;
        $("#rpc-status").textContent = [`HTTP ${r.status} ${r.statusText}`.trim(), verdict && `next_action ${verdict}`].filter(Boolean).join(" · ");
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
/** 수정안이 없으면 초안만 보인다. 수정안은 버튼을 눌러 실제 응답을 받은 뒤에만 만든다. */
function showDiff(after) {
  const rows = after ? lineDiff(BEFORE, after) : BEFORE.split("\n").map((line) => ["same", line]);
  $("#diff").setAttribute("aria-label", after ? "고친 부분" : "초안");
  $("#diff").replaceChildren(...rows.map(([kind, line]) => el("div", { class: kind }, SPOKEN[kind] && el("span", { class: "sr-only" }, SPOKEN[kind]), line || " ")));
}
showDiff(null);

function comparePane(title, out) {
  return el(
    "div",
    {},
    el("p", { class: "pane-title" }, title),
    el(
      "dl",
      { class: "facts-list panel" },
      el("div", {}, el("dt", {}, "next_action"), el("dd", {}, el("code", {}, out.next_action), out.next_action_label ? ` ${out.next_action_label}` : "")),
      el("div", {}, el("dt", {}, "issue_summary"), el("dd", {}, out.issue_summary)),
      el("div", {}, el("dt", {}, "brands"), el("dd", {}, out.brands.length ? el("ul", {}, out.brands.map((b) => el("li", {}, el("code", {}, b.status), ` ${b.name}`))) : "없음"))
    )
  );
}
$("#run-diff").addEventListener("click", (e) =>
  whileBusy(e.currentTarget, async () => {
    $("#diff-error").textContent = "";
    try {
      // 초안을 먼저 확인하고, 그 응답대로 만든 수정안을 다시 확인한다. 비교와 결과가 모두 실제 응답과 같다.
      const { sc: before, after: text } = await checkDraft();
      const after = (await send(request("after"))).data?.result?.structuredContent;
      if (!after) throw new Error("no result");
      showDiff(text);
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
