-- 返信・メモ(コメント)に付けた写真・動画・ファイル。本体は R2(PHOTOS のバケットの comments/ の下)。
-- th はコメント欄('feed:mail_received:12'・'task:3' など)、comment_id はその欄の表(feed_comments・task_comments・insight_comments・photo_comments)のコメントの id
CREATE TABLE comment_files (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  th           TEXT NOT NULL,
  comment_id   INTEGER NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('image', 'video', 'file')),
  name         TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL,
  width        INTEGER,
  height       INTEGER,
  r2_key       TEXT NOT NULL UNIQUE,
  thumb_key    TEXT,
  status       TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'ready')),
  uploaded_by  INTEGER NOT NULL REFERENCES members(id),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours'))
) STRICT;
CREATE INDEX comment_files_th ON comment_files (th, comment_id);
