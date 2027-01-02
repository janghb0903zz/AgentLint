// 공유받은 확인 결과(/lint/:id). 요청한 글과 비서의 답은 서버가 저장할 때부터 빠져 있다.
import { $, api, el, loadHealth, whileBusy } from "./app.js";
import { PURPOSES, REGIONS, findingText, weekLabel } from "./plain.js";
import { renderResult } from "./result.js";

const box = $("#share-result");
const side = $("#share-side");
const id = location.pathname.split("/").filter(Boolean)[1] ?? "";

function showResult(data) {
  const { input = {}, decision } = data;
  document.title = `${findingText(decision)} · 핀셋`;
  // 샘플 스냅샷(data_mode=sample)은 지어낸 가게다. 눈에 띄게 알리고 지도·GenRank 링크를 달지 않는다.
  const example = data.data_mode === "sample";
  box.replaceChildren(
    ...[
      example && el("div", { class: "note sample-note" }, el("p", { class: "sample-badge" }, "예시 데이터"), el("p", {}, "가게와 제품 이름은 지어낸 것이라 실제로는 없어요. 그래서 지도나 GenRank 링크도 달지 않았어요.")),
      // 실제 브랜드 예시(real_sample)는 가상이 아니라는 것을 알린다
      data.real_sample && el("div", { class: "note sample-note" }, el("p", { class: "sample-badge real" }, "실제 브랜드"), el("p", {}, "실제로 있는 브랜드 이름을 GenRank의 실제 추천 기록과 맞춰 본 예시예요. AI 답 문장은 예시로 만든 것이에요.")),
      ...renderResult(data, decision, { example }),
    ].filter(Boolean)
  );
  const facts = [
    ["목적", PURPOSES[input.purpose]],
    ["지역", REGIONS[input.region]],
    ["추천 기록 기준", weekLabel(data.data_week)],
  ].filter(([, v]) => v);
  side.replaceChildren(
    el("h2", { class: "sr-only" }, "요청 정보"),
    el("dl", { class: "facts-list" }, facts.map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v)))),
    el("div", { class: "actions" }, el("a", { class: "btn primary", href: "/#/ask" }, "나도 검수받기"))
  );
}

function showError(err) {
  const gone = err.status === 404;
  box.replaceChildren(
    el("div", { class: "finding" }, el("h2", {}, gone ? "결과를 찾지 못했어요" : "결과를 불러오지 못했어요"), el("p", { class: "muted" }, gone ? "링크가 잘렸거나 보낸 사람이 지운 결과예요. 링크를 다시 받아 주세요." : err.message)),
    el(
      "div",
      { class: "actions" },
      !gone && el("button", { type: "button", class: "btn", onclick: (e) => whileBusy(e.currentTarget, load) }, "다시 불러오기"),
      el("a", { class: "btn", href: "/#/ask" }, "핀셋 열기")
    )
  );
}

const load = () => api(`/api/lint/${id}`).then(showResult, showError);

loadHealth();
load();
