-- 家計: 取引の「内容・振込先」から分類を決めるルール(銀行の入出金明細の取り込みで使う)
-- pattern は内容に含まれる言葉(全角・半角・大文字小文字・空白の違いはそろえてから比べる)
-- direction は in(入金だけ)・out(出金だけ)・any(どちらも)
CREATE TABLE fin_payee_rules (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  pattern     TEXT NOT NULL,
  direction   TEXT NOT NULL DEFAULT 'any' CHECK (direction IN ('in', 'out', 'any')),
  category    TEXT NOT NULL,
  note        TEXT,
  created_by  INTEGER REFERENCES members(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (pattern, direction)
);
