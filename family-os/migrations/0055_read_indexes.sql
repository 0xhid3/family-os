-- 表の形は変えずに、読む量を減らす索引
-- 思い出(「1年前の今日」): 月日で引く。src/album.ts の substr(p.taken_at, 6, 5) と同じ式でないと使われない
CREATE INDEX IF NOT EXISTS photos_taken_md ON photos (substr(taken_at, 6, 5), taken_at);
-- 撮影日で引く(思い出の道具の「その日の写真」と、いちばん古い年)
CREATE INDEX IF NOT EXISTS photos_taken ON photos (taken_at);
-- 通知の一覧は、その人の分を id の新しい順に読む。created_at の索引はどこも使っていない
CREATE INDEX IF NOT EXISTS notifications_member_id ON notifications (member_id, id);
DROP INDEX IF EXISTS notifications_member;
-- 索引を足したあとに、どの索引を使うかの判断の材料(統計)を作り直す
PRAGMA optimize;
