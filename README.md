# 핀셋 (AgentLint)

> 출처: GenRank.com

핀셋은 AI 비서가 추천한 곳과 제품을 GenRank 추천 기록과 맞춰 보고, **고를 만한 곳과 더 확인할 곳을 이유와 함께 나눠 주는** 웹 앱입니다.
화면에서는 '핀셋', 저장소·MCP 서버 이름은 'AgentLint'를 씁니다.

- **쓰는 사람:** 피클·뮤즈·챗GPT 같은 AI 비서에게 장소나 제품을 추천받는 일반 소비자
- **하는 일:** 비서가 찾아온 후보를 네 가지 항목으로 확인하고, 부족한 곳은 비서에게 다시 물어볼 문장을 만들어 줍니다. 추천 기록이 없는 동네 가게는 비서가 주소와 출처를 함께 찾아 왔는지 봅니다.
- **하지 않는 일:** 후보에 없던 브랜드를 대신 추천하지 않고, GenRank의 순위나 점수를 보여 주지 않습니다.

GenRank 개발·영상 공모전 2027 개발 트랙 출품작입니다. 운영 주소는 https://app.agentlint.workers.dev 입니다.

## 사용 흐름

1. **비서 연결하기:** 연결 문장을 비서에게 한 번 보내면, 비서가 새 요청을 스스로 가져가고 결과도 올립니다. 홈 화면에 추가한 앱은 비서를 연결하기 전에만 이 화면부터 열고, 한 번 연결했으면 바로 요청 화면을 엽니다. 연결할 수 없는 비서라면 '연결 없이 쓰기'를 고르고 요청할 때마다 문장을 복사해 보냅니다.
2. **요청하기:** 홈에서 조건을 적으면 요청이 저장되고 비서에게 보낼 문장이 만들어집니다. 가입은 없습니다. 기록은 비서를 연결하거나 처음 요청할 때 만들어지고, 이 기록을 바꿀 수 있는 열쇠는 그 브라우저에 저장됩니다.
3. **비서가 답하기:** 비서는 비공개 보고 화면, HTTP API, MCP 가운데 하나로 결과를 올립니다. 웹 화면을 열 수 없는 비서라면 받은 답을 복사해 붙여 넣습니다.
4. **결과 보기:** 핀셋이 후보를 다섯 곳까지 확인해 나눕니다. 더 확인할 곳이 있으면 비서에게 한 번 더 부탁하고, 새 답이 오면 결과를 바꿉니다.

## 실행 방법

Node 20 이상이 필요합니다. 시험(`npm test`)은 Node에 든 SQLite로 D1을 흉내 내므로 Node 22.13 이상에서 실행합니다. 앱에는 외부 의존성이 없고, 배포 도구인 `wrangler`만 개발 의존성으로 씁니다.

```bash
npm run dev           # http://localhost:8787 — Worker 코드를 Node에서 실행한다. 기록은 메모리에만 있어 끄면 사라진다
npm run dev:cf        # wrangler dev — 로컬 D1까지 실제 환경과 같게 실행한다
npm test              # node --test
npm run build         # /cases·404 정적 페이지와 공유 이미지·아이콘을 다시 만든다(산출물은 저장소에 포함)
```

- `npm run dev:cf`를 처음 쓸 때는 `npx wrangler d1 migrations apply agentlint-db --local`로 로컬 D1을 준비합니다.
- `npm run build:images`는 설치된 크롬으로 그림을 그립니다. 크롬이 없으면 건너뜁니다.
- 홈의 머리말이나 꼬리말을 고쳤으면 `lint.html`·`connect.html`에도 똑같이 옮기고 `npm run build:cases`를 실행합니다. 어긋나면 `test/pages.test.js`가 알려 줍니다.

