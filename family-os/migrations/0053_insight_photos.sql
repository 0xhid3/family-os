-- 提案に付けるアルバムの写真(photos.id の JSON 配列)。思い出の投稿などで使う。カードの画像は1枚目のサムネイル
ALTER TABLE insights ADD COLUMN photo_ids TEXT;
