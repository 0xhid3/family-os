-- 家族OS の表(作り直し後)。決めごとは docs/db.md
-- $NOW = 今の日本時間 / $TS(列) = 時刻の形 / $TSD(列) = 日付か時刻 / $DAY(列) = 日付の形(展開は scripts/schema/rebuild.mjs)
-- 時刻は日本時間の RFC 3339(2026-12-04T09:30:00+09:00)。日付は 2026-12-04

-- ───── 家族・部門・設定 ─────
CREATE TABLE departments (
  id    TEXT PRIMARY KEY,
  name  TEXT NOT NULL,
  scope TEXT NOT NULL,
  sort  INTEGER NOT NULL
) STRICT;
CREATE TABLE members (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  line_user_id   TEXT UNIQUE,
  name           TEXT NOT NULL,
  role           TEXT NOT NULL DEFAULT 'parent' CHECK (role IN ('parent', 'child')),
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('active', 'pending', 'disabled')),
  created_at     TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  mcp_token_hash TEXT,
  birth_date     TEXT $DAY(birth_date),
  relation       TEXT,
  is_admin       INTEGER NOT NULL DEFAULT 0,
  avatar_key     TEXT,
  updated_at     TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE TABLE member_prefs (
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  key        TEXT NOT NULL,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT $NOW $TS(updated_at),
  PRIMARY KEY (member_id, key)
) STRICT;
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;
CREATE TABLE residences (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  label           TEXT NOT NULL DEFAULT '自宅',
  postal_code     TEXT,
  address         TEXT,
  building        TEXT,
  moved_in_on     TEXT $DAY(moved_in_on),
  manager         TEXT,
  manager_contact TEXT,
  notes           TEXT,
  status          TEXT NOT NULL DEFAULT 'current' CHECK (status IN ('current', 'past')),
  updated_by      INTEGER REFERENCES members(id),
  updated_at      TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE TABLE context_notes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  category      TEXT NOT NULL DEFAULT 'その他',
  content       TEXT NOT NULL,
  member_id     INTEGER REFERENCES members(id),
  department_id TEXT REFERENCES departments(id),
  pinned        INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  source        TEXT,
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  updated_at    TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;

-- ───── ログイン ─────
CREATE TABLE sessions (
  id_hash    TEXT PRIMARY KEY,
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL $TS(expires_at),
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at)
) STRICT;
CREATE INDEX sessions_member ON sessions (member_id);
CREATE TABLE passkeys (
  id           TEXT PRIMARY KEY,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  public_key   TEXT NOT NULL,
  alg          INTEGER NOT NULL,
  sign_count   INTEGER NOT NULL DEFAULT 0,
  transports   TEXT,
  name         TEXT,
  created_at   TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  last_used_at TEXT $TS(last_used_at)
) STRICT;
CREATE INDEX passkeys_member ON passkeys (member_id);
CREATE TABLE auth_challenges (
  challenge  TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('register', 'login')),
  member_id  INTEGER REFERENCES members(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL $TS(expires_at),
  ip_hash    TEXT
) STRICT;
CREATE INDEX auth_challenges_ip ON auth_challenges (ip_hash, expires_at);
CREATE TABLE login_links (
  code_hash  TEXT PRIMARY KEY,
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL $TS(expires_at),
  used_at    TEXT $TS(used_at),
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at)
) STRICT;
CREATE TABLE line_auth (
  state_hash TEXT PRIMARY KEY,
  nonce      TEXT NOT NULL,
  verifier   TEXT NOT NULL,
  mode       TEXT NOT NULL CHECK (mode IN ('enter', 'link')),
  member_id  INTEGER REFERENCES members(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL $TS(expires_at),
  ip_hash    TEXT
) STRICT;
CREATE INDEX line_auth_ip ON line_auth (ip_hash, expires_at);
CREATE TABLE line_grants (
  id            INTEGER PRIMARY KEY,
  id_hash       TEXT NOT NULL UNIQUE,
  member_id     INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  purpose       TEXT NOT NULL CHECK (purpose IN ('setup', 'recover')),
  status        TEXT NOT NULL CHECK (status IN ('waiting', 'ready')),
  auto_ready_at TEXT $TS(auto_ready_at),
  ready_until   TEXT $TS(ready_until),
  approved_by   INTEGER REFERENCES members(id),
  expires_at    TEXT NOT NULL $TS(expires_at),
  created_at    TEXT NOT NULL DEFAULT $NOW $TS(created_at)
) STRICT;
CREATE INDEX line_grants_member ON line_grants (member_id);
CREATE TABLE mcp_clients (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  identity   TEXT NOT NULL DEFAULT 'name'
) STRICT;
CREATE UNIQUE INDEX members_mcp_token ON members (mcp_token_hash);
CREATE TABLE agent_runs (
  token_hash TEXT PRIMARY KEY,
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  purpose    TEXT,
  expires_at TEXT NOT NULL $TS(expires_at),
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at)
) STRICT;
CREATE TABLE tool_calls (
  id        INTEGER PRIMARY KEY,
  at        TEXT NOT NULL DEFAULT $NOW $TS(at),
  via       TEXT NOT NULL,
  client    TEXT,
  member_id INTEGER REFERENCES members(id),
  tool      TEXT NOT NULL,
  target_id INTEGER,
  ok        INTEGER NOT NULL,
  error     TEXT,
  how       TEXT
) STRICT;
CREATE INDEX tool_calls_at ON tool_calls (at);

