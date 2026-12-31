// GenRank 시드 데이터 정제·보정 레이어.
// - 명백한 크롤링 오분류 노이즈(119, 5번가, 11번가 등), 원두 산지명(브라질, 과테말라 안티구아 등), 순수 지역명을 제외한다.
// - 동일 브랜드 중복/세부 SKU(매머드익스프레스, 메가엠지씨커피, 네스프레소 볼루토 등)는 대표 브랜드의 별칭으로 흡수한다.
// - 카테고리별 도메인(place / product / service)과 양사(곳 / 개)를 분류해 영양제·상품에 식당 문구가 나오지 않게 한다.
import { SEED_SNAPSHOT } from "../data/seed-snapshot.js";

export const NOISE_BRAND_IDS = new Set([
  "7ba47322-21e0-4c12-ac8c-3d4da7b4d756", // 119 (병원 및 클리닉 오분류)
  "99b221f6-42a0-4aa3-b2d4-a1790c4128ff", // 11번가 (가전 양판점 오분류)
  "1732ce2a-7831-47ec-95bf-56b6991af448", // 5번가 (쇼핑 거리 오분류)
  "f86b2a6d-258e-47a9-bec7-4da17eca2eda", // 명동 (순수 지역명 — 동네 선택으로 처리)
  // 커피 분야 비브랜드 원두 산지·국가명 노이즈
  "7f4b58ab-d1b0-45bf-ba2b-b446546ce442", // 브라질
  "c68e3b6c-bcb5-4497-b075-42d83e93ce94", // 브라질 산토스
  "88e48270-d02d-47d5-a40e-8b42e1e5e998", // 과테말라 안티구아
  "8a18efc8-9386-4fef-a399-6f1a405c54ed", // 에티오피아
  "4aebf2a7-5f31-4a9d-926c-59d3284bf226", // 인도네시아 만델링
  "8b78409c-2fa6-4741-b568-8e335b99948b", // 콜롬비아
  "8f01d443-d2de-448b-b12b-18eca90c1140", // 콜롬비아 수프리모
  // 동일 브랜드 중복·단일 SKU (대표 브랜드의 별칭으로 병합)
  "1ebd5987-5fae-4ba2-8413-856b88a123ea", // 매머드익스프레스 → 매머드커피
  "282abef2-e78e-4ce2-a253-c51f7b69e5f1", // 메가엠지씨커피 → 메가커피
  "9581197c-2097-4193-8c61-9d396c43d699", // 정관장 (KGC인삼공사 브랜드) → 정관장
  "6636af1b-6b17-4381-8a90-6824e01978b3", // 네스프레소 볼루토 → 네스프레소
  "6402a637-5e09-49b3-9946-50c85d1e19c6", // 네스프레소 아르페지오 → 네스프레소
  "1beaad39-65b6-4951-b1da-ab0c79373dde", // Starbucks Espresso Roast coffee capsule → 스타벅스
  "aea990cc-925e-4487-9432-e417d3f30929", // 스타벅스 더블샷 돌체 → 스타벅스
  "4068f796-e42e-40c2-9688-e3ab1029a4ac", // 스타벅스 카페라떼 컵커피 → 스타벅스
  "01af4036-3539-44e9-beb7-7a7c11163619", // 스타벅스 하우스 블렌드 → 스타벅스
  "8398c20b-c016-4b90-9f7c-850092b7157d", // Paul Bassett Signature Blend coffee
]);

const COFFEE_ORIGIN_RE =
  /^(브라질|과테말라|에티오피아|콜롬비아|케냐|코스타리카|인도네시아|파나마|예멘|탄자니아|페루|온두라스|엘살바도르|르완다)(\s+(산토스|안티구아|예가체프|시다모|수프리모|만델링|게이샤|AA|원두))?$/i;

const PURE_REGION_NAMES = new Set([
  "명동", "강남", "성수", "홍대", "여의도", "종로", "잠실", "판교", "서면", "해운대",
  "이태원", "한남", "압구정", "청담", "을지로", "신촌", "용산", "가로수길", "인사동", "삼청동",
  "서울", "부산", "대구", "인천", "대전", "광주", "제주",
]);

