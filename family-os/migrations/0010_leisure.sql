-- 第4段階: 余暇(外のカレンダーの読み込み・旅行)

-- 外のカレンダー(Google カレンダーの「iCal 形式の非公開 URL」など)。URL は秘密の情報なので画面にも道具にも返さない
CREATE TABLE calendars (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id      INTEGER NOT NULL REFERENCES members(id),
  name           TEXT NOT NULL,              -- 仕事 / 個人 など
  url            TEXT NOT NULL,
  mask_titles    INTEGER NOT NULL DEFAULT 1, -- 1 なら予定名を持たず「予定あり」だけにする
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  last_synced_at TEXT,
  last_error     TEXT,
  event_count    INTEGER,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 読み込んだ予定(読み込みのたびに入れ替える。過去7日〜先120日)
CREATE TABLE ext_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  calendar_id  INTEGER NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
  start_at     TEXT NOT NULL,                -- YYYY-MM-DDTHH:MM(日本時間)。終日は YYYY-MM-DD
  end_at       TEXT NOT NULL,
  all_day      INTEGER NOT NULL DEFAULT 0,
  title        TEXT                          -- mask_titles のときは NULL
);
CREATE INDEX ext_events_start ON ext_events (start_at);

-- 旅行(計画と記録)
CREATE TABLE trips (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  title        TEXT NOT NULL,
  destination  TEXT,
  start_on     TEXT,
  end_on       TEXT,
  status       TEXT NOT NULL DEFAULT 'idea' CHECK (status IN ('idea', 'planned', 'booked', 'done', 'dropped')),
  budget       INTEGER,                      -- 予算(円)
  cost         INTEGER,                      -- 実際の費用(円)
  members      TEXT,                         -- 行く人(名前をカンマ区切り)
  notes        TEXT,                         -- 宿・交通・予約番号のメモなど
  album_id     INTEGER REFERENCES albums(id),
  event_id     INTEGER REFERENCES events(id),  -- 計画・予約済みならカレンダーに入れた予定
  created_by   INTEGER REFERENCES members(id),
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 育児記録の取り込み元(ぴよログ など)。取り込み直すときに、その分だけを入れ替える
ALTER TABLE baby_logs ADD COLUMN source TEXT;
CREATE INDEX baby_logs_source ON baby_logs (member_id, source);
