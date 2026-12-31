// 피클(Pickle) · 뮤즈(Muse) · 일반 AI 비서용 작업 지시서(brief.md) 및 구조화 보고 페이지 생성기.
import { PURPOSES, REGIONS, SOURCE } from "./constants.js";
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
  const openTasks = tasks.filter((t) => t.status === "pending" || t.status === "in_progress");
  const code = workspace.code;
  const keyQ = agentKey ? `?key=${encodeURIComponent(agentKey)}` : "";
  const reportPageUrl = `${origin}/w/${code}/report${keyQ}`;
  const mcpUrl = agentKey ? `${origin}/mcp?w=${code}&key=${encodeURIComponent(agentKey)}` : `${origin}/mcp`;

  const lines = [
    `# 내 계획 수첩 — AI 비서 작업 지시서 (${workspace.title})`,
    "",
    `> ${SOURCE}`,
    "",
    "## 당신의 역할",
    "- 당신은 사용자의 개인 AI 비서입니다. 아래 대기 중인 부탁을 조사·확인하고 결과를 포탈에 올려 주세요.",
    "- 핵심 결론(가격·영업시간 또는 성분·예약/재고 여부·출처 링크)을 빠짐없이 정리하되, 어려운 영어나 전문 용어 없이 누구나 편하게 읽게 적어 주세요.",
    "- 확인하지 못한 내용은 추측하지 말고 '확인 불가'라고 정직하게 적어 주세요.",
    "- GenRank 데이터에서 원천 순위·점수를 만들거나, 사용자가 원하지 않은 브랜드를 임의로 끼워 넣지 마세요.",
    "",
    "## 지금 처리해 줄 부탁 목록",
  ];

  if (!openTasks.length) {
    lines.push("- 현재 대기 중인 부탁이 없습니다. 새 계획을 만들어 아래 포탈에 올려 주세요.");
  } else {
    openTasks.forEach((t, i) => {
      lines.push(`${i + 1}. **${t.title}** (작업 ID: \`${t.id}\`${t.brand_name ? ` · 대상: ${t.brand_name}` : ""})`);
      lines.push(`   - 부탁 내용: ${t.instruction}`);
    });
  }

  lines.push("", "## 현재 수첩에 담긴 계획 요약");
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
    "## 결과를 포탈에 올리는 방법",
    "",
    "### 방법 1 · 브라우저 보고 화면에 직접 입력하기 (피클 · 뮤즈 추천)",
    `- 보고 페이지: ${reportPageUrl}`,
    "",
    "### 방법 2 · HTTP API로 바로 올리기",
    `- 헤더: \`x-agent-key: ${agentKey || "<전용 키>"}\`, \`content-type: application/json\``,
    `- 작업 결과 보고: \`POST ${origin}/api/w/${code}/tasks/<작업ID>/report\``,
    `  본문 예시: \`{"agent_name":"Muse","status":"done","price_hours":"영업 11:00~22:00 / 아메리카노 4,500원","reservation_stock":"예약 불필요","agent_report":"핵심 요약 내용","proof_url":"https://..."}\``,
    `- 새 계획/수정안 올리기: \`POST ${origin}/api/w/${code}/plans\``,
    "",
    "### 방법 3 · Remote MCP 연결",
    `- MCP 주소: \`${mcpUrl}\``,
    `- 도구: \`get_workspace\`, \`list_tasks\`, \`verify_plan\`, \`submit_plan\`, \`complete_task\``,
    "",
    "---",
    SOURCE
  );

  return lines.join("\n");
}

