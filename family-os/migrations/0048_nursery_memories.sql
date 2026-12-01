-- 保育園(ポピンズ)の「ポピンズメモリー」(その日の園での様子)。メールが届いたら、家族OSがマイページにログインして読みに行く(src/poppins.ts)。
-- ログインの ID とパスワードは settings の poppins に暗号にしてしまう(src/secret-box.ts)。読んだ画面は R2 にしまう(raw_key)
CREATE TABLE nursery_memories (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  mail_id     INTEGER REFERENCES mails(id),
  member_id   INTEGER REFERENCES members(id),   -- どの子の日誌か(名前が合ったとき)
  day         TEXT,                             -- YYYY-MM-DD
  url         TEXT NOT NULL,                    -- メールにあったマイページの URL
  status      TEXT NOT NULL DEFAULT 'pending',  -- pending(まだ)・saved(画面を読んでしまった)・failed(読めなかった)
  tries       INTEGER NOT NULL DEFAULT 0,
  raw_key     TEXT,
  error       TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  fetched_at  TEXT
);
CREATE UNIQUE INDEX nursery_memories_mail ON nursery_memories (mail_id);
CREATE INDEX nursery_memories_status ON nursery_memories (status);
