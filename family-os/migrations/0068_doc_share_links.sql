-- 書類のファイルの共有リンク(/d/<share_token>)と、そのサムネ。
-- リンクを LINE などに貼ると、ファイルの名前とサムネが出る(ログインしなくても見える)。ファイルの中身を開くにはログインが要る。
-- share_token は推し量れない 32 桁の16進(128 ビット)。thumb_key は R2(PHOTOS の docs/ の下)の縮小画像。画面で開いたときに作って上げる
ALTER TABLE document_files ADD COLUMN share_token TEXT CHECK (share_token IS NULL OR (length(share_token) = 32 AND share_token NOT GLOB '*[^0-9a-f]*'));
ALTER TABLE document_files ADD COLUMN thumb_key TEXT;
UPDATE document_files SET share_token = lower(hex(randomblob(16))) WHERE share_token IS NULL;
CREATE UNIQUE INDEX document_files_share_token ON document_files(share_token);
