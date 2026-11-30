-- 第3段階: 家計(口座・取引・残高・定期の収支・計画)
-- 4つの数字: 収入 → 可処分所得(収入 − 税・社会保険) → 日々のコスト(固定費 + 変動費) → 貯蓄(可処分所得 − 日々のコスト)

CREATE TABLE fin_accounts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,              -- 〇〇銀行 普通、マリオットカード など
  type          TEXT NOT NULL CHECK (type IN ('bank', 'card', 'cash', 'emoney', 'securities', 'loan', 'other')),
  institution   TEXT,
  owner_id      INTEGER REFERENCES members(id),
  payment_day   INTEGER,                    -- カードの引き落とし日
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 取引。amount は 入ってくるお金がプラス、出ていくお金がマイナス
CREATE TABLE fin_transactions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  date          TEXT NOT NULL,              -- YYYY-MM-DD
  amount        INTEGER NOT NULL,
  category      TEXT NOT NULL,              -- 給与・食費 など(src/finance.ts の分類)
  payee         TEXT,                       -- 内容・お店
  account_id    INTEGER REFERENCES fin_accounts(id),
  memo          TEXT,
  status        TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'unconfirmed')),  -- メールから拾ったものは確認待ち
  source        TEXT NOT NULL DEFAULT 'manual',  -- manual・csv・mail・line
  external_id   TEXT UNIQUE,                -- 取り込みの重複を防ぐ
  mail_id       INTEGER REFERENCES mails(id),
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX fin_tx_date ON fin_transactions (date);

-- 残高(ある日の残高を記録して推移を見る)
CREATE TABLE fin_balances (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id    INTEGER NOT NULL REFERENCES fin_accounts(id),
  date          TEXT NOT NULL,
  balance       INTEGER NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (account_id, date)
);

-- 定期の収支(給与・家賃・サブスク・保険 など)。これからの分は「確定」として数える
CREATE TABLE fin_recurring (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  category      TEXT NOT NULL,
  amount        INTEGER NOT NULL,           -- 入ってくるならプラス、出ていくならマイナス
  day           INTEGER NOT NULL DEFAULT 25 CHECK (day BETWEEN 1 AND 31),
  cadence       TEXT NOT NULL DEFAULT 'monthly' CHECK (cadence IN ('monthly', 'bimonthly', 'quarterly', 'yearly')),
  month         INTEGER CHECK (month BETWEEN 1 AND 12),  -- yearly・bimonthly などの基準の月
  account_id    INTEGER REFERENCES fin_accounts(id),
  starts_on     TEXT,
  ends_on       TEXT,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 計画(月ごとの目標の数字)
CREATE TABLE fin_plans (
  month         TEXT NOT NULL,              -- YYYY-MM
  metric        TEXT NOT NULL CHECK (metric IN ('income', 'disposable', 'cost', 'savings')),
  amount        INTEGER NOT NULL,
  PRIMARY KEY (month, metric)
);

-- 家族OS の設定(家計の年度の始まりの月 など)
CREATE TABLE settings (
  key           TEXT PRIMARY KEY,
  value         TEXT NOT NULL
);
INSERT INTO settings (key, value) VALUES ('fy_start_month', '1');