-- ───── 通知・リマインド ─────
CREATE TABLE notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT,
  url        TEXT,
  dedupe_key TEXT,
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  read_at    TEXT $TS(read_at),
  pushed_at  TEXT $TS(pushed_at)
) STRICT;
CREATE UNIQUE INDEX notifications_dedupe ON notifications (member_id, dedupe_key);
CREATE INDEX notifications_member_id ON notifications (member_id, id);
CREATE TABLE push_subscriptions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  device     TEXT,
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  last_ok_at TEXT $TS(last_ok_at),
  fail_count INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX push_subscriptions_member ON push_subscriptions (member_id);
CREATE TABLE reminders (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  text       TEXT NOT NULL,
  remind_at  TEXT NOT NULL $TS(remind_at),
  url        TEXT,
  created_by INTEGER REFERENCES members(id),
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'cancelled')),
  sent_at    TEXT $TS(sent_at)
) STRICT;
CREATE INDEX reminders_due ON reminders (status, remind_at);

-- ───── タスク・申請・会議 ─────
CREATE TABLE minutes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  held_on    TEXT NOT NULL $DAY(held_on),
  title      TEXT NOT NULL,
  attendees  TEXT,
  body       TEXT,
  created_by INTEGER REFERENCES members(id),
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  transcript TEXT,
  updated_at TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE TABLE minutes_drafts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  status     TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'ready', 'failed')),
  held_on    TEXT $DAY(held_on),
  attendees  TEXT,
  transcript TEXT NOT NULL,
  draft      TEXT,
  created_by INTEGER REFERENCES members(id),
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  updated_at TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE TABLE tasks (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  department_id TEXT NOT NULL REFERENCES departments(id),
  assignee_id   INTEGER REFERENCES members(id),
  due_date      TEXT $DAY(due_date),
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
  recurrence    TEXT CHECK (recurrence IN ('daily', 'weekly', 'monthly', 'yearly')),
  notes         TEXT,
  source        TEXT,             -- 取り込み元(notion・grok など)。LINE からなら NULL
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  completed_at  TEXT $TS(completed_at),
  minutes_id    INTEGER REFERENCES minutes(id),
  kind          TEXT,
  progress      TEXT CHECK (progress IN ('someday', 'todo', 'doing')),
  completed_by  INTEGER REFERENCES members(id),
  recurrence_of INTEGER REFERENCES tasks(id) ON DELETE SET NULL,  -- 繰り返しで自動で作った回なら、元のタスク
  updated_at    TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE INDEX tasks_open ON tasks (status, due_date);
CREATE INDEX tasks_kind ON tasks (kind, status);
CREATE INDEX tasks_minutes ON tasks (minutes_id);
CREATE INDEX tasks_recurrence_of ON tasks (recurrence_of);
CREATE TABLE task_comments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id    INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  member_id  INTEGER REFERENCES members(id),
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  author     TEXT
) STRICT;
CREATE INDEX task_comments_task ON task_comments (task_id, created_at);
CREATE TABLE requests (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  department_id TEXT NOT NULL REFERENCES departments(id),
  amount        INTEGER,
  requester_id  INTEGER NOT NULL REFERENCES members(id),
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  decided_by    INTEGER REFERENCES members(id),
  decided_at    TEXT $TS(decided_at),
  note          TEXT,
  created_at    TEXT NOT NULL DEFAULT $NOW $TS(created_at)
) STRICT;
CREATE TABLE meeting_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  kind          TEXT NOT NULL CHECK (kind IN ('decision', 'topic')),
  content       TEXT NOT NULL,
  department_id TEXT REFERENCES departments(id),
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  held_on       TEXT $DAY(held_on),
  source        TEXT,
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  minutes_id    INTEGER REFERENCES minutes(id),
  updated_at    TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE INDEX meeting_items_minutes ON meeting_items (minutes_id);
