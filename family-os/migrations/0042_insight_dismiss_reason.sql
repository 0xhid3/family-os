-- 提案を「いらない」にした理由(任意)。ルーティンの次の調べ物で、テーマごと避けるか・くり返さないだけかを分けるのに使う
--   known: もう知っている・済んだ / timing: 今は時期じゃない / quality: 中身が浅い・まちがい / topic: このテーマ自体いらない / other: その他
ALTER TABLE insights ADD COLUMN dismiss_reason TEXT;
ALTER TABLE insights ADD COLUMN dismiss_note TEXT;
ALTER TABLE insights ADD COLUMN dismissed_at TEXT;
