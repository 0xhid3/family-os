-- 画面で見る用の軽い版(src/media-view.ts)。写真は長い辺 2048px の WebP、動画は 1280px の MP4。元のファイルは r2_key にそのまま残す。
-- view_tries は作ろうとした回数。3 以上なら作らない(元のままで十分に軽い・作れない形式や長さ)
ALTER TABLE photos ADD COLUMN view_key TEXT;
ALTER TABLE photos ADD COLUMN view_tries INTEGER NOT NULL DEFAULT 0;
ALTER TABLE comment_files ADD COLUMN view_key TEXT;
ALTER TABLE comment_files ADD COLUMN view_tries INTEGER NOT NULL DEFAULT 0;
