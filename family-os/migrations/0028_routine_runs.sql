-- ルーティンの実行ログ: 1回の実行(頼んだ〜書き戻した)を1行で残す。ルーティンごとの記録と、稼働レポートに使う
--   trigger … schedule(時刻が来て頼んだ)・manual(「今すぐ回す」)・direct(頼まずに complete_routine が呼ばれた。LINE・MCP から直接など)
--   status  … requested(頼んで返事待ち)・posted(提案を投稿した)・skipped(伝えることなし・条件に合わず見送り)
--             failed(Grok に頼めなかった。次の10分でもう一度頼むと同じ行を使い、attempts が増える)
--             missed(頼んだのに書き戻されなかった。次の日に頼み直したとき、または1日たったときに付ける)
--   routine_id はルーティンを消すと NULL になる。そのときも題(routine_title)と部門は残す
CREATE TABLE routine_runs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  routine_id    INTEGER REFERENCES routines(id),
  routine_title TEXT NOT NULL,
  department_id TEXT REFERENCES departments(id),
  run_on        TEXT NOT NULL,                  -- YYYY-MM-DD(日本時間。頼んだ日)
  trigger       TEXT NOT NULL DEFAULT 'schedule' CHECK (trigger IN ('schedule', 'manual', 'direct')),
  status        TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'posted', 'skipped', 'failed', 'missed')),
  attempts      INTEGER NOT NULL DEFAULT 1,
  requested_at  TEXT,                           -- ISO(UTC)
  completed_at  TEXT,                           -- ISO(UTC)。書き戻した・失敗した・見送りにした時刻
  insight_id    INTEGER REFERENCES insights(id),
  reason        TEXT,                           -- 見送りの理由・頼めなかったときのエラー
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX routine_runs_routine ON routine_runs (routine_id, id);
CREATE INDEX routine_runs_day ON routine_runs (run_on);
CREATE INDEX routine_runs_open ON routine_runs (status) WHERE status IN ('requested', 'failed');
