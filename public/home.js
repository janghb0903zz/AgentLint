import { $, loadHealth } from "/app.js";

loadHealth();

const form = $("#lint-form");
const text = $("#text");
const errorBox = $("#form-error");
const submit = $("#submit");
const MAX = Number(text.getAttribute("maxlength"));

function updateCount() {
  const n = text.value.length;
  $("#count").textContent = n ? `${n.toLocaleString("ko-KR")} / ${MAX.toLocaleString("ko-KR")}자 · ` : "";
}
text.addEventListener("input", updateCount);

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errorBox.textContent = "";
  if (!text.value.trim()) {
    errorBox.textContent = "에이전트가 짜 준 계획(답변) 원문을 붙여넣어 주세요.";
    text.focus();
    return;
  }
  submit.disabled = true;
  submit.textContent = "검수 중…";
  try {
    const res = await fetch("/api/lint", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        text: text.value,
        author_ai: $("#author_ai").value,
        purpose: $("#purpose").value,
        region: $("#region").value,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || "검수에 실패했습니다.");
    // 원문 조각(segments)은 이 브라우저 세션에만 보관한다.
    sessionStorage.setItem(`agentlint:${data.id}`, JSON.stringify(data));
    location.href = `/lint/${data.id}`;
  } catch (err) {
    errorBox.textContent = err.message;
    submit.disabled = false;
    submit.textContent = "검수하기";
  }
});
