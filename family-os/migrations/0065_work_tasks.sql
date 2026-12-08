-- 家族の仕事のタスク(経営OSなどから本人が写す)。件名は本人だけが見え、家族と LINE には「仕事」とだけ出す(src/work-tasks.ts)。
-- 写すたびに、渡された一覧を今の全部として置き換える(渡されなかったものは済んだとして消す)。重要の印(important)は写し直しても残す
CREATE TABLE work_tasks (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id     INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  source        TEXT NOT NULL,                 -- どこから写したか(経営OS など)
  ext_key       TEXT NOT NULL,                 -- 元のタスクの番号
  title         TEXT NOT NULL,
  start_date    TEXT CHECK (start_date IS date(start_date)),
  due_date      TEXT CHECK (due_date IS date(due_date)),
  progress      TEXT NOT NULL DEFAULT 'todo' CHECK (progress IN ('someday', 'todo', 'doing')),
  waiting       INTEGER NOT NULL DEFAULT 0 CHECK (waiting IN (0, 1)),   -- 相手の返事待ち
  important     INTEGER NOT NULL DEFAULT 0 CHECK (important IN (0, 1)),
  first_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')),
  synced_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours')),
  UNIQUE (member_id, source, ext_key)
) STRICT;
-- 家のタスクの重要の印(自分だけの優先順位の画面で、緊急×重要に分けるのに使う)
ALTER TABLE tasks ADD COLUMN important INTEGER NOT NULL DEFAULT 0 CHECK (important IN (0, 1));
