-- だれが完了にしたか(依頼した人への完了の知らせ・タスクの詳しい表示に使う)。これまでの完了は NULL のまま(担当の人が完了したとみなす)
ALTER TABLE tasks ADD COLUMN completed_by INTEGER REFERENCES members(id);
