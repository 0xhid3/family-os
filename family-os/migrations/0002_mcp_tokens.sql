-- MCP から使うためのトークン。どちらも SHA-256 のハッシュだけを保存する。

-- 個人のトークン: 使う人が決まっている(Claude などから本人が使う)
ALTER TABLE members ADD COLUMN mcp_token_hash TEXT;
CREATE UNIQUE INDEX members_mcp_token ON members (mcp_token_hash);

-- 代理のトークン: 複数の家族の発言を受けるボット(Grok の LINE ボットなど)用。
-- 呼ぶたびに acting_as で誰の発言かを渡し、その人の権限で動く。
CREATE TABLE mcp_clients (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
