// 요청 가드: IP rate limit, GenRank 일 호출 예산(쿼터 가드), 입력 검증.
// P0는 isolate 메모리 기반 골격이다. 배포 시 D1 api_budget 테이블 또는
// Cloudflare Rate Limiting 바인딩으로 교체할 수 있게 인터페이스만 고정한다.
import { LIMITS } from "./constants.js";

// ---- IP rate limit (고정 창) -------------------------------------------
const hits = new Map();
export function rateLimit(ip, { limit = LIMITS.RATE_LIMIT_PER_MIN, windowMs = 60_000, now = Date.now() } = {}) {
  const key = ip || "anonymous";
  const cur = hits.get(key);
  if (!cur || now - cur.start >= windowMs) {
    hits.set(key, { start: now, count: 1 });
    if (hits.size > 5000) hits.clear(); // 메모리 상한
    return { ok: true };
  }
  cur.count += 1;
  return cur.count <= limit ? { ok: true } : { ok: false, retryAfterSec: Math.ceil((cur.start + windowMs - now) / 1000) };
}
export function resetRateLimit() {
  hits.clear();
}

// ---- GenRank 일 예산 -------------------------------------------------------
// 배치/온디맨드/예비 분리, 누적 하드캡 도달 시 캐시 전용 폴백. 실제 한도는 열쇠마다 달라서(무료 열쇠는 이보다 적다)
// GenRank가 먼저 거절할 수도 있다. 그때는 저장해 둔 목록의 기록으로 판정한다(adapters/genrank.js).
export const BUDGET_CAPS = Object.freeze({ batch: 600, ondemand: 300, reserve: 100, hardCap: 900 });
let budget = { day: "", used: { batch: 0, ondemand: 0, reserve: 0 } };
function today() {
  return new Date().toISOString().slice(0, 10);
}
export function tryConsume(bucket = "ondemand", day = today()) {
  if (budget.day !== day) budget = { day, used: { batch: 0, ondemand: 0, reserve: 0 } };
  const total = budget.used.batch + budget.used.ondemand + budget.used.reserve;
  if (total >= BUDGET_CAPS.hardCap && bucket !== "reserve") return false;
  if (budget.used[bucket] >= BUDGET_CAPS[bucket]) return false;
  budget.used[bucket] += 1;
  return true;
}
/** 외부 노출용 상태는 숫자 없이 열거형만. */
export function budgetState(day = today()) {
  if (budget.day !== day) return "ok";
  const total = budget.used.batch + budget.used.ondemand + budget.used.reserve;
  return total >= BUDGET_CAPS.hardCap ? "cache_only" : "ok";
}
export function resetBudget() {
  budget = { day: "", used: { batch: 0, ondemand: 0, reserve: 0 } };
}

// ---- 입력 검증 -----------------------------------------------------------
export class InputError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** 요청에 대한 비서의 답. 후보 하나만 적힌 짧은 답도 받는다. */
export function validateAnswerText(text) {
  const t = typeof text === "string" ? text.trim() : "";
  if (!t) throw new InputError("TEXT_REQUIRED", "비서가 준 답을 넣어 주세요.");
  if (t.length > LIMITS.MAX_TEXT_CHARS) {
    throw new InputError("TEXT_TOO_LONG", `답은 ${LIMITS.MAX_TEXT_CHARS.toLocaleString("ko-KR")}자까지 확인할 수 있어요. 후보 이름과 설명이 있는 부분만 남겨 주세요.`, 413);
  }
  return t;
}

/** 요청 없이 받은 계획 글 검증. 브랜드 단독 입력은 쉬운 안내로 되돌린다. */
export function validatePlanText(text) {
  if (typeof text !== "string" || !text.trim()) {
    throw new InputError("TEXT_REQUIRED", "확인할 계획 글을 넣어 주세요. AI에게 받은 답을 그대로 붙여 넣으면 돼요.");
  }
  const t = text.trim();
  if (t.length > LIMITS.MAX_TEXT_CHARS) {
    throw new InputError("TEXT_TOO_LONG", "글이 너무 길어요. 확인할 계획 부분만 붙여 넣어 주세요.", 413);
  }
  const wordCount = t.split(/\s+/).filter(Boolean).length;
  const looksLikePlan =
    /[.!?。…\n]|요|다|세요|니다|예정|계획|코스|추천|갈|살|먹|들러|방문|선물|모임|회식|나들이/.test(t) || wordCount >= 4;
  if (t.length < LIMITS.MIN_TEXT_CHARS || !looksLikePlan) {
    throw new InputError(
      "PLAN_REQUIRED",
      "가게 이름 하나만 적으면 계획을 확인하기 어려워요. 어디서 무엇을 할지 한 줄 이상 적어 주세요. (예: 주말에 명동 정관장에서 선물 사고 스타벅스에서 커피 마실 예정)"
    );
  }
  return t;
}

export function pickEnum(value, table) {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(table, value) ? value : "";
}