CREATE TABLE rules (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  kind          TEXT NOT NULL DEFAULT 'rule' CHECK (kind IN ('rule', 'procedure')),
  title         TEXT NOT NULL,
  body          TEXT NOT NULL,
  department_id TEXT REFERENCES departments(id),
  source        TEXT,
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  updated_at    TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE TABLE goals (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  period_type   TEXT NOT NULL CHECK (period_type IN ('month', 'half', 'year')),
  period        TEXT NOT NULL,
  department_id TEXT REFERENCES departments(id),
  kind          TEXT NOT NULL DEFAULT 'goal' CHECK (kind IN ('policy', 'goal')),
  title         TEXT NOT NULL,
  target        TEXT,
  owner_id      INTEGER REFERENCES members(id),
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'achieved', 'missed', 'dropped')),
  review        TEXT,
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  updated_at    TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE INDEX goals_period ON goals (period_type, period);
CREATE TABLE feature_requests (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  title        TEXT NOT NULL,
  detail       TEXT,
  area         TEXT,
  status       TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'accepted', 'doing', 'done', 'declined')),
  response     TEXT,
  requested_by INTEGER REFERENCES members(id),
  via          TEXT,
  created_at   TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  updated_at   TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE INDEX feature_requests_status ON feature_requests (status, created_at);

-- ───── 予定・カレンダー ─────
CREATE TABLE events (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  title           TEXT NOT NULL,
  department_id   TEXT NOT NULL REFERENCES departments(id),
  starts_at       TEXT NOT NULL $TSD(starts_at),   -- 終日は日付だけ
  ends_at         TEXT $TSD(ends_at),
  location        TEXT,
  for_all         INTEGER NOT NULL DEFAULT 0 CHECK (for_all IN (0, 1)),  -- 1 なら家族全員の予定(参加者は event_participants)
  driver_id       INTEGER REFERENCES members(id),
  notes           TEXT,
  source          TEXT,
  created_by      INTEGER REFERENCES members(id),
  created_at      TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  kind            TEXT CHECK (kind IN ('nursery', 'dropoff', 'pickup')),
  parent_event_id INTEGER REFERENCES events(id),
  updated_at      TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE INDEX events_start ON events (starts_at);
CREATE INDEX events_kind ON events (kind, starts_at);
CREATE INDEX events_parent ON events (parent_event_id);
CREATE TABLE event_participants (
  event_id  INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id),
  PRIMARY KEY (event_id, member_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX event_participants_member ON event_participants (member_id, event_id);
CREATE TABLE event_invites (
  event_id   INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  email      TEXT NOT NULL,
  sequence   INTEGER NOT NULL DEFAULT 0,
  starts_at  TEXT $TS(starts_at),
  ends_at    TEXT $TS(ends_at),
  status     TEXT NOT NULL CHECK (status IN ('sent', 'cancelled', 'failed')),
  response   TEXT,
  last_error TEXT,
  updated_at TEXT NOT NULL DEFAULT $NOW $TS(updated_at),
  PRIMARY KEY (event_id, email)
) STRICT;
CREATE TABLE calendars (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id      INTEGER NOT NULL REFERENCES members(id),
  name           TEXT NOT NULL,
  url            TEXT NOT NULL,
  mask_titles    INTEGER NOT NULL DEFAULT 1,
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  last_synced_at TEXT $TS(last_synced_at),
  last_error     TEXT,
  event_count    INTEGER,
  created_at     TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  title_scope    TEXT NOT NULL DEFAULT 'owner' CHECK (title_scope IN ('none', 'owner', 'family')),
  send_invites   INTEGER NOT NULL DEFAULT 0,
  invite_email   TEXT
) STRICT;
CREATE TABLE ext_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  calendar_id INTEGER NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
  start_at    TEXT NOT NULL $TSD(start_at),
  end_at      TEXT NOT NULL $TSD(end_at),
  all_day     INTEGER NOT NULL DEFAULT 0,
  title       TEXT
) STRICT;
CREATE INDEX ext_events_start ON ext_events (start_at);
CREATE INDEX ext_events_calendar ON ext_events (calendar_id);
CREATE TABLE lessons (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id   INTEGER NOT NULL REFERENCES members(id),
  name        TEXT NOT NULL,
  provider    TEXT,
  weekday     INTEGER CHECK (weekday BETWEEN 0 AND 6),
  start_time  TEXT,
  end_time    TEXT,
  fee_monthly INTEGER,
  started_on  TEXT $DAY(started_on),
  ended_on    TEXT $DAY(ended_on),
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'ended')),
  contact     TEXT,
  notes       TEXT,
  created_by  INTEGER REFERENCES members(id),
  created_at  TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  updated_at  TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE TABLE trips (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  destination TEXT,
  start_on    TEXT $DAY(start_on),
  end_on      TEXT $DAY(end_on),
  status      TEXT NOT NULL DEFAULT 'idea' CHECK (status IN ('idea', 'planned', 'booked', 'done', 'dropped')),
  budget      INTEGER,
  cost        INTEGER,
  members     TEXT,                -- 行く人の名前(家族でない人も入るので文字のまま)
  notes       TEXT,
  album_id    INTEGER REFERENCES albums(id) ON DELETE SET NULL,
  event_id    INTEGER REFERENCES events(id) ON DELETE SET NULL,
  created_by  INTEGER REFERENCES members(id),
  created_at  TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  updated_at  TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE INDEX trips_album ON trips (album_id);
CREATE INDEX trips_event ON trips (event_id);

-- ───── アルバム ─────
CREATE TABLE albums (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  title          TEXT NOT NULL,
  description    TEXT,
  cover_photo_id INTEGER REFERENCES photos(id) ON DELETE SET NULL,
  event_date     TEXT $DAY(event_date),
  department_id  TEXT NOT NULL DEFAULT 'leisure' REFERENCES departments(id),
  created_by     INTEGER REFERENCES members(id),
  created_at     TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  updated_at     TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE TABLE photos (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  album_id     INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
  r2_key       TEXT NOT NULL UNIQUE,
  thumb_key    TEXT,
  kind         TEXT NOT NULL DEFAULT 'image' CHECK (kind IN ('image', 'video')),
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL DEFAULT 0,
  width        INTEGER,
  height       INTEGER,
  file_name    TEXT,
  caption      TEXT,
  taken_at     TEXT $TS(taken_at),
  status       TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'ready')),
  uploaded_by  INTEGER REFERENCES members(id),
  created_at   TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  upload_id    TEXT
) STRICT;
CREATE INDEX photos_album ON photos (album_id, taken_at);
CREATE INDEX photos_created_group ON photos (created_at, status, album_id, uploaded_by);
CREATE INDEX photos_taken ON photos (taken_at);
CREATE INDEX photos_taken_md ON photos (substr(taken_at, 6, 5), taken_at);
CREATE TABLE photo_comments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  photo_id   INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  member_id  INTEGER NOT NULL REFERENCES members(id),
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  author     TEXT
) STRICT;
CREATE INDEX photo_comments_photo ON photo_comments (photo_id, id);
CREATE TABLE photo_likes (
  photo_id   INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  taps       INTEGER NOT NULL DEFAULT 1 CHECK (taps >= 1),   -- 押した回数(押すたびに増える)
  PRIMARY KEY (photo_id, member_id)
) STRICT;
CREATE TABLE album_views (
  album_id  INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  viewed_at TEXT NOT NULL DEFAULT $NOW $TS(viewed_at),
  PRIMARY KEY (album_id, member_id)
) STRICT;

