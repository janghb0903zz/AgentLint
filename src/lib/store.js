// 결과 저장소. 원문은 저장하지 않는다(개인정보 보호) — 결과 요약만 저장한다.
// P0: isolate 메모리(LRU+TTL). env.DB(D1 바인딩)가 있으면 D1을 쓴다(migrations/0001_init.sql).
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ITEMS = 500;
const mem = new Map();

const ALPHABET = "abcdefghijklmnopqrstuvwxyz";
export function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

export function isValidId(id) {
  return typeof id === "string" && /^[a-z][a-z-]{3,40}$/.test(id);
}

export async function saveResult(env, id, result) {
  const json = JSON.stringify(result);
  if (env?.DB) {
    await env.DB.prepare("INSERT OR REPLACE INTO report (id, result_json, created_at) VALUES (?1, ?2, ?3)")
      .bind(id, json, new Date().toISOString())
      .run();
    return;
  }
  mem.delete(id);
  mem.set(id, { json, at: Date.now() });
  while (mem.size > MAX_ITEMS) mem.delete(mem.keys().next().value);
}

/** 공유 링크로 열리던 결과를 지운다. 누구의 결과인지는 부르는 쪽에서 먼저 확인해야 한다. */
export async function deleteResult(env, id) {
  if (env?.DB) await env.DB.prepare("DELETE FROM report WHERE id = ?1").bind(id).run();
  else mem.delete(id);
}

export async function loadResult(env, id) {
  if (env?.DB) {
    const row = await env.DB.prepare("SELECT result_json FROM report WHERE id = ?1").bind(id).first();
    return row ? JSON.parse(row.result_json) : null;
  }
  const hit = mem.get(id);
  if (!hit) return null;
  if (Date.now() - hit.at > TTL_MS) {
    mem.delete(id);
    return null;
  }
  return JSON.parse(hit.json);
}
