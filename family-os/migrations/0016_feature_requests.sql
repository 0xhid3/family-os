-- 家族OSへの機能改善のリクエスト(LINE の家庭秘書・MCP・画面から受け付ける)
CREATE TABLE feature_requests (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  title        TEXT NOT NULL,              -- ひとことで(「タスクを担当ごとに見たい」など)
  detail       TEXT,                       -- くわしく(困っていること・こうなってほしい)
  area         TEXT,                       -- どの画面・機能か(タスク・アルバム など)
  status       TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'accepted', 'doing', 'done', 'declined')),
  response     TEXT,                       -- 管理者からの返事
  requested_by INTEGER REFERENCES members(id),
  via          TEXT,                       -- line・mcp・web
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX feature_requests_status ON feature_requests (status, created_at);
