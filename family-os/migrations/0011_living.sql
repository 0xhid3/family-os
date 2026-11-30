-- 暮らし: 買い物リスト・献立・住まいの期限(防災の備え・交換や点検・保証・契約の更新)

CREATE TABLE shopping_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  note        TEXT,                   -- 量・銘柄など(2本、無調整 など)
  store       TEXT,                   -- どこで買うか(スーパー・ドラッグストア・ネット など)
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'bought')),
  bought_at   TEXT,
  bought_by   INTEGER REFERENCES members(id),
  created_by  INTEGER REFERENCES members(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX shopping_status ON shopping_items (status, created_at);

-- 献立(1日 × 朝・昼・夜 で1つ)
CREATE TABLE meals (
  date        TEXT NOT NULL,          -- YYYY-MM-DD
  slot        TEXT NOT NULL CHECK (slot IN ('breakfast', 'lunch', 'dinner')),
  menu        TEXT NOT NULL,
  note        TEXT,                   -- 作る人・買い足すもの など
  updated_by  INTEGER REFERENCES members(id),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (date, slot)
);

-- 住まいの期限: 防災の備え(stock)・交換や点検(maintenance)・保証(warranty)・契約の更新(contract)
CREATE TABLE home_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  kind          TEXT NOT NULL CHECK (kind IN ('stock', 'maintenance', 'warranty', 'contract', 'other')),
  name          TEXT NOT NULL,        -- 保存水 2L×6本 / エアコンのフィルター掃除 / 冷蔵庫の保証 / 火災保険の更新
  place         TEXT,                 -- どこにあるか・どの部屋か
  due_on        TEXT,                 -- 期限・次の日(YYYY-MM-DD)
  cycle_months  INTEGER,              -- くり返す間隔(月)。済みにすると次の日が進む
  last_done_on  TEXT,
  note          TEXT,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'done', 'archived')),
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX home_items_due ON home_items (status, due_on);

-- 住まい(住所と管理会社)。ふつうは今住んでいる1件だけ。契約書そのものは書類(documents)に、更新日は home_items(contract)に入れる
CREATE TABLE residences (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  label           TEXT NOT NULL DEFAULT '自宅',
  postal_code     TEXT,
  address         TEXT,                -- 都道府県から番地まで
  building        TEXT,                -- 建物名・部屋番号
  moved_in_on     TEXT,
  manager         TEXT,                -- 管理会社・大家
  manager_contact TEXT,                -- 電話・メール・緊急連絡先
  notes           TEXT,                -- ゴミの日・駐輪場・鍵の本数 など
  status          TEXT NOT NULL DEFAULT 'current' CHECK (status IN ('current', 'past')),
  updated_by      INTEGER REFERENCES members(id),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
