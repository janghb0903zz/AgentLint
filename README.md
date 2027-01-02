# AgentLint — AI 에이전트 계획 린터

> 출처: GenRank.com

AgentLint는 개인 AI 에이전트가 짜 준 **구매·방문·일정 계획**을 실행하기 직전에 검수하는 의사결정 린터입니다.
계획 속 브랜드마다 근거의 빈틈을 4가지 축으로 표시하고, 에이전트에게 다시 물어볼 **재질문 프롬프트**(교정 패치)를 발급합니다.
검수 대상은 브랜드가 아니라 **계획**입니다. 순위표나 브랜드 리포트를 만들지 않습니다.

- **메인 — 에이전트 연동 (Remote MCP):** 에이전트가 `verify_plan` 툴을 호출해 JSON 판정을 받고 한 번 고친 뒤, 남은 항목은 사용자에게 확인을 요청합니다. 홈 첫 화면이 이 연동 시트입니다.
- **보조 — 붙여넣기 체험 (웹):** 연동 전에 에이전트 답변을 붙여넣음 → `/lint/:id` 결과(원문 밑줄, 4축 진단, 재질문 복사, SKILL.md, 공유 URL)

GenRank 개발·영상 공모전 2027 개발 트랙 출품작(P0)입니다.

## 현재 상태 (P0)

- **키가 없으면 GenRank 실데이터 시드 스냅샷으로 동작**합니다(`data_mode: "seed"`). 주요 카테고리 28개의 엔티티 사전과 파생 신호(주간 추세 열거형, 목적 질문군)만 담고 원천 순위·점수 숫자는 포함하지 않습니다.
- 키가 들어오면 live 모드로 바뀝니다. 관측 범위·목적 근거·지역 매칭은 실시간 overview로 판정하고, 확인되지 않은 축은 `UNVERIFIED`로 둡니다(허위 연동 금지). 원클릭 샘플 3종은 가상 브랜드 샘플로 표기합니다(`data_mode: "sample"`).
- 배포하지 않았습니다.

## 실행 방법

Node 20 이상이 필요하고, 외부 의존성은 없습니다.

```bash
npm run dev     # http://localhost:8787 — 실제 Worker 코드를 Node에서 실행(정적 자산 shim 포함)
npm test        # node --test 단위 테스트
npm run build   # /cases 정적 페이지 + og.png 재생성(산출물은 저장소에 포함)
```

키를 넣어 보려면 `.dev.vars.example`을 `.dev.vars`로 복사해 `GENRANK_API_KEY`를 채웁니다. `.dev.vars`는 커밋하지 않습니다(.gitignore 등록).
배포할 때는 `wrangler secret put GENRANK_API_KEY`를 씁니다. 저장소에는 키 값이 없습니다.

## 화면

| 경로 | 내용 |
|---|---|
| `/` | **연동 시트**(첫 화면): 01 도구 선택(Claude Desktop / Cursor / 기타 MCP) → 02 설정 복사·적용(OS별 설정 파일 경로+복사, 완성 JSON ↔ 끼워넣기 블록, 기존 JSON 안전 병합기, Cursor 원클릭 딥링크+수동 설정, 기타 MCP는 URL·`claude mcp add` 명령 복사, 확인 코드 sid / 공용 URL 토글) → 03 테스트 문장 복사, 상태 표시줄(대기 → 연결 확인 → 첫 검수 성공), verify_plan 호출 영수증, 실패 안내 아코디언. 그 아래 검수 미리보기 한 건(PASS/WARN/PATCH), 붙여넣기 체험(샘플 칩 3종, 작성 AI·목적·지역은 접힌 선택 입력) |
| `/lint/:id` | 성적표: 원문 브랜드 구간 밑줄(초록 실선 = 통과, 호박 물결 = 확인 필요, 회색 점선 = 판정 불가), 4축 진단, GenRank 링크, 재질문 프롬프트 복사, SKILL.md, 공유 URL, 연동 시트로 가는 안내 |
| `/connect` | 개발자용 레퍼런스: 엔드포인트, JSON-RPC 인스펙터(실제 `/mcp` 호출), Before/After Diff, verify_plan 요약. 설정 복사는 홈 연동 시트로 안내합니다. 채팅 UI는 없습니다. |