키를 넣어 보려면 `.dev.vars.example`을 `.dev.vars`로 복사해 `GENRANK_API_KEY`를 채웁니다. `.dev.vars`는 커밋하지 않습니다(.gitignore 등록).
운영에는 `npx wrangler secret put GENRANK_API_KEY`로 등록합니다. 저장소에는 키 값이 없습니다.

저장소에 올려도 자동으로 배포되지 않습니다. 배포는 `npm run cf:deploy`로 따로 합니다.

### 데이터 모드

| `data_mode` | 언제 | 내용 |
|---|---|---|
| `live` | 키가 있을 때 | GenRank API의 최신 기록으로 네 항목을 판정합니다. 받은 기록은 하루 동안 저장해 다시 씁니다. |
| `seed` | 키가 없을 때 | 저장소에 든 시드 스냅샷으로 동작합니다. 추세와 목적 근거만 있고 AI별 분포와 지역 매장은 `UNVERIFIED`가 됩니다. |
| `sample` | 예시 세 가지 | 지어낸 브랜드로 만든 예시입니다. 화면에 예시라고 적습니다. |

### GenRank 연동 범위

- 이름은 저장소에 든 브랜드 목록(`src/data/seed-snapshot.js`)에서 찾고, 찾은 브랜드의 최신 기록을 `GET /entities/{id}/overview`로 받습니다. 목록에 없는 이름을 GenRank에서 새로 검색하지는 않습니다.
- GenRank에 닿지 못하거나 조회 한도를 다 썼으면 목록에 든 기록(최근 흐름)으로 판정하고, 나머지 항목은 '확인 못 함'으로 둡니다. '추천 기록 없음'이라고 하지 않습니다.
- 측정 주는 받은 기록에 적힌 주를 씁니다.
- GenRank에는 동네 가게 하나하나의 기록이 드뭅니다. 가게가 실제로 있는지, 문을 여는지는 확인하지 못합니다.

## 화면

| 경로 | 내용 |
|---|---|
| `/` | 요청·결과(`#/ask`, `#/plan/:id`), 예시(`#/example/:id`), 브랜드 찾기(`#/explore`), 비서 연결(`#/connect-agent`), 연결 확인(`#/test-agent`: 연결 단계 없이 지금 연결 상태 점검 목록만) |
| `/w/:code` | 내 기록 열기. 전용 링크(`#k=열쇠`)로 열면 요청하고 지울 수 있고, 열쇠가 없으면 보기 전용입니다. |
| `/w/:code/report?key=` | AI 비서가 결과를 올리는 비공개 보고 화면 |
| `/w/:code/brief.md?key=` | AI 비서용 작업 지시서 |
| `/lint/:id` | 공유받은 확인 결과. 요청한 글과 비서의 답은 저장할 때부터 빠져 있습니다. 요청을 지우면 이 링크도 닫힙니다. |
| `/connect` | 개발자 페이지: 도구별 MCP 설정, 웹훅, HTTP 주소, JSON-RPC 인스펙터, 확인 전후 비교 |
| `/cases` | AI 계획에서 자주 놓치는 것(패턴 도감 다섯 편, 실명 브랜드 없음) |
| `/sitemap.xml`, `/robots.txt` | 요청 origin 기준으로 동적 생성 |
| 없는 주소 | 안내 화면(`public/404.html`)을 404로 보냅니다. 첫 화면으로 저절로 넘기지 않습니다. `/api/*`는 JSON으로 답합니다. |

### 화면을 고칠 때 지키는 것

