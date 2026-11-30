-- 家族の LINE グループの会話(src/line-archive.ts)。LINE の Webhook を家族OSで受け、Grok に渡してから残す
CREATE TABLE IF NOT EXISTS line_messages (
  id              INTEGER PRIMARY KEY,
  line_message_id TEXT NOT NULL UNIQUE,     -- LINE のメッセージ id(同じものを二度残さない)
  chat_id         TEXT NOT NULL,            -- グループの id
  member_id       INTEGER REFERENCES members(id),   -- LINE を結び付けた家族
  line_user_id    TEXT,
  sender_name     TEXT,                     -- 結び付いていない人は、グループの表示名
  type            TEXT NOT NULL,            -- text・image・video・audio・file・sticker・location
  text            TEXT,                     -- 文(スタンプはキーワード、位置は場所の名前と住所)
  meta            TEXT,                     -- スタンプの番号・位置の緯度経度など(JSON)
  quoted_id       TEXT,                     -- 返信だったときの元のメッセージ id
  file_name       TEXT,
  content_type    TEXT,
  size            INTEGER,
  r2_key          TEXT,                     -- 写真・動画・ファイルの本体(R2)
  media_status    TEXT,                     -- pending(まだ取り出せていない)・ready・failed
  media_tries     INTEGER NOT NULL DEFAULT 0,
  photo_id        INTEGER REFERENCES photos(id),    -- アルバムに入れた写真
  sent_at         TEXT NOT NULL,            -- 日本時間 YYYY-MM-DDTHH:MM:SS
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS line_messages_sent ON line_messages (sent_at);
CREATE INDEX IF NOT EXISTS line_messages_media ON line_messages (media_status);
