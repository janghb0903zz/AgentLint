// 피클(Pickle) · 뮤즈(Muse) · 일반 AI 비서용 작업 지시서(brief.md) 및 구조화 보고 페이지 생성기.
import { LIMITS, PURPOSES, REGIONS, SOURCE } from "./constants.js";
import { PLAIN_NEXT_ACTION, PLAIN_PLAN_STATUS, PLAIN_STATUS, plainCheckText } from "./plain.js";

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 피클/뮤즈/클로드 등 모든 AI 에이전트가 읽고 바로 행동할 수 있는 마크다운 작업 지시서 */
export function buildAgentBriefMarkdown(snapshot, { origin, agentKey = "" } = {}) {
  const { workspace, plans, tasks } = snapshot;
  const openTasks = tasks.filter((t) => t.status === "pending" || t.status === "in_progress" || t.status === "needs_revision");
  const code = workspace.code;
  const keyQ = agentKey ? `?key=${encodeURIComponent(agentKey)}` : "";
  const reportPageUrl = `${origin}/w/${code}/report${keyQ}`;
  const inboxUrl = `${origin}/api/w/${code}/inbox?claim=true${agentKey ? `&key=${encodeURIComponent(agentKey)}` : ""}`;
  const mcpUrl = agentKey ? `${origin}/mcp?w=${code}&key=${encodeURIComponent(agentKey)}` : `${origin}/mcp`;

  const lines = [
    `# 핀셋(Pincet) — AI 비서 작업 지시서 (${workspace.title})`,
    "",
    `> ${SOURCE}`,
    "",
    "## 당신의 역할",
    `- 당신은 사용자의 개인 AI 비서입니다. 아래 요청·부탁을 조사해 후보를 ${LIMITS.MAX_CANDIDATES}곳까지, 핵심 사실(주소·가격·영업시간·예약/재고·출처 링크)과 함께 올려 주세요. 그보다 많으면 나머지는 확인하지 못합니다.`,
    "- 후보마다 번호를 붙이고 그 줄에는 이름만 적어 주세요. 핀셋은 번호가 붙은 줄의 이름을 후보로 봅니다.",
    "- 출처는 지도나 검색 결과가 아니라, 그 내용을 확인한 페이지의 링크로 적어 주세요. 추천 기록이 없는 동네 가게는 주소와 출처가 함께 있어야 고른 곳에 들어갑니다.",
    "- 요청에 어울리는 깔끔한 짧은 제목(title)도 함께 지어 올려 주면 핀셋이 제목을 바꾸고, GenRank 기록으로 후보를 하나씩 확인해 사용자에게 순서대로 보여 줍니다.",
    "- 확인하지 못한 내용은 추측하지 말고 '확인 불가'라고 적어 주세요.",
    "- GenRank 원천 순위·점수를 만들거나, 조사하지 않은 브랜드를 임의로 끼워 넣지 마세요.",
    "",
    "## 지금 처리해 줄 요청 · 부탁 목록",
  ];

  if (!openTasks.length) {
    lines.push("- 현재 대기 중인 부탁이 없습니다. 새 계획이 있으면 아래 방법으로 올려 주세요.");
  } else {
    openTasks.forEach((t, i) => {
      const tag = t.status === "needs_revision" ? " [한 번 더 확인 요청]" : "";
      lines.push(`${i + 1}. **${t.title}**${tag} (작업 ID: \`${t.id}\`${t.brand_name ? ` · 대상: ${t.brand_name}` : ""})`);
      lines.push(`   - 부탁 내용: ${t.instruction}`);
      if (t.revision_note) lines.push(`   - 보완 지시: ${t.revision_note.replace(/\n+/g, " / ")}`);
    });
  }

  lines.push("", "## 지금까지 올라온 계획 요약");
  if (!plans.length) {
    lines.push("- 아직 등록된 계획이 없습니다.");
  } else {
    for (const p of plans.slice(0, 6)) {
      const st = PLAIN_PLAN_STATUS[p.status]?.label || p.status;
      const next = PLAIN_NEXT_ACTION[p.result?.next_action]?.headline || "";
      const meta = [PURPOSES[p.purpose], REGIONS[p.region]].filter(Boolean).join(" · ");
      lines.push(`- **${p.title}** (계획 ID: \`${p.id}\`, 상태: ${st}${meta ? `, ${meta}` : ""})`);
      if (next) lines.push(`  - 요약: ${next}`);
      for (const b of p.result?.brands ?? []) {
        const bSt = PLAIN_STATUS[b.status]?.label || b.status;
        const warns = (p.result?.checks ?? [])
          .filter((c) => c.brand_key === b.key && c.status !== "PASS")
          .slice(0, 2)
          .map((c) => plainCheckText(c, { purpose: p.purpose, region: p.region, domain: b.domain || "place" }));
        lines.push(`  - ${b.name}: [${bSt}]${warns.length ? ` — ${warns.join(" / ")}` : ""}`);
      }
    }
  }

  lines.push(
    "",
    "## 결과를 핀셋에 올리는 방법",
    "",
    "### 방법 1 · 브라우저 보고 화면에 직접 입력하기 (피클 · 뮤즈 추천)",
    `- 보고 페이지: ${reportPageUrl}`,
    "",
    "### 방법 2 · 주기 모니터링 인박스 & HTTP API",
    `- 주기 확인 + 작업 선점: \`GET ${inboxUrl}\` (헤더 인증 권장: \`Authorization: Bearer ${agentKey || "<전용 키>"}\`)`,
    `- 작업 결과 보고 (자동 GenRank 검증 실행): \`POST ${origin}/api/w/${code}/tasks/<작업ID>/report\``,
    `  본문 JSON: \`{"agent_name":"피클","plan_title":"주말 성수 데이트 추천","status":"done","price_hours":"영업 11:00~22:00 / 아메리카노 4,500원","reservation_stock":"예약 불필요","agent_report":"후보 ${LIMITS.MAX_CANDIDATES}곳까지, 지점명·주소·핵심 요약","proof_url":"https://..."}\``,
    `- 응답에 \`"needs_revision": true\`가 돌아오면 \`revision_prompt\` 안내를 반영해 한 번 더 교차 확인 후 같은 주소로 재제출하세요.`,
    `- 새 계획/수정안 올리기: \`POST ${origin}/api/w/${code}/plans\``,
    "",
    "### 방법 3 · Remote MCP 연결",
    `- MCP 주소: \`${mcpUrl}\``,
    `- 도구: \`claim_next_task\`, \`get_workspace\`, \`list_tasks\`, \`verify_plan\`, \`submit_plan\`, \`complete_task\``,
    "",
    "---",
    SOURCE
  );

  return lines.join("\n");
}

