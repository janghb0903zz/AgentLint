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

// ---- GenRank 일 예산 (등록 계정 하루 1,000건) ----------------------------
// 배치/온디맨드/예비 분리, 누적 하드캡 도달 시 캐시 전용 폴백.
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

/** 붙여넣기 원문 검증. 브랜드 단독 입력은 안내로 되돌린다. */
export function validatePlanText(text) {
  if (typeof text !== "string" || !text.trim()) {
    throw new InputError("TEXT_REQUIRED", "에이전트가 짜 준 계획(답변) 원문을 붙여넣어 주세요.");
  }
  const t = text.trim();
  if (t.length > LIMITS.MAX_TEXT_CHARS) {
    throw new InputError("TEXT_TOO_LONG", "원문이 너무 깁니다. 검수할 계획 부분만 붙여넣어 주세요.", 413);
  }
  const looksLikePlan = /[.!?。…\n]|요|다|세요|니다/.test(t);
  if (t.length < LIMITS.MIN_TEXT_CHARS || !looksLikePlan) {
    throw new InputError(
      "PLAN_REQUIRED",
      "AgentLint는 브랜드가 아니라 계획을 검수합니다. 브랜드 이름만 넣지 말고, 에이전트 답변 전체를 붙여넣어 주세요."
    );
  }
  return t;
}

export function pickEnum(value, table) {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(table, value) ? value : "";
}
