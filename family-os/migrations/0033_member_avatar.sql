-- 家族のアイコン。画像は R2(PHOTOS)の avatars/<id>/ に置き、ここで指す(src/member-avatar.ts)
ALTER TABLE members ADD COLUMN avatar_key TEXT;
