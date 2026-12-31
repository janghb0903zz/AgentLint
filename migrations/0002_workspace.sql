-- AgentLint BYOA 워크스페이스 (내 수첩 · 계획 보드 · 에이전트 작업함 · 브랜드 캐시)
CREATE TABLE IF NOT EXISTS workspaces (
  code TEXT PRIMARY KEY,
  agent_key_hash TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '내 계획 수첩',
  preferred_agent TEXT NOT NULL DEFAULT 'pickle',
  last_agent_name TEXT,
  last_agent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  ws_code TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'needs_review',
  purpose TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT '',
  author_ai TEXT NOT NULL DEFAULT 'unknown',
  plan_text TEXT NOT NULL DEFAULT '',
  result_json TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  is_sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (ws_code) REFERENCES workspaces(code) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_plans_ws_updated ON plans(ws_code, updated_at DESC);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  ws_code TEXT NOT NULL,
  plan_id TEXT,
  brand_name TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'check',
  title TEXT NOT NULL,
  instruction TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  assigned_agent TEXT NOT NULL DEFAULT '',
  agent_report TEXT NOT NULL DEFAULT '',
  proof_url TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (ws_code) REFERENCES workspaces(code) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_status ON tasks(ws_code, status, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_events (
  id TEXT PRIMARY KEY,
  ws_code TEXT NOT NULL,
  agent_name TEXT NOT NULL DEFAULT 'AI 비서',
  event_type TEXT NOT NULL,
  summary TEXT NOT NULL,
  meta_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  FOREIGN KEY (ws_code) REFERENCES workspaces(code) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_events_ws_created ON agent_events(ws_code, created_at DESC);

CREATE TABLE IF NOT EXISTS brand_cache (
  entity_id TEXT PRIMARY KEY,
  week TEXT NOT NULL,
  signal_json TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