-- ───── 提案・ルーティン・タイムライン ─────
CREATE TABLE routines (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  department_id TEXT NOT NULL REFERENCES departments(id),
  title         TEXT NOT NULL,
  instructions  TEXT NOT NULL,
  cadence       TEXT NOT NULL CHECK (cadence IN ('daily', 'weekly', 'biweekly', 'monthly', 'quarterly')),
  next_run_on   TEXT NOT NULL $DAY(next_run_on),
  last_run_at   TEXT $TS(last_run_at),
  audience      TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'parents')),
  enabled       INTEGER NOT NULL DEFAULT 1,
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  run_weekday   INTEGER,
  run_day       INTEGER,
  run_hour      INTEGER,
  condition     TEXT,
  run_now       INTEGER NOT NULL DEFAULT 0,
  send_line     INTEGER NOT NULL DEFAULT 0,
  updated_at    TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE TABLE insights (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  department_id   TEXT NOT NULL REFERENCES departments(id),
  routine_id      INTEGER REFERENCES routines(id),
  kind            TEXT NOT NULL DEFAULT 'research' CHECK (kind IN ('research', 'proposal', 'reminder', 'report')),
  title           TEXT NOT NULL,
  summary         TEXT NOT NULL,
  body            TEXT,
  links           TEXT,
  audience        TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'parents')),
  author          TEXT NOT NULL DEFAULT '家庭秘書',
  created_by      INTEGER REFERENCES members(id),
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at      TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  image_url       TEXT,
  image_checked   INTEGER NOT NULL DEFAULT 0,
  saved_by        INTEGER REFERENCES members(id),
  saved_at        TEXT $TS(saved_at),
  image_key       TEXT,
  archived_by     INTEGER REFERENCES members(id),
  task_id         INTEGER REFERENCES tasks(id),
  meeting_item_id INTEGER REFERENCES meeting_items(id),
  format          TEXT,
  data            TEXT,
  dismiss_reason  TEXT,
  dismiss_note    TEXT,
  dismissed_at    TEXT $TS(dismissed_at),
  updated_at      TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE INDEX insights_dept ON insights (department_id, id);
