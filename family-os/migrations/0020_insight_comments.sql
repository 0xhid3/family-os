-- 提案へのコメント(提案のページで書く。家庭秘書からも書ける)
CREATE TABLE insight_comments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  insight_id INTEGER NOT NULL REFERENCES insights(id) ON DELETE CASCADE,
  member_id  INTEGER REFERENCES members(id),
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX insight_comments_insight ON insight_comments (insight_id, created_at);
