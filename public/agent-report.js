// 피클(Pickle)·뮤즈(Muse) 클라우드 브라우저용 보고 페이지(/w/:code/report) 동작 스크립트.
// 제출 완료된 카드는 즉시 남은 부탁 목록에서 빼고 하단 '완료한 일' 섹션으로 이동시킨다.
const body = document.body;
const code = body.dataset.ws || "";
const key = body.dataset.key || "";

async function postJson(path, payload) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-agent-key": key },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || "저장에 실패했습니다.");
  return data;
}

function updateCounts() {
  const openList = document.getElementById("ar-open-list");
  const openCount = openList ? openList.querySelectorAll(".ar-card").length : 0;
  const openBadge = document.getElementById("ar-open-count");
  const openEmpty = document.getElementById("ar-open-empty");
  if (openBadge) openBadge.textContent = `${openCount}건`;
  if (openEmpty) openEmpty.hidden = openCount > 0;

  const doneList = document.getElementById("ar-done-list");
  const doneCount = doneList ? doneList.querySelectorAll(".ar-done-item").length : 0;
  const doneBadge = document.getElementById("ar-done-count");
  const doneSec = document.getElementById("done-section");
  if (doneBadge) doneBadge.textContent = `${doneCount}건`;
  if (doneSec) doneSec.hidden = doneCount === 0;
}

function buildDoneNode(task) {
  const li = document.createElement("li");
  li.className = "ar-done-item";
  li.dataset.taskId = task.id;

  const top = document.createElement("div");
  top.className = "row-between";
  const strong = document.createElement("strong");
  strong.textContent = task.title;
  const pill = document.createElement("span");
  pill.className = "status-inline pass";
  pill.textContent = "완료됨";
  top.append(strong, pill);
  li.append(top);

  const meta = task.report_meta || {};
  if (meta.price_hours || meta.reservation_stock) {
    const row = document.createElement("div");
    row.className = "row mt-sm";
    if (meta.price_hours) {
      const p1 = document.createElement("span");
      p1.className = "status-tag";
      p1.textContent = `가격·시간: ${meta.price_hours}`;
      row.append(p1);
    }
    if (meta.reservation_stock) {
      const p2 = document.createElement("span");
      p2.className = "status-tag";
      p2.textContent = `예약·재고: ${meta.reservation_stock}`;
      row.append(p2);
    }
    li.append(row);
  }

  const p = document.createElement("p");
  p.className = "ar-done-report";
  p.textContent = task.agent_report || "완료";
  li.append(p);

  if (task.proof_url) {
    const a = document.createElement("a");
    a.className = "small";
    a.href = task.proof_url;
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = "참고 링크 열기";
    li.append(a);
  }
  return li;
}

for (const form of document.querySelectorAll(".report-form")) {
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const taskId = form.dataset.taskId;
    const card = form.closest(".ar-card");
    const msg = form.querySelector(".msg");
    const btn = form.querySelector("button[type=submit]");
    msg.textContent = "";
    msg.classList.remove("err");
    btn.disabled = true;
    try {
      const fd = new FormData(form);
      const submittedTitle = String(fd.get("plan_title") || "").trim();
      const data = await postJson(`/api/w/${encodeURIComponent(code)}/tasks/${encodeURIComponent(taskId)}/report`, {
        agent_name: String(fd.get("agent_name") || "내 AI 비서"),
        plan_title: submittedTitle,
        price_hours: String(fd.get("price_hours") || ""),
        reservation_stock: String(fd.get("reservation_stock") || ""),
        agent_report: String(fd.get("agent_report") || ""),
        proof_url: String(fd.get("proof_url") || ""),
        status: "done",
      });
      const resolvedTitle = data.plan?.title || submittedTitle;
      if (resolvedTitle && card) {
        card.dataset.taskTitle = resolvedTitle;
        const titleEl = card.querySelector(".ar-card-title");
        if (titleEl) titleEl.textContent = resolvedTitle;
      }
      if (data.needs_revision) {
        let revBox = card?.querySelector(".warn-note");
        if (!revBox && card) {
          revBox = document.createElement("div");
          revBox.className = "warn-note";
          form.before(revBox);
        }
        if (revBox) revBox.textContent = `포탈 자동 검증 보완 요청: ${data.revision_prompt || "확인 필요 항목을 한 번 더 살펴봐 주세요."}`;
        if (card) {
          card.classList.add("is-revision");
          const openList = document.getElementById("ar-open-list");
          if (openList) openList.prepend(card);
        }
        msg.textContent = "포탈 자동 검증에서 한 번 더 확인할 부분이 나왔어요. 위 안내를 보고 보완 결과를 다시 올려 주세요.";
        btn.textContent = "보완 결과 다시 올리기";
        btn.disabled = false;
        return;
      }
      // 제출 + 검증 완료 즉시 완료한 일 섹션으로 이동 (갱신된 제목 반영)
      const doneList = document.getElementById("ar-done-list");
      if (doneList && data.task) {
        const doneTask = resolvedTitle ? { ...data.task, title: resolvedTitle } : data.task;
        doneList.prepend(buildDoneNode(doneTask));
      }
      if (card) card.remove();
      updateCounts();
    } catch (err) {
      msg.textContent = err.message;
      msg.classList.add("err");
      btn.disabled = false;
    }
  });
}

const planForm = document.getElementById("plan-form");
if (planForm) {
  planForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = document.getElementById("plan-msg");
    const btn = planForm.querySelector("button[type=submit]");
    msg.textContent = "";
    msg.classList.remove("err");
    btn.disabled = true;
    try {
      const fd = new FormData(planForm);
      const data = await postJson(`/api/w/${encodeURIComponent(code)}/plans`, {
        id: String(fd.get("id") || "") || undefined,
        title: String(fd.get("title") || ""),
        agent_name: String(fd.get("agent_name") || "내 AI 비서"),
        text: String(fd.get("text") || ""),
      });
      msg.textContent = `'${data.plan.title}' 계획을 수첩에 올리고 확인을 마쳤습니다.`;
      planForm.reset();
    } catch (err) {
      msg.textContent = err.message;
      msg.classList.add("err");
    } finally {
      btn.disabled = false;
    }
  });
}