CREATE INDEX insights_saved ON insights (saved_at);
CREATE INDEX insights_routine ON insights (routine_id);
CREATE INDEX insights_task ON insights (task_id);
CREATE INDEX insights_meeting_item ON insights (meeting_item_id);
CREATE TABLE insight_photos (
  insight_id INTEGER NOT NULL REFERENCES insights(id) ON DELETE CASCADE,
  photo_id   INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,
  PRIMARY KEY (insight_id, position)
) STRICT, WITHOUT ROWID;
CREATE INDEX insight_photos_photo ON insight_photos (photo_id);
CREATE TABLE insight_comments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  insight_id INTEGER NOT NULL REFERENCES insights(id) ON DELETE CASCADE,
  member_id  INTEGER REFERENCES members(id),
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  author     TEXT
) STRICT;
CREATE INDEX insight_comments_insight ON insight_comments (insight_id, created_at);
CREATE TABLE routine_runs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  routine_id    INTEGER REFERENCES routines(id),
  routine_title TEXT NOT NULL,             -- ルーティンを消しても残すための写し
  department_id TEXT REFERENCES departments(id),
  run_on        TEXT NOT NULL $DAY(run_on),
  trigger       TEXT NOT NULL DEFAULT 'schedule' CHECK (trigger IN ('schedule', 'manual', 'direct')),
  status        TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'posted', 'skipped', 'failed', 'missed')),
  attempts      INTEGER NOT NULL DEFAULT 1,
  requested_at  TEXT $TS(requested_at),
  completed_at  TEXT $TS(completed_at),
  insight_id    INTEGER REFERENCES insights(id),
  reason        TEXT,
  created_at    TEXT NOT NULL DEFAULT $NOW $TS(created_at)
) STRICT;
CREATE INDEX routine_runs_routine ON routine_runs (routine_id, id);
CREATE INDEX routine_runs_day ON routine_runs (run_on);
CREATE INDEX routine_runs_open ON routine_runs (status) WHERE status IN ('requested', 'failed');
CREATE INDEX routine_runs_insight ON routine_runs (insight_id);
-- タイムラインの項目へのコメント・非表示・いいね。item_type はタイムラインの種類(task_done など)、insight は提案そのもの
CREATE TABLE feed_comments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  item_type  TEXT NOT NULL,
  item_id    INTEGER NOT NULL,
  member_id  INTEGER NOT NULL REFERENCES members(id),
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  author     TEXT
) STRICT;
CREATE INDEX feed_comments_item ON feed_comments (item_type, item_id, id);
CREATE TABLE feed_hidden (
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL,
  item_id   INTEGER NOT NULL,
  hidden_at TEXT NOT NULL DEFAULT $NOW $TS(hidden_at),
  PRIMARY KEY (member_id, item_type, item_id)
) STRICT;
-- タイムラインの投稿(何が・いつ・誰に見せるか)。元の表のトリガーが保つ(scripts/schema/feed.mjs。作り直しのときに付け直す)
CREATE TABLE feed_items (
  type     TEXT NOT NULL,
  item_id  INTEGER NOT NULL,
  grp      TEXT NOT NULL,
  at       TEXT NOT NULL,
  dept     TEXT,
  audience TEXT,
  owner_id INTEGER,
  PRIMARY KEY (type, item_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX feed_items_at ON feed_items (at);
CREATE INDEX feed_items_grp ON feed_items (grp, at);
CREATE TABLE feed_likes (
  item_type  TEXT NOT NULL,
  item_id    INTEGER NOT NULL,
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  taps       INTEGER NOT NULL DEFAULT 1 CHECK (taps >= 1),   -- 押した回数(押すたびに増える)
  PRIMARY KEY (item_type, item_id, member_id)
) STRICT;

-- ───── 育児・健康 ─────
CREATE TABLE baby_kinds (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  label      TEXT NOT NULL UNIQUE,
  color      TEXT NOT NULL DEFAULT '#8e8e93',
  sort       INTEGER NOT NULL DEFAULT 0,
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at)
) STRICT;
CREATE TABLE baby_logs (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id      INTEGER NOT NULL REFERENCES members(id),
  kind           TEXT NOT NULL,          -- breast・formula・sleep・wake・poop など。自分で作った種類は custom
  at             TEXT NOT NULL $TS(at),
  amount_ml      INTEGER,
  left_min       INTEGER,
  right_min      INTEGER,
  value          REAL,
  text           TEXT,
  note           TEXT,
  created_by     INTEGER REFERENCES members(id),
  created_at     TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  source         TEXT,
  mood           TEXT,
  custom_kind_id INTEGER REFERENCES baby_kinds(id),  -- kind = 'custom' のときの種類
  updated_at     TEXT NOT NULL DEFAULT $NOW $TS(updated_at),
  CHECK ((kind = 'custom') = (custom_kind_id IS NOT NULL))
) STRICT;
CREATE INDEX baby_logs_member_at ON baby_logs (member_id, at);
CREATE INDEX baby_logs_source ON baby_logs (member_id, source);
CREATE INDEX baby_logs_custom_kind ON baby_logs (custom_kind_id) WHERE custom_kind_id IS NOT NULL;
-- 離乳食の記録だけの索引(0057)。kind IN ('solids', 'snack', 'meal') と同じ並びで書いた問い合わせで使われる
CREATE INDEX baby_logs_meals ON baby_logs (member_id, at) WHERE kind IN ('solids', 'snack', 'meal');
CREATE TABLE baby_meal_items (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  log_id INTEGER NOT NULL REFERENCES baby_logs(id) ON DELETE CASCADE,
  food   TEXT NOT NULL,
  amount TEXT,
  sort   INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX baby_meal_items_log ON baby_meal_items (log_id);
CREATE TABLE baby_foods (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL REFERENCES members(id),
  food      TEXT NOT NULL,
  first_on  TEXT NOT NULL $DAY(first_on),
  reaction  TEXT NOT NULL DEFAULT 'ok' CHECK (reaction IN ('ok', 'caution', 'allergy')),
  note      TEXT,
  liking    TEXT,
  category  TEXT,
  source    TEXT,
  UNIQUE (member_id, food)
) STRICT;
CREATE TABLE baby_diary (
  member_id  INTEGER NOT NULL REFERENCES members(id),
  day        TEXT NOT NULL $DAY(day),
  body       TEXT,
  photo_id   INTEGER REFERENCES photos(id) ON DELETE SET NULL,
  updated_by INTEGER REFERENCES members(id),
  updated_at TEXT NOT NULL DEFAULT $NOW $TS(updated_at),
  PRIMARY KEY (member_id, day)
) STRICT;
CREATE INDEX baby_diary_photo ON baby_diary (photo_id);
CREATE TABLE growth_records (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id   INTEGER NOT NULL REFERENCES members(id),
  measured_on TEXT NOT NULL $DAY(measured_on),
  height_cm   REAL,
  weight_kg   REAL,
  head_cm     REAL,
  notes       TEXT,
  created_by  INTEGER REFERENCES members(id),
  created_at  TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  chest_cm    REAL,
  foot_cm     REAL
) STRICT;
CREATE INDEX growth_member ON growth_records (member_id, measured_on);
CREATE TABLE immunizations (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id  INTEGER NOT NULL REFERENCES members(id),
  code       TEXT NOT NULL,
  name       TEXT NOT NULL,
  done_on    TEXT NOT NULL $DAY(done_on),
  facility   TEXT,
  notes      TEXT,
  created_by INTEGER REFERENCES members(id),
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at)
) STRICT;
CREATE INDEX immunizations_member ON immunizations (member_id, code);
CREATE TABLE medical_visits (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id  INTEGER NOT NULL REFERENCES members(id),
  visited_on TEXT NOT NULL $DAY(visited_on),
  facility   TEXT,
  reason     TEXT NOT NULL,
  diagnosis  TEXT,
  treatment  TEXT,
  next_visit TEXT $DAY(next_visit),
  cost       INTEGER,
  notes      TEXT,
  created_by INTEGER REFERENCES members(id),
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  updated_at TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE INDEX medical_visits_member ON medical_visits (member_id, visited_on);

-- ───── 親戚・贈りもの・書類・暮らし ─────
CREATE TABLE contacts (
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
  created_by INTEGER REFERENCES members(id),
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  updated_at TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE TABLE gifts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  direction     TEXT NOT NULL CHECK (direction IN ('received', 'given')),
  contact_id    INTEGER REFERENCES contacts(id),
  person        TEXT,
  occasion      TEXT,
  item          TEXT NOT NULL,
  amount        INTEGER,
  gift_on       TEXT NOT NULL $DAY(gift_on),
  return_status TEXT NOT NULL DEFAULT 'none' CHECK (return_status IN ('none', 'pending', 'done')),
  return_due    TEXT $DAY(return_due),
  return_item   TEXT,
  return_on     TEXT $DAY(return_on),
  notes         TEXT,
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  updated_at    TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE INDEX gifts_pending ON gifts (return_status, return_due);
CREATE INDEX gifts_contact ON gifts (contact_id);
CREATE TABLE documents (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  department_id TEXT NOT NULL REFERENCES departments(id),
  owner_id      INTEGER REFERENCES members(id),
  expires_on    TEXT $DAY(expires_on),
  location      TEXT,
  notes         TEXT,
  source        TEXT,
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  updated_at    TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE TABLE document_files (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id  INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL,
  r2_key       TEXT NOT NULL UNIQUE,
  uploaded_by  INTEGER REFERENCES members(id),
  created_at   TEXT NOT NULL DEFAULT $NOW $TS(created_at)
) STRICT;
CREATE INDEX idx_document_files_doc ON document_files (document_id);
-- 返信・メモ(コメント)に付けた写真・動画・ファイル(src/comment-files.ts)。th はコメント欄、comment_id はその欄の表のコメントの id
CREATE TABLE comment_files (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  th           TEXT NOT NULL,
  comment_id   INTEGER NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('image', 'video', 'file')),
  name         TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL,
  width        INTEGER,
  height       INTEGER,
  r2_key       TEXT NOT NULL UNIQUE,
  thumb_key    TEXT,
  status       TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'ready')),
  uploaded_by  INTEGER NOT NULL REFERENCES members(id),
  created_at   TEXT NOT NULL DEFAULT $NOW $TS(created_at)
) STRICT;
CREATE INDEX comment_files_th ON comment_files (th, comment_id);
CREATE TABLE home_items (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  kind         TEXT NOT NULL CHECK (kind IN ('stock', 'maintenance', 'warranty', 'contract', 'other')),
  name         TEXT NOT NULL,
  place        TEXT,
  due_on       TEXT $DAY(due_on),
  cycle_months INTEGER,
  last_done_on TEXT $DAY(last_done_on),
  note         TEXT,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'done', 'archived')),
  created_by   INTEGER REFERENCES members(id),
  created_at   TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  updated_at   TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE INDEX home_items_due ON home_items (status, due_on);
