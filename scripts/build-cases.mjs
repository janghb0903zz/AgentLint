// /cases 정적 페이지 생성: src/content/cases.js → public/cases/*.html
// 사용: npm run build:cases
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { CASES } from "../src/content/cases.js";

const outDir = fileURLToPath(new URL("../public/cases/", import.meta.url));
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const ld = (obj) => JSON.stringify(obj).replace(/</g, "\\u003c");

function layout({ title, description, path, jsonld, body }) {
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-visual">
<title>${esc(title)} · AgentLint 패턴 도감 · 출처: GenRank.com</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="__ORIGIN__${path}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="AgentLint">
<meta property="og:title" content="${esc(title)} — AgentLint 패턴 도감">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="__ORIGIN__${path}">
<meta property="og:image" content="__ORIGIN__/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/style.css">
<script type="application/ld+json">${ld(jsonld)}</script>
<script type="module" src="/cases.js"></script>
</head>
<body>
<header class="topbar"><div class="wrap">
  <a class="brand" href="/">AgentLint</a>
  <nav class="nav" aria-label="주 메뉴"><a href="/">연동</a><a href="/#try">체험</a><a href="/cases" aria-current="page">패턴 도감</a><a href="/connect">개발자</a></nav>
</div></header>
<main><div class="wrap">
${body}
</div></main>
<footer class="foot"><div class="wrap">
  <p><strong>출처: GenRank.com</strong> · 측정 주 <span data-week>확인 중</span></p>
  <p>패턴 도감은 실제 브랜드를 다루지 않는 익명 예시입니다. AgentLint는 GenRank 원천 순위·점수를 표시하지 않으며 대체 브랜드를 제안하지 않습니다.</p>
</div></footer>
</body>
</html>
`;
}

function casePage(c) {
  const path = `/cases/${c.slug}`;
  const jsonld = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Article",
        headline: c.title,
        description: c.summary,
        inLanguage: "ko",
        url: `__ORIGIN__${path}`,
        image: "__ORIGIN__/og.png",
        publisher: { "@type": "Organization", name: "AgentLint" },
        isBasedOn: "https://www.genrank.com",
        about: c.axisLabel,
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "AgentLint", item: "__ORIGIN__/" },
          { "@type": "ListItem", position: 2, name: "패턴 도감", item: "__ORIGIN__/cases" },
          { "@type": "ListItem", position: 3, name: c.title, item: `__ORIGIN__${path}` },
        ],
      },
    ],
  };
  const body = `  <p class="crumbs"><a href="/cases">패턴 도감</a> / ${esc(c.axisLabel)}</p>
  <p class="eyebrow">${esc(c.axis)}</p>
  <h1>${esc(c.title)}</h1>
  <p class="lead">${esc(c.summary)}</p>
  <h2>에이전트 초안 예시 <span class="tag">익명 예시</span></h2>
  <blockquote>${esc(c.example)}</blockquote>
  <h2>AgentLint가 보는 신호</h2>
  <p>${esc(c.signal)}</p>
  <h2>왜 문제인가</h2>
  <p>${esc(c.why)}</p>
  <h2>재질문 문구</h2>
  <blockquote>${esc(c.reask)}\n\n(AgentLint 검수 · 출처: GenRank.com)</blockquote>
  <h2>한계</h2>
  <p class="muted">${esc(c.limit)}</p>
  <hr>
  <p><a href="/#setup">에이전트가 실행 전에 스스로 검수하게 연결하기 →</a> · <a href="/#try">붙여넣어 검수하기</a></p>
  <p class="small"><a href="/cases">← 패턴 도감 목록</a></p>`;
  return layout({ title: c.title, description: `${c.summary} 출처: GenRank.com`, path, jsonld, body });
}

function indexPage() {
  const jsonld = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "AgentLint 패턴 도감",
    inLanguage: "ko",
    url: "__ORIGIN__/cases",
    isBasedOn: "https://www.genrank.com",
    mainEntity: {
      "@type": "ItemList",
      itemListElement: CASES.map((c, i) => ({ "@type": "ListItem", position: i + 1, url: `__ORIGIN__/cases/${c.slug}`, name: c.title })),
    },
  };
  const body = `  <p class="eyebrow">pattern catalog</p>
  <h1>AI 에이전트 계획의 빈틈 패턴 도감</h1>
  <p class="lead">AI 에이전트가 짠 계획에서 자주 보이는 근거의 빈틈을 익명 예시로 정리했습니다. 실제 브랜드는 다루지 않습니다.</p>
  <ul class="case-list">
${CASES.map((c) => `    <li><span class="reason">${esc(c.axisLabel)}</span><br><a href="/cases/${c.slug}">${esc(c.title)}</a><p>${esc(c.summary)}</p></li>`).join("\n")}
  </ul>`;
  return layout({
    title: "AI 에이전트 계획의 빈틈 패턴 도감",
    description: "AI 에이전트가 짠 구매·방문·일정 계획에서 자주 보이는 근거의 빈틈을 익명 예시로 정리한 패턴 도감. 출처: GenRank.com",
    path: "/cases",
    jsonld,
    body,
  });
}

await mkdir(outDir, { recursive: true });
await writeFile(new URL("index.html", `file://${outDir}`), indexPage());
for (const c of CASES) await writeFile(new URL(`${c.slug}.html`, `file://${outDir}`), casePage(c));
console.log(`cases: wrote index + ${CASES.length} pages`);