- 색·크기·움직임은 `public/style.css` 맨 위의 토큰만 씁니다. 밝은 화면 하나만 있고, 기기를 어둡게 써도 색이 바뀌지 않습니다.
- 제목은 주아, 본문은 Pretendard입니다. 내 요청은 오른쪽 파란 말풍선, 답은 흰 카드로 보여 주고, 노란 카드는 가장 먼저 볼 곳 하나에만 씁니다.
- 색이나 로고를 바꾸면 `npm run build:images`로 앱 아이콘과 공유 이미지를 다시 만듭니다.
- 말투는 해요체이고, 기술 용어는 `/connect`에서만 씁니다. 화면 문구에는 숫자를 적지 않고 '다섯 곳'처럼 씁니다. 원천 순위나 점수로 읽힐 수 있기 때문입니다.
- 누르는 영역은 44px 이상, 입력칸 글자는 16px 이상입니다. 마우스를 올렸을 때의 모양은 마우스가 있는 기기에만 적용합니다.
- 홈 화면에 추가한 앱은 비서를 연결하기 전이면 '비서 연결'부터 엽니다(`public/boot.js`). '연결 없이 쓰기'를 고르거나 비서가 한 번이라도 들어왔으면 요청 화면부터 엽니다. 브라우저에서는 연결하기 전에만 요청 화면 위에 연결 안내를 보여 줍니다.
- 아이폰의 홈 화면 앱은 사파리와 저장 공간이 다릅니다. 그래서 아이폰에서는 홈 화면 아이콘이 쓰던 기록의 전용 링크를 열게 합니다(`public/install.js`의 `carryRecord`). 열쇠를 바꾼 뒤에는 아이콘을 다시 추가해야 새 링크가 들어갑니다.
- 휴대폰 브라우저로 처음 열면 홈 화면에 추가하는 방법을 아이폰·안드로이드에 맞춰 한 번 띄웁니다(`public/install.js`). 어떤 휴대폰인지 알면 그 방법만 보이고, PC에서는 둘 중에 고릅니다. 홈 화면에 추가한 앱에서는 띄우지 않고, 카카오톡 같은 앱 안에서는 브라우저로 여는 방법을 먼저 알려 줍니다. '비서 연결' 화면 아래에서 다시 볼 수 있습니다.
- 주기 새로고침은 바뀐 부분만 다시 그립니다(`renderInto`). 읽던 위치, 펼친 항목, 키보드 초점, 쓰던 글이 그대로 남습니다.
- 서버가 "그런 기록이 없다"고 답한 때가 아니면 저장해 둔 기록을 바꾸지 않습니다(`public/session.js`).
- CSP가 엄격해서 인라인 스타일과 인라인 스크립트를 쓰지 않습니다.

## API

열쇠가 필요한 요청은 `Authorization: Bearer <key>`나 `x-agent-key` 헤더로 보냅니다. 주소에 `?key=`로 붙일 수도 있지만 로그에 남을 수 있습니다.

| 메서드 | 경로 | 열쇠 | 설명 |
|---|---|---|---|
| `POST` | `/api/workspaces` | | 기록 만들기. `agent_key`는 이 응답에서만 볼 수 있습니다. |
| `GET` | `/api/w/:code` | | 기록 전체 읽기. 웹훅 주소는 가려서 보냅니다. |
| `PATCH` | `/api/w/:code` | 필요 | 비서 종류, 자동 재확인 여부 바꾸기 |
| `POST` | `/api/w/:code/rotate-key` | 필요 | 열쇠 바꾸기. 이전 열쇠는 바로 못 쓰게 됩니다. |
| `POST` | `/api/w/:code/requests` | 필요 | `{ prompt, purpose?, region? }` → 요청과 비서가 할 일 만들기 |
| `GET` | `/api/w/:code/ping?agent=` | 필요 | 연결 확인 |
| `GET` | `/api/w/:code/inbox?claim=true` | 필요 | 확인하러 왔다는 신호를 남기고 다음 할 일 맡기 |
| `POST` | `/api/w/:code/tasks/:id/claim` | 필요 | 할 일 하나를 골라 맡기 |
| `POST` | `/api/w/:code/tasks/:id/report` | 필요 | 결과 올리기. `needs_revision`이 참이면 `revision_prompt`대로 한 번 더 확인합니다. |
| `POST` | `/api/w/:code/plans` | 필요 | 계획 올리기. `id`를 넣으면 그 요청의 답이 됩니다. |
| `DELETE` | `/api/w/:code/plans/:id` | 필요 | 요청과 공유 결과 지우기 |
| `GET` `POST` `DELETE` | `/api/w/:code/webhooks` | 필요 | 웹훅 다섯 개까지. 일반 서버(HMAC-SHA256 서명), 디스코드, 슬랙 |
| `GET` | `/api/brands`, `/api/brands/categories`, `/api/brands/:id` | | 브랜드 찾기 |
| `POST` | `/api/lint` | | `{ text, author_ai?, purpose?, region? }` 또는 `{ sample }` → 확인 결과 |
| `GET` | `/api/lint/:id` | | 공유용 결과 요약 |
| `POST` | `/mcp` | | Remote MCP(Stateless Streamable HTTP, JSON 응답). `?w=&key=`를 붙이면 내 기록과 이어집니다. |
| `GET` | `/api/health` | | 데이터 모드, 측정 주, capability flag, 예산 상태(열거형) |

