// AI 비서가 열어 결과를 올리는 비공개 화면(/w/:code/report). 화면 틀은 src/lib/brief.js가 만든다.
import { $, api, el, whileBusy } from "./app.js";

const { ws: code, key, agent, task: focusTask } = document.body.dataset;
const base = `/api/w/${encodeURIComponent(code)}`;
const openList = $("#ar-open-list");
const doneList = $("#ar-done-list");
const cardOf = (attr, id) => (id ? openList.querySelector(`[${attr}="${CSS.escape(id)}"]`) : null);

const say = (text) => $("#ar-status").replaceChildren(el("p", { class: "note" }, text));
const denied = (err) => (err.status === 401 || err.status === 403) && ($("#ar-key").hidden = false);

/**
 * 비서가 이 화면을 열었다는 사실을 남긴다. 사용자 화면에 '연결됨'이나 '조사하고 있어요'가 바로 보인다.
 * 이미 끝난 부탁은 맡지 않는다. 맡으면 끝난 일이 다시 열린다.
 */
async function checkIn() {
  if (!key || !agent) return;
  try {
    if (cardOf("data-task-id", focusTask)) await api(`${base}/tasks/${encodeURIComponent(focusTask)}/claim`, { method: "POST", key, body: { agent_name: agent } });
    else await api(`${base}/inbox?claim=true&agent=${encodeURIComponent(agent)}`, { key });
  } catch (err) {
    denied(err); // 그 밖의 실패는 결과를 올리는 데 지장이 없다
  }
}

function recount() {
  const open = openList.childElementCount;
  const done = doneList.childElementCount;
  $("#ar-open-count").textContent = `${open}건`;
  $("#ar-open-empty").hidden = open > 0;
  $("#ar-done-count").textContent = `${done}건`;
  $("#done-section").hidden = done === 0;
  return open ? `남은 부탁이 ${open}건 있어요.` : "남은 부탁이 없어요.";
}

function doneItem(task, title) {
  const meta = task.report_meta ?? {};
  const facts = [meta.price_hours && `가격·시간: ${meta.price_hours}`, meta.reservation_stock && `예약·재고: ${meta.reservation_stock}`].filter(Boolean);
  return el(
    "li",
    { class: "done-item", "data-task-id": task.id },
    el("strong", {}, title),
    facts.length > 0 && el("p", { class: "small muted" }, facts.join(" · ")),
    el("p", { class: "pre" }, task.agent_report || "완료"),
    task.proof_url && el("a", { class: "link", href: task.proof_url, target: "_blank", rel: "noopener" }, "참고 링크 열기")
  );
}

/** 폼을 보내는 동안 버튼을 막고, 실패하면 적은 글을 그대로 둔 채 이유를 알린다. */
function onSubmit(form, send) {
  const message = $(".field-msg", form);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    message.textContent = "";
    message.classList.remove("err");
    whileBusy($("button[type=submit]", form), async () => {
      try {
        await send(Object.fromEntries(new FormData(form)), message);
      } catch (err) {
        denied(err);
        message.classList.add("err");
        message.textContent = err.message;
      }
    });
  });
}

for (const form of document.querySelectorAll(".report-form")) {
  const card = cardOf("data-task-id", form.dataset.taskId);
  onSubmit(form, async (values) => {
    const res = await api(`${base}/tasks/${encodeURIComponent(form.dataset.taskId)}/report`, {
      method: "POST",
      key,
      body: { ...values, agent_name: values.agent_name.trim() || agent || "AI 비서", status: "done" },
    });
    const title = res.plan?.title || res.task.title;
    if (res.needs_revision) {
      // 같은 카드에서 한 번 더 부탁한다. 안내로 초점을 옮겨 비서가 놓치지 않게 한다.
      $("h3", card).textContent = title;
      const note = $("[data-revision]", card);
      $("[data-revision-text]", card).textContent = res.revision_prompt;
      note.hidden = false;
      $("button[type=submit]", form).textContent = "다시 확인한 결과 올리기";
      say(`‘${title}’ 결과를 받았어요. 한 번 더 확인할 곳이 있으니 아래 안내를 봐 주세요.`);
      note.focus();
      note.scrollIntoView({ block: "center" });
      return;
    }
    card.remove();
    doneList.prepend(doneItem(res.task, title));
    say(`‘${title}’ 결과를 올렸어요. 요청한 사람의 핀셋 화면에 바로 보여요. ${recount()}`);
    window.scrollTo(0, 0);
  });
}

const planForm = $("#plan-form");
onSubmit(planForm, async (values, message) => {
  const { plan } = await api(`${base}/plans`, { method: "POST", key, body: { ...values, id: values.id || undefined, agent_name: values.agent_name.trim() || agent || "AI 비서" } });
  // 요청에 답을 올리면 서버가 그 요청의 부탁도 닫는다.
  cardOf("data-plan-id", values.id)?.remove();
  message.textContent = `‘${plan.title}’ 계획을 올렸어요. 핀셋 화면에서 확인할 수 있어요. ${recount()}`;
  planForm.reset();
});

checkIn();
