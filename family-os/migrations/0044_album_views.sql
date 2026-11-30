-- アルバムを見た人(足あと)。1人1アルバムに1行で、最後に見た時刻だけ残す
CREATE TABLE IF NOT EXISTS album_views (
  album_id  INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id),
  viewed_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (album_id, member_id)
);
