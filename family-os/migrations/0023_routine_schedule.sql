-- ルーティンの実行の条件
--   run_weekday … 毎週・2週ごとに回す曜日(0=日〜6=土)。なければ前回から7日・14日後
--   run_day     … 毎月・3か月ごとに回す日(1〜31。31 は月末)。なければ前回と同じ日
--   run_hour    … 回す時刻(日本時間の時。なければ7時)
--   condition   … 文で書く条件(例: チラシが新しくなっていなければ回さない)。Grok が確かめ、合わなければ skip する
--   run_now     … 「今すぐ回す」を押した(時刻を待たずに次の10分で頼む)。書き戻すと 0 に戻る
ALTER TABLE routines ADD COLUMN run_weekday INTEGER;
ALTER TABLE routines ADD COLUMN run_day INTEGER;
ALTER TABLE routines ADD COLUMN run_hour INTEGER;
ALTER TABLE routines ADD COLUMN condition TEXT;
ALTER TABLE routines ADD COLUMN run_now INTEGER NOT NULL DEFAULT 0;