`/api/connect-status?sid=`와 `/mcp?sid=`는 예전 연동 화면이 쓰던 연결 확인 주소입니다. 지금 화면에서는 쓰지 않습니다.

가드는 다음과 같습니다.
- 요청은 최대 1,200자, 비서의 답은 최대 4,000자, 요청 본문은 최대 32KB입니다. 넘치면 자르지 않고 413과 이유를 돌려줍니다.
- 확인하는 후보는 최대 5개입니다. 넘친 후보의 이름은 `skipped`로 알립니다.
- IP rate limit이 있습니다. `/api/lint`와 `/mcp`는 분당 30회, 기록 읽기는 120회, 쓰기는 60회입니다.
- 웹훅은 HTTPS만 받고 내부망 주소는 막습니다.
- GenRank 일 예산 가드가 있어 한도에 닿으면 저장해 둔 기록만 씁니다. GenRank의 무료 열쇠는 분당 10회, 하루 100회, 한 달 1,000회까지입니다([API 문서](https://www.genrank.com/api/v2/docs.md)).

## 답에서 후보를 고르는 규칙

비서의 답에는 가게가 아닌 이름도 많이 나옵니다("네이버 예약 가능", "카카오맵 기준"). 아래 규칙으로 비서가 권한 곳만 고릅니다(`src/lib/answer.js`, `names.js`, `extract.js`).

- **목록이면 줄 머리의 이름만 봅니다.** 번호 목록, 표, 굵은 이름, 제목, 글머리표 순서로 찾습니다. 설명 줄에 나온 이름은 후보가 아닙니다. '제외한 곳', '확인할 점' 아래의 목록도 뺍니다.
- **긴 이름은 근거가 있을 때만 받습니다.** 다섯 낱말이나 30자를 넘는 줄은 설명일 때가 많습니다. 번호 목록이나 표에 있고 주소나 출처가 함께 있으면 60자까지 이름으로 봅니다("호텔신라 서울 더 파크뷰 뷔페 레스토랑").
- **이름을 읽지 못한 항목은 알립니다.** 결과의 `unread`에 담아 내 화면에 보여 주고, 비서에게 다시 물어볼 문장을 줍니다. 공유 결과에는 넣지 않습니다.
- **비서가 적은 순서대로 다섯 곳까지** 확인합니다. GenRank 목록에 있는 이름이라고 앞세우지 않습니다.
- **지도·예약·검색·후기 서비스는 후보가 아닙니다.** 요청이 앱이나 사이트를 찾는 것일 때만 후보로 봅니다.
- **요청과 다른 분야의 기록은 쓰지 않습니다.** 횟집을 찾는 요청에서 미용실 기록으로 확인했다고 하지 않습니다.
- **이름이 정말 같은 곳인지 봅니다.** '당근케이크'는 당근이 아니고, '광장시장 부촌육회'는 광장시장이 아닙니다. '스타벅스 강남점'은 스타벅스입니다.
- **목적과 지역은 사용자의 요청에서만 짐작합니다.** 비서의 답에 나온 말은 조건으로 삼지 않습니다.

규칙을 바꾸면 `src/lib/lint.js`의 `RULES` 이름도 바꿉니다. 예전 규칙으로 만든 결과는 기록을 열 때 저장된 답으로 다시 계산합니다.

## 네 가지 확인 항목

상태는 **PASS / WARN / UNVERIFIED** 세 가지뿐입니다. FAIL과 A~F 등급은 없습니다.

| 축 | PASS | WARN | UNVERIFIED |
|---|---|---|---|
| `OBSERVATION_SCOPE` | 여러 AI가 추천 | 일부 AI만 추천(답을 준 AI가 그 안에 있으면 문장에 반영) | AI별 분포 필드 없음 |
| `INTENT_EVIDENCE` | 고른 목적을 묻는 질문에서 추천됨 | 다른 목적의 질문에서만 추천됨 | 목적 질문군 없음 / 목적 미지정 / 필드 없음 |
| `WEEKLY_TREND` | 지난주와 비슷하거나 늘었음 | 지난주보다 줄었음 | 지난주 데이터 없음 |
| `LOCAL_MATCH` | 고른 지역에 매장 있음 | 전국 브랜드만 확인 | 미수록·지역 밖. 지역을 고르지 않으면 축을 생략 |

- 기록에 없는 이름은 `UNVERIFIED`입니다. **확인하지 못했다는 것은 문제가 없다는 뜻이 아닙니다.**
- 기록에 없어도 비서가 주소와 출처 링크(제품은 가격과 출처 링크)를 함께 적었으면 고른 곳에 넣습니다. 결과에는 `basis: "answer"`로 남고, 화면에는 '추천 기록 없음'과 핀셋이 확인한 내용이 아니라는 설명을 함께 보여 줍니다. 순서는 기록으로 확인한 곳(`basis: "record"`)보다 뒤입니다. 지도나 검색 결과 링크는 출처로 보지 않습니다. 둘 중 하나라도 없으면 '확인이 더 필요한 곳'으로 나눕니다.
- 경고(`WARN`)가 있는 후보는 고른 곳에서 뺍니다. 다만 동네 매장 기록이 없다는 경고(`NATIONAL_ONLY`)만 있으면 빼지 않고, '매장은 확인 필요'라고 표시만 합니다. GenRank에 동네 매장 기록이 드물기 때문입니다.
- 고른 곳과 순서는 `src/lib/ranking.js` 한 곳에서만 계산합니다. 화면, 공유 페이지, MCP가 같은 결과를 씁니다.
- 내부 임계값(예: "여러 AI"의 기준)은 출력하지 않습니다.

### 까닭 플래그와 신호 강도 (`src/lib/judge.js`)

같은 `UNVERIFIED`·`WARN`이라도 에이전트가 다르게 움직여야 해서 열거형 플래그를 함께 보냅니다. 숫자는 싣지 않습니다.

| 필드 | 값 | 뜻 |
|---|---|---|
| `brands[].flag` | `NOT_LISTED` | GenRank DB 미등록. 신규·동네 가게로 추정하며 나쁘다는 뜻이 아닙니다. |
| | `RISK_SIGNAL` | 데이터상 추천 하락(`DECLINE`)·소수 AI 편향(`BIAS`)·다른 목적(`CONTEXT_MISMATCH`)이 감지됨 |
| | `DATA_GAP` | 등록됐지만 일부 기록 공백(필드 없음·전주 없음·동네 매장 기록 없음 등) |
| | `CLEAR` | 확인한 항목에 문제 없음 |
| `brands[].signals` | 위 세부 플래그 목록 | `checks[].flag`를 브랜드별로 모은 것 |
| `brands[].signal_strength` | `level`(STRONG·MODERATE·WEAK·NONE), `ai_agreement`(MANY_AIS·FEW_AIS·UNKNOWN), `observation_window`(WEEK_OVER_WEEK·SINGLE_WEEK·NONE) | 판정에 쓴 근거의 양. 추천 품질 점수가 아닙니다. |
| `freshness` | `{ cadence: "WEEKLY_BATCH", realtime: false, data_week, notice }` | 주간 배치 데이터라 실시간이 아님을 알립니다. |

### 크롤러

- `robots.txt`는 `/api/`, `/mcp`, `/lint/`, `/w/`를 막고 나머지(홈·`/connect`·`/cases`)를 엽니다. `/lint/*`, `/w/*` 응답에는 `X-Robots-Tag: noindex`도 붙입니다.
- AI 학습용 크롤러는 기본으로 막지 않습니다. 구글의 AI 학습(`Google-Extended`)만 빼려면 Worker 변수 `GOOGLE_EXTENDED_OPT_OUT=1`을 넣습니다. 검색(`Googlebot`)에는 영향이 없습니다.

## 구조

```
agentlint/
├─ wrangler.jsonc          단일 Worker + 정적 자산(run_worker_first) + D1
├─ src/
│  ├─ worker.js            라우팅: /api/*, /mcp, /w/*, /lint/:id, sitemap/robots, 자산 + __ORIGIN__ 치환, CSP
│  ├─ adapters/genrank.js  GenRank 응답 → Signal(열거형만), capability flag
│  ├─ data/                시드 스냅샷, 예시 스냅샷과 예시 세 가지, 분야 분류
│  ├─ content/cases.js     패턴 도감 원고
│  └─ lib/
│     ├─ workspace.js      기록·요청·할 일·웹훅 저장(D1, 없으면 메모리), 비서 요청함, 재확인
│     ├─ lint.js           확인 과정 전체 → 숫자 가드 통과 후 응답
│     ├─ answer.js         비서의 답 읽기: 후보가 적힌 줄, 함께 적은 주소·가격·출처
│     ├─ names.js          가게 이름인지 가리는 말과 규칙(서비스 이름, 설명 이름표, 분야)
│     ├─ extract.js        후보를 고르고 GenRank 목록의 이름과 잇기
│     ├─ judge.js          네 항목 판정
│     ├─ ranking.js        고른 곳 / 확인이 더 필요한 곳 나누기
│     ├─ patch.js          다시 물어볼 문장(대체 브랜드 없음)
│     ├─ brands.js         브랜드 찾기
│     ├─ brief.js          비서용 지시서·보고 화면·연결 확인 화면
│     ├─ mcp.js            MCP 도구 여섯 가지
│     ├─ webhook.js        웹훅 발송과 주소 검증
│     ├─ numbers.js        원천 숫자 노출 금지 가드(런타임 + 테스트)
│     ├─ guard.js          IP rate limit, 일 예산 가드, 입력 검증
│     └─ store.js          공유용 결과 요약 저장
├─ public/
│  ├─ index.html           홈. boot.js(첫 그림 전 실행) → home.js, explore.js, install.js
│  ├─ app.js               공용 도우미: 서버 요청, 알림, 확인 창, 복사, 다시 그리기
│  ├─ session.js           내 기록 상태(DOM 없음, node로 테스트)
│  ├─ tour-back.js         둘러보기의 예시에서 예시 결과로 갔다 돌아오는 길(DOM 없음, node로 테스트)
│  ├─ plain.js             화면에 쓰는 우리말(DOM 없음)
│  ├─ prompts.js           비서에게 보내는 문장과 비공개 주소(DOM 없음)
│  ├─ result.js            확인 결과 그리기(내 결과·예시·공유 화면이 함께 쓴다)
│  ├─ config.js            MCP 설정 만들기·기존 JSON 병합(브라우저 안에서만 처리)
│  └─ lint.* connect.* agent-report.js cases/ SKILL.md style.css
├─ migrations/             D1 스키마
├─ scripts/                개발 서버, 패턴 도감·이미지 생성
└─ test/                   node --test
```

## 규정 준수 선언

- **원천 숫자 0개.** GenRank의 순위·점수·변동값·개수를 화면·JSON·MCP·공유 이미지·공유 메타 어디에도 내보내지 않습니다.
  - MCP `outputSchema`에서 숫자 타입 필드는 `issue_count.warn`과 `issue_count.unverified`뿐입니다. AgentLint가 센 이슈 건수이며 원천 데이터가 아닙니다.
  - 결과에 붙는 순서(첫째, 둘째)는 네 항목을 통과한 정도로 핀셋이 정한 것입니다.
  - 확인 결과는 런타임 숫자 가드를 통과해야 나가고, 테스트가 정적 화면·공유 메타·SKILL.md·패턴 도감 문구까지 검사합니다.
- **출처 표기.** 모든 화면 하단, 각 진단 문구, JSON·MCP 응답의 `source` 필드, 다시 물어볼 문장, SKILL.md, 패턴 도감, 공유 설명에 "출처: GenRank.com"을 넣었습니다.
- **대체 브랜드 제안 금지.** 다시 물어볼 문장은 확인할 조건만 담습니다. 답에 없던 브랜드가 들어가지 않는지 테스트로 검증합니다.
- **AI 개별 비교 금지.** "여러 AI / 일부 AI"로만 표현합니다. AI 이름·개수·표는 출력하지 않습니다.
- **추출 사전은 서버 내부 전용**입니다. 클라이언트로 보내지 않으며, 테스트로 확인합니다.
- **키 비노출.** 키는 Worker secret이나 `.dev.vars`로만 주입합니다. 브라우저에서 GenRank를 직접 호출하지 않습니다.
- **예시 표기.** 예시는 지어낸 브랜드로 만들었으며, 화면과 공유 페이지에 예시라고 적습니다.

## MCP 연결 방법

내 기록과 이어진 주소와 도구별 설정은 `/connect`에서 복사합니다. 아래는 기록 없이 `verify_plan`만 쓰는 공용 주소입니다.

- 엔드포인트는 `https://<배포 주소>/mcp`, 로컬에서는 `http://localhost:8787/mcp`입니다.
- 전송 방식은 Streamable HTTP, 무상태, JSON 응답입니다. POST만 받고 GET은 405를 반환합니다. 알림 메시지는 202를 반환하고, 배치 요청은 거부합니다.

```bash
claude mcp add --transport http agentlint https://<배포 주소>/mcp
```

stdio만 받는 클라이언트는 브리지를 씁니다.

```json
{ "mcpServers": { "agentlint": { "command": "npx", "args": ["-y", "mcp-remote", "https://<배포 주소>/mcp"] } } }
```

클라이언트별 설정 키 이름은 각 클라이언트 문서를 확인하세요. 여기 적은 클라이언트 중 직접 연결을 검증한 것은 없습니다.

```bash
curl -s -X POST http://localhost:8787/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"verify_plan","arguments":{"items":[{"brand":"한우명가 소담"}],"purpose":"team","region":"gangnam"}}}'
```

| 도구 | 하는 일 |
|---|---|
| `verify_plan` | 계획 글(`plan_text`)이나 후보 목록(`items[]`)을 확인합니다. |
| `claim_next_task` | 확인하러 왔다는 신호를 남기고 다음 요청을 맡습니다. |
| `get_workspace`, `list_tasks` | 내 기록과 기다리는 요청을 읽습니다. |
| `submit_plan` | 후보 목록과 제목을 올리고 바로 확인을 받습니다. |
| `complete_task` | 맡은 요청의 결과를 올립니다. |

에이전트 지침은 `/SKILL.md`에 있습니다.

## 제외 범위

동적 OG 렌더링, LLM 기반 추출, 로그인·계정, SSE, OAuth, 전 카테고리 선수집.

---

출처: GenRank.com