const HEAD_COMMON = `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#e3ebfb">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#e3ebfb">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fontsource/jua@5.3.1/400.css">
<link rel="stylesheet" href="/style.css">`;

/** AI 비서가 연결 확인 주소를 브라우저로 열었을 때 보여 주는 화면 */
export function buildPingDoneHtml({ code, agentName }) {
  return `<!doctype html>
<html lang="ko">
<head>
${HEAD_COMMON}
<title>핀셋 연결 확인</title>
</head>
<body class="bare">
<main class="shell narrow stack">
  <h1>연결을 확인했어요</h1>
  <p><strong>${esc(agentName)}</strong> 이름으로 핀셋에 연결됐어요. 이 창은 닫아도 돼요.</p>
  <p><a class="btn primary" href="/w/${esc(code)}#/ask">핀셋 열기</a></p>
  <p class="small muted">${SOURCE}</p>
</main>
</body>
</html>`;
}

function renderDoneItemHtml(t) {
  const meta = t.report_meta || {};
  const facts = [meta.price_hours && `가격·시간: ${meta.price_hours}`, meta.reservation_stock && `예약·재고: ${meta.reservation_stock}`].filter(Boolean);
  return `<li class="done-item" data-task-id="${esc(t.id)}">
  <strong>${esc(t.title)}</strong>
  ${facts.length ? `<p class="small muted">${facts.map(esc).join(" · ")}</p>` : ""}
  <p class="pre">${esc(t.agent_report || "완료")}</p>
  ${t.proof_url ? `<a class="link" href="${esc(t.proof_url)}" target="_blank" rel="noopener">참고 링크 열기</a>` : ""}
</li>`;
}

