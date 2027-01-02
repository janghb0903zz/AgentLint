// 정적 페이지 생성: src/content/cases.js → public/cases/*.html, 없는 주소 안내 → public/404.html
// 사용: npm run build:cases  (홈의 머리말이나 꼬리말을 고친 뒤에도 다시 실행한다)
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CASES } from "../src/content/cases.js";

const outDir = fileURLToPath(new URL("../public/cases/", import.meta.url));
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const ld = (obj) => JSON.stringify(obj).replace(/</g, "\\u003c");

// 머리말과 꼬리말은 홈에 있는 것을 그대로 쓴다. 메뉴를 한 곳에서만 고치면 된다.
const home = (await readFile(new URL("../public/index.html", import.meta.url), "utf8")).replaceAll("\r\n", "\n");
const header = home.match(/<header class="top">[\s\S]*?<\/header>/)[0];
const footer = home.match(/<footer class="foot">[\s\S]*?<\/footer>/)[0];

const search = ({ title, description, path }) => `<meta name="description" content="${esc(description)}">
<link rel="canonical" href="__ORIGIN__${path}">`;
const share = ({ title, description, path }) => `<meta property="og:type" content="article">
<meta property="og:site_name" content="핀셋">
<meta property="og:locale" content="ko_KR">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="__ORIGIN__${path}">
<meta property="og:image" content="__ORIGIN__/og.png">
<meta name="twitter:card" content="summary_large_image">`;

/** path가 없으면 검색에 걸리지 않는 안내 화면이다. */
function layout({ title, description = "", path = "", jsonld = null, body }) {
  const page = { title, description, path };
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)} · ${path ? "핀셋 패턴 도감 · 출처: GenRank.com" : "핀셋"}</title>
${path ? search(page) : '<meta name="robots" content="noindex">'}
<meta name="color-scheme" content="light">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#e3ebfb">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#e3ebfb">
${path ? `${share(page)}\n` : ""}<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fontsource/jua@5.3.1/400.css">
<link rel="stylesheet" href="/style.css">
${jsonld ? `<script type="application/ld+json">${ld(jsonld)}</script>\n` : ""}<script type="module" src="/cases.js"></script>
</head>
<body>
<a class="skip" href="#main">본문으로 건너뛰기</a>
${header}

<main id="main" tabindex="-1"><div class="shell narrow"><div class="sheet-card prose">
${body}
</div></div></main>

${footer}
</body>
</html>
`;
}

const INDEX_TITLE = "AI 계획에서 자주 놓치는 것";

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
        publisher: { "@type": "Organization", name: "핀셋" },
        isBasedOn: "https://www.genrank.com",
        about: c.axisLabel,
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "핀셋", item: "__ORIGIN__/" },
          { "@type": "ListItem", position: 2, name: INDEX_TITLE, item: "__ORIGIN__/cases" },
          { "@type": "ListItem", position: 3, name: c.title, item: `__ORIGIN__${path}` },
        ],
      },
    ],
  };
  const body = `  <a class="back" href="/cases">${INDEX_TITLE}</a>
  <h1>${esc(c.title)}</h1>
  <p class="lead">${esc(c.summary)}</p>
  <h2>이런 답에서 보여요</h2>
  <blockquote>${esc(c.example)}</blockquote>
  <p class="small muted">지어낸 예시예요.</p>
  <h2>핀셋은 이렇게 알려 드려요</h2>
  <p>${esc(c.signal)}</p>
  <h2>왜 확인해야 하나요</h2>
  <p>${esc(c.why)}</p>
  <h2>비서에게 이렇게 물어보세요</h2>
  <blockquote id="reask">${esc(c.reask)}</blockquote>
  <p><button class="btn swap" type="button" data-copy-target="reask" data-copy-message="문장을 복사했어요. 이름을 바꿔 비서에게 보내 주세요." data-done="복사했어요"><span>문장 복사</span></button></p>
  <h2>알아 두세요</h2>
  <p>${esc(c.limit)}</p>
  <p class="next"><a class="btn primary" href="/#/ask">내 조건으로 검수받기</a></p>`;
  return layout({ title: c.title, description: `${c.summary} 출처: GenRank.com`, path, jsonld, body });
}

function indexPage() {
  const description = "AI 비서가 짠 계획에서 자주 보이는 빈틈과 다시 물어볼 말을 예시로 모았어요. 출처: GenRank.com";
  const jsonld = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: INDEX_TITLE,
    description,
    inLanguage: "ko",
    url: "__ORIGIN__/cases",
    isBasedOn: "https://www.genrank.com",
    mainEntity: {
      "@type": "ItemList",
      itemListElement: CASES.map((c, i) => ({ "@type": "ListItem", position: i + 1, url: `__ORIGIN__/cases/${c.slug}`, name: c.title })),
    },
  };
  const body = `  <h1>${INDEX_TITLE}</h1>
  <p class="lead">AI 비서가 짠 계획에서 자주 보이는 빈틈과, 그럴 때 다시 물어볼 말을 모은 패턴 도감이에요. 가게와 제품 이름은 모두 지어낸 것이에요.</p>
  <ul class="rows">
${CASES.map((c) => `    <li class="case"><p class="small muted">${esc(c.axisLabel)}</p><h2><a href="/cases/${c.slug}">${esc(c.title)}</a></h2><p class="muted">${esc(c.summary)}</p></li>`).join("\n")}
  </ul>`;
  return layout({ title: INDEX_TITLE, description, path: "/cases", jsonld, body });
}

/** 없는 주소. 어디서 왔든 갈 곳을 고를 수 있게 하고, 첫 화면으로 저절로 넘기지 않는다. */
const missingPage = () =>
  layout({
    title: "주소를 찾지 못했어요",
    body: `  <h1>주소를 찾지 못했어요</h1>
  <p class="lead">링크가 잘리지 않았는지 확인해 주세요. 받은 링크라면 보낸 사람에게 다시 받아 주세요.</p>
  <p class="actions next"><a class="btn primary" href="/#/ask">요청 화면으로</a><a class="btn" href="/#/explore">브랜드 찾기</a></p>`,
  });

await mkdir(outDir, { recursive: true });
await writeFile(new URL("../public/404.html", import.meta.url), missingPage());
await writeFile(join(outDir, "index.html"), indexPage());
for (const c of CASES) await writeFile(join(outDir, `${c.slug}.html`), casePage(c));
console.log(`cases: wrote index + ${CASES.length} pages, 404`);
