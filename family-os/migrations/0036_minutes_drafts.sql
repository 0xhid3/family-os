-- 議事録の下書きを家庭秘書(頼み先の AI)に頼んだときの、受け取り口(src/minutes-audio.ts)
--   waiting: 頼んだ / ready: 家庭秘書が submit_minutes_draft で返した / failed: 頼めなかった
CREATE TABLE minutes_drafts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  status      TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'ready', 'failed')),
  held_on     TEXT,
  attendees   TEXT,
  transcript  TEXT NOT NULL,
  draft       TEXT,
  created_by  INTEGER REFERENCES members(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
