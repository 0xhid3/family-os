-- 家庭秘書の返信を、タイムラインのコメント欄(feed_comments)にも書けるように(はじめはメールのメモへの返信)。
-- author があれば、member_id ではなくその名前(「家庭秘書」)で出す。member_id には返信を頼んだ家族を入れる
ALTER TABLE feed_comments ADD COLUMN author TEXT;