// 대표 브랜드 표시명 정리 (괄호·영문 표기 깔끔하게 통일)
const DISPLAY_NAME_OVERRIDES = Object.freeze({
  "1fc82dc0-98c7-4e07-bccb-6da035b3fc40": "정관장",
  "485d9aaa-266c-4347-9aad-e96075548ba7": "네스프레소",
});

// 원천 카테고리 오분류 보정 (엔티티 ID → 표시 카테고리)
export const CATEGORY_OVERRIDES = Object.freeze({
  "482b4141-201f-4304-850e-e4f6bdf3ae72": { key: "services-retail-variety", label: "생활용품·잡화", domain: "place" }, // 다이소
});

// 엔티티별 목적 표시 보정 (상식과 어긋나는 단일 목적 태그 숨김)
export const INTENT_DISPLAY_OVERRIDES = Object.freeze({
  "0dcec988-af33-4d25-aca3-f1f2023c14c5": [], // 스타벅스: '가성비' 단독 표기 방지
});

// 주요 브랜드 자연어 별칭 보강 (중복 제거된 브랜드명을 대표 브랜드로 흡수)
const EXTRA_ALIASES_BY_ID = {
  "0dcec988-af33-4d25-aca3-f1f2023c14c5": ["스벅", "스타벅스커피", "Starbucks", "스타벅스 하우스 블렌드"],
  "1fc82dc0-98c7-4e07-bccb-6da035b3fc40": ["정관장", "KGC인삼공사", "KGC인삼공사 정관장", "KGC 정관장", "정관장 (KGC인삼공사 브랜드)"],
  "482b4141-201f-4304-850e-e4f6bdf3ae72": ["아성다이소", "Daiso"],
  "b8d6c555-c062-4ef2-b05c-f8cbe6868558": ["매머드익스프레스", "매머드"],
  "b557293f-367b-434c-88a3-cf06f963bd3d": ["메가엠지씨커피", "메가MGC커피", "메가 MGC 커피"],
  "485d9aaa-266c-4347-9aad-e96075548ba7": ["Nespresso", "네스프레소 볼루토", "네스프레소 아르페지오"],
};

// GenRank 28개 측정 분야에 아직 없지만 한국인이 자주 쓰는 대표 브랜드 (자연어 문장에서 누락되지 않게 '직접 확인' 후보로 포착)
export const UNLISTED_KNOWN_BRANDS = Object.freeze([
  { name: "올리브영", aliases: ["올영", "OLIVE YOUNG"], domain: "place", categoryLabel: "헬스·뷰티 매장" },
  { name: "무신사", aliases: ["무신사 스탠다드", "MUSINSA"], domain: "product", categoryLabel: "패션·쇼핑" },
  { name: "쿠팡", aliases: ["로켓배송", "Coupang"], domain: "service", categoryLabel: "온라인 쇼핑" },
  { name: "이마트", aliases: ["트레이더스", "이마트 트레이더스"], domain: "place", categoryLabel: "대형마트" },
  { name: "코스트코", aliases: ["Costco"], domain: "place", categoryLabel: "창고형 마트" },
  { name: "교보문고", aliases: ["교보"], domain: "place", categoryLabel: "서점" },
  { name: "현대백화점", aliases: ["더현대", "더현대 서울"], domain: "place", categoryLabel: "백화점" },
  { name: "신세계백화점", aliases: ["신세계"], domain: "place", categoryLabel: "백화점" },
  { name: "롯데백화점", aliases: ["롯데몰"], domain: "place", categoryLabel: "백화점" },
  { name: "CGV", aliases: ["씨지브이"], domain: "place", categoryLabel: "영화관" },
  { name: "메가박스", aliases: ["MEGABOX"], domain: "place", categoryLabel: "영화관" },
  { name: "롯데시네마", aliases: [], domain: "place", categoryLabel: "영화관" },
  { name: "컬리", aliases: ["마켓컬리"], domain: "service", categoryLabel: "장보기·식품" },
  { name: "노브랜드", aliases: ["No Brand"], domain: "product", categoryLabel: "식품·생활용품" },
  { name: "이니스프리", aliases: ["innisfree"], domain: "product", categoryLabel: "화장품" },
  { name: "설화수", aliases: ["Sulwhasoo"], domain: "product", categoryLabel: "화장품" },
  { name: "종근당건강", aliases: ["종근당"], domain: "product", categoryLabel: "영양제·건강식품" },
  { name: "고려은단", aliases: [], domain: "product", categoryLabel: "영양제·건강식품" },
]);

