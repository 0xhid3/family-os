-- 保育園のメモリーの「ナーサリーより」を読み取ったもの(data、JSON。src/nursery-import.ts)と、
-- ルーティン(家庭秘書)が育児記録に入れ終えたとき(imported_at)・入れたものの短い説明(imported)
ALTER TABLE nursery_memories ADD COLUMN data TEXT;
ALTER TABLE nursery_memories ADD COLUMN imported_at TEXT;
ALTER TABLE nursery_memories ADD COLUMN imported TEXT;
