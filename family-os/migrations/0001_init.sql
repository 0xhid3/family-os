-- 家族OS の骨格
-- 7つの部門(マスタ)× 6つの共通機能(タスク・予定・家族会議・書類・申請・ルール)
-- 部門は各レコードの列として持つ。日付は 'YYYY-MM-DD'、日時は 'YYYY-MM-DDTHH:MM'(日本時間)。

CREATE TABLE departments (
  id    TEXT PRIMARY KEY,
  name  TEXT NOT NULL,
  scope TEXT NOT NULL,
  sort  INTEGER NOT NULL
);

INSERT INTO departments (id, name, scope, sort) VALUES
  ('management', '家族経営', '方針と目標、家族会議、夫婦の分担', 1),
  ('finance',    '家計',     '収支と予算、資産と保険、税金と相続', 2),
  ('living',     '暮らし',   '家事と食事、住まいと防災、契約とアカウント', 3),
  ('learning',   '学び',     '学校と進路、習い事、大人の学び直し', 4),
  ('health',     '健康',     '通院と健診、心身のケア、介護', 5),
  ('relations',  'つきあい', '親族、友人と地域、冠婚葬祭と贈り物', 6),
  ('leisure',    '余暇',     '旅行と週末、趣味、思い出', 7);

-- 家族。LINE で話しかけてきた人を line_user_id で特定する。
-- 最初に話しかけた人が親(管理者)として有効になり、以降の人は親が承認するまで pending。
CREATE TABLE members (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  line_user_id TEXT UNIQUE,
  name         TEXT NOT NULL,
  role         TEXT NOT NULL DEFAULT 'parent' CHECK (role IN ('parent', 'child')),
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('active', 'pending', 'disabled')),
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE tasks (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  department_id TEXT NOT NULL REFERENCES departments(id),
  assignee_id   INTEGER REFERENCES members(id),
  due_date      TEXT,
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
  recurrence    TEXT CHECK (recurrence IN ('daily', 'weekly', 'monthly', 'yearly')),
  notes         TEXT,
  source        TEXT,             -- 取り込み元(notion / grok など)。LINE からなら NULL
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at  TEXT
);
CREATE INDEX tasks_open ON tasks (status, due_date);

CREATE TABLE events (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  title           TEXT NOT NULL,
  department_id   TEXT NOT NULL REFERENCES departments(id),
  starts_at       TEXT NOT NULL,  -- 'YYYY-MM-DD'(終日)または 'YYYY-MM-DDTHH:MM'
  ends_at         TEXT,
  location        TEXT,
  participant_ids TEXT,           -- members.id の JSON 配列
  driver_id       INTEGER REFERENCES members(id),  -- 送迎の担当
  notes           TEXT,
  source          TEXT,
  created_by      INTEGER REFERENCES members(id),
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX events_start ON events (starts_at);

-- 家族会議の記録。決めたこと(decision)と、次に話すこと(topic)。
CREATE TABLE meeting_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  kind          TEXT NOT NULL CHECK (kind IN ('decision', 'topic')),
  content       TEXT NOT NULL,
  department_id TEXT REFERENCES departments(id),
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  held_on       TEXT,             -- 決めた日・話した日
  source        TEXT,
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE documents (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  department_id TEXT NOT NULL REFERENCES departments(id),
  owner_id      INTEGER REFERENCES members(id),  -- 誰の書類か
  expires_on    TEXT,
  location      TEXT,             -- 保管場所や URL
  notes         TEXT,
  source        TEXT,
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 申請(お小遣い・大きな買い物・外泊など)。承認できるのは親だけ。
CREATE TABLE requests (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  department_id TEXT NOT NULL REFERENCES departments(id),
  amount        INTEGER,          -- 円
  requester_id  INTEGER NOT NULL REFERENCES members(id),
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  decided_by    INTEGER REFERENCES members(id),
  decided_at    TEXT,
  note          TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 家のルールブック。ルール(rule)と手順(procedure: 緊急時・ライフイベント)。
CREATE TABLE rules (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  kind          TEXT NOT NULL DEFAULT 'rule' CHECK (kind IN ('rule', 'procedure')),
  title         TEXT NOT NULL,
  body          TEXT NOT NULL,
  department_id TEXT REFERENCES departments(id),
  source        TEXT,
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 会話の直近の流れ(LLM に渡す文脈)。正本のデータではない。
CREATE TABLE messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id    TEXT NOT NULL,       -- 1:1 なら userId、グループなら groupId
  member_id  INTEGER REFERENCES members(id),
  role       TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content    TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX messages_chat ON messages (chat_id, id);

-- グループのトーク(家族グループ)。朝の通知の送り先に使う。
CREATE TABLE chats (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('user', 'group', 'room')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
