// GenRank 시드 데이터 정제·보정 레이어.
// - 명백한 크롤링 오분류 노이즈(119, 5번가, 11번가 등)와 순수 지역명 오매칭(명동 등)을 제외한다.
// - 괄호 표기('정관장 (KGC인삼공사 브랜드)')에서 자연스러운 짧은 별칭('정관장')을 자동 보강한다.
// - 카테고리별 도메인(place / product / service)을 분류해 영양제·상품에 식당 문구가 나오지 않게 한다.
import { SEED_SNAPSHOT } from "../data/seed-snapshot.js";

export const NOISE_BRAND_IDS = new Set([
  "7ba47322-21e0-4c12-ac8c-3d4da7b4d756", // 119 (병원 및 클리닉 오분류)
  "99b221f6-42a0-4aa3-b2d4-a1790c4128ff", // 11번가 (가전 양판점 오분류)
  "1732ce2a-7831-47ec-95bf-56b6991af448", // 5번가 (쇼핑 거리 오분류)
  "f86b2a6d-258e-47a9-bec7-4da17eca2eda", // 명동 (순수 지역명 — 동네 선택으로 처리)
]);

const PURE_REGION_NAMES = new Set([
  "명동", "강남", "성수", "홍대", "여의도", "종로", "잠실", "판교", "서면", "해운대",
  "이태원", "한남", "압구정", "청담", "을지로", "신촌", "용산", "가로수길", "인사동", "삼청동",
  "서울", "부산", "대구", "인천", "대전", "광주", "제주",
]);

// 원천 카테고리 오분류 보정 (엔티티 ID → 표시 카테고리)
export const CATEGORY_OVERRIDES = Object.freeze({
  "482b4141-201f-4304-850e-e4f6bdf3ae72": { key: "services-retail-variety", label: "생활용품·잡화", domain: "place" }, // 다이소
});

// 엔티티별 목적 표시 보정 (상식과 어긋나는 단일 목적 태그 숨김)
export const INTENT_DISPLAY_OVERRIDES = Object.freeze({
  "0dcec988-af33-4d25-aca3-f1f2023c14c5": [], // 스타벅스: '가성비' 단독 표기 방지
});

// 주요 브랜드 자연어 별칭 보강 (서버 내부 추출 전용)
const EXTRA_ALIASES_BY_ID = {
  "0dcec988-af33-4d25-aca3-f1f2023c14c5": ["스벅", "스타벅스커피", "Starbucks"],
  "9581197c-2097-4193-8c61-9d396c43d699": ["정관장", "KGC 정관장"],
  "1fc82dc0-98c7-4e07-bccb-6da035b3fc40": ["KGC인삼공사"],
  "482b4141-201f-4304-850e-e4f6bdf3ae72": ["아성다이소", "Daiso"],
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
  if (k.startsWith("products-") || /영양제|비타민|의약품|화장품|신발|가구|커피$|선물|건강식품|제품/.test(lbl)) {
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

export function isNoiseBrand(b) {
  if (!b) return true;
  if (NOISE_BRAND_IDS.has(b.id)) return true;
  const name = String(b.name || "").trim();
  if (name.length < 2) return true;
  if (/^\d{1,3}$/.test(name)) return true;
  if (b.category === "places-shopping" && PURE_REGION_NAMES.has(name)) return true;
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
  const set = new Set([b.name, ...(b.aliases ?? []), ...(EXTRA_ALIASES_BY_ID[b.id] ?? [])]);
  // "정관장 (KGC인삼공사 브랜드)" → "정관장" 자동 보강
  const stripped = String(b.name || "").replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim();
  if (stripped.length >= 2 && stripped !== b.name && !PURE_REGION_NAMES.has(stripped)) {
    set.add(stripped);
  }
  // 공백 제거 표기("메가MGC커피" 등)는 그대로 두고, 영문/한글 2자 이상만 유지
  return [...set].filter((a) => typeof a === "string" && a.trim().length >= 2);
}

let _curatedCache = null;

/** 정제·별칭 보강된 시드 브랜드 전체 목록 (이름순) */
export function curatedSeedBrands() {
  if (_curatedCache) return _curatedCache;
  const out = [];
  for (const b of SEED_SNAPSHOT.brands) {
    if (isNoiseBrand(b)) continue;
    const catInfo = displayCategoryOf(b);
    out.push({
      ...b,
      category: catInfo.key,
      categoryLabel: catInfo.label,
      domain: catInfo.domain,
      aliases: deriveAliases(b),
    });
  }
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
