-- 핀셋(Pincet) v4: 미래 로그인 연동 준비(user_id), 연결 테스트 완료 시각, 요청 진행 단계 및 AI 자동 제목 갱신.
ALTER TABLE workspaces ADD COLUMN user_id TEXT DEFAULT NULL;
ALTER TABLE workspaces ADD COLUMN agent_verified_at TEXT DEFAULT NULL;

ALTER TABLE plans ADD COLUMN request_prompt TEXT NOT NULL DEFAULT '';
ALTER TABLE plans ADD COLUMN stage TEXT NOT NULL DEFAULT 'done';
ALTER TABLE plans ADD COLUMN title_auto INTEGER NOT NULL DEFAULT 0;
ALTER TABLE plans ADD COLUMN agent_summary TEXT NOT NULL DEFAULT '';
