-- 通知(画面の上の帯のベルに出す。Web Push で端末にも届ける)
CREATE TABLE notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,              -- digest(朝のまとめ)・reminder・task_assigned・request・request_decided・test
  title      TEXT NOT NULL,
  body       TEXT,
  url        TEXT,                       -- 押したときに開く画面(#/tasks など)
  dedupe_key TEXT,                       -- 同じ知らせを2回作らない(digest:2026-11-25 など)
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  read_at    TEXT,
  pushed_at  TEXT                        -- 端末に送れたとき
);
CREATE UNIQUE INDEX notifications_dedupe ON notifications (member_id, dedupe_key);
CREATE INDEX notifications_member ON notifications (member_id, created_at);

-- Web Push の送り先(端末のブラウザごと)
CREATE TABLE push_subscriptions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id   INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  endpoint    TEXT NOT NULL UNIQUE,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  device      TEXT,                      -- 端末の名前(画面で見分けるため)
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_ok_at  TEXT,
  fail_count  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX push_subscriptions_member ON push_subscriptions (member_id);

-- 時刻を決めたリマインド(「明日15時に〇〇」)。10分ごとの cron で通知にする
CREATE TABLE reminders (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id   INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,   -- 知らせる相手
  text        TEXT NOT NULL,
  remind_at   TEXT NOT NULL,             -- 日本時間 YYYY-MM-DDTHH:MM
  url         TEXT,
  created_by  INTEGER REFERENCES members(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  status      TEXT NOT NULL DEFAULT 'pending',   -- pending・sent・cancelled
  sent_at     TEXT
);
CREATE INDEX reminders_due ON reminders (status, remind_at);
