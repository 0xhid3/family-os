-- 保育園・学校の日と、送り・お迎え
-- 保育園の日(kind = 'nursery')を入れると、送り(dropoff)とお迎え(pickup)の予定を、始まりと終わりの少し前(既定45分)に置く。
-- 送り・お迎えには担当(driver_id)を付け、担当がつないでいる外のカレンダー(会社など)に招待を送る(src/school-run.ts)。
ALTER TABLE events ADD COLUMN kind TEXT CHECK (kind IN ('nursery', 'dropoff', 'pickup'));
ALTER TABLE events ADD COLUMN parent_event_id INTEGER REFERENCES events(id);   -- 送り・お迎えの元になった保育園の日
CREATE INDEX events_kind ON events (kind, starts_at);
CREATE INDEX events_parent ON events (parent_event_id);

-- 外のカレンダーに、送り・お迎えの招待を送るか。宛先は invite_email、なければ Google の iCal の URL から読み取ったアドレス
ALTER TABLE calendars ADD COLUMN send_invites INTEGER NOT NULL DEFAULT 0;
ALTER TABLE calendars ADD COLUMN invite_email TEXT;

-- 送った招待(予定と宛先ごと)。予定を消しても、取り消しを送るために残す
CREATE TABLE event_invites (
  event_id   INTEGER NOT NULL,
  email      TEXT NOT NULL,
  sequence   INTEGER NOT NULL DEFAULT 0,
  starts_at  TEXT,
  ends_at    TEXT,
  status     TEXT NOT NULL CHECK (status IN ('sent', 'cancelled', 'failed')),
  response   TEXT,                 -- 相手の返事(ACCEPTED / DECLINED / TENTATIVE)
  last_error TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (event_id, email)
);
