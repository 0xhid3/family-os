-- お知らせ(ルーティンの調べ物)の代表の画像。出典のページの og:image を一度だけ探して覚えておく
ALTER TABLE insights ADD COLUMN image_url TEXT;
ALTER TABLE insights ADD COLUMN image_checked INTEGER NOT NULL DEFAULT 0;
