-- 書類にファイルを上げるための券(家庭秘書など AI が、道具の get_upload_url でもらう URL。src/doc-files.ts)
-- 券そのものは持たず、ハッシュだけを持つ。60分で切れる。切れたものは、次に券を出すときに消す
CREATE TABLE doc_upload_tickets (
  token_hash  TEXT PRIMARY KEY,
  member_id   INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  expires_at  TEXT NOT NULL CHECK (expires_at IS strftime('%Y-%m-%dT%H:%M:%S+09:00', expires_at, '+9 hours'))
) STRICT, WITHOUT ROWID;