CREATE TABLE meals (
  date       TEXT NOT NULL $DAY(date),
  slot       TEXT NOT NULL CHECK (slot IN ('breakfast', 'lunch', 'dinner')),
  menu       TEXT NOT NULL,
  note       TEXT,
  updated_by INTEGER REFERENCES members(id),
  updated_at TEXT NOT NULL DEFAULT $NOW $TS(updated_at),
  PRIMARY KEY (date, slot)
) STRICT;
CREATE TABLE shopping_items (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  note       TEXT,
  store      TEXT,
  status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'bought')),
  bought_at  TEXT $TS(bought_at),
  bought_by  INTEGER REFERENCES members(id),
  created_by INTEGER REFERENCES members(id),
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at)
) STRICT;
CREATE INDEX shopping_status ON shopping_items (status, created_at);

-- ───── メール・LINE ─────
CREATE TABLE mail_rules (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  match         TEXT NOT NULL UNIQUE,
  department_id TEXT NOT NULL REFERENCES departments(id),
  service       TEXT,
  created_at    TEXT NOT NULL DEFAULT $NOW $TS(created_at)
) STRICT;
CREATE TABLE mails (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id    TEXT UNIQUE,
  from_address  TEXT NOT NULL,
  from_name     TEXT,
  to_address    TEXT NOT NULL,
  subject       TEXT NOT NULL DEFAULT '',
  sent_at       TEXT $TS(sent_at),
  body_text     TEXT,
  snippet       TEXT,
  department_id TEXT REFERENCES departments(id),
  service       TEXT,
  needs_action  INTEGER NOT NULL DEFAULT 0,
  due_hint      TEXT $DAY(due_hint),
  task_id       INTEGER REFERENCES tasks(id),
  status        TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'done', 'archived')),
  received_at   TEXT NOT NULL DEFAULT $NOW $TS(received_at)
) STRICT;
CREATE INDEX mails_received ON mails (received_at);
CREATE INDEX mails_task ON mails (task_id);
CREATE TABLE nursery_memories (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  mail_id     INTEGER REFERENCES mails(id),
  member_id   INTEGER REFERENCES members(id),
  day         TEXT $DAY(day),
  url         TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'saved', 'failed')),
  tries       INTEGER NOT NULL DEFAULT 0,
  raw_key     TEXT,
  error       TEXT,
  created_at  TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  fetched_at  TEXT $TS(fetched_at),
  data        TEXT,
  imported_at TEXT $TS(imported_at),
  imported    TEXT
) STRICT;
CREATE UNIQUE INDEX nursery_memories_mail ON nursery_memories (mail_id);
CREATE INDEX nursery_memories_status ON nursery_memories (status);
CREATE TABLE chats (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('user', 'group', 'room')),
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at)
) STRICT;
CREATE TABLE line_messages (
  id              INTEGER PRIMARY KEY,
  line_message_id TEXT NOT NULL UNIQUE,
  chat_id         TEXT NOT NULL,
  member_id       INTEGER REFERENCES members(id),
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
  photo_id        INTEGER REFERENCES photos(id) ON DELETE SET NULL,
  sent_at         TEXT NOT NULL $TS(sent_at),
  created_at      TEXT NOT NULL DEFAULT $NOW $TS(created_at)
) STRICT;
CREATE INDEX line_messages_sent ON line_messages (sent_at);
CREATE INDEX line_messages_media ON line_messages (media_status);
CREATE INDEX line_messages_photo ON line_messages (photo_id);

