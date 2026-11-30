-- タスクの状態をくわしく: 未完了(status = 'open')の中を いつかやる・未着手・進行中 に分ける。完了・中止は今までどおり status で持つ
ALTER TABLE tasks ADD COLUMN progress TEXT CHECK (progress IN ('someday', 'todo', 'doing'));

-- タスクへのコメント(詳しい表示で書く)
CREATE TABLE task_comments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id    INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  member_id  INTEGER REFERENCES members(id),
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX task_comments_task ON task_comments (task_id, created_at);
