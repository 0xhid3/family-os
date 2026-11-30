-- 買い物リストはタスクにまとめる(暮らし部門のタスクで、kind = 'shopping')。
-- shopping_items と meals(献立)の表は残すが、もう使わない。
ALTER TABLE tasks ADD COLUMN kind TEXT;   -- NULL: ふつうのタスク / 'shopping': 買い物
CREATE INDEX tasks_kind ON tasks (kind, status);
