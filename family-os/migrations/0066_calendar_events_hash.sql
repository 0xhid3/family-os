-- 外のカレンダーの読み込みで、前回取り込んだ予定の中身のハッシュ。同じなら消して入れ直さない(D1 の書き込みを減らす)
ALTER TABLE calendars ADD COLUMN events_hash TEXT;
