-- 外のカレンダーの予定名を、誰に見せるか。
--   none: 予定名を取り込まない(誰にも「予定あり」)
--   owner: 持ち主が画面で見たときだけ予定名。家族と LINE の家庭秘書には「予定あり」
--   family: 家族にも予定名(LINE の家庭秘書には出さない)
-- 前の mask_titles は使わなくなる(予定名を取り込んでいたものは family、取り込んでいなかったものは owner にする)
ALTER TABLE calendars ADD COLUMN title_scope TEXT NOT NULL DEFAULT 'owner' CHECK (title_scope IN ('none', 'owner', 'family'));
UPDATE calendars SET title_scope = CASE mask_titles WHEN 0 THEN 'family' ELSE 'owner' END;
