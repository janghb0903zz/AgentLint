-- AgentLint v2: 계획/메모 구분, 구조화 에이전트 보고, 연결 상태 추적.
ALTER TABLE workspaces ADD COLUMN last_tools_list_at TEXT;
ALTER TABLE workspaces ADD COLUMN last_read_at TEXT;
ALTER TABLE plans ADD COLUMN kind TEXT NOT NULL DEFAULT 'plan';
ALTER TABLE tasks ADD COLUMN report_meta_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE brand_cache ADD COLUMN category TEXT NOT NULL DEFAULT '';