디자인은 프리플라이트 체크리스트 × 린터입니다. Warm Paper 바탕, 1px 실선, 모노 라벨, 판정 3색(PASS 초록 · WARN 호박 · UNVERIFIED 회색)만 쓰고 그라데이션·이모지·카드 격자·채팅 UI는 쓰지 않습니다. 모바일은 1열입니다. 단계 번호(01·02·03)는 CSS 카운터로 그려 정적 화면 문구에 숫자를 넣지 않습니다.
| `/cases` | 익명 패턴 도감 5편(실명 브랜드 없음), JSON-LD(Article·BreadcrumbList·CollectionPage) |
| `/sitemap.xml`, `/robots.txt` | 요청 origin 기준으로 동적 생성 |

공유 링크에는 **원문이 담기지 않습니다.** 원문 조각은 검수한 브라우저의 sessionStorage에만 남고, 서버에는 결과 요약만 저장합니다. 샘플은 공개 문안이라 원문을 함께 보여 줍니다.

## API

| 메서드 | 경로 | 설명 |
|---|---|---|
| `POST` | `/api/lint` | `{ text, author_ai?, purpose?, region? }` 또는 `{ sample }` → 결과(원문 조각 `segments` 포함) |
| `GET` | `/api/lint/:id` | 공유용 결과 요약(원문 없음). 샘플 id는 항상 열립니다. |
| `POST` | `/mcp` | Remote MCP(Stateless Streamable HTTP, JSON 응답). 선택 `?sid=`는 연결 확인용이며 응답 내용은 바꾸지 않습니다. |
| `GET` | `/api/connect-status?sid=` | 그 sid로 들어온 연결 신호(`state`: waiting · connected · verified, `client`, `tools_listed`)와 verify_plan 호출 영수증(`receipts[]`: next_action, 이슈 건수, 브랜드별 상태, report_url). 원문은 없습니다. |
| `GET` | `/api/health` | 데이터 모드, 측정 주, capability flag, 예산 상태(열거형) |

연결 확인(sid)은 다음처럼 동작합니다.
- 홈 연동 시트가 브라우저에서 임시 sid(영문 소문자)를 만들고 설정의 MCP 주소에 `?sid=`로 붙입니다. 공용 URL 토글을 켜면 sid 없이 연결하고 기록도 하지 않습니다.
- `/mcp`가 유효한 sid를 받으면 initialize·tools/list·ping·알림은 연결 신호로, tools/call verify_plan은 결과 요약 영수증으로 기록합니다. 형식이 틀린 sid는 무시하고 MCP는 그대로 동작합니다.
- 저장소는 isolate 메모리와, 런타임에 있을 때 Cache API(`caches.default`, 같은 데이터센터 안에서만 공유)를 함께 씁니다. 둘 다 짧게(30분) 보관하는 임시 저장소라 요청이 다른 인스턴스·위치로 가면 신호가 보이지 않을 수 있습니다. 화면에도 그대로 안내하고, 에이전트 답변의 report_url이나 붙여넣기로 확인하는 폴백을 둡니다. 확실한 전달이 필요해지면 KV나 Durable Objects로 바꿀 수 있게 `src/lib/connect.js`에 모아 두었습니다.
- 상태 폴링은 검수·MCP와 다른 rate limit 창(분당 90회)을 써서 에이전트 호출 한도를 깎지 않습니다. 화면은 탭이 보일 때만 폴링하고, 30분이 지나면 멈춥니다.
- 기존 설정 JSON 병합은 브라우저 안(`public/config.js`)에서만 하며 서버로 보내지 않습니다.

가드는 다음과 같습니다.
- 입력은 최대 4,000자, 요청 본문은 최대 32KB입니다.
- 30자 미만이거나 문장 구조가 없는 입력(브랜드 이름만 넣은 경우)은 계획 원문을 넣어 달라는 안내로 돌려보냅니다.
- 판정 후보는 최대 5개입니다.
- IP rate limit은 분당 30회입니다.
- GenRank 일 예산 가드(배치/온디맨드/예비 분리, 하드캡 도달 시 캐시 전용)는 골격만 있습니다.

## 4축 판정

상태는 **PASS(통과) / WARN(확인 필요) / UNVERIFIED(판정 불가)** 세 가지뿐입니다. FAIL과 A~F 등급은 없습니다. 결과 머리에는 이슈 건수(`확인 필요 N건 · 판정 불가 N건`)와 `next_action`(PROCEED / REVISE / ASK_USER)을 보여 줍니다.