-- ───── お金 ─────
CREATE TABLE fin_accounts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  type        TEXT NOT NULL CHECK (type IN ('bank', 'card', 'cash', 'emoney', 'securities', 'loan', 'other')),
  institution TEXT,
  owner_id    INTEGER REFERENCES members(id),
  payment_day INTEGER,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  created_at  TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  updated_at  TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE TABLE fin_balances (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES fin_accounts(id),
  date       TEXT NOT NULL $DAY(date),
  balance    INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  UNIQUE (account_id, date)
) STRICT;
CREATE TABLE fin_payee_rules (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  pattern    TEXT NOT NULL,
  direction  TEXT NOT NULL DEFAULT 'any' CHECK (direction IN ('in', 'out', 'any')),
  category   TEXT NOT NULL,
  note       TEXT,
  created_by INTEGER REFERENCES members(id),
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  UNIQUE (pattern, direction)
) STRICT;
CREATE TABLE fin_plans (
  month  TEXT NOT NULL CHECK (month IS strftime('%Y-%m', month || '-01')),
  metric TEXT NOT NULL CHECK (metric IN ('income', 'disposable', 'cost', 'savings')),
  amount INTEGER NOT NULL,
  PRIMARY KEY (month, metric)
) STRICT;
CREATE TABLE fin_recurring (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  category   TEXT NOT NULL,
  amount     INTEGER NOT NULL,
  day        INTEGER NOT NULL DEFAULT 25 CHECK (day BETWEEN 1 AND 31),
  cadence    TEXT NOT NULL DEFAULT 'monthly' CHECK (cadence IN ('monthly', 'bimonthly', 'quarterly', 'yearly')),
  month      INTEGER CHECK (month BETWEEN 1 AND 12),
  account_id INTEGER REFERENCES fin_accounts(id),
  starts_on  TEXT $DAY(starts_on),
  ends_on    TEXT $DAY(ends_on),
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  created_by INTEGER REFERENCES members(id),
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  updated_at TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE INDEX fin_recurring_account ON fin_recurring (account_id);
CREATE TABLE fin_transactions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  date        TEXT NOT NULL $DAY(date),
  amount      INTEGER NOT NULL,
  category    TEXT NOT NULL,
  payee       TEXT,
  account_id  INTEGER REFERENCES fin_accounts(id),
  memo        TEXT,
  status      TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'unconfirmed')),
  source      TEXT NOT NULL DEFAULT 'manual',
  external_id TEXT UNIQUE,
  mail_id     INTEGER REFERENCES mails(id),
  created_by  INTEGER REFERENCES members(id),
  created_at  TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  updated_at  TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE INDEX fin_tx_date ON fin_transactions (date);
