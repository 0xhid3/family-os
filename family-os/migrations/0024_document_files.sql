-- 書類に付けるファイル(PDF・写真など)。本体は R2(PHOTOS のバケットの docs/ の下)に置く
CREATE TABLE document_files (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id   INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,            -- 元のファイル名
  content_type  TEXT NOT NULL,
  size          INTEGER NOT NULL,
  r2_key        TEXT NOT NULL UNIQUE,
  uploaded_by   INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_document_files_doc ON document_files(document_id);