| 축 | 화면 이름 | PASS | WARN | UNVERIFIED |
|---|---|---|---|---|
| `OBSERVATION_SCOPE` | 관측 범위 | 여러 AI에서 관측 | 소수 AI에 편중(작성 AI가 편중 집단에 포함되면 사유 문구에 반영) | AI별 분포 필드 없음 |
| `INTENT_EVIDENCE` | 목적 근거 | 목적 질문군에서 관측 | 다른 목적 질문에서만 관측 | 목적 질문군 없음 / 목적 미지정 / 필드 없음 |
| `WEEKLY_TREND` | 주간 추세 | 보합·상승 | 하락 감지(숫자 없음, 한계 문구 병기) | 전주 데이터 없음 |
| `LOCAL_MATCH` | 지역 데이터 매칭 | 선택 지역 매장 매칭 | 전국 브랜드만 확인 | 미수록·지역 밖. 지역 미선택이면 축 생략 |

- 근거 문구 순서는 [관측 사실] + [측정 주] + [한계] + 출처입니다. 순위·점수 숫자, 타 브랜드명, AI 개별 나열, "위험/피하세요" 같은 단정은 넣지 않습니다.
- 사전에 없는 구조 후보(볼드·따옴표·번호 목록)는 모든 축이 `UNVERIFIED`입니다. **판정 불가는 "문제없음"이 아닙니다.**
- 내부 임계값(예: "여러 AI"의 기준)은 키 발급 후 실데이터 분포를 보고 한 번만 확정합니다. 확정한 값은 출력하지 않습니다.

## 아키텍처

```
agentlint/
├─ wrangler.jsonc          단일 Worker + 정적 자산(run_worker_first), D1 바인딩 자리(주석)
├─ src/
│  ├─ worker.js            라우팅: /api/*, /mcp, /lint/:id, sitemap/robots, 자산 + __ORIGIN__ 치환, CSP
│  ├─ adapters/genrank.js  GenRank 어댑터: 원천 응답 → Signal(열거형만), capability flag, 샘플/실연동 분리
│  ├─ data/                샘플 스냅샷(가상 브랜드, 서버 전용) · 원클릭 샘플 3종
│  ├─ content/cases.js     패턴 도감 원고
│  └─ lib/
│     ├─ extract.js        룰 + 별칭 사전 최장일치, 구조 패턴 후보, 원문 조각(segments)
│     ├─ judge.js          4축 판정 · 근거 문구 템플릿
│     ├─ patch.js          재질문 프롬프트 · 에이전트 지시(대체 브랜드 없음)
│     ├─ lint.js           오케스트레이터 → 숫자 가드 통과 후 응답
│     ├─ numbers.js        원천 숫자 노출 금지 가드(런타임 + 테스트)
│     ├─ mcp.js            JSON-RPC: initialize, ping, tools/list, tools/call(verify_plan)
│     ├─ connect.js        연동 시트 연결 확인(sid): 연결 신호·verify_plan 영수증 임시 기록(메모리 + Cache API)
│     ├─ guard.js          IP rate limit, 일 예산 가드, 입력 검증
│     └─ store.js          결과 요약 저장(인메모리 LRU, env.DB 있으면 D1)
├─ public/                 화면(HTML/CSS/ES 모듈), config.js(설정 생성기·JSON 병합기), SKILL.md, og.png, cases/
├─ migrations/0001_init.sql D1 스키마(연결 지점)
├─ scripts/                dev 서버, cases 생성, og.png 생성
└─ test/                   node --test
```

데이터 흐름은 다음 순서입니다.
1. 원문에서 브랜드를 추출합니다(서버 내부 사전).
2. 어댑터가 Signal을 만듭니다. 원천 숫자는 여기서 열거형으로 바뀌고 끊깁니다.
3. 4축을 판정합니다.
4. 교정 패치를 만듭니다.
5. `assertNoSourceNumbers` 가드를 통과한 응답만 내보냅니다.

키 발급 후 할 일은 `adapters/genrank.js`의 live 어댑터에서 별칭 검색과 원천 필드를 Signal로 매핑하는 것입니다. 이때 capability flag를 실제 필드 존재 여부로 설정합니다.

## 규정 준수 선언

