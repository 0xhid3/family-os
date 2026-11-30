-- ルーティンの結果を、家族の LINE グループにも送るか(送るのは Grok。既定は送らない)
ALTER TABLE routines ADD COLUMN send_line INTEGER NOT NULL DEFAULT 0;
