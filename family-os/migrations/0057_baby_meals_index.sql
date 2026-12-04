-- 離乳食(ごはん・おやつ・離乳食)の記録だけを、子どもと時刻の順に並べた部分索引
-- 使われるのは、問い合わせの条件が kind IN ('solids', 'snack', 'meal') と同じ並びで書かれているときだけ(src/weaning.ts)。
-- 離乳食を始めた日・最近の離乳食・月の離乳食を、ほかの記録(授乳・睡眠など)を読み飛ばして引ける。
-- (member_id, kind, at) の索引にすると、最後の授乳なども種類ごとに引いて並べ替えるようになり、かえって読む行が増える
CREATE INDEX IF NOT EXISTS baby_logs_meals ON baby_logs (member_id, at) WHERE kind IN ('solids', 'snack', 'meal');
PRAGMA optimize;
