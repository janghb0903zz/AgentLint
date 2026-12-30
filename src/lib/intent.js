// 목적 질문군 매핑: GenRank 질문 텍스트의 목적 키워드로 판정한다.
// 질문 intent 필드는 best/transactional뿐이라 목적 축은 텍스트 키워드가 근거다.
export const PURPOSE_QUESTION_KEYWORDS = {
  date: ["데이트", "연인", "커플", "기념일", "소개팅", "분위기 좋은"],
  family: ["가족", "아이", "부모님", "어르신", "중장년"],
  gift: ["선물", "효도"],
  health: ["건강", "영양", "관절", "면역", "피로", "유산균", "오메가", "비타민", "홍삼"],
  team: ["회식", "단체", "모임", "접대"],
  value: ["가성비", "저렴", "저가", "가격", "할인"],
};

/** 질문 텍스트 목록에서 관측된 목적 목록. */
export function purposesFromQuestionTexts(texts) {
  const joined = (texts ?? []).join("\n");
  return Object.entries(PURPOSE_QUESTION_KEYWORDS)
    .filter(([, words]) => words.some((w) => joined.includes(w)))
    .map(([purpose]) => purpose);
}
