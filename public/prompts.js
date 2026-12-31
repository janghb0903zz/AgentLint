// 비공개 주소와, 사용자가 AI 비서 채팅창에 붙여 넣는 문장. DOM을 쓰지 않는다(브라우저와 node 테스트에서 함께 쓴다).
import { AGENTS, REGIONS } from "./plain.js";

export const CHECK_EVERY = "5분마다";
export const MAX_CANDIDATES = 5; // 서버의 LIMITS.MAX_CANDIDATES와 같아야 한다 (test/request-flow.test.js가 확인)
const HONEST = "확인할 수 없는 내용은 추측하지 말고 '확인 불가'라고 적어 줘.";
const SOURCES = "출처는 지도나 검색 결과가 아니라, 그 내용을 확인한 페이지의 링크로 적어 줘.";
const known = (agentKey) => (AGENTS[agentKey] ? agentKey : "other"); // 보고 화면 주소에는 짧은 키를 넣는다. 한글 이름은 주소에서 %EB…로 길어진다

/** 기록 하나에 딸린 주소들. key가 들어간 주소는 본인과 본인의 비서만 써야 한다. */
export function linksFor({ origin, code, key = "" }) {
  const base = `${origin}/w/${code}`;
  const apiBase = `${origin}/api/w/${code}`;
  const k = encodeURIComponent(key);
  return {
    owner: key ? `${base}#k=${k}` : base,
    /** 비서가 여는 보고 화면. agent를 붙이면 비서가 열었다는 사실이 기록돼 내 화면이 바뀐다. */
    report: ({ agent = "", task = "", plan = "" } = {}) => {
      const extra = Object.entries({ agent, task, plan }).filter(([, v]) => v);
      return `${base}/report?key=${k}${extra.map(([n, v]) => `&${n}=${encodeURIComponent(v)}`).join("")}`;
    },
    ping: (agent) => `${apiBase}/ping?agent=${encodeURIComponent(agent)}&key=${k}`,
    brief: `${base}/brief.md?key=${k}`,
    inbox: `${apiBase}/inbox?claim=true&key=${k}`,
    tasks: `${apiBase}/tasks`,
    mcp: key ? `${origin}/mcp?w=${code}&key=${k}` : `${origin}/mcp`,
  };
}

/** 홈 화면 아이콘이 쓰던 기록을 열게 한 앱 정보. 본문이 주소 안에 들어가므로 모든 주소를 온전히 적는다. */
export function manifestFor(manifest, { origin, owner }) {
  return { ...manifest, start_url: owner, scope: `${origin}/`, icons: manifest.icons.map((i) => ({ ...i, src: new URL(i.src, origin).href })) };
}

/** 5분마다 새 요청을 확인해 달라는 연결 문장 */
export function monitorPrompt(links, agentKey = "other") {
  return [
    `지금 바로 한 번, 그다음부터 ${CHECK_EVERY} 내 핀셋 요청함을 확인하는 반복 작업을 실행해 줘.`,
    "",
    `1) 내 보고 화면 열기: ${links.report({ agent: known(agentKey) })}`,
    "2) '남은 부탁'이 없으면 조용히 끝내고 다음 차례에 다시 확인해 줘.",
    `3) '남은 부탁'이 있으면 조건에 맞는 후보를 ${MAX_CANDIDATES}곳까지 조사해서, 짧은 제목과 정확한 지점명·주소·가격·영업시간·출처 링크를 번호 목록으로 정리해 같은 화면의 입력칸에 올려 줘. ${SOURCES}`,
    "4) 올린 뒤 '한 번 더 확인해 주세요' 안내가 나오면 그 내용을 확인해서, 전체 후보를 같은 입력칸에 다시 올려 줘.",
    "",
    HONEST,
  ].join("\n");
}

/** 연결 문장을 보냈는데도 화면이 그대로일 때 쓰는 확인용 문장 */
export function pingPrompt(links, agentKey = "other") {
  return ["핀셋 연결을 확인하려고 해. 아래 주소를 지금 한 번만 열어 줘.", links.ping(AGENTS[known(agentKey)])].join("\n");
}

/** 요청 한 건을 비서에게 바로 보내는 문장. 화면을 열 수 없는 비서는 채팅으로 답하게 한다. */
export function requestPrompt({ plan, links, agentKey = "other", task = null }) {
  const cond = [REGIONS[plan.region] && `지역: ${REGIONS[plan.region]}`].filter(Boolean);
  return [
    "아래 조건에 맞는 곳을 찾아 줘.",
    "",
    plan.request_prompt || plan.title,
    ...cond,
    "",
    `- 실제로 있는 후보를 ${MAX_CANDIDATES}곳까지, 하나마다 번호를 붙이고 그 줄에는 이름을 적어 줘.`,
    "- 정확한 이름(지점명), 주소, 가격, 영업시간, 예약이나 재고, 출처 링크를 함께 적어 줘.",
    `- ${SOURCES}`,
    `- ${HONEST}`,
    ...(links
      ? [
          "",
          "웹 화면을 열 수 있으면 아래 비공개 화면에 결과를 올려 줘. 열 수 없으면 여기에 답해 줘.",
          links.report({ agent: known(agentKey), task: task?.id, plan: task ? "" : plan.id }),
        ]
      : []),
  ].join("\n");
}

/** 후보 한 곳만 다시 묻는 문장 */
export function recheckPrompt({ name, hint = "", region = "", domain = "place" }) {
  const near = REGIONS[region] ? `${REGIONS[region]} ` : "";
  const ask = {
    product: `"${name}" 제품의 지금 가격, 성분이나 구성, 품절 여부, 최근 구매 후기를 공식 판매처 링크와 함께 확인해 줘.`,
    service: `"${name}"의 요금, 이용 조건, 최근 이용 후기를 공식 안내 링크와 함께 확인해 줘.`,
    place: `"${name}"의 ${near}정확한 지점명과 주소, 영업시간, 가격, 예약이 필요한지를 출처 링크와 함께 확인해 줘.`,
  };
  return [ask[domain] || ask.place, hint, HONEST].filter(Boolean).join("\n");
}

/** 이름을 읽지 못한 항목이 있을 때, 읽을 수 있는 모양으로 다시 적어 달라고 부탁하는 문장 */
export function renamePrompt({ unread, plan, links, agentKey = "other" }) {
  return [
    "아까 준 답에서 이름을 알아보기 어려운 항목이 있어.",
    ...unread.map((u) => `- ${u}`),
    "",
    "후보를 모두 번호 목록으로 다시 적어 줘. 번호가 붙은 줄에는 가게나 제품의 이름만 적고, 주소·가격·영업시간·출처 링크는 그 아래 줄에 적어 줘.",
    HONEST,
    "",
    "웹 화면을 열 수 있으면 아래 비공개 화면에 결과를 올려 줘. 열 수 없으면 여기에 답해 줘.",
    links.report({ agent: known(agentKey), plan: plan.id }),
  ].join("\n");
}

/** 비서에게 보완을 부탁하는 문장 */
export function revisionPrompt({ task, links, agentKey = "other" }) {
  return [
    "아까 올려 준 결과에서 한 번 더 확인할 부분이 있어.",
    "",
    task.revision_note || "출처가 없는 후보를 다시 확인해 줘.",
    "",
    "확인한 뒤 아래 비공개 화면에 다시 올려 줘.",
    links.report({ agent: known(agentKey), task: task.id }),
  ].join("\n");
}
