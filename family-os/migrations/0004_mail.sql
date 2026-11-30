-- 家族メール。家庭で登録するサービスのメールを1つのアドレスに集め、家族OSが受け取る。
-- 中身は親だけが見られる。

CREATE TABLE mails (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id    TEXT UNIQUE,          -- 同じメールを二重に取り込まない
  from_address  TEXT NOT NULL,
  from_name     TEXT,
  to_address    TEXT NOT NULL,
  subject       TEXT NOT NULL DEFAULT '',
  sent_at       TEXT,                 -- メールの Date(ISO 8601)
  body_text     TEXT,                 -- 本文(テキスト。長いものは切る)
  snippet       TEXT,                 -- 冒頭の一部
  department_id TEXT REFERENCES departments(id),
  service       TEXT,                 -- 差出人のルールで付けた名前(例: Amazon)
  needs_action  INTEGER NOT NULL DEFAULT 0,  -- 支払い・期限・更新など、対応が要りそうなら 1
  due_hint      TEXT,                 -- 本文から拾った日付(YYYY-MM-DD)
  task_id       INTEGER REFERENCES tasks(id),
  status        TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'done', 'archived')),
  received_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX mails_received ON mails (received_at);

-- 差出人のルール: メールアドレスかドメインで、部門とサービス名を決める
CREATE TABLE mail_rules (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  match         TEXT NOT NULL UNIQUE,  -- 'example.com'(サブドメインも含む)または 'no-reply@example.com'
  department_id TEXT NOT NULL REFERENCES departments(id),
  service       TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- メールの振り分けのルールは、家族ごとのデータなので初期値を入れない(家族OSの画面か LINE で足す)
