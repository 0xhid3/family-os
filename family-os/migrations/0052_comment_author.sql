-- コメントで「@家庭秘書」と呼ばれたら、家庭秘書がそのコメント欄に返信する(src/mentions.ts)。
-- タスク・写真のコメント欄にも、家庭秘書の名前で書けるように author を足す(member_id には返信を頼んだ家族を入れる)
ALTER TABLE task_comments ADD COLUMN author TEXT;
ALTER TABLE photo_comments ADD COLUMN author TEXT;
