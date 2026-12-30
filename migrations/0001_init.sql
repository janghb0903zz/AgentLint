-- AgentLint D1 스키마 (연결 지점). P0 로컬은 인메모리로 동작하며 이 파일은 배포 시 적용한다.
-- 원문은 저장하지 않는다. 원천 숫자는 내부 테이블에만 두고 외부로 내보내지 않는다.
CREATE TABLE IF NOT EXISTS report (
  id TEXT PRIMARY KEY,
  result_json TEXT NOT NULL,          -- 결과 요약(원문 조각 제외)
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS snapshot_brand (
  brand_id TEXT NOT NULL,
  week TEXT NOT NULL,
  payload_json TEXT NOT NULL,         -- 원천 응답(내부 전용, 외부 노출 금지)
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (brand_id, week)
);
CREATE TABLE IF NOT EXISTS brand_alias (
  alias_norm TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL              -- 추출 사전(서버 내부 전용)
);
CREATE TABLE IF NOT EXISTS negative_cache (
  query_norm TEXT PRIMARY KEY,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS api_budget (
  day TEXT NOT NULL,
  bucket TEXT NOT NULL,               -- batch | ondemand | reserve
  used INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, bucket)
);
