-- タイムラインを、新しい順に索引から必要なぶんだけ引くための索引(表を丸ごと読まないため)
-- 育児記録の「できたこと」
CREATE INDEX IF NOT EXISTS baby_logs_milestone ON baby_logs (created_at) WHERE kind = 'milestone';
-- 写真の投稿のまとめ(同じアルバム・同じ人・同じ分)を、写真の表を開かずに索引だけで作る。もとの photos_created はこの索引で足りる
CREATE INDEX IF NOT EXISTS photos_created_group ON photos (created_at, status, album_id, uploaded_by);
DROP INDEX IF EXISTS photos_created;