export function domainOfCategory(categoryKey = "", categoryLabel = "", purpose = "") {
  const k = String(categoryKey || "").toLowerCase();
  const lbl = String(categoryLabel || "");
  if (
    k.startsWith("products-") ||
    k === "supplement" ||
    /영양제|비타민|의약품|화장품|신발|가구|커피$|선물|건강식품|제품/.test(lbl)
  ) {
    return "product";
  }
  if (/청소|인테리어|리모델링|어학원|학원|쇼핑몰|배송|온라인/.test(lbl) || k.includes("education") || k.includes("cleaning") || k.includes("remodeling")) {
    return "service";
  }
  if (!k && !lbl && (purpose === "gift" || purpose === "health")) {
    return "product";
  }
  return "place";
}

export function unitOfDomain(domain = "place") {
  return domain === "product" ? "개" : "곳";
}

export function isNoiseBrand(b) {
  if (!b) return true;
  if (NOISE_BRAND_IDS.has(b.id)) return true;
  const name = String(b.name || "").trim();
  if (name.length < 2) return true;
  if (/^\d{1,3}$/.test(name)) return true;
  if (b.category === "places-shopping" && PURE_REGION_NAMES.has(name)) return true;
  if (b.category === "products-food-coffee" && COFFEE_ORIGIN_RE.test(name)) return true;
  return false;
}

export function displayCategoryOf(b) {
  const ov = CATEGORY_OVERRIDES[b.id];
  if (ov) return ov;
  const cat = SEED_SNAPSHOT.categories[b.category];
  const label = cat?.label || b.category || "";
  return { key: b.category || "", label, domain: domainOfCategory(b.category, label) };
}

function deriveAliases(b) {
  const displayName = DISPLAY_NAME_OVERRIDES[b.id] || b.name;
  const set = new Set([displayName, b.name, ...(b.aliases ?? []), ...(EXTRA_ALIASES_BY_ID[b.id] ?? [])]);
  const stripped = String(b.name || "").replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim();
  if (stripped.length >= 2 && stripped !== b.name && !PURE_REGION_NAMES.has(stripped)) {
    set.add(stripped);
  }
  return [...set].filter((a) => typeof a === "string" && a.trim().length >= 2);
}

let _curatedCache = null;

/** 정제·중복 병합·별칭 보강된 시드 브랜드 전체 목록 */
export function curatedSeedBrands() {
  if (_curatedCache) return _curatedCache;
  const out = [];
  for (const b of SEED_SNAPSHOT.brands) {
    if (isNoiseBrand(b)) continue;
    const catInfo = displayCategoryOf(b);
    const displayName = DISPLAY_NAME_OVERRIDES[b.id] || b.name;
    out.push({
      ...b,
      name: displayName,
      category: catInfo.key,
      categoryLabel: catInfo.label,
      domain: catInfo.domain,
      aliases: deriveAliases(b),
    });
  }
  out.sort((a, b) => a.name.localeCompare(b.name, "ko"));
  _curatedCache = out;
  return out;
}

let _byIdCache = null;
export function curatedBrandById(id) {
  if (!_byIdCache) _byIdCache = new Map(curatedSeedBrands().map((b) => [b.id, b]));
  return _byIdCache.get(id) ?? null;
}

export function findUnlistedKnown(query) {
  const q = String(query || "").trim().toLowerCase();
  if (q.length < 2) return [];
  return UNLISTED_KNOWN_BRANDS.filter(
    (b) => b.name.toLowerCase().includes(q) || b.aliases.some((a) => a.toLowerCase().includes(q))
  );
}
