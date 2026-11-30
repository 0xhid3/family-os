-- パスキー(Face ID・Touch ID・指紋など)でのログイン。
-- 公開鍵だけを保存する(秘密の鍵は端末から出ない)。

CREATE TABLE passkeys (
  id            TEXT PRIMARY KEY,            -- 認証器が決めた ID(base64url)
  member_id     INTEGER NOT NULL REFERENCES members(id),
  public_key    TEXT NOT NULL,               -- SPKI 形式の公開鍵(base64url)
  alg           INTEGER NOT NULL,            -- -7: ES256 / -257: RS256
  sign_count    INTEGER NOT NULL DEFAULT 0,
  transports    TEXT,                        -- internal,hybrid など
  name          TEXT,                        -- 「iPhone」など、一覧で見分けるための名前
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at  TEXT
);
CREATE INDEX passkeys_member ON passkeys (member_id);

-- 登録とログインのときに1回だけ使う、ランダムな問いかけ(5分で切れる)
CREATE TABLE auth_challenges (
  challenge   TEXT PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('register', 'login')),
  member_id   INTEGER REFERENCES members(id),
  expires_at  TEXT NOT NULL
);
