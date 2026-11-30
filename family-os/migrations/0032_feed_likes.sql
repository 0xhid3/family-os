-- タイムラインのどの投稿にも「いいね」(1人1つ)。th はコメント欄と同じ投稿の印(src/feed.ts の threadOf。例 'task:12'・'feed:event_added:5')
-- 写真('photo:<id>')は今までどおり photo_likes に入れる
CREATE TABLE feed_likes (
  th         TEXT NOT NULL,
  member_id  INTEGER NOT NULL REFERENCES members(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (th, member_id)
);
