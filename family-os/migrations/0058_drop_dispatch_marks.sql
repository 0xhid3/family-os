-- ルーティンを「今日はもう頼んだ」の印は、実行ログ(routine_runs)の返事待ちの行で持つようにした(src/routine-runs.ts の claimDispatch)。
-- 設定の表に日ごとに増えていた印を消す。設定の表には設定だけを置く
DELETE FROM settings WHERE key LIKE 'grok_dispatch:%';