function friendlyAgentName(raw) {
  const map = { pickle: "피클", muse: "뮤즈", claude: "클로드", cursor: "커서", other: "" };
  const s = String(raw || "").trim();
  return Object.prototype.hasOwnProperty.call(map, s.toLowerCase()) ? map[s.toLowerCase()] : s;
}

/** 긴 글 칸에는 max를 주지 않는다. 브라우저가 붙여 넣은 글의 뒷부분을 말없이 잘라 버린다. 길이는 서버가 확인해 알려 준다. */
function field({ id, name, label, control = "input", type = "text", value = "", placeholder = "", max, required = false, rows = 6 }) {
  const attrs = `id="${esc(id)}" name="${name}" placeholder="${esc(placeholder)}"${max ? ` maxlength="${max}"` : ""}${required ? " required" : ""}`;
  return `<div class="field"><label for="${esc(id)}">${label}${required ? "" : ` <span class="muted">(선택)</span>`}</label>${
    control === "textarea" ? `<textarea ${attrs} rows="${rows}">${esc(value)}</textarea>` : `<input ${attrs} type="${type}" value="${esc(value)}">`
  }</div>`;
}

function renderTaskHtml(t, agentName) {
  const id = (k) => `t-${t.id}-${k}`;
  const revision = Boolean(t.revision_note); // 비서가 맡아 '진행 중'으로 바뀐 뒤에도 보완 부탁은 남아 있다
  return `<article class="panel stack" data-task-id="${esc(t.id)}" data-plan-id="${esc(t.plan_id)}" aria-labelledby="${esc(id("title"))}">
  <h3 id="${esc(id("title"))}">${esc(t.title)}</h3>
  <p class="pre">${esc(t.instruction)}</p>
  <div class="note warn" data-revision tabindex="-1"${revision ? "" : " hidden"}><strong>한 번 더 확인해 주세요</strong><p class="pre" data-revision-text>${esc(t.revision_note)}</p></div>
  <form class="report-form stack" data-task-id="${esc(t.id)}">
    ${field({ id: id("report"), name: "agent_report", label: "조사한 후보와 확인한 내용", control: "textarea", value: t.agent_report || "", required: true, rows: 8, placeholder: "후보마다 번호를 붙이고 정확한 지점명·주소·가격·영업시간·출처를 적어 주세요." })}
    <div class="cols">
      ${field({ id: id("ptitle"), name: "plan_title", label: "짧은 제목", max: 80, placeholder: "예) 강남역 조용한 회식 장소" })}
      ${field({ id: id("agent"), name: "agent_name", label: "확인한 AI 이름", value: agentName || friendlyAgentName(t.assigned_agent), max: 40, placeholder: "예) 피클" })}
      ${field({ id: id("price"), name: "price_hours", label: "가격·영업시간", value: t.report_meta?.price_hours || "", max: 200, placeholder: "예) 매일 11:00~21:00, 1인 2만원대" })}
      ${field({ id: id("stock"), name: "reservation_stock", label: "예약·재고", value: t.report_meta?.reservation_stock || "", max: 200, placeholder: "예) 주말은 예약 권장" })}
    </div>
    ${field({ id: id("proof"), name: "proof_url", label: "출처 링크", type: "url", value: t.proof_url || "", placeholder: "https://" })}
    <p class="field-msg err" role="alert"></p>
    <button type="submit" class="btn primary">${revision ? "다시 확인한 결과 올리기" : "확인 결과 올리기"}</button>
  </form>
</article>`;
}

/**
 * 피클·뮤즈처럼 브라우저를 쓰는 AI 비서가 직접 열어 결과를 올리는 비공개 화면.
 * focusTask/focusPlan: 요청문에 적힌 부탁을 맨 위에 두어 비서가 여러 부탁 가운데 헤매지 않게 한다.
 */
