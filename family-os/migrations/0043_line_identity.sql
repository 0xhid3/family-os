-- 代理のトークンで、だれとして動くかの確かめ方(src/mcp.ts)
--   name … acting_as の名前(LINE の userId か依頼の鍵があれば、そちらで確かめる)
--   line … LINE の userId か、家族OSからの依頼の鍵(run_token)がなければ動かない
ALTER TABLE mcp_clients ADD COLUMN identity TEXT NOT NULL DEFAULT 'name';
-- 家族OSから頼み先(Grok など)に頼むたびに渡す、1回の依頼の鍵。だれとして動いてよいかを決める(6時間で切れる)
CREATE TABLE IF NOT EXISTS agent_runs (
  token_hash TEXT PRIMARY KEY,
  member_id  INTEGER NOT NULL REFERENCES members(id),
  purpose    TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- 道具の記録に、だれかをどう確かめたか(line・run・name・member)
ALTER TABLE tool_calls ADD COLUMN how TEXT;
