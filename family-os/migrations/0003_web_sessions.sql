-- 画面(Web)のログイン。LINE で受け取る1回きりのリンクと、ログインの状態。
-- どちらもハッシュだけを保存する。

CREATE TABLE login_links (
  code_hash  TEXT PRIMARY KEY,
  member_id  INTEGER NOT NULL REFERENCES members(id),
  expires_at TEXT NOT NULL,   -- ISO 8601(UTC)
  used_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sessions (
  id_hash    TEXT PRIMARY KEY,
  member_id  INTEGER NOT NULL REFERENCES members(id),
  expires_at TEXT NOT NULL,   -- ISO 8601(UTC)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX sessions_member ON sessions (member_id);