export function buildAgentReportHtml(snapshot, { agentKey = "", agent = "", focusTask = "", focusPlan = "" } = {}) {
  const { workspace, tasks, plans } = snapshot;
  const agentName = agent ? friendlyAgentName(agent) || "AI 비서" : "";
  // 요청함이 비서에게 나눠 주는 순서와 같게 둔다. 이 화면을 연 비서가 맡은 부탁이 맨 위에 온다.
  const order = (t) => (t.id === focusTask ? 0 : t.revision_note ? 1 : 2);
  const openTasks = tasks
    .filter((t) => t.status === "pending" || t.status === "in_progress" || t.status === "needs_revision")
    .sort((a, b) => order(a) - order(b) || (a.created_at < b.created_at ? -1 : 1));
  const doneTasks = tasks.filter((t) => t.status === "done").slice(0, 12);
  const planFirst = plans.some((p) => p.id === focusPlan);

  const openSection = `<section class="stack" aria-labelledby="open-title">
    <h2 id="open-title">남은 부탁 <span class="muted" id="ar-open-count">${openTasks.length}건</span></h2>
    <div class="stack" id="ar-open-list">${openTasks.map((t) => renderTaskHtml(t, agentName)).join("\n")}</div>
    <p class="muted" id="ar-open-empty"${openTasks.length ? " hidden" : ""}>남은 부탁이 없어요.</p>
  </section>`;

  const planSection = `<section class="panel stack" aria-labelledby="plan-title">
    <h2 id="plan-title">새 계획 또는 수정안 올리기</h2>
    <form id="plan-form" class="stack">
      <div class="field"><label for="pf-id">어디에 올릴까요?</label><select id="pf-id" name="id"><option value="">새 계획으로 추가</option>${plans
        .map((p) => `<option value="${esc(p.id)}"${p.id === focusPlan ? " selected" : ""}>기존 계획 수정: ${esc(p.title)}</option>`)
        .join("")}</select></div>
      ${field({ id: "pf-text", name: "text", label: "후보와 계획 내용", control: "textarea", required: true, placeholder: "가게·브랜드 이름마다 번호를 붙여 적어 주세요." })}
      <div class="cols">
        ${field({ id: "pf-title", name: "title", label: "짧은 제목", max: 80, placeholder: "예) 이번 주말 성수 데이트 코스" })}
        ${field({ id: "pf-agent", name: "agent_name", label: "작성한 AI 이름", value: agentName || friendlyAgentName(workspace.preferred_agent) || "AI 비서", max: 40 })}
      </div>
      <p class="field-msg" id="plan-msg" role="status"></p>
      <button type="submit" class="btn${openTasks.length && !planFirst ? "" : " primary"}">계획 올리기</button>
    </form>
  </section>`;

  return `<!doctype html>
<html lang="ko">
<head>
${HEAD_COMMON}
<title>핀셋 보고 화면</title>
</head>
<body class="bare" data-ws="${esc(workspace.code)}" data-key="${esc(agentKey)}" data-agent="${esc(agentName)}" data-task="${esc(focusTask)}">
<main class="shell narrow stack-lg">
  <header class="stack">
    <h1>핀셋 보고 화면</h1>
    <p class="muted">AI 비서가 조사한 결과를 올리는 비공개 화면이에요. 올리면 핀셋이 바로 확인해서 요청한 사람에게 보여 줘요. 확인하지 못한 내용은 추측하지 말고 '확인 불가'로 적어 주세요.</p>
    <p class="note warn" id="ar-key" role="alert"${agentKey ? " hidden" : ""}>이 주소로는 결과를 올릴 수 없어요. 주소 끝의 열쇠가 빠졌거나 바뀌었어요. 핀셋에서 문장을 다시 복사해 주세요.</p>
    <div id="ar-status" role="status"></div>
  </header>
  ${planFirst ? planSection + openSection : openSection + planSection}
  <section class="stack" id="done-section" aria-labelledby="done-title"${doneTasks.length ? "" : " hidden"}>
    <h2 id="done-title">끝난 부탁 <span class="muted" id="ar-done-count">${doneTasks.length}건</span></h2>
    <ul class="rows" id="ar-done-list">${doneTasks.map(renderDoneItemHtml).join("")}</ul>
  </section>
  <footer class="small muted"><strong>${SOURCE}</strong> · <a class="link" href="/w/${esc(workspace.code)}#/ask">핀셋으로 돌아가기</a></footer>
</main>
<script src="/boot.js"></script>
<script src="/agent-report.js" type="module"></script>
</body>
</html>`;
}
