-- AgentLint v3: 에이전트 주기적 모니터링(Heartbeat/Claim), 웹훅 깨우기, 답변 자동 GenRank 검증 및 1회 보완 루프.
ALTER TABLE workspaces ADD COLUMN auto_revise INTEGER NOT NULL DEFAULT 1;
ALTER TABLE workspaces ADD COLUMN last_poll_at TEXT;
ALTER TABLE workspaces ADD COLUMN last_poll_agent TEXT;

ALTER TABLE tasks ADD COLUMN claimed_by TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN lease_until TEXT;
ALTER TABLE tasks ADD COLUMN attempt INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tasks ADD COLUMN verification_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN revision_note TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS webhooks (
  id TEXT PRIMARY KEY,
  ws_code TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '내 알림',
  url TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'auto',
  secret TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_status INTEGER,
  last_error TEXT NOT NULL DEFAULT '',
  last_fired_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (ws_code) REFERENCES workspaces(code) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_webhooks_ws ON webhooks(ws_code);
