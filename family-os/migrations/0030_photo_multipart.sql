-- 大きい動画(Worker が1回で受け取れる約95MBを超えるもの)を、R2 のマルチパートで分けて上げる。上げている途中の upload id
ALTER TABLE photos ADD COLUMN upload_id TEXT;
