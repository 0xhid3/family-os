-- ログインしていない人が作れる問いかけ(パスキー)と LINE ログインの state を、つないできた元(IP のハッシュ)ごとに数える
-- (1か所から大量に作られても、家族のほかの人のログインを止めないように)
ALTER TABLE auth_challenges ADD COLUMN ip_hash TEXT;
ALTER TABLE line_auth ADD COLUMN ip_hash TEXT;
CREATE INDEX IF NOT EXISTS auth_challenges_ip ON auth_challenges (ip_hash, expires_at);
CREATE INDEX IF NOT EXISTS line_auth_ip ON line_auth (ip_hash, expires_at);
