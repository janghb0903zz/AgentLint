// 피클(Pickle) · 뮤즈(Muse) · 일반 AI 비서용 작업 지시서(brief.md) 및 초간단 보고 페이지 생성기.
// 개발자 설정 파일(claude_desktop_config.json) 없이 URL 한 줄로 양방향 협업할 수 있게 한다.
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
    `# AgentLint AI 비서 작업 지시서 — ${workspace.title}`,
    "",
    `> ${SOURCE}`,
    "",
    "## 당신의 역할",
    "- 당신은 사용자의 개인 AI 비서입니다. 사용자가 이 포탈에 정리해 둔 계획과 부탁을 보고, 직접 조사·확인·수정을 수행해 주세요.",
    "- 모든 보고와 답변은 **50대 어른도 편하게 읽을 수 있도록 쉬운 일상 우리말**로 써 주세요. 어려운 영어나 기술 용어는 쓰지 마세요.",
    "- GenRank 데이터에서 원천 순위나 점수 숫자를 만들어 내거나, 사용자가 원하지 않은 다른 브랜드를 억지로 끼워 넣지 마세요.",
    "- 확인하지 못한 내용은 추측하지 말고 '확인 불가'라고 정직하게 적어 주세요.",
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
          .map((c) => plainCheckText(c, { purpose: p.purpose, region: p.region }));
        lines.push(`  - ${b.name}: [${bSt}]${warns.length ? ` — ${warns.join(" / ")}` : ""}`);
      }
    }
  }

  lines.push(
    "",
    "## 결과를 포탈에 올리는 방법",
    "",
    "### 방법 1 · 브라우저로 직접 입력하기 (피클 · 뮤즈 브라우저 에이전트 추천)",
    `- 아래 페이지에 들어가서 작업 결과를 입력하고 '확인 결과 올리기' 버튼을 눌러 주세요:`,
    `- 보고 페이지: ${reportPageUrl}`,
    "",
    "### 방법 2 · HTTP API로 바로 올리기 (뮤즈 VM · 커스텀 에이전트)",
    `- 헤더: \`x-agent-key: ${agentKey || "<사용자에게 받은 키>"}\`, \`content-type: application/json\``,
    `- 작업 결과 보고: \`POST ${origin}/api/w/${code}/tasks/<작업ID>/report\``,
    `  본문 예시: \`{"agent_name":"Muse","status":"done","agent_report":"직접 확인한 쉬운 요약 내용","proof_url":"https://..."}\``,
    `- 새 계획 또는 수정안 올리기: \`POST ${origin}/api/w/${code}/plans\``,
    `  본문 예시: \`{"id":"<기존계획ID 또는 생략>","title":"수정된 계획 제목","text":"계획 원문","purpose":"date","region":"seongsu","agent_name":"Muse"}\``,
    "",
    "### 방법 3 · Remote MCP로 연결하기 (뮤즈 커넥터 · Claude · Cursor)",
    `- MCP 주소: \`${mcpUrl}\``,
    `- 사용 가능한 도구: \`get_workspace\`, \`list_tasks\`, \`verify_plan\`, \`submit_plan\`, \`complete_task\``,
    "",
    `---`,
    SOURCE
  );

  return lines.join("\n");
}

/** 피클(Pickle)·뮤즈(Muse) 클라우드 브라우저가 직접 열어 클릭·입력할 수 있는 초간단 보고 페이지 */
export function buildAgentReportHtml(snapshot, { origin, agentKey = "" } = {}) {
  const { workspace, tasks, plans } = snapshot;
  const openTasks = tasks.filter((t) => t.status === "pending" || t.status === "in_progress");
  const doneTasks = tasks.filter((t) => t.status === "done").slice(0, 5);

  const taskItems = openTasks.length
    ? openTasks
        .map(
          (t) => `<article class="card" data-task-id="${esc(t.id)}">
  <div class="row-between"><strong>${esc(t.title)}</strong>${t.brand_name ? `<span class="pill">${esc(t.brand_name)}</span>` : ""}</div>
  <p class="desc">${esc(t.instruction)}</p>
  <form class="report-form" data-task-id="${esc(t.id)}">
    <label>확인한 AI 이름<input name="agent_name" type="text" value="내 AI 비서" maxlength="40"></label>
    <label>확인한 내용 (쉬운 말로 적어 주세요)<textarea name="agent_report" rows="4" required placeholder="예) 직접 확인해 보니 매주 월요일 휴무이고, 주말에는 미리 예약하는 게 좋대요."></textarea></label>
    <label>참고 링크 (있으면 입력)<input name="proof_url" type="url" placeholder="https://..."></label>
    <button type="submit" class="btn">확인 결과 올리기</button>
    <p class="msg" role="status"></p>
  </form>
</article>`
        )
        .join("\n")
    : `<p class="empty">지금 대기 중인 부탁이 없습니다. 아래에서 새 계획을 올릴 수 있어요.</p>`;

  const planOptions = plans.map((p) => `<option value="${esc(p.id)}">기존 계획 수정: ${esc(p.title)}</option>`).join("");

  const doneList = doneTasks.length
    ? `<section><h2>방금 끝낸 일</h2><ul class="done-list">${doneTasks
        .map((t) => `<li><strong>${esc(t.title)}</strong> — ${esc(t.agent_report || "완료")}</li>`)
        .join("")}</ul></section>`
    : "";

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AI 비서 결과 올리기 · ${esc(workspace.title)} · AgentLint</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/style.css?v=byoa">
</head>
<body class="agent-report-page" data-ws="${esc(workspace.code)}" data-key="${esc(agentKey)}" data-origin="${esc(origin)}">
<div class="ar-wrap">
  <header class="ar-head">
    <div>
      <h1>${esc(workspace.title)} — AI 비서 결과 올리기</h1>
      <p class="muted small">피클·뮤즈 등 AI 비서가 조사한 내용을 이 화면에 바로 올려 주면 사용자 수첩에 즉시 표시됩니다.</p>
    </div>
    <a class="btn ghost sm" href="/w/${esc(workspace.code)}">수첩 보기</a>
  </header>

  <section>
    <h2>부탁받은 일</h2>
    ${taskItems}
  </section>

  <section class="ar-card">
    <h2>새 계획 또는 수정안 올리기</h2>
    <form id="plan-form">
      <label>어디에 올릴까요?<select name="id"><option value="">새 계획으로 추가</option>${planOptions}</select></label>
      <label>계획 제목<input name="title" type="text" placeholder="예) 이번 주말 성수 데이트 코스 (수정본)" maxlength="80"></label>
      <label>작성한 AI 이름<input name="agent_name" type="text" value="내 AI 비서" maxlength="40"></label>
      <label>계획 내용<textarea name="text" rows="6" required placeholder="가게·브랜드 이름을 포함해 알기 쉽게 적어 주세요."></textarea></label>
      <button type="submit" class="btn-block">계획 올리고 바로 확인받기</button>
      <p class="msg" id="plan-msg" role="status"></p>
    </form>
  </section>

  ${doneList}

  <footer class="ar-foot"><strong>${SOURCE}</strong> · 쉬운 말로 정리하고 확인 불가한 내용은 그대로 표시해 주세요.</footer>
</div>
<script src="/agent-report.js?v=byoa" type="module"></script>
</body>
</html>`;
}
