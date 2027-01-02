// 비서의 답에서 후보를 고르는 규칙. 답의 모양은 비서마다 다르고, 답 안에는 가게가 아닌 이름도 많다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { evidenceOf } from "../src/lib/answer.js";
import { extractBrands, matchDictionary, resolveItems } from "../src/lib/extract.js";
import { wantedCategories } from "../src/lib/names.js";
import { curatedSeedBrands } from "../src/data/curation.js";

const dict = curatedSeedBrands();
const names = (request, text) => extractBrands(text, dict, { request }).brands.map((b) => b.name);
const SUSHI = "명동역 근처 회 맛집 추천해줘";

test("whatever shape the list has, the candidates are the shops the assistant recommended", () => {
  const two = ["미도리", "묵호회집"];
  const shapes = {
    "제목과 설명 줄": "### 1. 미도리\n- **주소**: 서울 중구 퇴계로22길 7\n- **예약**: 네이버 예약\n\n### 2. 묵호회집\n- **예약**: 캐치테이블",
    "제목 아래 번호는 설명": "### 미도리\n1. 가격: 사만 원\n2. 위치: 명동역\n\n### 묵호회집\n1. 가격: 만 원\n2. 위치: 시청역",
    "분야별로 묶은 목록": "### 횟집\n- **미도리**: 네이버 예약 가능\n### 초밥\n- **묵호회집**: 숙성회",
    "겹친 목록": "- 횟집\n  - 미도리\n  - 묵호회집",
    "표": "| 순위 | 가게 | 주소 | 예약 |\n|---|---|---|---|\n| 1 | 미도리 | 명동 | 네이버 예약 |\n| 2 | 묵호회집 | 시청 | 캐치테이블 |",
    "그림 문자": "1️⃣ 🍣 미도리 - 일식\n2️⃣ [묵호회집](https://a.example) 숙성회",
    "굵은 이름만": "🐟 **미도리** (일식)\n📍 주소: 서울 중구 퇴계로22길 7\n📞 예약: 네이버 예약\n\n🐟 **묵호회집** (숙성회)\n📞 예약: 캐치테이블\n\n**참고**\n카카오맵에서 다시 확인하세요.",
    "꾸밈 없는 이름": "미도리\n- 주소: 서울 중구 퇴계로22길 7\n\n묵호회집\n- 주소: 서울 중구 세종대로14길 26",
    "이름표를 붙인 이름": "[1] 상호명: 미도리\n - 전화: 확인 불가\n[2] 상호명: 묵호회집",
    "번호를 붙인 문장": "1. 미도리는 명동역 근처의 일식집입니다.\n2. 묵호회집은 숙성회로 유명해요.",
    "문장": "**미도리**와 **묵호회집**이 좋아요. **네이버 예약**을 쓰세요.",
    "확인할 점이 따로": "추천\n1. 미도리\n2. 묵호회집\n\n확인할 점\n1. 예약 가능 여부\n2. 스타벅스 옆 건물 주차",
    "뺀 곳이 먼저": "제외한 곳:\n1. 스시로 명동점 - 휴업\n\n추천:\n1. 미도리\n2. 묵호회집",
  };
  for (const [shape, text] of Object.entries(shapes)) assert.deepEqual(names("명동 회 맛집", text), two, shape);
});

test("maps, booking and review services are never candidates unless the person asked for one", () => {
  const text = "1. 네이버 지도에서 검색해 보세요.\n2. 카카오맵 후기를 확인하세요.\n3. 네이버 예약";
  assert.deepEqual(names(SUSHI, text), []);
  assert.deepEqual(names(SUSHI, "네이버 플레이스 평점이 높고 캐치테이블로 예약할 수 있어요."), []);
  assert.deepEqual(resolveItems([{ brand: "네이버 예약" }, { brand: "미도리" }], dict).brands.map((b) => b.name), ["미도리"]);
  assert.deepEqual(names("식당 예약 앱 추천해 줘", "1. 캐치테이블\n2. 네이버 예약"), ["캐치테이블", "네이버 예약"]);
});

test("an ordinary word that starts like a brand is not that brand", () => {
  assert.deepEqual(matchDictionary("당근케이크와 다짐육, 디오니소스, 정돈된 분위기", dict), []);
  assert.deepEqual(names("강남 고기집", "자리가 잘 정돈이 돼 있고 당근이 달아요."), []);
  for (const text of ["스타벅스에서", "스타벅스 강남점", "스타벅스강남점에서", "스타벅스강남", "스타벅스는"]) assert.equal(matchDictionary(text, dict)[0]?.name, "스타벅스", text);
});

test("a shop inside a market or hotel keeps its own name, and a branch belongs to its brand", () => {
  assert.deepEqual(names("종로 육회 맛집", "1. 광장시장 부촌육회\n2. 창신육회 본점 (광장시장)"), ["광장시장 부촌육회", "창신육회 본점"]);
  assert.deepEqual(names("강남 카페", "1. 투썸플레이스 강남점\n2. 오전에는 스타벅스 강남점에서 커피 한잔 하는 걸 권합니다"), ["투썸", "스타벅스"]);
  assert.deepEqual(names("부모님 영양제 선물", "1. 정관장 에브리타임\n2. 종근당 오메가쓰리"), ["정관장", "종근당건강"]);
});

