-- アルバムを最後に見た時刻(一覧の「新着」に使う)。1人1アルバムに1行
CREATE TABLE IF NOT EXISTS album_views (
  album_id  INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id),
  viewed_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (album_id, member_id)
);
