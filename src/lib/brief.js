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
    "- 당신은 사용자의 개인 AI 비서입니다. 아래 요청·부탁을 조사해 후보 5~6곳과 핵심 사실(가격·영업시간·예약/재고·출처 링크)을 올려 주세요.",
    "- 요청에 어울리는 깔끔한 짧은 제목(title)도 함께 지어 올려 주면 포탈이 자동으로 제목을 갱신하고, GenRank 4축 검증으로 걸러 베스트 Top 3를 사용자에게 보여 줍니다.",
    "- 확인하지 못한 내용은 추측하지 말고 '확인 불가'라고 적어 주세요.",
    "- GenRank 원천 순위·점수를 만들거나, 조사하지 않은 브랜드를 임의로 끼워 넣지 마세요.",
    "",
    "## 지금 처리해 줄 요청 · 부탁 목록",
  ];

  if (!openTasks.length) {
    lines.push("- 현재 대기 중인 부탁이 없습니다. 새 계획을 만들어 아래 포탈에 올려 주세요.");
  } else {
    openTasks.forEach((t, i) => {
      const tag = t.status === "needs_revision" ? " [포탈 자동 검증 보완 요청]" : "";
      lines.push(`${i + 1}. **${t.title}**${tag} (작업 ID: \`${t.id}\`${t.brand_name ? ` · 대상: ${t.brand_name}` : ""})`);
      lines.push(`   - 부탁 내용: ${t.instruction}`);
      if (t.revision_note) lines.push(`   - 보완 지시: ${t.revision_note.replace(/\n+/g, " / ")}`);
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
    "### 방법 2 · 주기 모니터링 인박스 & HTTP API",
    `- 주기 확인 + 작업 선점: \`GET ${inboxUrl}\` (헤더 인증 권장: \`Authorization: Bearer ${agentKey || "<전용 키>"}\`)`,
    `- 작업 결과 보고 (자동 GenRank 검증 실행): \`POST ${origin}/api/w/${code}/tasks/<작업ID>/report\``,
    `  본문 JSON: \`{"agent_name":"피클","plan_title":"주말 성수 데이트 추천","status":"done","price_hours":"영업 11:00~22:00 / 아메리카노 4,500원","reservation_stock":"예약 불필요","agent_report":"후보 5~6곳과 지점명·주소·핵심 요약","proof_url":"https://..."}\``,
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

function renderDoneItemHtml(t) {
  const meta = t.report_meta || {};
  const pills = [
    meta.price_hours ? `<span class="status-tag">가격·시간: ${esc(meta.price_hours)}</span>` : "",
    meta.reservation_stock ? `<span class="status-tag">예약·재고: ${esc(meta.reservation_stock)}</span>` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return `<li class="ar-done-item" data-task-id="${esc(t.id)}">
  <div class="row-between"><strong>${esc(t.title)}</strong><span class="status-inline pass">완료됨</span></div>
  ${pills ? `<div class="row mt-sm">${pills}</div>` : ""}
  <p class="ar-done-report">${esc(t.agent_report || "완료")}</p>
  ${t.proof_url ? `<a class="small" href="${esc(t.proof_url)}" target="_blank" rel="noopener">참고 링크 열기</a>` : ""}
</li>`;
}

function friendlyAgentName(raw) {
  const map = { pickle: "피클", muse: "뮤즈", claude: "클로드", cursor: "커서", other: "" };
  const s = String(raw || "").trim();
  return Object.prototype.hasOwnProperty.call(map, s.toLowerCase()) ? map[s.toLowerCase()] : s;
}

/** 피클(Pickle)·뮤즈(Muse) 클라우드 브라우저가 직접 열어 제출하는 구조화 보고 페이지 */
export function buildAgentReportHtml(snapshot, { origin, agentKey = "" } = {}) {
  const { workspace, tasks, plans } = snapshot;
  const openTasks = tasks
    .filter((t) => t.status === "pending" || t.status === "in_progress" || t.status === "needs_revision")
    .sort((a, b) => (a.status === "needs_revision" ? 0 : 1) - (b.status === "needs_revision" ? 0 : 1));
  const doneTasks = tasks.filter((t) => t.status === "done").slice(0, 12);

  const taskItems = openTasks.length
    ? openTasks
        .map(
          (t) => `<article class="ar-card${t.status === "needs_revision" ? " is-revision" : ""}" data-task-id="${esc(t.id)}" data-task-title="${esc(t.title)}">
  <div class="row-between"><strong class="ar-card-title">${esc(t.title)}</strong><div class="row">${t.status === "needs_revision" ? `<span class="status-tag warn">보완 요청 (${t.attempt}회차)</span>` : ""}${t.brand_name ? `<span class="small muted">${esc(t.brand_name)}</span>` : ""}</div></div>
  <p class="desc">${esc(t.instruction)}</p>
  ${t.revision_note ? `<div class="warn-note"><strong>포탈 자동 검증 보완 요청:</strong><br>${esc(t.revision_note)}</div>` : ""}
  <form class="report-form stack-sm" data-task-id="${esc(t.id)}">
    <div class="fields-2">
      <div class="field"><label>확인한 AI 이름</label><input name="agent_name" type="text" value="${esc(friendlyAgentName(t.assigned_agent))}" placeholder="예) 피클, 뮤즈, 클로드" maxlength="40"></div>
      <div class="field"><label>깔끔한 계획 제목 (선택)</label><input name="plan_title" type="text" value="" placeholder="예) 주말 명동 선물·커피 추천" maxlength="80"></div>
    </div>
    <div class="fields-2">
      <div class="field"><label>가격 · 영업시간 또는 성분 (선택)</label><input name="price_hours" type="text" value="${esc(t.report_meta?.price_hours || "")}" placeholder="예) 매일 11:00~21:00, 1인 2만원대" maxlength="200"></div>
      <div class="field"><label>예약·재고 여부 (선택)</label><input name="reservation_stock" type="text" value="${esc(t.report_meta?.reservation_stock || "")}" placeholder="예) 주말 예약 권장 / 재고 있음" maxlength="200"></div>
    </div>
    <div class="field"><label>후보 및 핵심 확인 내용 (필수)</label><textarea name="agent_report" rows="4" required placeholder="정확한 브랜드·지점명·주소(예: 스타벅스 명동역점)와 가격·영업시간·출처를 함께 적어 주세요.">${esc(t.agent_report || "")}</textarea></div>
    <div class="field"><label>참고 출처 링크 (선택)</label><input name="proof_url" type="url" value="${esc(t.proof_url || "")}" placeholder="https://..."></div>
    <button type="submit" class="btn primary full">${t.status === "needs_revision" ? "보완 결과 다시 올리기" : "확인 결과 올리기"}</button>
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
<title>핀셋 · AI 비서 결과 올리기</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css">
<link rel="stylesheet" href="/style.css?v=v9">
</head>
<body class="agent-report-page" data-ws="${esc(workspace.code)}" data-key="${esc(agentKey)}" data-origin="${esc(origin)}">
<div class="ar-wrap">
  <header class="ar-head">
    <div>
      <h1>핀셋 · AI 비서 보고 화면</h1>
      <p class="muted small">비공개 보고 전용 페이지입니다. 결과를 올리면 자동 검증·필터링을 거쳐 베스트 Top 3로 정리됩니다.</p>
    </div>
    <a class="btn ghost sm" href="/w/${esc(workspace.code)}#/ask">핀셋으로 돌아가기</a>
  </header>

  <section id="open-section">
    <div class="row-between mb-sm">
      <h2 class="mt-0">남은 부탁</h2>
      <span class="status-inline warn" id="ar-open-count">${openTasks.length}건</span>
    </div>
    <div id="ar-open-list">${taskItems}</div>
    <p class="empty" id="ar-open-empty"${openTasks.length ? " hidden" : ""}>남은 부탁이 모두 끝났어요. 내 계획 수첩으로 돌아가 결과를 확인해 보세요.</p>
  </section>

  <section id="done-section" class="mt-md"${doneTasks.length ? "" : " hidden"}>
    <details open>
      <summary class="ar-done-summary"><span>완료한 일</span><span class="status-inline pass" id="ar-done-count">${doneTasks.length}건</span></summary>
      <ul class="ar-done-list" id="ar-done-list">${doneTasks.map(renderDoneItemHtml).join("")}</ul>
    </details>
  </section>

  <section class="ar-card mt-md">
    <h2>새 계획 또는 수정안 올리기</h2>
    <form id="plan-form" class="stack-sm">
      <div class="field"><label>어디에 올릴까요?</label><select name="id"><option value="">새 계획으로 추가</option>${planOptions}</select></div>
      <div class="field"><label>계획 제목</label><input name="title" type="text" placeholder="예) 이번 주말 성수 데이트 코스 (수정본)" maxlength="80"></div>
      <div class="field"><label>작성한 AI 이름</label><input name="agent_name" type="text" value="내 AI 비서" maxlength="40"></div>
      <div class="field"><label>계획 내용</label><textarea name="text" rows="5" required placeholder="가게·브랜드 이름을 포함해 알기 쉽게 적어 주세요."></textarea></div>
      <button type="submit" class="btn primary full">계획 올리고 바로 확인받기</button>
      <p class="msg" id="plan-msg" role="status"></p>
    </form>
  </section>

  <footer class="ar-foot"><strong>${SOURCE}</strong> · 확인하지 못한 내용은 추측하지 말고 '확인 불가'로 적어 주세요.</footer>
</div>
<script src="/agent-report.js?v=v9" type="module"></script>
</body>
</html>`;
}
