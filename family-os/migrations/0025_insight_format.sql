-- 提案の見せ方。format が 'menu' なら data(JSON)に献立の形(日ごとの献立・取り分け・買い物リスト)を入れ、画面は献立用の見せ方にする
ALTER TABLE insights ADD COLUMN format TEXT;
ALTER TABLE insights ADD COLUMN data TEXT;
