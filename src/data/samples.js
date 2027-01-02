// 원클릭 샘플 3종. 모든 브랜드는 가상이며 샘플 스냅샷으로만 판정한다.
export const SAMPLES = {
  "sample-seongsu-date": {
    title: "성수 데이트 코스",
    author_ai: "chatgpt",
    purpose: "date",
    region: "seongsu",
    text: `토요일 성수 데이트 코스를 짜 봤어요.

1. **카페 오르빗** — 오후에 브런치와 커피로 시작해요. 창가 자리가 예뻐서 사진 찍기 좋아요.
2. **갤러리 뷰** — 걸어서 갈 수 있는 전시 공간이에요. 요즘 성수에서 가장 인기 있는 곳이에요.
3. **모노키친 성수** — 저녁은 여기서 드세요. 분위기가 좋아서 기념일 데이트에 딱이에요.
4. **레코드바 소리** — 마무리는 LP 음악이 나오는 바에서 한잔하면 완벽해요.

예약은 미리 해 두는 걸 추천해요!`,
  },
  "sample-parents-supplement": {
    title: "부모님 선물 영양제",
    author_ai: "naver",
    purpose: "gift",
    region: "",
    text: `부모님 선물용 영양제를 추천드릴게요.

- **비타플랜 멀티**: 종합 비타민으로 가장 무난하고 선물 포장이 잘 되어 있어요.
- **오메가케어**: 혈행 건강에 좋은 오메가3로, 50대 이상 부모님께 많이 선물해요.
- "관절엔 큐": 관절 건강이 걱정되신다면 함께 드리면 좋아요.

세 가지를 묶어서 선물 세트로 구성하시는 걸 추천합니다.`,
  },
  "sample-gangnam-dinner": {
    title: "강남 회식",
    author_ai: "gemini",
    purpose: "team",
    region: "gangnam",
    text: `강남역 근처 팀 회식 동선을 정리했습니다.

1) 한우명가 소담 - 1차는 룸이 있는 한우집으로, 단체 예약이 편합니다.
2) 이자카야 하루 - 2차는 조용한 이자카야에서 이야기 나누기 좋습니다.
3) 포차 빌리지 - 3차를 원하는 분들은 가볍게 포차로 이동하세요.
4) 노래연습장 별 - 마지막은 노래방으로 마무리!

10명 기준으로 1차는 미리 예약해 두세요.`,
  },
};

export function isSampleId(id) {
  return Object.prototype.hasOwnProperty.call(SAMPLES, id);
}