- **원천 숫자 0개.** GenRank의 순위·점수·변동값·개수를 화면·JSON·MCP·OG·공유 메타 어디에도 내보내지 않습니다.
  - MCP `outputSchema`에서 숫자 타입 필드는 `issue_count.warn`과 `issue_count.unverified`뿐입니다. 이것은 AgentLint가 센 이슈 건수이며 원천 데이터가 아닙니다.
  - 모든 응답은 런타임 숫자 가드를 통과해야 나가고, 테스트가 정적 화면·OG 메타·SKILL.md·패턴 도감 문구까지 검사합니다.
- **출처 표기.** 모든 화면 하단, 각 진단 문구, JSON·MCP 응답의 `source` 필드, 재질문 프롬프트, SKILL.md, 패턴 도감, OG 설명에 "출처: GenRank.com"을 넣었습니다. 측정 주도 함께 표기합니다.
- **대체 브랜드 제안 금지.** 교정 패치는 재질문 조건과 검증 절차만 지시합니다. 원문에 없는 브랜드가 프롬프트에 나오지 않는지 테스트로 검증합니다.
- **AI 개별 비교 금지.** 관측 범위는 "여러 AI / 소수 AI 편중"으로만 표현합니다. AI 이름·개수·매트릭스는 출력하지 않습니다.
- **등급·FAIL 없음.** 상태는 PASS / WARN / UNVERIFIED만 씁니다.
- **추출 사전은 서버 내부 전용**입니다. 클라이언트로 보내지 않으며, 테스트로 확인합니다.
- **키 비노출.** 키는 Worker secret이나 `.dev.vars`로만 주입합니다. 브라우저에서 GenRank를 직접 호출하지 않습니다.
- **샘플 정직 표기.** 샘플 스냅샷은 가상 브랜드로 만들었으며, 실데이터처럼 보이지 않게 표기합니다.

## MCP 연결 방법

엔드포인트: `https://<배포 주소>/mcp`. 로컬에서는 `http://localhost:8787/mcp`입니다.
- 전송 방식은 Streamable HTTP, 무상태, JSON 응답입니다. POST만 받습니다.
- GET은 405를 반환합니다. 알림 메시지는 202를 반환하고, 배치 요청은 거부합니다.

원격 URL을 받는 클라이언트(예: Claude Code)는 다음처럼 등록합니다.

```bash
claude mcp add --transport http agentlint https://<배포 주소>/mcp
```

```json
{ "mcpServers": { "agentlint": { "type": "http", "url": "https://<배포 주소>/mcp" } } }
```

stdio만 받는 클라이언트는 브리지를 씁니다.

```json
{ "mcpServers": { "agentlint": { "command": "npx", "args": ["-y", "mcp-remote", "https://<배포 주소>/mcp"] } } }
```

홈 연동 시트는 Claude Desktop에 위 stdio 브리지 형식(`claude_desktop_config.json`)을, Cursor에 `{ "url": … }` 형식(`~/.cursor/mcp.json`)과 `cursor://anysphere.cursor-deeplink/mcp/install` 원클릭 링크를 줍니다.
클라이언트별 설정 키 이름은 각 클라이언트 문서를 확인하세요. 여기 적은 클라이언트 중 직접 연결을 검증한 것은 없습니다.

curl로 확인하는 방법은 다음과 같습니다.

```bash
curl -s -X POST http://localhost:8787/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"verify_plan","arguments":{"items":[{"brand":"한우명가 소담"}],"purpose":"team","region":"gangnam"}}}'
```

`verify_plan`의 입력과 출력은 다음과 같습니다.
- 입력: `plan_text` 또는 `items[]`(최대 5개)가 필요합니다. `purpose`(date·family·gift·health·team·value), `author_ai`, `region`은 선택입니다.
- 출력: `next_action`, `issue_count`, `checks[]`(axis·status·reason_code·message), `patch`(reask_prompt·agent_instruction·skill_md_url), `data_mode`, `data_week`, `report_url`, `genrank_link`, `source`.

에이전트 지침은 `/SKILL.md`에 있습니다. 확인 필요 항목은 한 번만 수정하고, 이후에는 사용자에게 확인을 요청하라고 안내합니다.

## 제외 범위 (P1 이후)

동적 OG 렌더링, 초안별 SKILL.md 생성, LLM 기반 추출, 로그인·계정, 다크모드, SSE, OAuth, 전 카테고리 선수집.

---

출처: GenRank.com
