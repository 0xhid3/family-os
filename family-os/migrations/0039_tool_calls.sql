-- MCP(AI)から呼ばれた道具の記録。誰のトークンで、誰として、何を呼んだか(中身は残さない)
CREATE TABLE IF NOT EXISTS tool_calls (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  via TEXT NOT NULL,            -- mcp(本人のトークン)/ delegate(代理のトークン)
  client TEXT,                  -- 代理のトークンの名前(grok-line など)
  member_id INTEGER,            -- 誰として動いたか
  tool TEXT NOT NULL,
  target_id INTEGER,            -- 引数の id(あれば)
  ok INTEGER NOT NULL,
  error TEXT
);
CREATE INDEX IF NOT EXISTS tool_calls_at ON tool_calls (at);
