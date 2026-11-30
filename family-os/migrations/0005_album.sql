-- アルバム。写真・動画の本体は R2(family-os-photos)に置き、ここには情報だけを持つ。

CREATE TABLE albums (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  title          TEXT NOT NULL,
  description    TEXT,
  cover_photo_id INTEGER,              -- 表紙(なければいちばん新しい写真)
  event_date     TEXT,                 -- いつの思い出か(YYYY-MM-DD)
  department_id  TEXT NOT NULL DEFAULT 'leisure' REFERENCES departments(id),
  created_by     INTEGER REFERENCES members(id),
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE photos (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  album_id     INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
  r2_key       TEXT NOT NULL UNIQUE,   -- 本体
  thumb_key    TEXT,                   -- 一覧用の小さな画像(画面で作って上げる)
  kind         TEXT NOT NULL DEFAULT 'image' CHECK (kind IN ('image', 'video')),
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL DEFAULT 0,
  width        INTEGER,
  height       INTEGER,
  file_name    TEXT,
  caption      TEXT,
  taken_at     TEXT,                   -- 撮影日時(写真の情報から。なければファイルの日時)
  status       TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'ready')),
  uploaded_by  INTEGER REFERENCES members(id),
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX photos_album ON photos (album_id, taken_at);
CREATE INDEX photos_created ON photos (created_at);

CREATE TABLE photo_likes (
  photo_id   INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  member_id  INTEGER NOT NULL REFERENCES members(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (photo_id, member_id)
);

CREATE TABLE photo_comments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  photo_id   INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  member_id  INTEGER NOT NULL REFERENCES members(id),
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX photo_comments_photo ON photo_comments (photo_id, id);
