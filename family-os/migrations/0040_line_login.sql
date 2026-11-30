-- LINE ログイン(登録と入り直しだけに使う。src/line-login.ts)
-- LINE に送り出したときの state(ブラウザの Cookie と組で確かめる)と、PKCE・nonce
CREATE TABLE IF NOT EXISTS line_auth (
  state_hash TEXT PRIMARY KEY,
  nonce      TEXT NOT NULL,
  verifier   TEXT NOT NULL,
  mode       TEXT NOT NULL CHECK (mode IN ('enter', 'link')),
  member_id  INTEGER REFERENCES members(id),   -- link のとき: 結び付けをはじめた人
  expires_at TEXT NOT NULL
);
-- LINE で入ってきた人に渡す「パスキーを作るだけ」の許可(普段のログインの代わりにはならない)
--   setup   … パスキーをまだ持たない人。すぐ使える
--   recover … パスキーを持っている人の入り直し。ほかの親が承認するまで待つ(ほかに親がいなければ24時間待つ)
CREATE TABLE IF NOT EXISTS line_grants (
  id            INTEGER PRIMARY KEY,
  id_hash       TEXT NOT NULL UNIQUE,
  member_id     INTEGER NOT NULL REFERENCES members(id),
  purpose       TEXT NOT NULL CHECK (purpose IN ('setup', 'recover')),
  status        TEXT NOT NULL CHECK (status IN ('waiting', 'ready')),
  auto_ready_at TEXT,                 -- ほかに承認できる親がいないとき、この時刻に使えるようにする
  ready_until   TEXT,                 -- 使えるようになってから、パスキーを作れる期限
  approved_by   INTEGER REFERENCES members(id),
  expires_at    TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS line_grants_member ON line_grants (member_id);
