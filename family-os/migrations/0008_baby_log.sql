-- 育児記録: 授乳・睡眠・排泄・体調・ケアなどの記録、育児日記、食材リスト、自分で作る記録の種類

CREATE TABLE baby_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id   INTEGER NOT NULL REFERENCES members(id),
  kind        TEXT NOT NULL,          -- breast・formula・sleep・wake・poop など。自分で作った種類は custom:<id>
  at          TEXT NOT NULL,          -- YYYY-MM-DDTHH:MM(日本時間)
  amount_ml   INTEGER,                -- ミルク・搾母乳・のみもの・搾乳
  left_min    INTEGER,                -- 母乳(左)
  right_min   INTEGER,                -- 母乳(右)
  value       REAL,                   -- 体温など
  text        TEXT,                   -- 食べたもの・できたこと・くすりの名前 など
  note        TEXT,
  created_by  INTEGER REFERENCES members(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX baby_logs_member_at ON baby_logs (member_id, at);

CREATE TABLE baby_diary (
  member_id   INTEGER NOT NULL REFERENCES members(id),
  day         TEXT NOT NULL,          -- YYYY-MM-DD
  body        TEXT,
  photo_id    INTEGER REFERENCES photos(id),  -- アルバムの写真
  updated_by  INTEGER REFERENCES members(id),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (member_id, day)
);

-- 離乳食で食べた食材(初めての日と反応)
CREATE TABLE baby_foods (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id   INTEGER NOT NULL REFERENCES members(id),
  food        TEXT NOT NULL,
  first_on    TEXT NOT NULL,
  reaction    TEXT NOT NULL DEFAULT 'ok' CHECK (reaction IN ('ok', 'caution', 'allergy')),
  note        TEXT,
  UNIQUE (member_id, food)
);

-- 自分で作る記録の種類(臍の緒消毒・爪切り など)
CREATE TABLE baby_kinds (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  label       TEXT NOT NULL UNIQUE,
  color       TEXT NOT NULL DEFAULT '#8e8e93',
  sort        INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 成長: 胸囲と足のサイズも残す
ALTER TABLE growth_records ADD COLUMN chest_cm REAL;
ALTER TABLE growth_records ADD COLUMN foot_cm REAL;
