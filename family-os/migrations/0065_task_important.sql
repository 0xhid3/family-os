-- 家のタスクの重要の印(タスクの「優先順位」の表示で、緊急×重要の4つの箱に分けるのに使う)
ALTER TABLE tasks ADD COLUMN important INTEGER NOT NULL DEFAULT 0 CHECK (important IN (0, 1));
