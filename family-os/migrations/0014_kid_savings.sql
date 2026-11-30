-- 子どもの貯金。家の収支(収入・日々のコスト・貯蓄)とは分けて、子どもごとに持つ。親だけが見る。

-- 貯金の入れ物(子ども名義の口座・学資保険・投資・お年玉の現金 など)
CREATE TABLE kid_pots (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id     INTEGER NOT NULL REFERENCES members(id),   -- どの子の
  name          TEXT NOT NULL,                             -- 陽菜 ゆうちょ・学資保険 など
  type          TEXT NOT NULL DEFAULT 'bank' CHECK (type IN ('bank', 'insurance', 'investment', 'cash', 'other')),
  institution   TEXT,
  goal_amount   INTEGER,                                   -- 目標の額(円)
  goal_date     TEXT,                                      -- いつまでに(YYYY-MM-DD)
  goal_label    TEXT,                                      -- 大学入学 など
  monthly_plan  INTEGER,                                   -- 毎月の積立の予定(円)
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX kid_pots_member ON kid_pots (member_id, status);

-- 入れたお金・出したお金。amount は 入れたらプラス、出したらマイナス
CREATE TABLE kid_savings (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  pot_id      INTEGER NOT NULL REFERENCES kid_pots(id),
  date        TEXT NOT NULL,
  amount      INTEGER NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'parent' CHECK (kind IN ('gift', 'otoshidama', 'allowance', 'parent', 'interest', 'gain', 'withdrawal', 'other')),
  from_who    TEXT,                                        -- おばあちゃん など
  memo        TEXT,
  created_by  INTEGER REFERENCES members(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX kid_savings_pot ON kid_savings (pot_id, date);