function renderDoneItemHtml(t) {
  const meta = t.report_meta || {};
  const pills = [
    meta.price_hours ? `<span class="pill">가격·시간: ${esc(meta.price_hours)}</span>` : "",
    meta.reservation_stock ? `<span class="pill">예약·재고: ${esc(meta.reservation_stock)}</span>` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return `<li class="ar-done-item" data-task-id="${esc(t.id)}">
  <div class="row-between"><strong>${esc(t.title)}</strong><span class="pill pass">완료됨</span></div>
  ${pills ? `<div class="row mt-sm">${pills}</div>` : ""}
  <p class="ar-done-report">${esc(t.agent_report || "완료")}</p>
  ${t.proof_url ? `<a class="small" href="${esc(t.proof_url)}" target="_blank" rel="noopener">참고 링크 열기</a>` : ""}
</li>`;
}

/** 피클(Pickle)·뮤즈(Muse) 클라우드 브라우저가 직접 열어 제출하는 구조화 보고 페이지 */
export function buildAgentReportHtml(snapshot, { origin, agentKey = "" } = {}) {
  const { workspace, tasks, plans } = snapshot;
  const openTasks = tasks.filter((t) => t.status === "pending" || t.status === "in_progress");
  const doneTasks = tasks.filter((t) => t.status === "done").slice(0, 12);

  const taskItems = openTasks.length
    ? openTasks
        .map(
          (t) => `<article class="ar-card" data-task-id="${esc(t.id)}" data-task-title="${esc(t.title)}">
  <div class="row-between"><strong>${esc(t.title)}</strong>${t.brand_name ? `<span class="pill">${esc(t.brand_name)}</span>` : ""}</div>
  <p class="desc">${esc(t.instruction)}</p>
  <form class="report-form" data-task-id="${esc(t.id)}">
    <div class="fields-2">
      <label>확인한 AI 이름<input name="agent_name" type="text" value="내 AI 비서" maxlength="40"></label>
      <label>예약·재고 여부 (선택)<input name="reservation_stock" type="text" placeholder="예) 주말 예약 권장 / 재고 있음" maxlength="200"></label>
    </div>
    <label>가격 · 영업시간 또는 성분 (선택)<input name="price_hours" type="text" placeholder="예) 매일 11:00~21:00, 1인 2만원대" maxlength="200"></label>
    <label>핵심 확인 내용 (필수)<textarea name="agent_report" rows="3" required placeholder="예) 정상 영업 중이며 주말 저녁은 미리 예약하는 것이 좋아요."></textarea></label>
    <label>참고 출처 링크 (선택)<input name="proof_url" type="url" placeholder="https://..."></label>
    <button type="submit" class="btn-block">확인 결과 올리기</button>
    <p class="msg" role="status"></p>
  </form>
</article>`
        )
        .join("\n")
    : "";

  const planOptions = plans.map((p) => `<option value="${esc(p.id)}">기존 계획 수정: ${esc(p.title)}</option>`).join("");

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AI 비서 결과 올리기 · ${esc(workspace.title)}</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/style.css?v=v2">
</head>
<body class="agent-report-page" data-ws="${esc(workspace.code)}" data-key="${esc(agentKey)}" data-origin="${esc(origin)}">
<div class="ar-wrap">
  <header class="ar-head">
    <div>
      <h1>${esc(workspace.title)} — AI 비서 보고 화면</h1>
      <p class="muted small">비공개 보고 전용 페이지입니다. 결과를 올리면 완료한 일로 정리되고 내 계획 수첩에 바로 반영됩니다.</p>
    </div>
    <a class="btn ghost sm" href="/w/${esc(workspace.code)}#/board">내 계획 수첩으로 돌아가기</a>
  </header>

  <section id="open-section">
    <div class="row-between mb-sm">
      <h2 class="mt-0">남은 부탁</h2>
      <span class="pill warn" id="ar-open-count">${openTasks.length}건</span>
    </div>
    <div id="ar-open-list">${taskItems}</div>
    <p class="empty" id="ar-open-empty"${openTasks.length ? " hidden" : ""}>남은 부탁이 모두 끝났어요. 내 계획 수첩으로 돌아가 결과를 확인해 보세요.</p>
  </section>

  <section id="done-section" class="mt-md"${doneTasks.length ? "" : " hidden"}>
    <details open>
      <summary class="ar-done-summary"><span>완료한 일</span><span class="pill pass" id="ar-done-count">${doneTasks.length}건</span></summary>
      <ul class="ar-done-list" id="ar-done-list">${doneTasks.map(renderDoneItemHtml).join("")}</ul>
    </details>
  </section>

  <section class="ar-card mt-md">
    <h2>새 계획 또는 수정안 올리기</h2>
    <form id="plan-form">
      <label>어디에 올릴까요?<select name="id"><option value="">새 계획으로 추가</option>${planOptions}</select></label>
      <label>계획 제목<input name="title" type="text" placeholder="예) 이번 주말 성수 데이트 코스 (수정본)" maxlength="80"></label>
      <label>작성한 AI 이름<input name="agent_name" type="text" value="내 AI 비서" maxlength="40"></label>
      <label>계획 내용<textarea name="text" rows="5" required placeholder="가게·브랜드 이름을 포함해 알기 쉽게 적어 주세요."></textarea></label>
      <button type="submit" class="btn-block">계획 올리고 바로 확인받기</button>
      <p class="msg" id="plan-msg" role="status"></p>
    </form>
  </section>

  <footer class="ar-foot"><strong>${SOURCE}</strong> · 확인하지 못한 내용은 추측하지 말고 '확인 불가'로 적어 주세요.</footer>
</div>
<script src="/agent-report.js?v=v2" type="module"></script>
</body>
</html>`;
}
