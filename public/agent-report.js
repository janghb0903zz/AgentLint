// 피클(Pickle)·뮤즈(Muse) 클라우드 브라우저용 보고 페이지(/w/:code/report) 동작 스크립트.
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

for (const form of document.querySelectorAll(".report-form")) {
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const taskId = form.dataset.taskId;
    const msg = form.querySelector(".msg");
    const btn = form.querySelector("button[type=submit]");
    msg.textContent = "";
    msg.classList.remove("err");
    btn.disabled = true;
    try {
      const fd = new FormData(form);
      await postJson(`/api/w/${encodeURIComponent(code)}/tasks/${encodeURIComponent(taskId)}/report`, {
        agent_name: String(fd.get("agent_name") || "내 AI 비서"),
        agent_report: String(fd.get("agent_report") || ""),
        proof_url: String(fd.get("proof_url") || ""),
        status: "done",
      });
      msg.textContent = "확인 결과를 수첩에 잘 올렸습니다.";
      btn.textContent = "올리기 완료";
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