CREATE INDEX fin_tx_account ON fin_transactions (account_id, date);
CREATE INDEX fin_tx_mail ON fin_transactions (mail_id);
CREATE TABLE kid_pots (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id    INTEGER NOT NULL REFERENCES members(id),
  name         TEXT NOT NULL,
  type         TEXT NOT NULL DEFAULT 'bank' CHECK (type IN ('bank', 'insurance', 'investment', 'cash', 'other')),
  institution  TEXT,
  goal_amount  INTEGER,
  goal_date    TEXT $DAY(goal_date),
  goal_label   TEXT,
  monthly_plan INTEGER,
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  created_by   INTEGER REFERENCES members(id),
  created_at   TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  updated_at   TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE INDEX kid_pots_member ON kid_pots (member_id, status);
CREATE TABLE kid_savings (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  pot_id     INTEGER NOT NULL REFERENCES kid_pots(id),
  date       TEXT NOT NULL $DAY(date),
  amount     INTEGER NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'parent' CHECK (kind IN ('gift', 'otoshidama', 'allowance', 'parent', 'interest', 'gain', 'withdrawal', 'other')),
  from_who   TEXT,
  memo       TEXT,
  created_by INTEGER REFERENCES members(id),
  created_at TEXT NOT NULL DEFAULT $NOW $TS(created_at),
  updated_at TEXT NOT NULL DEFAULT $NOW $TS(updated_at)
) STRICT;
CREATE INDEX kid_savings_pot ON kid_savings (pot_id, date);
-- お金の記録を直す・消すときの、前の行(トリガーで入れる。アプリからは書かない)
CREATE TABLE change_log (
  id         INTEGER PRIMARY KEY,
  table_name TEXT NOT NULL,
  row_key    TEXT NOT NULL,                 -- 行の id(fin_plans は 月:項目)
  op         TEXT NOT NULL CHECK (op IN ('update', 'delete')),
  old        TEXT NOT NULL,                 -- 前の行(JSON)
  changed_at TEXT NOT NULL DEFAULT $NOW $TS(changed_at)
) STRICT;
CREATE INDEX change_log_row ON change_log (table_name, row_key, id);
