-- お知らせ(ルーティンの調べ物)へのアクション: 残す・タスクにする・会議で話す・いらない
ALTER TABLE insights ADD COLUMN saved_by INTEGER REFERENCES members(id);
ALTER TABLE insights ADD COLUMN saved_at TEXT;            -- 残したとき(流れても消えない)
ALTER TABLE insights ADD COLUMN image_key TEXT;           -- 残したお知らせの画像の R2 のキー(残したものだけ保存する)
ALTER TABLE insights ADD COLUMN archived_by INTEGER REFERENCES members(id);   -- 「いらない」を押した人(status = 'archived')
ALTER TABLE insights ADD COLUMN task_id INTEGER REFERENCES tasks(id);
ALTER TABLE insights ADD COLUMN meeting_item_id INTEGER REFERENCES meeting_items(id);
CREATE INDEX insights_saved ON insights (saved_at);
