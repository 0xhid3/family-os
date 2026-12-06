-- 家族OSから送ったメール(src/mail-send.ts)。送れたものも、送れなかったものも残す
CREATE TABLE sent_mails (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  to_address  TEXT NOT NULL,
  subject     TEXT NOT NULL DEFAULT '',
  body_text   TEXT NOT NULL DEFAULT '',
  sent_by     INTEGER REFERENCES members(id),
  status      TEXT NOT NULL CHECK (status IN ('sent', 'failed')),
  error       TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')) CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', created_at, '+9 hours'))
) STRICT;
CREATE INDEX sent_mails_created ON sent_mails (created_at);