test("a long name is a candidate when an address or a source comes with it, and is never dropped silently", () => {
  const hotels = ["호텔신라 서울 더 파크뷰 뷔페 레스토랑", "JW 메리어트 호텔 서울 더 마고 그릴", "Four Seasons Hotel Seoul Yu Yuan Chinese Restaurant"];
  const read = (text) => extractBrands(text, dict, { request: "부모님 생신에 갈 호텔 식당" });
  const list = (facts) => hotels.map((h, i) => `${i + 1}. ${h}${facts}`).join("\n\n");
  assert.deepEqual(read(list("\n- 주소: 서울 중구 동호로 249")).brands.map((b) => b.name), hotels, "긴 이름만 모인 답도 읽는다");
  assert.deepEqual(read(list(": 분위기 좋음\n- 출처: https://a.example/1")).brands.map((b) => b.name), hotels);
  assert.deepEqual(read(`| 이름 | 주소 |\n|---|---|\n| 미도리 | 명동 |\n| ${hotels[0]} | 서울 중구 동호로 249 |`).brands.map((b) => b.name), ["미도리", hotels[0]], "표에서는 같은 줄의 주소가 근거다");

  // 근거가 없거나 풀어 쓴 줄이면 후보로 넣지 않고 알린다.
  const mixed = read(`1. 미도리\n- 주소: 서울 중구 퇴계로22길 7\n2. ${hotels[0]}\n- 분위기\n3. 명동역 근처에 있는 아주 조용한 일식집 묵호회집\n- 주소: 서울 중구 세종대로14길 26\n4. 비가 오면 실내 좌석이 있는지 전화로 먼저 확인하세요`);
  assert.deepEqual(mixed.brands.map((b) => b.name), ["미도리"]);
  assert.deepEqual(mixed.unread, [hotels[0], "명동역 근처에 있는 아주 조용한 일식집 묵호회집"], "안내 문장은 빠뜨린 후보가 아니다");
  assert.deepEqual(read("1. 미도리\n2. 총 예산: 사만 원\n3. 네이버 예약\n- 출처: https://a.example/1").unread, []);

  // 목록에서 읽은 이름이 예약 서비스뿐이라 문장으로 다시 찾아도, 읽지 못한 줄은 후보로 잡히거나 읽지 못한 줄로 남는다.
  const onlyService = read(`1. 네이버 예약\n2. ${hotels[0]}\n- 분위기`);
  assert.ok(
    onlyService.brands.some((b) => hotels[0].includes(b.name)) || onlyService.unread.includes(hotels[0]),
    `결과에서 말없이 사라졌다: ${JSON.stringify({ brands: onlyService.brands.map((b) => b.name), unread: onlyService.unread })}`
  );
  assert.ok(!onlyService.brands.some((b) => b.name === "네이버 예약"), "예약 서비스는 여전히 후보가 아니다");
});

test("a name on file in another field is not the shop the person is looking for", () => {
  const inHair = dict.find((b) => b.category === "services-beauty-hair" && /^[가-힣]{3,}$/.test(b.name));
  const [found] = extractBrands(`1. ${inHair.name}`, dict, { request: "명동 회 맛집" }).brands;
  assert.equal(found.matched, false, "미용실 기록으로 횟집을 확인했다고 하지 않는다");
  assert.equal(extractBrands(`1. ${inHair.name}`, dict, { request: "명동 미용실" }).brands[0].matched, true);
  assert.equal(wantedCategories("주말에 명동에서 선물 사고 커피 마실 곳"), null, "여러 분야를 함께 물으면 거르지 않는다");
  assert.equal(wantedCategories(""), null);
});

test("what the assistant found is noted, and a map search is not a source", () => {
  const block = (link) => `1) 미도리\n· 주소: 서울 중구 퇴계로22길 7, 2층\n· 영업시간: 11:30~22:30\n· 가격: 회정식 40,000원\n· 출처: ${link}`;
  assert.deepEqual(evidenceOf(block("https://local.example/shop/1.")), { address: true, hours: true, price: true, source: true, search_only: false, source_url: "https://local.example/shop/1" });
  for (const link of ["https://www.google.com/maps/search/?api=1&query=미도리", "https://map.naver.com/p/search/미도리", "https://search.naver.com/search.naver?query=미도리", "https://map.kakao.com/?q=미도리"]) {
    const e = evidenceOf(block(link));
    assert.equal(e.source_url, "", link);
    assert.equal(e.search_only, true, link);
  }
  assert.ok(evidenceOf(block("https://place.map.kakao.com/123")).source_url, "가게 한 곳의 쪽은 출처로 본다");
  assert.equal(evidenceOf("1) 미도리\n· 주소: 확인 불가\n· 가격: 확인 불가").address, false);
  // 앞에서 이름만 적고 뒤에서 풀어 쓴 답, 마지막 후보 뒤에 붙은 안내
  const two = extractBrands("1. 미도리\n2. 묵호회집\n\n### 미도리\n주소: 서울 중구 퇴계로22길 7\n출처: https://a.example/1\n\n### 묵호회집\n주소: 확인 불가\n\n※ 자료: https://b.example/all", dict, { request: SUSHI }).brands;
  assert.deepEqual(two.map((b) => [b.name, b.evidence.address, b.evidence.source_url]), [["미도리", true, "https://a.example/1"], ["묵호회집", false, ""]]);
});
