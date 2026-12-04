-- 育児記録の「できたこと」を新しい順に引く索引は、前のタイムラインだけが使っていた(今は feed_items から読む)。書くたびの手間を減らすため消す
DROP INDEX IF EXISTS baby_logs_milestone;
