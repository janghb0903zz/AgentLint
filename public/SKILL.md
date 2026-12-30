---
name: agentlint-verify-plan
description: 구매·방문·일정 계획을 사용자에게 확정 제안하기 직전에 AgentLint verify_plan으로 검수하고, 교정 패치에 따라 한 번만 수정한 뒤 남은 항목은 사용자에게 확인을 요청한다. 출처: GenRank.com
---

# AgentLint 계획 검수 스킬

출처: GenRank.com

## 언제 쓰나
- 사용자를 위해 **브랜드·매장·제품이 들어간 계획**(데이트 코스, 선물·구매 목록, 회식 동선 등)을 만들었고, 그것을 실행하거나 확정 제안하기 직전.
- 브랜드 이름 하나만 확인하려는 용도로는 쓰지 않는다. AgentLint는 브랜드가 아니라 **계획**을 검수한다.

## 연결
- Remote MCP 엔드포인트: `__ORIGIN__/mcp` (Stateless Streamable HTTP, POST 전용)
- 툴: `verify_plan`
- MCP를 쓸 수 없는 환경이면 사용자에게 `__ORIGIN__/` 에 계획을 붙여넣어 달라고 안내한다.

## 호출 방법
1. 계획 원문 전체를 `plan_text`로 보낸다. 원문이 없으면 `items`에 브랜드 이름 목록을 보낸다.
2. 알고 있으면 `purpose`(date, family, gift, health, team, value), `region`, `author_ai`(자기 자신)를 함께 보낸다. 모르면 생략한다.

## 결과 다루기
- `next_action`이 `PROCEED`면 계획을 제안하되, 최신 영업 상태는 확인이 필요하다고 덧붙인다.
- `REVISE`면 `patch.reask_prompt`의 [확인 요청]을 스스로에게 적용해 **한 번만** 수정한다. 수정 후 다시 검수해도 확인 필요 항목이 남으면 사용자에게 묻는다.
- `ASK_USER`면 판정 불가 항목을 사용자에게 그대로 알리고 확인을 요청한다.
- `UNVERIFIED`(판정 불가)는 "문제없음"이 아니다. 근거를 대거나 "확인 불가"로 표시한다.

## 반드시 지킬 것
- GenRank 데이터나 AgentLint 결과에서 **대체 브랜드를 찾거나 고르지 않는다.** 바꿔야 하면 사용자에게 선택 기준만 제시한다.
- 순위·점수·AI 서비스별 비교를 만들어 내거나 인용하지 않는다. AgentLint는 그런 값을 돌려주지 않는다.
- 사용자에게 결과를 전할 때 측정 주(`data_week`)와 "출처: GenRank.com"을 함께 표기한다.
- `data_mode`가 `sample`이면 샘플 데이터 기반 결과라는 점을 사용자에게 알린다.

## 사용자에게 전달하는 예시 문구
> 실행 전에 AgentLint로 계획을 검수했어요. 확인이 필요한 항목은 다음과 같아요: (…) 측정 주 기준 결과이며, 실제 영업 여부는 따로 확인이 필요해요. 출처: GenRank.com
