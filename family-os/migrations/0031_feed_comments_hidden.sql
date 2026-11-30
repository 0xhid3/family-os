-- タイムラインのどの投稿にもコメントできるように。タスク・提案・写真は今までのコメント欄に入れ、それ以外(予定・記録・アルバムなど)はここに入れる
-- item_type / item_id はタイムラインの type と id(src/web.ts の TIMELINE_PARTS)
CREATE TABLE feed_comments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  item_type  TEXT NOT NULL,
  item_id    INTEGER NOT NULL,
  member_id  INTEGER NOT NULL REFERENCES members(id),
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX feed_comments_item ON feed_comments (item_type, item_id, id);

-- タイムラインで「しまった」投稿(本人のタイムラインにだけ出さない。Gmail のアーカイブのように)
CREATE TABLE feed_hidden (
  member_id  INTEGER NOT NULL REFERENCES members(id),
  item_type  TEXT NOT NULL,
  item_id    INTEGER NOT NULL,
  hidden_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (member_id, item_type, item_id)
);
