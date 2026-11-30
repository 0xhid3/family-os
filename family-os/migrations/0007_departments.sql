-- 第2段階: 部門ごとの記録(健康・つきあい・学び・家族経営)

-- ───────── 健康 ─────────
CREATE TABLE medical_visits (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id   INTEGER NOT NULL REFERENCES members(id),
  visited_on  TEXT NOT NULL,          -- YYYY-MM-DD
  facility    TEXT,                   -- 病院・クリニック
  reason      TEXT NOT NULL,          -- 症状・目的
  diagnosis   TEXT,
  treatment   TEXT,                   -- 処方・処置
  next_visit  TEXT,                   -- 次の受診(YYYY-MM-DD)
  cost        INTEGER,                -- 円
  notes       TEXT,
  created_by  INTEGER REFERENCES members(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX medical_visits_member ON medical_visits (member_id, visited_on);

-- 予防接種・健診の記録(予定は生年月日から計算し、ここには済んだものを入れる)
CREATE TABLE immunizations (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id   INTEGER NOT NULL REFERENCES members(id),
  code        TEXT NOT NULL,          -- スケジュールの項目(例: hepb-1)。スケジュール外は 'other'
  name        TEXT NOT NULL,          -- 表示名
  done_on     TEXT NOT NULL,
  facility    TEXT,
  notes       TEXT,
  created_by  INTEGER REFERENCES members(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX immunizations_member ON immunizations (member_id, code);

CREATE TABLE growth_records (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id   INTEGER NOT NULL REFERENCES members(id),
  measured_on TEXT NOT NULL,
  height_cm   REAL,
  weight_kg   REAL,
  head_cm     REAL,                   -- 頭囲(乳児)
  notes       TEXT,
  created_by  INTEGER REFERENCES members(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX growth_member ON growth_records (member_id, measured_on);

-- ───────── つきあい ─────────
CREATE TABLE contacts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  kana        TEXT,
  relation    TEXT,                   -- 夫の父・妻の姉・友人 など
  side        TEXT CHECK (side IN ('husband', 'wife', 'both', 'friend', 'other')),
  household   TEXT,                   -- 世帯・家のまとまり(〇〇家)
  birthday    TEXT,                   -- YYYY-MM-DD または --MM-DD
  phone       TEXT,
  address     TEXT,
  notes       TEXT,                   -- 好み・アレルギー・気をつけること
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_by  INTEGER REFERENCES members(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE gifts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  direction     TEXT NOT NULL CHECK (direction IN ('received', 'given')),
  contact_id    INTEGER REFERENCES contacts(id),
  person        TEXT,                 -- 名簿にない相手の名前
  occasion      TEXT,                 -- 出産祝い・誕生日・お歳暮・お中元・手土産 など
  item          TEXT NOT NULL,
  amount        INTEGER,              -- 円(だいたい)
  gift_on       TEXT NOT NULL,        -- もらった日・贈った日
  return_status TEXT NOT NULL DEFAULT 'none' CHECK (return_status IN ('none', 'pending', 'done')),
  return_due    TEXT,                 -- お返しの期限
  return_item   TEXT,
  return_on     TEXT,
  notes         TEXT,
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX gifts_pending ON gifts (return_status, return_due);

-- ───────── 学び ─────────
CREATE TABLE lessons (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id   INTEGER NOT NULL REFERENCES members(id),
  name        TEXT NOT NULL,          -- スイミング など
  provider    TEXT,                   -- 教室・場所
  weekday     INTEGER CHECK (weekday BETWEEN 0 AND 6),  -- 0=日曜
  start_time  TEXT,                   -- HH:MM
  end_time    TEXT,
  fee_monthly INTEGER,
  started_on  TEXT,
  ended_on    TEXT,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'ended')),
  contact     TEXT,                   -- 連絡先・アプリ
  notes       TEXT,
  created_by  INTEGER REFERENCES members(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ───────── 家族経営 ─────────
CREATE TABLE minutes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  held_on     TEXT NOT NULL,
  title       TEXT NOT NULL,
  attendees   TEXT,                   -- 名前をカンマ区切り
  body        TEXT,                   -- 議事録の本文
  created_by  INTEGER REFERENCES members(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
ALTER TABLE meeting_items ADD COLUMN minutes_id INTEGER REFERENCES minutes(id);
ALTER TABLE tasks ADD COLUMN minutes_id INTEGER REFERENCES minutes(id);

CREATE TABLE goals (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  period_type   TEXT NOT NULL CHECK (period_type IN ('month', 'half', 'year')),
  period        TEXT NOT NULL,        -- 2026-12 / 2026H2 / 2026
  department_id TEXT REFERENCES departments(id),
  kind          TEXT NOT NULL DEFAULT 'goal' CHECK (kind IN ('policy', 'goal')),  -- 方針 / 目標
  title         TEXT NOT NULL,
  target        TEXT,                 -- 何をもって達成か
  owner_id      INTEGER REFERENCES members(id),
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'achieved', 'missed', 'dropped')),
  review        TEXT,                 -- 振り返り
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX goals_period ON goals (period_type, period);
