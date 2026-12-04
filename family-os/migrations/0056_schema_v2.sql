-- 表の作り直し(STRICT・時刻は日本時間の RFC 3339・参照の決まり・中間の表・お金の変更の記録)
-- このファイルは scripts で作った。決めごとは docs/db.md
-- 手順: 新しい表(__new)を作って写す → 古い表を消す → 名前を付け替える → 索引・トリガー → 参照を確かめる
PRAGMA defer_foreign_keys = on;

CREATE TABLE departments__new (
  id    TEXT PRIMARY KEY,
  name  TEXT NOT NULL,
  scope TEXT NOT NULL,
  sort  INTEGER NOT NULL
) STRICT;
CREATE TABLE members__new (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  line_user_id   TEXT UNIQUE,
  name           TEXT NOT NULL,
  role           TEXT NOT NULL DEFAULT 'parent' CHECK (role IN ('parent', 'child')),
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('active', 'pending', 'disabled')),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  mcp_token_hash TEXT,
  birth_date     TEXT CHECK (birth_date IS date(birth_date)),
  relation       TEXT,
  is_admin       INTEGER NOT NULL DEFAULT 0,
  avatar_key     TEXT,
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE member_prefs__new (
  member_id  INTEGER NOT NULL REFERENCES members__new(id) ON DELETE CASCADE,
  key        TEXT NOT NULL,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')),
  PRIMARY KEY (member_id, key)
) STRICT;
CREATE TABLE settings__new (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;
CREATE TABLE residences__new (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  label           TEXT NOT NULL DEFAULT '自宅',
  postal_code     TEXT,
  address         TEXT,
  building        TEXT,
  moved_in_on     TEXT CHECK (moved_in_on IS date(moved_in_on)),
  manager         TEXT,
  manager_contact TEXT,
  notes           TEXT,
  status          TEXT NOT NULL DEFAULT 'current' CHECK (status IN ('current', 'past')),
  updated_by      INTEGER REFERENCES members__new(id),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE context_notes__new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  category      TEXT NOT NULL DEFAULT 'その他',
  content       TEXT NOT NULL,
  member_id     INTEGER REFERENCES members__new(id),
  department_id TEXT REFERENCES departments__new(id),
  pinned        INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  source        TEXT,
  created_by    INTEGER REFERENCES members__new(id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE sessions__new (
  id_hash    TEXT PRIMARY KEY,
  member_id  INTEGER NOT NULL REFERENCES members__new(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL CHECK (expires_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', expires_at, '+9 hours')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours'))
) STRICT;
CREATE TABLE passkeys__new (
  id           TEXT PRIMARY KEY,
  member_id    INTEGER NOT NULL REFERENCES members__new(id) ON DELETE CASCADE,
  public_key   TEXT NOT NULL,
  alg          INTEGER NOT NULL,
  sign_count   INTEGER NOT NULL DEFAULT 0,
  transports   TEXT,
  name         TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  last_used_at TEXT CHECK (last_used_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', last_used_at, '+9 hours'))
) STRICT;
CREATE TABLE auth_challenges__new (
  challenge  TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('register', 'login')),
  member_id  INTEGER REFERENCES members__new(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL CHECK (expires_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', expires_at, '+9 hours')),
  ip_hash    TEXT
) STRICT;
CREATE TABLE login_links__new (
  code_hash  TEXT PRIMARY KEY,
  member_id  INTEGER NOT NULL REFERENCES members__new(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL CHECK (expires_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', expires_at, '+9 hours')),
  used_at    TEXT CHECK (used_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', used_at, '+9 hours')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours'))
) STRICT;
CREATE TABLE line_auth__new (
  state_hash TEXT PRIMARY KEY,
  nonce      TEXT NOT NULL,
  verifier   TEXT NOT NULL,
  mode       TEXT NOT NULL CHECK (mode IN ('enter', 'link')),
  member_id  INTEGER REFERENCES members__new(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL CHECK (expires_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', expires_at, '+9 hours')),
  ip_hash    TEXT
) STRICT;
CREATE TABLE line_grants__new (
  id            INTEGER PRIMARY KEY,
  id_hash       TEXT NOT NULL UNIQUE,
  member_id     INTEGER NOT NULL REFERENCES members__new(id) ON DELETE CASCADE,
  purpose       TEXT NOT NULL CHECK (purpose IN ('setup', 'recover')),
  status        TEXT NOT NULL CHECK (status IN ('waiting', 'ready')),
  auto_ready_at TEXT CHECK (auto_ready_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', auto_ready_at, '+9 hours')),
  ready_until   TEXT CHECK (ready_until IS strftime('%Y-%m-%dT%H:%M:%S+09:00', ready_until, '+9 hours')),
  approved_by   INTEGER REFERENCES members__new(id),
  expires_at    TEXT NOT NULL CHECK (expires_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', expires_at, '+9 hours')),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours'))
) STRICT;
CREATE TABLE mcp_clients__new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  identity   TEXT NOT NULL DEFAULT 'name'
) STRICT;
CREATE TABLE agent_runs__new (
  token_hash TEXT PRIMARY KEY,
  member_id  INTEGER NOT NULL REFERENCES members__new(id) ON DELETE CASCADE,
  purpose    TEXT,
  expires_at TEXT NOT NULL CHECK (expires_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', expires_at, '+9 hours')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours'))
) STRICT;
CREATE TABLE tool_calls__new (
  id        INTEGER PRIMARY KEY,
  at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', at, '+9 hours')),
  via       TEXT NOT NULL,
  client    TEXT,
  member_id INTEGER REFERENCES members__new(id),
  tool      TEXT NOT NULL,
  target_id INTEGER,
  ok        INTEGER NOT NULL,
  error     TEXT,
  how       TEXT
) STRICT;
CREATE TABLE notifications__new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id  INTEGER NOT NULL REFERENCES members__new(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT,
  url        TEXT,
  dedupe_key TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  read_at    TEXT CHECK (read_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', read_at, '+9 hours')),
  pushed_at  TEXT CHECK (pushed_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', pushed_at, '+9 hours'))
) STRICT;
CREATE TABLE push_subscriptions__new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id  INTEGER NOT NULL REFERENCES members__new(id) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  device     TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  last_ok_at TEXT CHECK (last_ok_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', last_ok_at, '+9 hours')),
  fail_count INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE reminders__new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id  INTEGER NOT NULL REFERENCES members__new(id) ON DELETE CASCADE,
  text       TEXT NOT NULL,
  remind_at  TEXT NOT NULL CHECK (remind_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', remind_at, '+9 hours')),
  url        TEXT,
  created_by INTEGER REFERENCES members__new(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'cancelled')),
  sent_at    TEXT CHECK (sent_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', sent_at, '+9 hours'))
) STRICT;
CREATE TABLE minutes__new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  held_on    TEXT NOT NULL CHECK (held_on IS date(held_on)),
  title      TEXT NOT NULL,
  attendees  TEXT,
  body       TEXT,
  created_by INTEGER REFERENCES members__new(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  transcript TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE minutes_drafts__new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  status     TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'ready', 'failed')),
  held_on    TEXT CHECK (held_on IS date(held_on)),
  attendees  TEXT,
  transcript TEXT NOT NULL,
  draft      TEXT,
  created_by INTEGER REFERENCES members__new(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE tasks__new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  department_id TEXT NOT NULL REFERENCES departments__new(id),
  assignee_id   INTEGER REFERENCES members__new(id),
  due_date      TEXT CHECK (due_date IS date(due_date)),
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
  recurrence    TEXT CHECK (recurrence IN ('daily', 'weekly', 'monthly', 'yearly')),
  notes         TEXT,
  source        TEXT,             -- 取り込み元(notion・grok など)。LINE からなら NULL
  created_by    INTEGER REFERENCES members__new(id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  completed_at  TEXT CHECK (completed_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', completed_at, '+9 hours')),
  minutes_id    INTEGER REFERENCES minutes__new(id),
  kind          TEXT,
  progress      TEXT CHECK (progress IN ('someday', 'todo', 'doing')),
  completed_by  INTEGER REFERENCES members__new(id),
  recurrence_of INTEGER REFERENCES tasks__new(id) ON DELETE SET NULL,  -- 繰り返しで自動で作った回なら、元のタスク
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE task_comments__new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id    INTEGER NOT NULL REFERENCES tasks__new(id) ON DELETE CASCADE,
  member_id  INTEGER REFERENCES members__new(id),
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  author     TEXT
) STRICT;
CREATE TABLE requests__new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  department_id TEXT NOT NULL REFERENCES departments__new(id),
  amount        INTEGER,
  requester_id  INTEGER NOT NULL REFERENCES members__new(id),
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  decided_by    INTEGER REFERENCES members__new(id),
  decided_at    TEXT CHECK (decided_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', decided_at, '+9 hours')),
  note          TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours'))
) STRICT;
CREATE TABLE meeting_items__new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  kind          TEXT NOT NULL CHECK (kind IN ('decision', 'topic')),
  content       TEXT NOT NULL,
  department_id TEXT REFERENCES departments__new(id),
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  held_on       TEXT CHECK (held_on IS date(held_on)),
  source        TEXT,
  created_by    INTEGER REFERENCES members__new(id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  minutes_id    INTEGER REFERENCES minutes__new(id),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE rules__new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  kind          TEXT NOT NULL DEFAULT 'rule' CHECK (kind IN ('rule', 'procedure')),
  title         TEXT NOT NULL,
  body          TEXT NOT NULL,
  department_id TEXT REFERENCES departments__new(id),
  source        TEXT,
  created_by    INTEGER REFERENCES members__new(id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE goals__new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  period_type   TEXT NOT NULL CHECK (period_type IN ('month', 'half', 'year')),
  period        TEXT NOT NULL,
  department_id TEXT REFERENCES departments__new(id),
  kind          TEXT NOT NULL DEFAULT 'goal' CHECK (kind IN ('policy', 'goal')),
  title         TEXT NOT NULL,
  target        TEXT,
  owner_id      INTEGER REFERENCES members__new(id),
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'achieved', 'missed', 'dropped')),
  review        TEXT,
  created_by    INTEGER REFERENCES members__new(id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE feature_requests__new (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  title        TEXT NOT NULL,
  detail       TEXT,
  area         TEXT,
  status       TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'accepted', 'doing', 'done', 'declined')),
  response     TEXT,
  requested_by INTEGER REFERENCES members__new(id),
  via          TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE events__new (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  title           TEXT NOT NULL,
  department_id   TEXT NOT NULL REFERENCES departments__new(id),
  starts_at       TEXT NOT NULL CHECK (starts_at IS date(starts_at) OR starts_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', starts_at, '+9 hours')),   -- 終日は日付だけ
  ends_at         TEXT CHECK (ends_at IS date(ends_at) OR ends_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', ends_at, '+9 hours')),
  location        TEXT,
  for_all         INTEGER NOT NULL DEFAULT 0 CHECK (for_all IN (0, 1)),  -- 1 なら家族全員の予定(参加者は event_participants)
  driver_id       INTEGER REFERENCES members__new(id),
  notes           TEXT,
  source          TEXT,
  created_by      INTEGER REFERENCES members__new(id),
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  kind            TEXT CHECK (kind IN ('nursery', 'dropoff', 'pickup')),
  parent_event_id INTEGER REFERENCES events__new(id),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE event_participants__new (
  event_id  INTEGER NOT NULL REFERENCES events__new(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members__new(id),
  PRIMARY KEY (event_id, member_id)
) STRICT, WITHOUT ROWID;
CREATE TABLE event_invites__new (
  event_id   INTEGER NOT NULL REFERENCES events__new(id) ON DELETE CASCADE,
  email      TEXT NOT NULL,
  sequence   INTEGER NOT NULL DEFAULT 0,
  starts_at  TEXT CHECK (starts_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', starts_at, '+9 hours')),
  ends_at    TEXT CHECK (ends_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', ends_at, '+9 hours')),
  status     TEXT NOT NULL CHECK (status IN ('sent', 'cancelled', 'failed')),
  response   TEXT,
  last_error TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')),
  PRIMARY KEY (event_id, email)
) STRICT;
CREATE TABLE calendars__new (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id      INTEGER NOT NULL REFERENCES members__new(id),
  name           TEXT NOT NULL,
  url            TEXT NOT NULL,
  mask_titles    INTEGER NOT NULL DEFAULT 1,
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  last_synced_at TEXT CHECK (last_synced_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', last_synced_at, '+9 hours')),
  last_error     TEXT,
  event_count    INTEGER,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  title_scope    TEXT NOT NULL DEFAULT 'owner' CHECK (title_scope IN ('none', 'owner', 'family')),
  send_invites   INTEGER NOT NULL DEFAULT 0,
  invite_email   TEXT
) STRICT;
CREATE TABLE ext_events__new (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  calendar_id INTEGER NOT NULL REFERENCES calendars__new(id) ON DELETE CASCADE,
  start_at    TEXT NOT NULL CHECK (start_at IS date(start_at) OR start_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', start_at, '+9 hours')),
  end_at      TEXT NOT NULL CHECK (end_at IS date(end_at) OR end_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', end_at, '+9 hours')),
  all_day     INTEGER NOT NULL DEFAULT 0,
  title       TEXT
) STRICT;
CREATE TABLE lessons__new (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id   INTEGER NOT NULL REFERENCES members__new(id),
  name        TEXT NOT NULL,
  provider    TEXT,
  weekday     INTEGER CHECK (weekday BETWEEN 0 AND 6),
  start_time  TEXT,
  end_time    TEXT,
  fee_monthly INTEGER,
  started_on  TEXT CHECK (started_on IS date(started_on)),
  ended_on    TEXT CHECK (ended_on IS date(ended_on)),
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'ended')),
  contact     TEXT,
  notes       TEXT,
  created_by  INTEGER REFERENCES members__new(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE trips__new (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  destination TEXT,
  start_on    TEXT CHECK (start_on IS date(start_on)),
  end_on      TEXT CHECK (end_on IS date(end_on)),
  status      TEXT NOT NULL DEFAULT 'idea' CHECK (status IN ('idea', 'planned', 'booked', 'done', 'dropped')),
  budget      INTEGER,
  cost        INTEGER,
  members     TEXT,                -- 行く人の名前(家族でない人も入るので文字のまま)
  notes       TEXT,
  album_id    INTEGER REFERENCES albums__new(id) ON DELETE SET NULL,
  event_id    INTEGER REFERENCES events__new(id) ON DELETE SET NULL,
  created_by  INTEGER REFERENCES members__new(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE albums__new (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  title          TEXT NOT NULL,
  description    TEXT,
  cover_photo_id INTEGER REFERENCES photos__new(id) ON DELETE SET NULL,
  event_date     TEXT CHECK (event_date IS date(event_date)),
  department_id  TEXT NOT NULL DEFAULT 'leisure' REFERENCES departments__new(id),
  created_by     INTEGER REFERENCES members__new(id),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE photos__new (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  album_id     INTEGER NOT NULL REFERENCES albums__new(id) ON DELETE CASCADE,
  r2_key       TEXT NOT NULL UNIQUE,
  thumb_key    TEXT,
  kind         TEXT NOT NULL DEFAULT 'image' CHECK (kind IN ('image', 'video')),
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL DEFAULT 0,
  width        INTEGER,
  height       INTEGER,
  file_name    TEXT,
  caption      TEXT,
  taken_at     TEXT CHECK (taken_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', taken_at, '+9 hours')),
  status       TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'ready')),
  uploaded_by  INTEGER REFERENCES members__new(id),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  upload_id    TEXT
) STRICT;
CREATE TABLE photo_comments__new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  photo_id   INTEGER NOT NULL REFERENCES photos__new(id) ON DELETE CASCADE,
  member_id  INTEGER NOT NULL REFERENCES members__new(id),
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  author     TEXT
) STRICT;
CREATE TABLE photo_likes__new (
  photo_id   INTEGER NOT NULL REFERENCES photos__new(id) ON DELETE CASCADE,
  member_id  INTEGER NOT NULL REFERENCES members__new(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  PRIMARY KEY (photo_id, member_id)
) STRICT;
CREATE TABLE album_views__new (
  album_id  INTEGER NOT NULL REFERENCES albums__new(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members__new(id) ON DELETE CASCADE,
  viewed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (viewed_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', viewed_at, '+9 hours')),
  PRIMARY KEY (album_id, member_id)
) STRICT;
CREATE TABLE routines__new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  department_id TEXT NOT NULL REFERENCES departments__new(id),
  title         TEXT NOT NULL,
  instructions  TEXT NOT NULL,
  cadence       TEXT NOT NULL CHECK (cadence IN ('daily', 'weekly', 'biweekly', 'monthly', 'quarterly')),
  next_run_on   TEXT NOT NULL CHECK (next_run_on IS date(next_run_on)),
  last_run_at   TEXT CHECK (last_run_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', last_run_at, '+9 hours')),
  audience      TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'parents')),
  enabled       INTEGER NOT NULL DEFAULT 1,
  created_by    INTEGER REFERENCES members__new(id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  run_weekday   INTEGER,
  run_day       INTEGER,
  run_hour      INTEGER,
  condition     TEXT,
  run_now       INTEGER NOT NULL DEFAULT 0,
  send_line     INTEGER NOT NULL DEFAULT 0,
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE insights__new (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  department_id   TEXT NOT NULL REFERENCES departments__new(id),
  routine_id      INTEGER REFERENCES routines__new(id),
  kind            TEXT NOT NULL DEFAULT 'research' CHECK (kind IN ('research', 'proposal', 'reminder', 'report')),
  title           TEXT NOT NULL,
  summary         TEXT NOT NULL,
  body            TEXT,
  links           TEXT,
  audience        TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'parents')),
  author          TEXT NOT NULL DEFAULT '家庭秘書',
  created_by      INTEGER REFERENCES members__new(id),
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  image_url       TEXT,
  image_checked   INTEGER NOT NULL DEFAULT 0,
  saved_by        INTEGER REFERENCES members__new(id),
  saved_at        TEXT CHECK (saved_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', saved_at, '+9 hours')),
  image_key       TEXT,
  archived_by     INTEGER REFERENCES members__new(id),
  task_id         INTEGER REFERENCES tasks__new(id),
  meeting_item_id INTEGER REFERENCES meeting_items__new(id),
  format          TEXT,
  data            TEXT,
  dismiss_reason  TEXT,
  dismiss_note    TEXT,
  dismissed_at    TEXT CHECK (dismissed_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', dismissed_at, '+9 hours')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE insight_photos__new (
  insight_id INTEGER NOT NULL REFERENCES insights__new(id) ON DELETE CASCADE,
  photo_id   INTEGER NOT NULL REFERENCES photos__new(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,
  PRIMARY KEY (insight_id, position)
) STRICT, WITHOUT ROWID;
CREATE TABLE insight_comments__new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  insight_id INTEGER NOT NULL REFERENCES insights__new(id) ON DELETE CASCADE,
  member_id  INTEGER REFERENCES members__new(id),
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  author     TEXT
) STRICT;
CREATE TABLE routine_runs__new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  routine_id    INTEGER REFERENCES routines__new(id),
  routine_title TEXT NOT NULL,             -- ルーティンを消しても残すための写し
  department_id TEXT REFERENCES departments__new(id),
  run_on        TEXT NOT NULL CHECK (run_on IS date(run_on)),
  trigger       TEXT NOT NULL DEFAULT 'schedule' CHECK (trigger IN ('schedule', 'manual', 'direct')),
  status        TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'posted', 'skipped', 'failed', 'missed')),
  attempts      INTEGER NOT NULL DEFAULT 1,
  requested_at  TEXT CHECK (requested_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', requested_at, '+9 hours')),
  completed_at  TEXT CHECK (completed_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', completed_at, '+9 hours')),
  insight_id    INTEGER REFERENCES insights__new(id),
  reason        TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours'))
) STRICT;
CREATE TABLE feed_comments__new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  item_type  TEXT NOT NULL,
  item_id    INTEGER NOT NULL,
  member_id  INTEGER NOT NULL REFERENCES members__new(id),
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  author     TEXT
) STRICT;
CREATE TABLE feed_hidden__new (
  member_id INTEGER NOT NULL REFERENCES members__new(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL,
  item_id   INTEGER NOT NULL,
  hidden_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (hidden_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', hidden_at, '+9 hours')),
  PRIMARY KEY (member_id, item_type, item_id)
) STRICT;
CREATE TABLE feed_likes__new (
  item_type  TEXT NOT NULL,
  item_id    INTEGER NOT NULL,
  member_id  INTEGER NOT NULL REFERENCES members__new(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  PRIMARY KEY (item_type, item_id, member_id)
) STRICT;
CREATE TABLE baby_kinds__new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  label      TEXT NOT NULL UNIQUE,
  color      TEXT NOT NULL DEFAULT '#8e8e93',
  sort       INTEGER NOT NULL DEFAULT 0,
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours'))
) STRICT;
CREATE TABLE baby_logs__new (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id      INTEGER NOT NULL REFERENCES members__new(id),
  kind           TEXT NOT NULL,          -- breast・formula・sleep・wake・poop など。自分で作った種類は custom
  at             TEXT NOT NULL CHECK (at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', at, '+9 hours')),
  amount_ml      INTEGER,
  left_min       INTEGER,
  right_min      INTEGER,
  value          REAL,
  text           TEXT,
  note           TEXT,
  created_by     INTEGER REFERENCES members__new(id),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  source         TEXT,
  mood           TEXT,
  custom_kind_id INTEGER REFERENCES baby_kinds__new(id),  -- kind = 'custom' のときの種類
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')),
  CHECK ((kind = 'custom') = (custom_kind_id IS NOT NULL))
) STRICT;
CREATE TABLE baby_meal_items__new (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  log_id INTEGER NOT NULL REFERENCES baby_logs__new(id) ON DELETE CASCADE,
  food   TEXT NOT NULL,
  amount TEXT,
  sort   INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE baby_foods__new (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL REFERENCES members__new(id),
  food      TEXT NOT NULL,
  first_on  TEXT NOT NULL CHECK (first_on IS date(first_on)),
  reaction  TEXT NOT NULL DEFAULT 'ok' CHECK (reaction IN ('ok', 'caution', 'allergy')),
  note      TEXT,
  liking    TEXT,
  category  TEXT,
  source    TEXT,
  UNIQUE (member_id, food)
) STRICT;
CREATE TABLE baby_diary__new (
  member_id  INTEGER NOT NULL REFERENCES members__new(id),
  day        TEXT NOT NULL CHECK (day IS date(day)),
  body       TEXT,
  photo_id   INTEGER REFERENCES photos__new(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES members__new(id),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')),
  PRIMARY KEY (member_id, day)
) STRICT;
CREATE TABLE growth_records__new (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id   INTEGER NOT NULL REFERENCES members__new(id),
  measured_on TEXT NOT NULL CHECK (measured_on IS date(measured_on)),
  height_cm   REAL,
  weight_kg   REAL,
  head_cm     REAL,
  notes       TEXT,
  created_by  INTEGER REFERENCES members__new(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  chest_cm    REAL,
  foot_cm     REAL
) STRICT;
CREATE TABLE immunizations__new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id  INTEGER NOT NULL REFERENCES members__new(id),
  code       TEXT NOT NULL,
  name       TEXT NOT NULL,
  done_on    TEXT NOT NULL CHECK (done_on IS date(done_on)),
  facility   TEXT,
  notes      TEXT,
  created_by INTEGER REFERENCES members__new(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours'))
) STRICT;
CREATE TABLE medical_visits__new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id  INTEGER NOT NULL REFERENCES members__new(id),
  visited_on TEXT NOT NULL CHECK (visited_on IS date(visited_on)),
  facility   TEXT,
  reason     TEXT NOT NULL,
  diagnosis  TEXT,
  treatment  TEXT,
  next_visit TEXT CHECK (next_visit IS date(next_visit)),
  cost       INTEGER,
  notes      TEXT,
  created_by INTEGER REFERENCES members__new(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE contacts__new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  kana       TEXT,
  relation   TEXT,
  side       TEXT CHECK (side IN ('husband', 'wife', 'both', 'friend', 'other')),
  household  TEXT,
  birthday   TEXT CHECK (birthday IS date(birthday) OR (length(birthday) = 7 AND substr(birthday, 1, 2) = '--')),  -- 年がわからないときは --MM-DD
  phone      TEXT,
  address    TEXT,
  notes      TEXT,
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_by INTEGER REFERENCES members__new(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE gifts__new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  direction     TEXT NOT NULL CHECK (direction IN ('received', 'given')),
  contact_id    INTEGER REFERENCES contacts__new(id),
  person        TEXT,
  occasion      TEXT,
  item          TEXT NOT NULL,
  amount        INTEGER,
  gift_on       TEXT NOT NULL CHECK (gift_on IS date(gift_on)),
  return_status TEXT NOT NULL DEFAULT 'none' CHECK (return_status IN ('none', 'pending', 'done')),
  return_due    TEXT CHECK (return_due IS date(return_due)),
  return_item   TEXT,
  return_on     TEXT CHECK (return_on IS date(return_on)),
  notes         TEXT,
  created_by    INTEGER REFERENCES members__new(id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE documents__new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  department_id TEXT NOT NULL REFERENCES departments__new(id),
  owner_id      INTEGER REFERENCES members__new(id),
  expires_on    TEXT CHECK (expires_on IS date(expires_on)),
  location      TEXT,
  notes         TEXT,
  source        TEXT,
  created_by    INTEGER REFERENCES members__new(id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE document_files__new (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id  INTEGER NOT NULL REFERENCES documents__new(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL,
  r2_key       TEXT NOT NULL UNIQUE,
  uploaded_by  INTEGER REFERENCES members__new(id),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours'))
) STRICT;
CREATE TABLE home_items__new (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  kind         TEXT NOT NULL CHECK (kind IN ('stock', 'maintenance', 'warranty', 'contract', 'other')),
  name         TEXT NOT NULL,
  place        TEXT,
  due_on       TEXT CHECK (due_on IS date(due_on)),
  cycle_months INTEGER,
  last_done_on TEXT CHECK (last_done_on IS date(last_done_on)),
  note         TEXT,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'done', 'archived')),
  created_by   INTEGER REFERENCES members__new(id),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE meals__new (
  date       TEXT NOT NULL CHECK (date IS date(date)),
  slot       TEXT NOT NULL CHECK (slot IN ('breakfast', 'lunch', 'dinner')),
  menu       TEXT NOT NULL,
  note       TEXT,
  updated_by INTEGER REFERENCES members__new(id),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')),
  PRIMARY KEY (date, slot)
) STRICT;
CREATE TABLE shopping_items__new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  note       TEXT,
  store      TEXT,
  status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'bought')),
  bought_at  TEXT CHECK (bought_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', bought_at, '+9 hours')),
  bought_by  INTEGER REFERENCES members__new(id),
  created_by INTEGER REFERENCES members__new(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours'))
) STRICT;
CREATE TABLE mail_rules__new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  match         TEXT NOT NULL UNIQUE,
  department_id TEXT NOT NULL REFERENCES departments__new(id),
  service       TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours'))
) STRICT;
CREATE TABLE mails__new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id    TEXT UNIQUE,
  from_address  TEXT NOT NULL,
  from_name     TEXT,
  to_address    TEXT NOT NULL,
  subject       TEXT NOT NULL DEFAULT '',
  sent_at       TEXT CHECK (sent_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', sent_at, '+9 hours')),
  body_text     TEXT,
  snippet       TEXT,
  department_id TEXT REFERENCES departments__new(id),
  service       TEXT,
  needs_action  INTEGER NOT NULL DEFAULT 0,
  due_hint      TEXT CHECK (due_hint IS date(due_hint)),
  task_id       INTEGER REFERENCES tasks__new(id),
  status        TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'done', 'archived')),
  received_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (received_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', received_at, '+9 hours'))
) STRICT;
CREATE TABLE nursery_memories__new (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  mail_id     INTEGER REFERENCES mails__new(id),
  member_id   INTEGER REFERENCES members__new(id),
  day         TEXT CHECK (day IS date(day)),
  url         TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'saved', 'failed')),
  tries       INTEGER NOT NULL DEFAULT 0,
  raw_key     TEXT,
  error       TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  fetched_at  TEXT CHECK (fetched_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', fetched_at, '+9 hours')),
  data        TEXT,
  imported_at TEXT CHECK (imported_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', imported_at, '+9 hours')),
  imported    TEXT
) STRICT;
CREATE TABLE chats__new (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('user', 'group', 'room')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours'))
) STRICT;
CREATE TABLE line_messages__new (
  id              INTEGER PRIMARY KEY,
  line_message_id TEXT NOT NULL UNIQUE,
  chat_id         TEXT NOT NULL,
  member_id       INTEGER REFERENCES members__new(id),
  line_user_id    TEXT,
  sender_name     TEXT,
  type            TEXT NOT NULL,
  text            TEXT,
  meta            TEXT,
  quoted_id       TEXT,
  file_name       TEXT,
  content_type    TEXT,
  size            INTEGER,
  r2_key          TEXT,
  media_status    TEXT CHECK (media_status IN ('pending', 'ready', 'failed')),
  media_tries     INTEGER NOT NULL DEFAULT 0,
  photo_id        INTEGER REFERENCES photos__new(id) ON DELETE SET NULL,
  sent_at         TEXT NOT NULL CHECK (sent_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', sent_at, '+9 hours')),
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours'))
) STRICT;
CREATE TABLE fin_accounts__new (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  type        TEXT NOT NULL CHECK (type IN ('bank', 'card', 'cash', 'emoney', 'securities', 'loan', 'other')),
  institution TEXT,
  owner_id    INTEGER REFERENCES members__new(id),
  payment_day INTEGER,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE fin_balances__new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES fin_accounts__new(id),
  date       TEXT NOT NULL CHECK (date IS date(date)),
  balance    INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  UNIQUE (account_id, date)
) STRICT;
CREATE TABLE fin_payee_rules__new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  pattern    TEXT NOT NULL,
  direction  TEXT NOT NULL DEFAULT 'any' CHECK (direction IN ('in', 'out', 'any')),
  category   TEXT NOT NULL,
  note       TEXT,
  created_by INTEGER REFERENCES members__new(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  UNIQUE (pattern, direction)
) STRICT;
CREATE TABLE fin_plans__new (
  month  TEXT NOT NULL CHECK (month IS strftime('%Y-%m', month || '-01')),
  metric TEXT NOT NULL CHECK (metric IN ('income', 'disposable', 'cost', 'savings')),
  amount INTEGER NOT NULL,
  PRIMARY KEY (month, metric)
) STRICT;
CREATE TABLE fin_recurring__new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  category   TEXT NOT NULL,
  amount     INTEGER NOT NULL,
  day        INTEGER NOT NULL DEFAULT 25 CHECK (day BETWEEN 1 AND 31),
  cadence    TEXT NOT NULL DEFAULT 'monthly' CHECK (cadence IN ('monthly', 'bimonthly', 'quarterly', 'yearly')),
  month      INTEGER CHECK (month BETWEEN 1 AND 12),
  account_id INTEGER REFERENCES fin_accounts__new(id),
  starts_on  TEXT CHECK (starts_on IS date(starts_on)),
  ends_on    TEXT CHECK (ends_on IS date(ends_on)),
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  created_by INTEGER REFERENCES members__new(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE fin_transactions__new (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  date        TEXT NOT NULL CHECK (date IS date(date)),
  amount      INTEGER NOT NULL,
  category    TEXT NOT NULL,
  payee       TEXT,
  account_id  INTEGER REFERENCES fin_accounts__new(id),
  memo        TEXT,
  status      TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'unconfirmed')),
  source      TEXT NOT NULL DEFAULT 'manual',
  external_id TEXT UNIQUE,
  mail_id     INTEGER REFERENCES mails__new(id),
  created_by  INTEGER REFERENCES members__new(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE kid_pots__new (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id    INTEGER NOT NULL REFERENCES members__new(id),
  name         TEXT NOT NULL,
  type         TEXT NOT NULL DEFAULT 'bank' CHECK (type IN ('bank', 'insurance', 'investment', 'cash', 'other')),
  institution  TEXT,
  goal_amount  INTEGER,
  goal_date    TEXT CHECK (goal_date IS date(goal_date)),
  goal_label   TEXT,
  monthly_plan INTEGER,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  created_by   INTEGER REFERENCES members__new(id),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE kid_savings__new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  pot_id     INTEGER NOT NULL REFERENCES kid_pots__new(id),
  date       TEXT NOT NULL CHECK (date IS date(date)),
  amount     INTEGER NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'parent' CHECK (kind IN ('gift', 'otoshidama', 'allowance', 'parent', 'interest', 'gain', 'withdrawal', 'other')),
  from_who   TEXT,
  memo       TEXT,
  created_by INTEGER REFERENCES members__new(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours'))
) STRICT;
CREATE TABLE change_log__new (
  id         INTEGER PRIMARY KEY,
  table_name TEXT NOT NULL,
  row_key    TEXT NOT NULL,                 -- 行の id(fin_plans は 月:項目)
  op         TEXT NOT NULL CHECK (op IN ('update', 'delete')),
  old        TEXT NOT NULL,                 -- 前の行(JSON)
  changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (changed_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', changed_at, '+9 hours'))
) STRICT;

-- 行を写す
INSERT INTO departments__new (id, name, scope, sort)
  SELECT id,
    name,
    scope,
    sort
  FROM departments;
INSERT INTO members__new (id, line_user_id, name, role, status, created_at, mcp_token_hash, birth_date, relation, is_admin, avatar_key, updated_at)
  SELECT id,
    line_user_id,
    name,
    role,
    status,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    mcp_token_hash,
    birth_date,
    relation,
    is_admin,
    avatar_key,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM members;
INSERT INTO member_prefs__new (member_id, key, value, updated_at)
  SELECT member_id,
    key,
    value,
    CASE
      WHEN updated_at IS NULL THEN NULL
      WHEN length(updated_at) = 19 AND substr(updated_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')
      WHEN substr(updated_at, 11, 1) = 'T' AND substr(updated_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')
      WHEN length(updated_at) = 16 AND substr(updated_at, 11, 1) = 'T' THEN updated_at || ':00+09:00'
      WHEN length(updated_at) = 19 AND substr(updated_at, 11, 1) = 'T' THEN updated_at || '+09:00'
      ELSE updated_at END
  FROM member_prefs;
INSERT INTO settings__new (key, value)
  SELECT key,
    value
  FROM settings;
INSERT INTO residences__new (id, label, postal_code, address, building, moved_in_on, manager, manager_contact, notes, status, updated_by, updated_at)
  SELECT id,
    label,
    postal_code,
    address,
    building,
    moved_in_on,
    manager,
    manager_contact,
    notes,
    status,
    updated_by,
    CASE
      WHEN updated_at IS NULL THEN NULL
      WHEN length(updated_at) = 19 AND substr(updated_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')
      WHEN substr(updated_at, 11, 1) = 'T' AND substr(updated_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')
      WHEN length(updated_at) = 16 AND substr(updated_at, 11, 1) = 'T' THEN updated_at || ':00+09:00'
      WHEN length(updated_at) = 19 AND substr(updated_at, 11, 1) = 'T' THEN updated_at || '+09:00'
      ELSE updated_at END
  FROM residences;
INSERT INTO context_notes__new (id, category, content, member_id, department_id, pinned, status, source, created_by, created_at, updated_at)
  SELECT id,
    category,
    content,
    member_id,
    department_id,
    pinned,
    status,
    source,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN updated_at IS NULL THEN NULL
      WHEN length(updated_at) = 19 AND substr(updated_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')
      WHEN substr(updated_at, 11, 1) = 'T' AND substr(updated_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')
      WHEN length(updated_at) = 16 AND substr(updated_at, 11, 1) = 'T' THEN updated_at || ':00+09:00'
      WHEN length(updated_at) = 19 AND substr(updated_at, 11, 1) = 'T' THEN updated_at || '+09:00'
      ELSE updated_at END
  FROM context_notes;
INSERT INTO sessions__new (id_hash, member_id, expires_at, created_at)
  SELECT id_hash,
    member_id,
    CASE
      WHEN expires_at IS NULL THEN NULL
      WHEN length(expires_at) = 19 AND substr(expires_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', expires_at, '+9 hours')
      WHEN substr(expires_at, 11, 1) = 'T' AND substr(expires_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', expires_at, '+9 hours')
      WHEN length(expires_at) = 16 AND substr(expires_at, 11, 1) = 'T' THEN expires_at || ':00+09:00'
      WHEN length(expires_at) = 19 AND substr(expires_at, 11, 1) = 'T' THEN expires_at || '+09:00'
      ELSE expires_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM sessions;
INSERT INTO passkeys__new (id, member_id, public_key, alg, sign_count, transports, name, created_at, last_used_at)
  SELECT id,
    member_id,
    public_key,
    alg,
    sign_count,
    transports,
    name,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN last_used_at IS NULL THEN NULL
      WHEN length(last_used_at) = 19 AND substr(last_used_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', last_used_at, '+9 hours')
      WHEN substr(last_used_at, 11, 1) = 'T' AND substr(last_used_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', last_used_at, '+9 hours')
      WHEN length(last_used_at) = 16 AND substr(last_used_at, 11, 1) = 'T' THEN last_used_at || ':00+09:00'
      WHEN length(last_used_at) = 19 AND substr(last_used_at, 11, 1) = 'T' THEN last_used_at || '+09:00'
      ELSE last_used_at END
  FROM passkeys;
INSERT INTO auth_challenges__new (challenge, kind, member_id, expires_at, ip_hash)
  SELECT challenge,
    kind,
    member_id,
    CASE
      WHEN expires_at IS NULL THEN NULL
      WHEN length(expires_at) = 19 AND substr(expires_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', expires_at, '+9 hours')
      WHEN substr(expires_at, 11, 1) = 'T' AND substr(expires_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', expires_at, '+9 hours')
      WHEN length(expires_at) = 16 AND substr(expires_at, 11, 1) = 'T' THEN expires_at || ':00+09:00'
      WHEN length(expires_at) = 19 AND substr(expires_at, 11, 1) = 'T' THEN expires_at || '+09:00'
      ELSE expires_at END,
    ip_hash
  FROM auth_challenges;
INSERT INTO login_links__new (code_hash, member_id, expires_at, used_at, created_at)
  SELECT code_hash,
    member_id,
    CASE
      WHEN expires_at IS NULL THEN NULL
      WHEN length(expires_at) = 19 AND substr(expires_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', expires_at, '+9 hours')
      WHEN substr(expires_at, 11, 1) = 'T' AND substr(expires_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', expires_at, '+9 hours')
      WHEN length(expires_at) = 16 AND substr(expires_at, 11, 1) = 'T' THEN expires_at || ':00+09:00'
      WHEN length(expires_at) = 19 AND substr(expires_at, 11, 1) = 'T' THEN expires_at || '+09:00'
      ELSE expires_at END,
    CASE
      WHEN used_at IS NULL THEN NULL
      WHEN length(used_at) = 19 AND substr(used_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', used_at, '+9 hours')
      WHEN substr(used_at, 11, 1) = 'T' AND substr(used_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', used_at, '+9 hours')
      WHEN length(used_at) = 16 AND substr(used_at, 11, 1) = 'T' THEN used_at || ':00+09:00'
      WHEN length(used_at) = 19 AND substr(used_at, 11, 1) = 'T' THEN used_at || '+09:00'
      ELSE used_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM login_links;
INSERT INTO line_auth__new (state_hash, nonce, verifier, mode, member_id, expires_at, ip_hash)
  SELECT state_hash,
    nonce,
    verifier,
    mode,
    member_id,
    CASE
      WHEN expires_at IS NULL THEN NULL
      WHEN length(expires_at) = 19 AND substr(expires_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', expires_at, '+9 hours')
      WHEN substr(expires_at, 11, 1) = 'T' AND substr(expires_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', expires_at, '+9 hours')
      WHEN length(expires_at) = 16 AND substr(expires_at, 11, 1) = 'T' THEN expires_at || ':00+09:00'
      WHEN length(expires_at) = 19 AND substr(expires_at, 11, 1) = 'T' THEN expires_at || '+09:00'
      ELSE expires_at END,
    ip_hash
  FROM line_auth;
INSERT INTO line_grants__new (id, id_hash, member_id, purpose, status, auto_ready_at, ready_until, approved_by, expires_at, created_at)
  SELECT id,
    id_hash,
    member_id,
    purpose,
    status,
    CASE
      WHEN auto_ready_at IS NULL THEN NULL
      WHEN length(auto_ready_at) = 19 AND substr(auto_ready_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', auto_ready_at, '+9 hours')
      WHEN substr(auto_ready_at, 11, 1) = 'T' AND substr(auto_ready_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', auto_ready_at, '+9 hours')
      WHEN length(auto_ready_at) = 16 AND substr(auto_ready_at, 11, 1) = 'T' THEN auto_ready_at || ':00+09:00'
      WHEN length(auto_ready_at) = 19 AND substr(auto_ready_at, 11, 1) = 'T' THEN auto_ready_at || '+09:00'
      ELSE auto_ready_at END,
    CASE
      WHEN ready_until IS NULL THEN NULL
      WHEN length(ready_until) = 19 AND substr(ready_until, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', ready_until, '+9 hours')
      WHEN substr(ready_until, 11, 1) = 'T' AND substr(ready_until, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', ready_until, '+9 hours')
      WHEN length(ready_until) = 16 AND substr(ready_until, 11, 1) = 'T' THEN ready_until || ':00+09:00'
      WHEN length(ready_until) = 19 AND substr(ready_until, 11, 1) = 'T' THEN ready_until || '+09:00'
      ELSE ready_until END,
    approved_by,
    CASE
      WHEN expires_at IS NULL THEN NULL
      WHEN length(expires_at) = 19 AND substr(expires_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', expires_at, '+9 hours')
      WHEN substr(expires_at, 11, 1) = 'T' AND substr(expires_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', expires_at, '+9 hours')
      WHEN length(expires_at) = 16 AND substr(expires_at, 11, 1) = 'T' THEN expires_at || ':00+09:00'
      WHEN length(expires_at) = 19 AND substr(expires_at, 11, 1) = 'T' THEN expires_at || '+09:00'
      ELSE expires_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM line_grants;
INSERT INTO mcp_clients__new (id, name, token_hash, created_at, identity)
  SELECT id,
    name,
    token_hash,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    identity
  FROM mcp_clients;
INSERT INTO agent_runs__new (token_hash, member_id, purpose, expires_at, created_at)
  SELECT token_hash,
    member_id,
    purpose,
    CASE
      WHEN expires_at IS NULL THEN NULL
      WHEN length(expires_at) = 19 AND substr(expires_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', expires_at, '+9 hours')
      WHEN substr(expires_at, 11, 1) = 'T' AND substr(expires_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', expires_at, '+9 hours')
      WHEN length(expires_at) = 16 AND substr(expires_at, 11, 1) = 'T' THEN expires_at || ':00+09:00'
      WHEN length(expires_at) = 19 AND substr(expires_at, 11, 1) = 'T' THEN expires_at || '+09:00'
      ELSE expires_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM agent_runs;
INSERT INTO tool_calls__new (id, at, via, client, member_id, tool, target_id, ok, error, how)
  SELECT id,
    CASE
      WHEN at IS NULL THEN NULL
      WHEN length(at) = 19 AND substr(at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', at, '+9 hours')
      WHEN substr(at, 11, 1) = 'T' AND substr(at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', at, '+9 hours')
      WHEN length(at) = 16 AND substr(at, 11, 1) = 'T' THEN at || ':00+09:00'
      WHEN length(at) = 19 AND substr(at, 11, 1) = 'T' THEN at || '+09:00'
      ELSE at END,
    via,
    client,
    member_id,
    tool,
    target_id,
    ok,
    error,
    how
  FROM tool_calls;
INSERT INTO notifications__new (id, member_id, kind, title, body, url, dedupe_key, created_at, read_at, pushed_at)
  SELECT id,
    member_id,
    kind,
    title,
    body,
    url,
    dedupe_key,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN read_at IS NULL THEN NULL
      WHEN length(read_at) = 19 AND substr(read_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', read_at, '+9 hours')
      WHEN substr(read_at, 11, 1) = 'T' AND substr(read_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', read_at, '+9 hours')
      WHEN length(read_at) = 16 AND substr(read_at, 11, 1) = 'T' THEN read_at || ':00+09:00'
      WHEN length(read_at) = 19 AND substr(read_at, 11, 1) = 'T' THEN read_at || '+09:00'
      ELSE read_at END,
    CASE
      WHEN pushed_at IS NULL THEN NULL
      WHEN length(pushed_at) = 19 AND substr(pushed_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', pushed_at, '+9 hours')
      WHEN substr(pushed_at, 11, 1) = 'T' AND substr(pushed_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', pushed_at, '+9 hours')
      WHEN length(pushed_at) = 16 AND substr(pushed_at, 11, 1) = 'T' THEN pushed_at || ':00+09:00'
      WHEN length(pushed_at) = 19 AND substr(pushed_at, 11, 1) = 'T' THEN pushed_at || '+09:00'
      ELSE pushed_at END
  FROM notifications;
INSERT INTO push_subscriptions__new (id, member_id, endpoint, p256dh, auth, device, created_at, last_ok_at, fail_count)
  SELECT id,
    member_id,
    endpoint,
    p256dh,
    auth,
    device,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN last_ok_at IS NULL THEN NULL
      WHEN length(last_ok_at) = 19 AND substr(last_ok_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', last_ok_at, '+9 hours')
      WHEN substr(last_ok_at, 11, 1) = 'T' AND substr(last_ok_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', last_ok_at, '+9 hours')
      WHEN length(last_ok_at) = 16 AND substr(last_ok_at, 11, 1) = 'T' THEN last_ok_at || ':00+09:00'
      WHEN length(last_ok_at) = 19 AND substr(last_ok_at, 11, 1) = 'T' THEN last_ok_at || '+09:00'
      ELSE last_ok_at END,
    fail_count
  FROM push_subscriptions;
INSERT INTO reminders__new (id, member_id, text, remind_at, url, created_by, created_at, status, sent_at)
  SELECT id,
    member_id,
    text,
    CASE
      WHEN remind_at IS NULL THEN NULL
      WHEN length(remind_at) = 19 AND substr(remind_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', remind_at, '+9 hours')
      WHEN substr(remind_at, 11, 1) = 'T' AND substr(remind_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', remind_at, '+9 hours')
      WHEN length(remind_at) = 16 AND substr(remind_at, 11, 1) = 'T' THEN remind_at || ':00+09:00'
      WHEN length(remind_at) = 19 AND substr(remind_at, 11, 1) = 'T' THEN remind_at || '+09:00'
      ELSE remind_at END,
    url,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    status,
    CASE
      WHEN sent_at IS NULL THEN NULL
      WHEN length(sent_at) = 19 AND substr(sent_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', sent_at, '+9 hours')
      WHEN substr(sent_at, 11, 1) = 'T' AND substr(sent_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', sent_at, '+9 hours')
      WHEN length(sent_at) = 16 AND substr(sent_at, 11, 1) = 'T' THEN sent_at || ':00+09:00'
      WHEN length(sent_at) = 19 AND substr(sent_at, 11, 1) = 'T' THEN sent_at || '+09:00'
      ELSE sent_at END
  FROM reminders;
INSERT INTO minutes__new (id, held_on, title, attendees, body, created_by, created_at, transcript, updated_at)
  SELECT id,
    held_on,
    title,
    attendees,
    body,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    transcript,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM minutes;
INSERT INTO minutes_drafts__new (id, status, held_on, attendees, transcript, draft, created_by, created_at, updated_at)
  SELECT id,
    status,
    held_on,
    attendees,
    transcript,
    draft,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN updated_at IS NULL THEN NULL
      WHEN length(updated_at) = 19 AND substr(updated_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')
      WHEN substr(updated_at, 11, 1) = 'T' AND substr(updated_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')
      WHEN length(updated_at) = 16 AND substr(updated_at, 11, 1) = 'T' THEN updated_at || ':00+09:00'
      WHEN length(updated_at) = 19 AND substr(updated_at, 11, 1) = 'T' THEN updated_at || '+09:00'
      ELSE updated_at END
  FROM minutes_drafts;
INSERT INTO tasks__new (id, title, department_id, assignee_id, due_date, status, recurrence, notes, source, created_by, created_at, completed_at, minutes_id, kind, progress, completed_by, recurrence_of, updated_at)
  SELECT id,
    title,
    department_id,
    assignee_id,
    due_date,
    status,
    recurrence,
    notes,
    CASE WHEN source LIKE 'recurrence:%' THEN NULL ELSE source END,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN completed_at IS NULL THEN NULL
      WHEN length(completed_at) = 19 AND substr(completed_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', completed_at, '+9 hours')
      WHEN substr(completed_at, 11, 1) = 'T' AND substr(completed_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', completed_at, '+9 hours')
      WHEN length(completed_at) = 16 AND substr(completed_at, 11, 1) = 'T' THEN completed_at || ':00+09:00'
      WHEN length(completed_at) = 19 AND substr(completed_at, 11, 1) = 'T' THEN completed_at || '+09:00'
      ELSE completed_at END,
    minutes_id,
    kind,
    progress,
    completed_by,
    CASE WHEN source LIKE 'recurrence:%' THEN (SELECT x.id FROM tasks x WHERE x.id = CAST(substr(tasks.source, 12) AS INTEGER)) END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM tasks;
INSERT INTO task_comments__new (id, task_id, member_id, body, created_at, author)
  SELECT id,
    task_id,
    member_id,
    body,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    author
  FROM task_comments;
INSERT INTO requests__new (id, title, department_id, amount, requester_id, status, decided_by, decided_at, note, created_at)
  SELECT id,
    title,
    department_id,
    amount,
    requester_id,
    status,
    decided_by,
    CASE
      WHEN decided_at IS NULL THEN NULL
      WHEN length(decided_at) = 19 AND substr(decided_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', decided_at, '+9 hours')
      WHEN substr(decided_at, 11, 1) = 'T' AND substr(decided_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', decided_at, '+9 hours')
      WHEN length(decided_at) = 16 AND substr(decided_at, 11, 1) = 'T' THEN decided_at || ':00+09:00'
      WHEN length(decided_at) = 19 AND substr(decided_at, 11, 1) = 'T' THEN decided_at || '+09:00'
      ELSE decided_at END,
    note,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM requests;
INSERT INTO meeting_items__new (id, kind, content, department_id, status, held_on, source, created_by, created_at, minutes_id, updated_at)
  SELECT id,
    kind,
    content,
    department_id,
    status,
    held_on,
    source,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    minutes_id,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM meeting_items;
INSERT INTO rules__new (id, kind, title, body, department_id, source, created_by, created_at, updated_at)
  SELECT id,
    kind,
    title,
    body,
    department_id,
    source,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM rules;
INSERT INTO goals__new (id, period_type, period, department_id, kind, title, target, owner_id, status, review, created_by, created_at, updated_at)
  SELECT id,
    period_type,
    period,
    department_id,
    kind,
    title,
    target,
    owner_id,
    status,
    review,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM goals;
INSERT INTO feature_requests__new (id, title, detail, area, status, response, requested_by, via, created_at, updated_at)
  SELECT id,
    title,
    detail,
    area,
    status,
    response,
    requested_by,
    via,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN updated_at IS NULL THEN NULL
      WHEN length(updated_at) = 19 AND substr(updated_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')
      WHEN substr(updated_at, 11, 1) = 'T' AND substr(updated_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')
      WHEN length(updated_at) = 16 AND substr(updated_at, 11, 1) = 'T' THEN updated_at || ':00+09:00'
      WHEN length(updated_at) = 19 AND substr(updated_at, 11, 1) = 'T' THEN updated_at || '+09:00'
      ELSE updated_at END
  FROM feature_requests;
INSERT INTO events__new (id, title, department_id, starts_at, ends_at, location, for_all, driver_id, notes, source, created_by, created_at, kind, parent_event_id, updated_at)
  SELECT id,
    title,
    department_id,
    CASE
      WHEN starts_at IS NULL THEN NULL
      WHEN length(starts_at) = 19 AND substr(starts_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', starts_at, '+9 hours')
      WHEN substr(starts_at, 11, 1) = 'T' AND substr(starts_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', starts_at, '+9 hours')
      WHEN length(starts_at) = 16 AND substr(starts_at, 11, 1) = 'T' THEN starts_at || ':00+09:00'
      WHEN length(starts_at) = 19 AND substr(starts_at, 11, 1) = 'T' THEN starts_at || '+09:00'
      WHEN length(starts_at) = 10 THEN starts_at
      ELSE starts_at END,
    CASE
      WHEN ends_at IS NULL THEN NULL
      WHEN length(ends_at) = 19 AND substr(ends_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', ends_at, '+9 hours')
      WHEN substr(ends_at, 11, 1) = 'T' AND substr(ends_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', ends_at, '+9 hours')
      WHEN length(ends_at) = 16 AND substr(ends_at, 11, 1) = 'T' THEN ends_at || ':00+09:00'
      WHEN length(ends_at) = 19 AND substr(ends_at, 11, 1) = 'T' THEN ends_at || '+09:00'
      WHEN length(ends_at) = 10 THEN ends_at
      ELSE ends_at END,
    location,
    CASE WHEN participant_ids IS NULL OR trim(participant_ids) IN ('', '[]') THEN 1 ELSE 0 END,
    driver_id,
    notes,
    source,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    kind,
    parent_event_id,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM events;
INSERT INTO event_participants__new (event_id, member_id)
  SELECT DISTINCT e.id, CAST(j.value AS INTEGER) FROM events e, json_each(e.participant_ids) j WHERE json_valid(e.participant_ids);
INSERT INTO event_invites__new (event_id, email, sequence, starts_at, ends_at, status, response, last_error, updated_at)
  SELECT event_id,
    email,
    sequence,
    CASE
      WHEN starts_at IS NULL THEN NULL
      WHEN length(starts_at) = 19 AND substr(starts_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', starts_at, '+9 hours')
      WHEN substr(starts_at, 11, 1) = 'T' AND substr(starts_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', starts_at, '+9 hours')
      WHEN length(starts_at) = 16 AND substr(starts_at, 11, 1) = 'T' THEN starts_at || ':00+09:00'
      WHEN length(starts_at) = 19 AND substr(starts_at, 11, 1) = 'T' THEN starts_at || '+09:00'
      ELSE starts_at END,
    CASE
      WHEN ends_at IS NULL THEN NULL
      WHEN length(ends_at) = 19 AND substr(ends_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', ends_at, '+9 hours')
      WHEN substr(ends_at, 11, 1) = 'T' AND substr(ends_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', ends_at, '+9 hours')
      WHEN length(ends_at) = 16 AND substr(ends_at, 11, 1) = 'T' THEN ends_at || ':00+09:00'
      WHEN length(ends_at) = 19 AND substr(ends_at, 11, 1) = 'T' THEN ends_at || '+09:00'
      ELSE ends_at END,
    status,
    response,
    last_error,
    CASE
      WHEN updated_at IS NULL THEN NULL
      WHEN length(updated_at) = 19 AND substr(updated_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')
      WHEN substr(updated_at, 11, 1) = 'T' AND substr(updated_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')
      WHEN length(updated_at) = 16 AND substr(updated_at, 11, 1) = 'T' THEN updated_at || ':00+09:00'
      WHEN length(updated_at) = 19 AND substr(updated_at, 11, 1) = 'T' THEN updated_at || '+09:00'
      ELSE updated_at END
  FROM event_invites;
INSERT INTO calendars__new (id, member_id, name, url, mask_titles, status, last_synced_at, last_error, event_count, created_at, title_scope, send_invites, invite_email)
  SELECT id,
    member_id,
    name,
    url,
    mask_titles,
    status,
    CASE
      WHEN last_synced_at IS NULL THEN NULL
      WHEN length(last_synced_at) = 19 AND substr(last_synced_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', last_synced_at, '+9 hours')
      WHEN substr(last_synced_at, 11, 1) = 'T' AND substr(last_synced_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', last_synced_at, '+9 hours')
      WHEN length(last_synced_at) = 16 AND substr(last_synced_at, 11, 1) = 'T' THEN last_synced_at || ':00+09:00'
      WHEN length(last_synced_at) = 19 AND substr(last_synced_at, 11, 1) = 'T' THEN last_synced_at || '+09:00'
      ELSE last_synced_at END,
    last_error,
    event_count,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    title_scope,
    send_invites,
    invite_email
  FROM calendars;
INSERT INTO ext_events__new (id, calendar_id, start_at, end_at, all_day, title)
  SELECT id,
    calendar_id,
    CASE
      WHEN start_at IS NULL THEN NULL
      WHEN length(start_at) = 19 AND substr(start_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', start_at, '+9 hours')
      WHEN substr(start_at, 11, 1) = 'T' AND substr(start_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', start_at, '+9 hours')
      WHEN length(start_at) = 16 AND substr(start_at, 11, 1) = 'T' THEN start_at || ':00+09:00'
      WHEN length(start_at) = 19 AND substr(start_at, 11, 1) = 'T' THEN start_at || '+09:00'
      WHEN length(start_at) = 10 THEN start_at
      ELSE start_at END,
    CASE
      WHEN end_at IS NULL THEN NULL
      WHEN length(end_at) = 19 AND substr(end_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', end_at, '+9 hours')
      WHEN substr(end_at, 11, 1) = 'T' AND substr(end_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', end_at, '+9 hours')
      WHEN length(end_at) = 16 AND substr(end_at, 11, 1) = 'T' THEN end_at || ':00+09:00'
      WHEN length(end_at) = 19 AND substr(end_at, 11, 1) = 'T' THEN end_at || '+09:00'
      WHEN length(end_at) = 10 THEN end_at
      ELSE end_at END,
    all_day,
    title
  FROM ext_events;
INSERT INTO lessons__new (id, member_id, name, provider, weekday, start_time, end_time, fee_monthly, started_on, ended_on, status, contact, notes, created_by, created_at, updated_at)
  SELECT id,
    member_id,
    name,
    provider,
    weekday,
    start_time,
    end_time,
    fee_monthly,
    started_on,
    ended_on,
    status,
    contact,
    notes,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM lessons;
INSERT INTO trips__new (id, title, destination, start_on, end_on, status, budget, cost, members, notes, album_id, event_id, created_by, created_at, updated_at)
  SELECT id,
    title,
    destination,
    start_on,
    end_on,
    status,
    budget,
    cost,
    members,
    notes,
    album_id,
    event_id,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM trips;
INSERT INTO albums__new (id, title, description, cover_photo_id, event_date, department_id, created_by, created_at, updated_at)
  SELECT id,
    title,
    description,
    cover_photo_id,
    event_date,
    department_id,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN updated_at IS NULL THEN NULL
      WHEN length(updated_at) = 19 AND substr(updated_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')
      WHEN substr(updated_at, 11, 1) = 'T' AND substr(updated_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')
      WHEN length(updated_at) = 16 AND substr(updated_at, 11, 1) = 'T' THEN updated_at || ':00+09:00'
      WHEN length(updated_at) = 19 AND substr(updated_at, 11, 1) = 'T' THEN updated_at || '+09:00'
      ELSE updated_at END
  FROM albums;
INSERT INTO photos__new (id, album_id, r2_key, thumb_key, kind, content_type, size, width, height, file_name, caption, taken_at, status, uploaded_by, created_at, upload_id)
  SELECT id,
    album_id,
    r2_key,
    thumb_key,
    kind,
    content_type,
    size,
    width,
    height,
    file_name,
    caption,
    CASE
      WHEN taken_at IS NULL THEN NULL
      WHEN length(taken_at) = 19 AND substr(taken_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', taken_at, '+9 hours')
      WHEN substr(taken_at, 11, 1) = 'T' AND substr(taken_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', taken_at, '+9 hours')
      WHEN length(taken_at) = 16 AND substr(taken_at, 11, 1) = 'T' THEN taken_at || ':00+09:00'
      WHEN length(taken_at) = 19 AND substr(taken_at, 11, 1) = 'T' THEN taken_at || '+09:00'
      ELSE taken_at END,
    status,
    uploaded_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    upload_id
  FROM photos;
INSERT INTO photo_comments__new (id, photo_id, member_id, body, created_at, author)
  SELECT id,
    photo_id,
    member_id,
    body,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    author
  FROM photo_comments;
INSERT INTO photo_likes__new (photo_id, member_id, created_at)
  SELECT photo_id,
    member_id,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM photo_likes;
INSERT INTO album_views__new (album_id, member_id, viewed_at)
  SELECT album_id,
    member_id,
    CASE
      WHEN viewed_at IS NULL THEN NULL
      WHEN length(viewed_at) = 19 AND substr(viewed_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', viewed_at, '+9 hours')
      WHEN substr(viewed_at, 11, 1) = 'T' AND substr(viewed_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', viewed_at, '+9 hours')
      WHEN length(viewed_at) = 16 AND substr(viewed_at, 11, 1) = 'T' THEN viewed_at || ':00+09:00'
      WHEN length(viewed_at) = 19 AND substr(viewed_at, 11, 1) = 'T' THEN viewed_at || '+09:00'
      ELSE viewed_at END
  FROM album_views;
INSERT INTO routines__new (id, department_id, title, instructions, cadence, next_run_on, last_run_at, audience, enabled, created_by, created_at, run_weekday, run_day, run_hour, condition, run_now, send_line, updated_at)
  SELECT id,
    department_id,
    title,
    instructions,
    cadence,
    next_run_on,
    CASE
      WHEN last_run_at IS NULL THEN NULL
      WHEN length(last_run_at) = 19 AND substr(last_run_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', last_run_at, '+9 hours')
      WHEN substr(last_run_at, 11, 1) = 'T' AND substr(last_run_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', last_run_at, '+9 hours')
      WHEN length(last_run_at) = 16 AND substr(last_run_at, 11, 1) = 'T' THEN last_run_at || ':00+09:00'
      WHEN length(last_run_at) = 19 AND substr(last_run_at, 11, 1) = 'T' THEN last_run_at || '+09:00'
      ELSE last_run_at END,
    audience,
    enabled,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    run_weekday,
    run_day,
    run_hour,
    condition,
    run_now,
    send_line,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM routines;
INSERT INTO insights__new (id, department_id, routine_id, kind, title, summary, body, links, audience, author, created_by, status, created_at, image_url, image_checked, saved_by, saved_at, image_key, archived_by, task_id, meeting_item_id, format, data, dismiss_reason, dismiss_note, dismissed_at, updated_at)
  SELECT id,
    department_id,
    routine_id,
    kind,
    title,
    summary,
    body,
    links,
    audience,
    author,
    created_by,
    status,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    image_url,
    image_checked,
    saved_by,
    CASE
      WHEN saved_at IS NULL THEN NULL
      WHEN length(saved_at) = 19 AND substr(saved_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', saved_at, '+9 hours')
      WHEN substr(saved_at, 11, 1) = 'T' AND substr(saved_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', saved_at, '+9 hours')
      WHEN length(saved_at) = 16 AND substr(saved_at, 11, 1) = 'T' THEN saved_at || ':00+09:00'
      WHEN length(saved_at) = 19 AND substr(saved_at, 11, 1) = 'T' THEN saved_at || '+09:00'
      ELSE saved_at END,
    image_key,
    archived_by,
    task_id,
    meeting_item_id,
    format,
    data,
    dismiss_reason,
    dismiss_note,
    CASE
      WHEN dismissed_at IS NULL THEN NULL
      WHEN length(dismissed_at) = 19 AND substr(dismissed_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', dismissed_at, '+9 hours')
      WHEN substr(dismissed_at, 11, 1) = 'T' AND substr(dismissed_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', dismissed_at, '+9 hours')
      WHEN length(dismissed_at) = 16 AND substr(dismissed_at, 11, 1) = 'T' THEN dismissed_at || ':00+09:00'
      WHEN length(dismissed_at) = 19 AND substr(dismissed_at, 11, 1) = 'T' THEN dismissed_at || '+09:00'
      ELSE dismissed_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM insights;
INSERT INTO insight_photos__new (insight_id, photo_id, position)
  SELECT i.id, CAST(j.value AS INTEGER), CAST(j.key AS INTEGER) FROM insights i, json_each(i.photo_ids) j WHERE i.photo_ids IS NOT NULL AND json_valid(i.photo_ids) AND CAST(j.value AS INTEGER) IN (SELECT id FROM photos);
INSERT INTO insight_comments__new (id, insight_id, member_id, body, created_at, author)
  SELECT id,
    insight_id,
    member_id,
    body,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    author
  FROM insight_comments;
INSERT INTO routine_runs__new (id, routine_id, routine_title, department_id, run_on, trigger, status, attempts, requested_at, completed_at, insight_id, reason, created_at)
  SELECT id,
    routine_id,
    routine_title,
    department_id,
    run_on,
    trigger,
    status,
    attempts,
    CASE
      WHEN requested_at IS NULL THEN NULL
      WHEN length(requested_at) = 19 AND substr(requested_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', requested_at, '+9 hours')
      WHEN substr(requested_at, 11, 1) = 'T' AND substr(requested_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', requested_at, '+9 hours')
      WHEN length(requested_at) = 16 AND substr(requested_at, 11, 1) = 'T' THEN requested_at || ':00+09:00'
      WHEN length(requested_at) = 19 AND substr(requested_at, 11, 1) = 'T' THEN requested_at || '+09:00'
      ELSE requested_at END,
    CASE
      WHEN completed_at IS NULL THEN NULL
      WHEN length(completed_at) = 19 AND substr(completed_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', completed_at, '+9 hours')
      WHEN substr(completed_at, 11, 1) = 'T' AND substr(completed_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', completed_at, '+9 hours')
      WHEN length(completed_at) = 16 AND substr(completed_at, 11, 1) = 'T' THEN completed_at || ':00+09:00'
      WHEN length(completed_at) = 19 AND substr(completed_at, 11, 1) = 'T' THEN completed_at || '+09:00'
      ELSE completed_at END,
    insight_id,
    reason,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM routine_runs;
INSERT INTO feed_comments__new (id, item_type, item_id, member_id, body, created_at, author)
  SELECT id,
    item_type,
    item_id,
    member_id,
    body,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    author
  FROM feed_comments;
INSERT INTO feed_hidden__new (member_id, item_type, item_id, hidden_at)
  SELECT member_id,
    item_type,
    item_id,
    CASE
      WHEN hidden_at IS NULL THEN NULL
      WHEN length(hidden_at) = 19 AND substr(hidden_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', hidden_at, '+9 hours')
      WHEN substr(hidden_at, 11, 1) = 'T' AND substr(hidden_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', hidden_at, '+9 hours')
      WHEN length(hidden_at) = 16 AND substr(hidden_at, 11, 1) = 'T' THEN hidden_at || ':00+09:00'
      WHEN length(hidden_at) = 19 AND substr(hidden_at, 11, 1) = 'T' THEN hidden_at || '+09:00'
      ELSE hidden_at END
  FROM feed_hidden;
INSERT INTO feed_likes__new (item_type, item_id, member_id, created_at)
  SELECT CASE WHEN th LIKE 'feed:%' THEN substr(th, 6, instr(substr(th, 6), ':') - 1) ELSE substr(th, 1, instr(th, ':') - 1) END,
      CAST(CASE WHEN th LIKE 'feed:%' THEN substr(substr(th, 6), instr(substr(th, 6), ':') + 1) ELSE substr(th, instr(th, ':') + 1) END AS INTEGER),
      member_id, CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END FROM feed_likes WHERE th LIKE '%:%';
INSERT INTO baby_kinds__new (id, label, color, sort, status, created_at)
  SELECT id,
    label,
    color,
    sort,
    status,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM baby_kinds;
INSERT INTO baby_logs__new (id, member_id, kind, at, amount_ml, left_min, right_min, value, text, note, created_by, created_at, source, mood, custom_kind_id, updated_at)
  SELECT id,
    member_id,
    CASE WHEN kind LIKE 'custom:%' THEN 'custom' ELSE kind END,
    CASE
      WHEN at IS NULL THEN NULL
      WHEN length(at) = 19 AND substr(at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', at, '+9 hours')
      WHEN substr(at, 11, 1) = 'T' AND substr(at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', at, '+9 hours')
      WHEN length(at) = 16 AND substr(at, 11, 1) = 'T' THEN at || ':00+09:00'
      WHEN length(at) = 19 AND substr(at, 11, 1) = 'T' THEN at || '+09:00'
      ELSE at END,
    amount_ml,
    left_min,
    right_min,
    value,
    text,
    note,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    source,
    mood,
    CASE WHEN kind LIKE 'custom:%' THEN CAST(substr(kind, 8) AS INTEGER) END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM baby_logs;
INSERT INTO baby_meal_items__new (id, log_id, food, amount, sort)
  SELECT id,
    log_id,
    food,
    amount,
    sort
  FROM baby_meal_items;
INSERT INTO baby_foods__new (id, member_id, food, first_on, reaction, note, liking, category, source)
  SELECT id,
    member_id,
    food,
    first_on,
    reaction,
    note,
    liking,
    category,
    source
  FROM baby_foods;
INSERT INTO baby_diary__new (member_id, day, body, photo_id, updated_by, updated_at)
  SELECT member_id,
    day,
    body,
    photo_id,
    updated_by,
    CASE
      WHEN updated_at IS NULL THEN NULL
      WHEN length(updated_at) = 19 AND substr(updated_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')
      WHEN substr(updated_at, 11, 1) = 'T' AND substr(updated_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')
      WHEN length(updated_at) = 16 AND substr(updated_at, 11, 1) = 'T' THEN updated_at || ':00+09:00'
      WHEN length(updated_at) = 19 AND substr(updated_at, 11, 1) = 'T' THEN updated_at || '+09:00'
      ELSE updated_at END
  FROM baby_diary;
INSERT INTO growth_records__new (id, member_id, measured_on, height_cm, weight_kg, head_cm, notes, created_by, created_at, chest_cm, foot_cm)
  SELECT id,
    member_id,
    measured_on,
    height_cm,
    weight_kg,
    head_cm,
    notes,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    chest_cm,
    foot_cm
  FROM growth_records;
INSERT INTO immunizations__new (id, member_id, code, name, done_on, facility, notes, created_by, created_at)
  SELECT id,
    member_id,
    code,
    name,
    done_on,
    facility,
    notes,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM immunizations;
INSERT INTO medical_visits__new (id, member_id, visited_on, facility, reason, diagnosis, treatment, next_visit, cost, notes, created_by, created_at, updated_at)
  SELECT id,
    member_id,
    visited_on,
    facility,
    reason,
    diagnosis,
    treatment,
    next_visit,
    cost,
    notes,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM medical_visits;
INSERT INTO contacts__new (id, name, kana, relation, side, household, birthday, phone, address, notes, status, created_by, created_at, updated_at)
  SELECT id,
    name,
    kana,
    relation,
    side,
    household,
    CASE
      WHEN birthday IS NULL THEN NULL
      WHEN length(birthday) = 19 AND substr(birthday, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', birthday, '+9 hours')
      WHEN substr(birthday, 11, 1) = 'T' AND substr(birthday, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', birthday, '+9 hours')
      WHEN length(birthday) = 16 AND substr(birthday, 11, 1) = 'T' THEN birthday || ':00+09:00'
      WHEN length(birthday) = 19 AND substr(birthday, 11, 1) = 'T' THEN birthday || '+09:00'
      WHEN length(birthday) = 10 THEN birthday
      ELSE birthday END,
    phone,
    address,
    notes,
    status,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM contacts;
INSERT INTO gifts__new (id, direction, contact_id, person, occasion, item, amount, gift_on, return_status, return_due, return_item, return_on, notes, created_by, created_at, updated_at)
  SELECT id,
    direction,
    contact_id,
    person,
    occasion,
    item,
    amount,
    gift_on,
    return_status,
    return_due,
    return_item,
    return_on,
    notes,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM gifts;
INSERT INTO documents__new (id, title, department_id, owner_id, expires_on, location, notes, source, created_by, created_at, updated_at)
  SELECT id,
    title,
    department_id,
    owner_id,
    expires_on,
    location,
    notes,
    source,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM documents;
INSERT INTO document_files__new (id, document_id, name, content_type, size, r2_key, uploaded_by, created_at)
  SELECT id,
    document_id,
    name,
    content_type,
    size,
    r2_key,
    uploaded_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM document_files;
INSERT INTO home_items__new (id, kind, name, place, due_on, cycle_months, last_done_on, note, status, created_by, created_at, updated_at)
  SELECT id,
    kind,
    name,
    place,
    due_on,
    cycle_months,
    last_done_on,
    note,
    status,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM home_items;
INSERT INTO meals__new (date, slot, menu, note, updated_by, updated_at)
  SELECT date,
    slot,
    menu,
    note,
    updated_by,
    CASE
      WHEN updated_at IS NULL THEN NULL
      WHEN length(updated_at) = 19 AND substr(updated_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')
      WHEN substr(updated_at, 11, 1) = 'T' AND substr(updated_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', updated_at, '+9 hours')
      WHEN length(updated_at) = 16 AND substr(updated_at, 11, 1) = 'T' THEN updated_at || ':00+09:00'
      WHEN length(updated_at) = 19 AND substr(updated_at, 11, 1) = 'T' THEN updated_at || '+09:00'
      ELSE updated_at END
  FROM meals;
INSERT INTO shopping_items__new (id, name, note, store, status, bought_at, bought_by, created_by, created_at)
  SELECT id,
    name,
    note,
    store,
    status,
    CASE
      WHEN bought_at IS NULL THEN NULL
      WHEN length(bought_at) = 19 AND substr(bought_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', bought_at, '+9 hours')
      WHEN substr(bought_at, 11, 1) = 'T' AND substr(bought_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', bought_at, '+9 hours')
      WHEN length(bought_at) = 16 AND substr(bought_at, 11, 1) = 'T' THEN bought_at || ':00+09:00'
      WHEN length(bought_at) = 19 AND substr(bought_at, 11, 1) = 'T' THEN bought_at || '+09:00'
      ELSE bought_at END,
    bought_by,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM shopping_items;
INSERT INTO mail_rules__new (id, match, department_id, service, created_at)
  SELECT id,
    match,
    department_id,
    service,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM mail_rules;
INSERT INTO mails__new (id, message_id, from_address, from_name, to_address, subject, sent_at, body_text, snippet, department_id, service, needs_action, due_hint, task_id, status, received_at)
  SELECT id,
    message_id,
    from_address,
    from_name,
    to_address,
    subject,
    CASE
      WHEN sent_at IS NULL THEN NULL
      WHEN length(sent_at) = 19 AND substr(sent_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', sent_at, '+9 hours')
      WHEN substr(sent_at, 11, 1) = 'T' AND substr(sent_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', sent_at, '+9 hours')
      WHEN length(sent_at) = 16 AND substr(sent_at, 11, 1) = 'T' THEN sent_at || ':00+09:00'
      WHEN length(sent_at) = 19 AND substr(sent_at, 11, 1) = 'T' THEN sent_at || '+09:00'
      ELSE sent_at END,
    body_text,
    snippet,
    department_id,
    service,
    needs_action,
    due_hint,
    task_id,
    status,
    CASE
      WHEN received_at IS NULL THEN NULL
      WHEN length(received_at) = 19 AND substr(received_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', received_at, '+9 hours')
      WHEN substr(received_at, 11, 1) = 'T' AND substr(received_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', received_at, '+9 hours')
      WHEN length(received_at) = 16 AND substr(received_at, 11, 1) = 'T' THEN received_at || ':00+09:00'
      WHEN length(received_at) = 19 AND substr(received_at, 11, 1) = 'T' THEN received_at || '+09:00'
      ELSE received_at END
  FROM mails;
INSERT INTO nursery_memories__new (id, mail_id, member_id, day, url, status, tries, raw_key, error, created_at, fetched_at, data, imported_at, imported)
  SELECT id,
    mail_id,
    member_id,
    day,
    url,
    status,
    tries,
    raw_key,
    error,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN fetched_at IS NULL THEN NULL
      WHEN length(fetched_at) = 19 AND substr(fetched_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', fetched_at, '+9 hours')
      WHEN substr(fetched_at, 11, 1) = 'T' AND substr(fetched_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', fetched_at, '+9 hours')
      WHEN length(fetched_at) = 16 AND substr(fetched_at, 11, 1) = 'T' THEN fetched_at || ':00+09:00'
      WHEN length(fetched_at) = 19 AND substr(fetched_at, 11, 1) = 'T' THEN fetched_at || '+09:00'
      ELSE fetched_at END,
    data,
    CASE
      WHEN imported_at IS NULL THEN NULL
      WHEN length(imported_at) = 19 AND substr(imported_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', imported_at, '+9 hours')
      WHEN substr(imported_at, 11, 1) = 'T' AND substr(imported_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', imported_at, '+9 hours')
      WHEN length(imported_at) = 16 AND substr(imported_at, 11, 1) = 'T' THEN imported_at || ':00+09:00'
      WHEN length(imported_at) = 19 AND substr(imported_at, 11, 1) = 'T' THEN imported_at || '+09:00'
      ELSE imported_at END,
    imported
  FROM nursery_memories;
INSERT INTO chats__new (id, kind, created_at)
  SELECT id,
    kind,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM chats;
INSERT INTO line_messages__new (id, line_message_id, chat_id, member_id, line_user_id, sender_name, type, text, meta, quoted_id, file_name, content_type, size, r2_key, media_status, media_tries, photo_id, sent_at, created_at)
  SELECT id,
    line_message_id,
    chat_id,
    member_id,
    line_user_id,
    sender_name,
    type,
    text,
    meta,
    quoted_id,
    file_name,
    content_type,
    size,
    r2_key,
    media_status,
    media_tries,
    photo_id,
    CASE
      WHEN sent_at IS NULL THEN NULL
      WHEN length(sent_at) = 19 AND substr(sent_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', sent_at, '+9 hours')
      WHEN substr(sent_at, 11, 1) = 'T' AND substr(sent_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', sent_at, '+9 hours')
      WHEN length(sent_at) = 16 AND substr(sent_at, 11, 1) = 'T' THEN sent_at || ':00+09:00'
      WHEN length(sent_at) = 19 AND substr(sent_at, 11, 1) = 'T' THEN sent_at || '+09:00'
      ELSE sent_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM line_messages;
INSERT INTO fin_accounts__new (id, name, type, institution, owner_id, payment_day, status, created_at, updated_at)
  SELECT id,
    name,
    type,
    institution,
    owner_id,
    payment_day,
    status,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM fin_accounts;
INSERT INTO fin_balances__new (id, account_id, date, balance, created_at)
  SELECT id,
    account_id,
    date,
    balance,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM fin_balances;
INSERT INTO fin_payee_rules__new (id, pattern, direction, category, note, created_by, created_at)
  SELECT id,
    pattern,
    direction,
    category,
    note,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM fin_payee_rules;
INSERT INTO fin_plans__new (month, metric, amount)
  SELECT month,
    metric,
    amount
  FROM fin_plans;
INSERT INTO fin_recurring__new (id, name, category, amount, day, cadence, month, account_id, starts_on, ends_on, status, created_by, created_at, updated_at)
  SELECT id,
    name,
    category,
    amount,
    day,
    cadence,
    month,
    account_id,
    starts_on,
    ends_on,
    status,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM fin_recurring;
INSERT INTO fin_transactions__new (id, date, amount, category, payee, account_id, memo, status, source, external_id, mail_id, created_by, created_at, updated_at)
  SELECT id,
    date,
    amount,
    category,
    payee,
    account_id,
    memo,
    status,
    source,
    external_id,
    mail_id,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM fin_transactions;
INSERT INTO kid_pots__new (id, member_id, name, type, institution, goal_amount, goal_date, goal_label, monthly_plan, status, created_by, created_at, updated_at)
  SELECT id,
    member_id,
    name,
    type,
    institution,
    goal_amount,
    goal_date,
    goal_label,
    monthly_plan,
    status,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM kid_pots;
INSERT INTO kid_savings__new (id, pot_id, date, amount, kind, from_who, memo, created_by, created_at, updated_at)
  SELECT id,
    pot_id,
    date,
    amount,
    kind,
    from_who,
    memo,
    created_by,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END,
    CASE
      WHEN created_at IS NULL THEN NULL
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = ' ' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN substr(created_at, 11, 1) = 'T' AND substr(created_at, -1) = 'Z' THEN strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours')
      WHEN length(created_at) = 16 AND substr(created_at, 11, 1) = 'T' THEN created_at || ':00+09:00'
      WHEN length(created_at) = 19 AND substr(created_at, 11, 1) = 'T' THEN created_at || '+09:00'
      ELSE created_at END
  FROM kid_savings;

-- id の続き番号を引き継ぐ(消した行の id をもう一度使わない)
INSERT INTO sqlite_sequence (name, seq) SELECT 'members__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'members__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'members'), 0)) WHERE name = 'members__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'residences__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'residences__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'residences'), 0)) WHERE name = 'residences__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'context_notes__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'context_notes__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'context_notes'), 0)) WHERE name = 'context_notes__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'mcp_clients__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'mcp_clients__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'mcp_clients'), 0)) WHERE name = 'mcp_clients__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'notifications__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'notifications__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'notifications'), 0)) WHERE name = 'notifications__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'push_subscriptions__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'push_subscriptions__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'push_subscriptions'), 0)) WHERE name = 'push_subscriptions__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'reminders__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'reminders__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'reminders'), 0)) WHERE name = 'reminders__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'minutes__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'minutes__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'minutes'), 0)) WHERE name = 'minutes__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'minutes_drafts__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'minutes_drafts__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'minutes_drafts'), 0)) WHERE name = 'minutes_drafts__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'tasks__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'tasks__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'tasks'), 0)) WHERE name = 'tasks__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'task_comments__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'task_comments__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'task_comments'), 0)) WHERE name = 'task_comments__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'requests__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'requests__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'requests'), 0)) WHERE name = 'requests__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'meeting_items__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'meeting_items__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'meeting_items'), 0)) WHERE name = 'meeting_items__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'rules__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'rules__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'rules'), 0)) WHERE name = 'rules__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'goals__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'goals__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'goals'), 0)) WHERE name = 'goals__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'feature_requests__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'feature_requests__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'feature_requests'), 0)) WHERE name = 'feature_requests__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'events__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'events__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'events'), 0)) WHERE name = 'events__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'calendars__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'calendars__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'calendars'), 0)) WHERE name = 'calendars__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'ext_events__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'ext_events__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'ext_events'), 0)) WHERE name = 'ext_events__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'lessons__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'lessons__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'lessons'), 0)) WHERE name = 'lessons__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'trips__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'trips__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'trips'), 0)) WHERE name = 'trips__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'albums__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'albums__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'albums'), 0)) WHERE name = 'albums__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'photos__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'photos__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'photos'), 0)) WHERE name = 'photos__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'photo_comments__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'photo_comments__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'photo_comments'), 0)) WHERE name = 'photo_comments__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'routines__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'routines__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'routines'), 0)) WHERE name = 'routines__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'insights__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'insights__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'insights'), 0)) WHERE name = 'insights__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'insight_comments__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'insight_comments__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'insight_comments'), 0)) WHERE name = 'insight_comments__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'routine_runs__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'routine_runs__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'routine_runs'), 0)) WHERE name = 'routine_runs__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'feed_comments__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'feed_comments__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'feed_comments'), 0)) WHERE name = 'feed_comments__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'baby_kinds__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'baby_kinds__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'baby_kinds'), 0)) WHERE name = 'baby_kinds__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'baby_logs__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'baby_logs__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'baby_logs'), 0)) WHERE name = 'baby_logs__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'baby_meal_items__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'baby_meal_items__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'baby_meal_items'), 0)) WHERE name = 'baby_meal_items__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'baby_foods__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'baby_foods__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'baby_foods'), 0)) WHERE name = 'baby_foods__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'growth_records__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'growth_records__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'growth_records'), 0)) WHERE name = 'growth_records__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'immunizations__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'immunizations__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'immunizations'), 0)) WHERE name = 'immunizations__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'medical_visits__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'medical_visits__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'medical_visits'), 0)) WHERE name = 'medical_visits__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'contacts__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'contacts__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'contacts'), 0)) WHERE name = 'contacts__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'gifts__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'gifts__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'gifts'), 0)) WHERE name = 'gifts__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'documents__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'documents__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'documents'), 0)) WHERE name = 'documents__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'document_files__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'document_files__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'document_files'), 0)) WHERE name = 'document_files__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'home_items__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'home_items__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'home_items'), 0)) WHERE name = 'home_items__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'shopping_items__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'shopping_items__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'shopping_items'), 0)) WHERE name = 'shopping_items__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'mail_rules__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'mail_rules__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'mail_rules'), 0)) WHERE name = 'mail_rules__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'mails__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'mails__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'mails'), 0)) WHERE name = 'mails__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'nursery_memories__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'nursery_memories__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'nursery_memories'), 0)) WHERE name = 'nursery_memories__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'fin_accounts__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'fin_accounts__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'fin_accounts'), 0)) WHERE name = 'fin_accounts__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'fin_balances__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'fin_balances__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'fin_balances'), 0)) WHERE name = 'fin_balances__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'fin_payee_rules__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'fin_payee_rules__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'fin_payee_rules'), 0)) WHERE name = 'fin_payee_rules__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'fin_recurring__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'fin_recurring__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'fin_recurring'), 0)) WHERE name = 'fin_recurring__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'fin_transactions__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'fin_transactions__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'fin_transactions'), 0)) WHERE name = 'fin_transactions__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'kid_pots__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'kid_pots__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'kid_pots'), 0)) WHERE name = 'kid_pots__new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'kid_savings__new', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'kid_savings__new');
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = 'kid_savings'), 0)) WHERE name = 'kid_savings__new';

-- 古い表を消す(参照する側から)
DROP TABLE fin_transactions;
DROP TABLE nursery_memories;
DROP TABLE mails;
DROP TABLE insight_comments;
DROP TABLE routine_runs;
DROP TABLE insights;
DROP TABLE task_comments;
DROP TABLE tasks;
DROP TABLE trips;
DROP TABLE events;
DROP TABLE meeting_items;
DROP TABLE document_files;
DROP TABLE documents;
DROP TABLE requests;
DROP TABLE rules;
DROP TABLE mail_rules;
DROP TABLE photo_likes;
DROP TABLE photo_comments;
DROP TABLE baby_diary;
DROP TABLE line_messages;
DROP TABLE photos;
DROP TABLE album_views;
DROP TABLE albums;
DROP TABLE context_notes;
DROP TABLE routines;
DROP TABLE goals;
DROP TABLE departments;
DROP TABLE login_links;
DROP TABLE sessions;
DROP TABLE medical_visits;
DROP TABLE immunizations;
DROP TABLE growth_records;
DROP TABLE gifts;
DROP TABLE contacts;
DROP TABLE lessons;
DROP TABLE minutes;
DROP TABLE baby_meal_items;
DROP TABLE baby_logs;
DROP TABLE baby_foods;
DROP TABLE fin_balances;
DROP TABLE fin_recurring;
DROP TABLE fin_accounts;
DROP TABLE ext_events;
DROP TABLE calendars;
DROP TABLE shopping_items;
DROP TABLE meals;
DROP TABLE home_items;
DROP TABLE residences;
DROP TABLE passkeys;
DROP TABLE auth_challenges;
DROP TABLE kid_savings;
DROP TABLE kid_pots;
DROP TABLE feature_requests;
DROP TABLE notifications;
DROP TABLE push_subscriptions;
DROP TABLE reminders;
DROP TABLE fin_payee_rules;
DROP TABLE member_prefs;
DROP TABLE feed_comments;
DROP TABLE feed_hidden;
DROP TABLE feed_likes;
DROP TABLE minutes_drafts;
DROP TABLE line_auth;
DROP TABLE line_grants;
DROP TABLE agent_runs;
DROP TABLE members;
DROP TABLE chats;
DROP TABLE mcp_clients;
DROP TABLE baby_kinds;
DROP TABLE fin_plans;
DROP TABLE settings;
DROP TABLE event_invites;
DROP TABLE tool_calls;

-- 名前を付け替える(ほかの表からの参照も、新しい名前に合わせて付け替わる)
ALTER TABLE departments__new RENAME TO departments;
ALTER TABLE members__new RENAME TO members;
ALTER TABLE member_prefs__new RENAME TO member_prefs;
ALTER TABLE settings__new RENAME TO settings;
ALTER TABLE residences__new RENAME TO residences;
ALTER TABLE context_notes__new RENAME TO context_notes;
ALTER TABLE sessions__new RENAME TO sessions;
ALTER TABLE passkeys__new RENAME TO passkeys;
ALTER TABLE auth_challenges__new RENAME TO auth_challenges;
ALTER TABLE login_links__new RENAME TO login_links;
ALTER TABLE line_auth__new RENAME TO line_auth;
ALTER TABLE line_grants__new RENAME TO line_grants;
ALTER TABLE mcp_clients__new RENAME TO mcp_clients;
ALTER TABLE agent_runs__new RENAME TO agent_runs;
ALTER TABLE tool_calls__new RENAME TO tool_calls;
ALTER TABLE notifications__new RENAME TO notifications;
ALTER TABLE push_subscriptions__new RENAME TO push_subscriptions;
ALTER TABLE reminders__new RENAME TO reminders;
ALTER TABLE minutes__new RENAME TO minutes;
ALTER TABLE minutes_drafts__new RENAME TO minutes_drafts;
ALTER TABLE tasks__new RENAME TO tasks;
ALTER TABLE task_comments__new RENAME TO task_comments;
ALTER TABLE requests__new RENAME TO requests;
ALTER TABLE meeting_items__new RENAME TO meeting_items;
ALTER TABLE rules__new RENAME TO rules;
ALTER TABLE goals__new RENAME TO goals;
ALTER TABLE feature_requests__new RENAME TO feature_requests;
ALTER TABLE events__new RENAME TO events;
ALTER TABLE event_participants__new RENAME TO event_participants;
ALTER TABLE event_invites__new RENAME TO event_invites;
ALTER TABLE calendars__new RENAME TO calendars;
ALTER TABLE ext_events__new RENAME TO ext_events;
ALTER TABLE lessons__new RENAME TO lessons;
ALTER TABLE trips__new RENAME TO trips;
ALTER TABLE albums__new RENAME TO albums;
ALTER TABLE photos__new RENAME TO photos;
ALTER TABLE photo_comments__new RENAME TO photo_comments;
ALTER TABLE photo_likes__new RENAME TO photo_likes;
ALTER TABLE album_views__new RENAME TO album_views;
ALTER TABLE routines__new RENAME TO routines;
ALTER TABLE insights__new RENAME TO insights;
ALTER TABLE insight_photos__new RENAME TO insight_photos;
ALTER TABLE insight_comments__new RENAME TO insight_comments;
ALTER TABLE routine_runs__new RENAME TO routine_runs;
ALTER TABLE feed_comments__new RENAME TO feed_comments;
ALTER TABLE feed_hidden__new RENAME TO feed_hidden;
ALTER TABLE feed_likes__new RENAME TO feed_likes;
ALTER TABLE baby_kinds__new RENAME TO baby_kinds;
ALTER TABLE baby_logs__new RENAME TO baby_logs;
ALTER TABLE baby_meal_items__new RENAME TO baby_meal_items;
ALTER TABLE baby_foods__new RENAME TO baby_foods;
ALTER TABLE baby_diary__new RENAME TO baby_diary;
ALTER TABLE growth_records__new RENAME TO growth_records;
ALTER TABLE immunizations__new RENAME TO immunizations;
ALTER TABLE medical_visits__new RENAME TO medical_visits;
ALTER TABLE contacts__new RENAME TO contacts;
ALTER TABLE gifts__new RENAME TO gifts;
ALTER TABLE documents__new RENAME TO documents;
ALTER TABLE document_files__new RENAME TO document_files;
ALTER TABLE home_items__new RENAME TO home_items;
ALTER TABLE meals__new RENAME TO meals;
ALTER TABLE shopping_items__new RENAME TO shopping_items;
ALTER TABLE mail_rules__new RENAME TO mail_rules;
ALTER TABLE mails__new RENAME TO mails;
ALTER TABLE nursery_memories__new RENAME TO nursery_memories;
ALTER TABLE chats__new RENAME TO chats;
ALTER TABLE line_messages__new RENAME TO line_messages;
ALTER TABLE fin_accounts__new RENAME TO fin_accounts;
ALTER TABLE fin_balances__new RENAME TO fin_balances;
ALTER TABLE fin_payee_rules__new RENAME TO fin_payee_rules;
ALTER TABLE fin_plans__new RENAME TO fin_plans;
ALTER TABLE fin_recurring__new RENAME TO fin_recurring;
ALTER TABLE fin_transactions__new RENAME TO fin_transactions;
ALTER TABLE kid_pots__new RENAME TO kid_pots;
ALTER TABLE kid_savings__new RENAME TO kid_savings;
ALTER TABLE change_log__new RENAME TO change_log;

-- 索引
CREATE INDEX sessions_member ON sessions (member_id);
CREATE INDEX passkeys_member ON passkeys (member_id);
CREATE INDEX auth_challenges_ip ON auth_challenges (ip_hash, expires_at);
CREATE INDEX line_auth_ip ON line_auth (ip_hash, expires_at);
CREATE INDEX line_grants_member ON line_grants (member_id);
CREATE UNIQUE INDEX members_mcp_token ON members (mcp_token_hash);
CREATE INDEX tool_calls_at ON tool_calls (at);
CREATE UNIQUE INDEX notifications_dedupe ON notifications (member_id, dedupe_key);
CREATE INDEX notifications_member_id ON notifications (member_id, id);
CREATE INDEX push_subscriptions_member ON push_subscriptions (member_id);
CREATE INDEX reminders_due ON reminders (status, remind_at);
CREATE INDEX tasks_open ON tasks (status, due_date);
CREATE INDEX tasks_kind ON tasks (kind, status);
CREATE INDEX tasks_minutes ON tasks (minutes_id);
CREATE INDEX tasks_recurrence_of ON tasks (recurrence_of);
CREATE INDEX task_comments_task ON task_comments (task_id, created_at);
CREATE INDEX meeting_items_minutes ON meeting_items (minutes_id);
CREATE INDEX goals_period ON goals (period_type, period);
CREATE INDEX feature_requests_status ON feature_requests (status, created_at);
CREATE INDEX events_start ON events (starts_at);
CREATE INDEX events_kind ON events (kind, starts_at);
CREATE INDEX events_parent ON events (parent_event_id);
CREATE INDEX event_participants_member ON event_participants (member_id, event_id);
CREATE INDEX ext_events_start ON ext_events (start_at);
CREATE INDEX ext_events_calendar ON ext_events (calendar_id);
CREATE INDEX trips_album ON trips (album_id);
CREATE INDEX trips_event ON trips (event_id);
CREATE INDEX photos_album ON photos (album_id, taken_at);
CREATE INDEX photos_created_group ON photos (created_at, status, album_id, uploaded_by);
CREATE INDEX photos_taken ON photos (taken_at);
CREATE INDEX photos_taken_md ON photos (substr(taken_at, 6, 5), taken_at);
CREATE INDEX photo_comments_photo ON photo_comments (photo_id, id);
CREATE INDEX insights_dept ON insights (department_id, id);
CREATE INDEX insights_saved ON insights (saved_at);
CREATE INDEX insights_routine ON insights (routine_id);
CREATE INDEX insights_task ON insights (task_id);
CREATE INDEX insights_meeting_item ON insights (meeting_item_id);
CREATE INDEX insight_photos_photo ON insight_photos (photo_id);
CREATE INDEX insight_comments_insight ON insight_comments (insight_id, created_at);
CREATE INDEX routine_runs_routine ON routine_runs (routine_id, id);
CREATE INDEX routine_runs_day ON routine_runs (run_on);
CREATE INDEX routine_runs_open ON routine_runs (status) WHERE status IN ('requested', 'failed');
CREATE INDEX routine_runs_insight ON routine_runs (insight_id);
CREATE INDEX feed_comments_item ON feed_comments (item_type, item_id, id);
CREATE INDEX baby_logs_member_at ON baby_logs (member_id, at);
CREATE INDEX baby_logs_source ON baby_logs (member_id, source);
CREATE INDEX baby_logs_milestone ON baby_logs (created_at) WHERE kind = 'milestone';
CREATE INDEX baby_logs_custom_kind ON baby_logs (custom_kind_id) WHERE custom_kind_id IS NOT NULL;
CREATE INDEX baby_meal_items_log ON baby_meal_items (log_id);
CREATE INDEX baby_diary_photo ON baby_diary (photo_id);
CREATE INDEX growth_member ON growth_records (member_id, measured_on);
CREATE INDEX immunizations_member ON immunizations (member_id, code);
CREATE INDEX medical_visits_member ON medical_visits (member_id, visited_on);
CREATE INDEX gifts_pending ON gifts (return_status, return_due);
CREATE INDEX gifts_contact ON gifts (contact_id);
CREATE INDEX idx_document_files_doc ON document_files (document_id);
CREATE INDEX home_items_due ON home_items (status, due_on);
CREATE INDEX shopping_status ON shopping_items (status, created_at);
CREATE INDEX mails_received ON mails (received_at);
CREATE INDEX mails_task ON mails (task_id);
CREATE UNIQUE INDEX nursery_memories_mail ON nursery_memories (mail_id);
CREATE INDEX nursery_memories_status ON nursery_memories (status);
CREATE INDEX line_messages_sent ON line_messages (sent_at);
CREATE INDEX line_messages_media ON line_messages (media_status);
CREATE INDEX line_messages_photo ON line_messages (photo_id);
CREATE INDEX fin_recurring_account ON fin_recurring (account_id);
CREATE INDEX fin_tx_date ON fin_transactions (date);
CREATE INDEX fin_tx_account ON fin_transactions (account_id, date);
CREATE INDEX fin_tx_mail ON fin_transactions (mail_id);
CREATE INDEX kid_pots_member ON kid_pots (member_id, status);
CREATE INDEX kid_savings_pot ON kid_savings (pot_id, date);
CREATE INDEX change_log_row ON change_log (table_name, row_key, id);

-- 直した時刻(updated_at)を自動で入れる。アプリが updated_at を自分で変えたときは何もしない
CREATE TRIGGER members_touch AFTER UPDATE ON members FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE members SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER member_prefs_touch AFTER UPDATE ON member_prefs FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE member_prefs SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER residences_touch AFTER UPDATE ON residences FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE residences SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER context_notes_touch AFTER UPDATE ON context_notes FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE context_notes SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER minutes_touch AFTER UPDATE ON minutes FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE minutes SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER minutes_drafts_touch AFTER UPDATE ON minutes_drafts FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE minutes_drafts SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER tasks_touch AFTER UPDATE ON tasks FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE tasks SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER meeting_items_touch AFTER UPDATE ON meeting_items FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE meeting_items SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER rules_touch AFTER UPDATE ON rules FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE rules SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER goals_touch AFTER UPDATE ON goals FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE goals SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER feature_requests_touch AFTER UPDATE ON feature_requests FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE feature_requests SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER events_touch AFTER UPDATE ON events FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE events SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER event_invites_touch AFTER UPDATE ON event_invites FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE event_invites SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER lessons_touch AFTER UPDATE ON lessons FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE lessons SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER trips_touch AFTER UPDATE ON trips FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE trips SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER albums_touch AFTER UPDATE ON albums FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE albums SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER routines_touch AFTER UPDATE ON routines FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE routines SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER insights_touch AFTER UPDATE ON insights FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE insights SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER baby_logs_touch AFTER UPDATE ON baby_logs FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE baby_logs SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER baby_diary_touch AFTER UPDATE ON baby_diary FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE baby_diary SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER medical_visits_touch AFTER UPDATE ON medical_visits FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE medical_visits SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER contacts_touch AFTER UPDATE ON contacts FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE contacts SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER gifts_touch AFTER UPDATE ON gifts FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE gifts SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER documents_touch AFTER UPDATE ON documents FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE documents SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER home_items_touch AFTER UPDATE ON home_items FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE home_items SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER meals_touch AFTER UPDATE ON meals FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE meals SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER fin_accounts_touch AFTER UPDATE ON fin_accounts FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE fin_accounts SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER fin_recurring_touch AFTER UPDATE ON fin_recurring FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE fin_recurring SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER fin_transactions_touch AFTER UPDATE ON fin_transactions FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE fin_transactions SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER kid_pots_touch AFTER UPDATE ON kid_pots FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE kid_pots SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER kid_savings_touch AFTER UPDATE ON kid_savings FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at
BEGIN UPDATE kid_savings SET updated_at = (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) WHERE rowid = NEW.rowid; END;

-- お金の記録は、直す・消す前の行を change_log に残す(updated_at だけが変わったときは残さない)
CREATE TRIGGER fin_accounts_log_update AFTER UPDATE ON fin_accounts FOR EACH ROW WHEN OLD.id IS NOT NEW.id OR OLD.name IS NOT NEW.name OR OLD.type IS NOT NEW.type OR OLD.institution IS NOT NEW.institution OR OLD.owner_id IS NOT NEW.owner_id OR OLD.payment_day IS NOT NEW.payment_day OR OLD.status IS NOT NEW.status OR OLD.created_at IS NOT NEW.created_at
BEGIN INSERT INTO change_log (table_name, row_key, op, old) VALUES ('fin_accounts', CAST(OLD.id AS TEXT), 'update', json_object('id', OLD.id, 'name', OLD.name, 'type', OLD.type, 'institution', OLD.institution, 'owner_id', OLD.owner_id, 'payment_day', OLD.payment_day, 'status', OLD.status, 'created_at', OLD.created_at, 'updated_at', OLD.updated_at)); END;
CREATE TRIGGER fin_accounts_log_delete AFTER DELETE ON fin_accounts FOR EACH ROW
BEGIN INSERT INTO change_log (table_name, row_key, op, old) VALUES ('fin_accounts', CAST(OLD.id AS TEXT), 'delete', json_object('id', OLD.id, 'name', OLD.name, 'type', OLD.type, 'institution', OLD.institution, 'owner_id', OLD.owner_id, 'payment_day', OLD.payment_day, 'status', OLD.status, 'created_at', OLD.created_at, 'updated_at', OLD.updated_at)); END;
CREATE TRIGGER fin_balances_log_update AFTER UPDATE ON fin_balances FOR EACH ROW WHEN OLD.id IS NOT NEW.id OR OLD.account_id IS NOT NEW.account_id OR OLD.date IS NOT NEW.date OR OLD.balance IS NOT NEW.balance OR OLD.created_at IS NOT NEW.created_at
BEGIN INSERT INTO change_log (table_name, row_key, op, old) VALUES ('fin_balances', CAST(OLD.id AS TEXT), 'update', json_object('id', OLD.id, 'account_id', OLD.account_id, 'date', OLD.date, 'balance', OLD.balance, 'created_at', OLD.created_at)); END;
CREATE TRIGGER fin_balances_log_delete AFTER DELETE ON fin_balances FOR EACH ROW
BEGIN INSERT INTO change_log (table_name, row_key, op, old) VALUES ('fin_balances', CAST(OLD.id AS TEXT), 'delete', json_object('id', OLD.id, 'account_id', OLD.account_id, 'date', OLD.date, 'balance', OLD.balance, 'created_at', OLD.created_at)); END;
CREATE TRIGGER fin_recurring_log_update AFTER UPDATE ON fin_recurring FOR EACH ROW WHEN OLD.id IS NOT NEW.id OR OLD.name IS NOT NEW.name OR OLD.category IS NOT NEW.category OR OLD.amount IS NOT NEW.amount OR OLD.day IS NOT NEW.day OR OLD.cadence IS NOT NEW.cadence OR OLD.month IS NOT NEW.month OR OLD.account_id IS NOT NEW.account_id OR OLD.starts_on IS NOT NEW.starts_on OR OLD.ends_on IS NOT NEW.ends_on OR OLD.status IS NOT NEW.status OR OLD.created_by IS NOT NEW.created_by OR OLD.created_at IS NOT NEW.created_at
BEGIN INSERT INTO change_log (table_name, row_key, op, old) VALUES ('fin_recurring', CAST(OLD.id AS TEXT), 'update', json_object('id', OLD.id, 'name', OLD.name, 'category', OLD.category, 'amount', OLD.amount, 'day', OLD.day, 'cadence', OLD.cadence, 'month', OLD.month, 'account_id', OLD.account_id, 'starts_on', OLD.starts_on, 'ends_on', OLD.ends_on, 'status', OLD.status, 'created_by', OLD.created_by, 'created_at', OLD.created_at, 'updated_at', OLD.updated_at)); END;
CREATE TRIGGER fin_recurring_log_delete AFTER DELETE ON fin_recurring FOR EACH ROW
BEGIN INSERT INTO change_log (table_name, row_key, op, old) VALUES ('fin_recurring', CAST(OLD.id AS TEXT), 'delete', json_object('id', OLD.id, 'name', OLD.name, 'category', OLD.category, 'amount', OLD.amount, 'day', OLD.day, 'cadence', OLD.cadence, 'month', OLD.month, 'account_id', OLD.account_id, 'starts_on', OLD.starts_on, 'ends_on', OLD.ends_on, 'status', OLD.status, 'created_by', OLD.created_by, 'created_at', OLD.created_at, 'updated_at', OLD.updated_at)); END;
CREATE TRIGGER fin_transactions_log_update AFTER UPDATE ON fin_transactions FOR EACH ROW WHEN OLD.id IS NOT NEW.id OR OLD.date IS NOT NEW.date OR OLD.amount IS NOT NEW.amount OR OLD.category IS NOT NEW.category OR OLD.payee IS NOT NEW.payee OR OLD.account_id IS NOT NEW.account_id OR OLD.memo IS NOT NEW.memo OR OLD.status IS NOT NEW.status OR OLD.source IS NOT NEW.source OR OLD.external_id IS NOT NEW.external_id OR OLD.mail_id IS NOT NEW.mail_id OR OLD.created_by IS NOT NEW.created_by OR OLD.created_at IS NOT NEW.created_at
BEGIN INSERT INTO change_log (table_name, row_key, op, old) VALUES ('fin_transactions', CAST(OLD.id AS TEXT), 'update', json_object('id', OLD.id, 'date', OLD.date, 'amount', OLD.amount, 'category', OLD.category, 'payee', OLD.payee, 'account_id', OLD.account_id, 'memo', OLD.memo, 'status', OLD.status, 'source', OLD.source, 'external_id', OLD.external_id, 'mail_id', OLD.mail_id, 'created_by', OLD.created_by, 'created_at', OLD.created_at, 'updated_at', OLD.updated_at)); END;
CREATE TRIGGER fin_transactions_log_delete AFTER DELETE ON fin_transactions FOR EACH ROW
BEGIN INSERT INTO change_log (table_name, row_key, op, old) VALUES ('fin_transactions', CAST(OLD.id AS TEXT), 'delete', json_object('id', OLD.id, 'date', OLD.date, 'amount', OLD.amount, 'category', OLD.category, 'payee', OLD.payee, 'account_id', OLD.account_id, 'memo', OLD.memo, 'status', OLD.status, 'source', OLD.source, 'external_id', OLD.external_id, 'mail_id', OLD.mail_id, 'created_by', OLD.created_by, 'created_at', OLD.created_at, 'updated_at', OLD.updated_at)); END;
CREATE TRIGGER fin_plans_log_update AFTER UPDATE ON fin_plans FOR EACH ROW WHEN OLD.month IS NOT NEW.month OR OLD.metric IS NOT NEW.metric OR OLD.amount IS NOT NEW.amount
BEGIN INSERT INTO change_log (table_name, row_key, op, old) VALUES ('fin_plans', OLD.month || ':' || OLD.metric, 'update', json_object('month', OLD.month, 'metric', OLD.metric, 'amount', OLD.amount)); END;
CREATE TRIGGER fin_plans_log_delete AFTER DELETE ON fin_plans FOR EACH ROW
BEGIN INSERT INTO change_log (table_name, row_key, op, old) VALUES ('fin_plans', OLD.month || ':' || OLD.metric, 'delete', json_object('month', OLD.month, 'metric', OLD.metric, 'amount', OLD.amount)); END;
CREATE TRIGGER kid_pots_log_update AFTER UPDATE ON kid_pots FOR EACH ROW WHEN OLD.id IS NOT NEW.id OR OLD.member_id IS NOT NEW.member_id OR OLD.name IS NOT NEW.name OR OLD.type IS NOT NEW.type OR OLD.institution IS NOT NEW.institution OR OLD.goal_amount IS NOT NEW.goal_amount OR OLD.goal_date IS NOT NEW.goal_date OR OLD.goal_label IS NOT NEW.goal_label OR OLD.monthly_plan IS NOT NEW.monthly_plan OR OLD.status IS NOT NEW.status OR OLD.created_by IS NOT NEW.created_by OR OLD.created_at IS NOT NEW.created_at
BEGIN INSERT INTO change_log (table_name, row_key, op, old) VALUES ('kid_pots', CAST(OLD.id AS TEXT), 'update', json_object('id', OLD.id, 'member_id', OLD.member_id, 'name', OLD.name, 'type', OLD.type, 'institution', OLD.institution, 'goal_amount', OLD.goal_amount, 'goal_date', OLD.goal_date, 'goal_label', OLD.goal_label, 'monthly_plan', OLD.monthly_plan, 'status', OLD.status, 'created_by', OLD.created_by, 'created_at', OLD.created_at, 'updated_at', OLD.updated_at)); END;
CREATE TRIGGER kid_pots_log_delete AFTER DELETE ON kid_pots FOR EACH ROW
BEGIN INSERT INTO change_log (table_name, row_key, op, old) VALUES ('kid_pots', CAST(OLD.id AS TEXT), 'delete', json_object('id', OLD.id, 'member_id', OLD.member_id, 'name', OLD.name, 'type', OLD.type, 'institution', OLD.institution, 'goal_amount', OLD.goal_amount, 'goal_date', OLD.goal_date, 'goal_label', OLD.goal_label, 'monthly_plan', OLD.monthly_plan, 'status', OLD.status, 'created_by', OLD.created_by, 'created_at', OLD.created_at, 'updated_at', OLD.updated_at)); END;
CREATE TRIGGER kid_savings_log_update AFTER UPDATE ON kid_savings FOR EACH ROW WHEN OLD.id IS NOT NEW.id OR OLD.pot_id IS NOT NEW.pot_id OR OLD.date IS NOT NEW.date OR OLD.amount IS NOT NEW.amount OR OLD.kind IS NOT NEW.kind OR OLD.from_who IS NOT NEW.from_who OR OLD.memo IS NOT NEW.memo OR OLD.created_by IS NOT NEW.created_by OR OLD.created_at IS NOT NEW.created_at
BEGIN INSERT INTO change_log (table_name, row_key, op, old) VALUES ('kid_savings', CAST(OLD.id AS TEXT), 'update', json_object('id', OLD.id, 'pot_id', OLD.pot_id, 'date', OLD.date, 'amount', OLD.amount, 'kind', OLD.kind, 'from_who', OLD.from_who, 'memo', OLD.memo, 'created_by', OLD.created_by, 'created_at', OLD.created_at, 'updated_at', OLD.updated_at)); END;
CREATE TRIGGER kid_savings_log_delete AFTER DELETE ON kid_savings FOR EACH ROW
BEGIN INSERT INTO change_log (table_name, row_key, op, old) VALUES ('kid_savings', CAST(OLD.id AS TEXT), 'delete', json_object('id', OLD.id, 'pot_id', OLD.pot_id, 'date', OLD.date, 'amount', OLD.amount, 'kind', OLD.kind, 'from_who', OLD.from_who, 'memo', OLD.memo, 'created_by', OLD.created_by, 'created_at', OLD.created_at, 'updated_at', OLD.updated_at)); END;
CREATE TRIGGER gifts_log_update AFTER UPDATE ON gifts FOR EACH ROW WHEN OLD.id IS NOT NEW.id OR OLD.direction IS NOT NEW.direction OR OLD.contact_id IS NOT NEW.contact_id OR OLD.person IS NOT NEW.person OR OLD.occasion IS NOT NEW.occasion OR OLD.item IS NOT NEW.item OR OLD.amount IS NOT NEW.amount OR OLD.gift_on IS NOT NEW.gift_on OR OLD.return_status IS NOT NEW.return_status OR OLD.return_due IS NOT NEW.return_due OR OLD.return_item IS NOT NEW.return_item OR OLD.return_on IS NOT NEW.return_on OR OLD.notes IS NOT NEW.notes OR OLD.created_by IS NOT NEW.created_by OR OLD.created_at IS NOT NEW.created_at
BEGIN INSERT INTO change_log (table_name, row_key, op, old) VALUES ('gifts', CAST(OLD.id AS TEXT), 'update', json_object('id', OLD.id, 'direction', OLD.direction, 'contact_id', OLD.contact_id, 'person', OLD.person, 'occasion', OLD.occasion, 'item', OLD.item, 'amount', OLD.amount, 'gift_on', OLD.gift_on, 'return_status', OLD.return_status, 'return_due', OLD.return_due, 'return_item', OLD.return_item, 'return_on', OLD.return_on, 'notes', OLD.notes, 'created_by', OLD.created_by, 'created_at', OLD.created_at, 'updated_at', OLD.updated_at)); END;
CREATE TRIGGER gifts_log_delete AFTER DELETE ON gifts FOR EACH ROW
BEGIN INSERT INTO change_log (table_name, row_key, op, old) VALUES ('gifts', CAST(OLD.id AS TEXT), 'delete', json_object('id', OLD.id, 'direction', OLD.direction, 'contact_id', OLD.contact_id, 'person', OLD.person, 'occasion', OLD.occasion, 'item', OLD.item, 'amount', OLD.amount, 'gift_on', OLD.gift_on, 'return_status', OLD.return_status, 'return_due', OLD.return_due, 'return_item', OLD.return_item, 'return_on', OLD.return_on, 'notes', OLD.notes, 'created_by', OLD.created_by, 'created_at', OLD.created_at, 'updated_at', OLD.updated_at)); END;

-- 参照の確かめ。行き先のない参照が1件でもあれば、ここで止めて全部を取り消す
CREATE TABLE _fk_guard (n INTEGER NOT NULL CHECK (n = 0)) STRICT;
INSERT INTO _fk_guard SELECT count(*) FROM pragma_foreign_key_check;
DROP TABLE _fk_guard;
-- 確かめたので、消して付け替えたときに数えた分を捨てる
PRAGMA defer_foreign_keys = off;
PRAGMA optimize;
