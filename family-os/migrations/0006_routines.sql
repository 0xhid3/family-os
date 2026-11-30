-- 第1段階: 家族の登録(3段の権限)・家族のコンテキスト・部門ごとのルーティン・お知らせ

-- 家族: 生年月日・続柄・管理者
--   管理者 = 親 かつ is_admin = 1。道具の変更(ルーティン・メールのルール・家族の登録)もできる
ALTER TABLE members ADD COLUMN birth_date TEXT;      -- YYYY-MM-DD(生まれる前は予定日)
ALTER TABLE members ADD COLUMN relation TEXT;        -- 夫・妻・長女 など
ALTER TABLE members ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;
-- いちばん最初に登録した親(LINE のある親を優先)を管理者にする
UPDATE members SET is_admin = 1
 WHERE id = (SELECT id FROM members WHERE role = 'parent' AND status = 'active' ORDER BY (line_user_id IS NULL), id LIMIT 1);

-- 家族のコンテキスト: 調べ物のときに読む、家族についてのメモ
CREATE TABLE context_notes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  category      TEXT NOT NULL DEFAULT 'その他', -- 住まい・好み・健康・学校・習慣・仕事・その他 など
  content       TEXT NOT NULL,
  member_id     INTEGER REFERENCES members(id), -- 誰についてのメモか(家族全体なら NULL)
  department_id TEXT REFERENCES departments(id),
  pinned        INTEGER NOT NULL DEFAULT 0,     -- 基本情報(住まいなど)。いつも読む
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  source        TEXT,                           -- line・web・import など
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ルーティン: 部門ごとに、何を・どのくらいの頻度で調べるか。実行役(Grok など)が期限の来たものを回す
CREATE TABLE routines (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  department_id TEXT NOT NULL REFERENCES departments(id),
  title         TEXT NOT NULL,
  instructions  TEXT NOT NULL,                  -- 何を調べ、何を伝えるか
  cadence       TEXT NOT NULL CHECK (cadence IN ('daily', 'weekly', 'biweekly', 'monthly', 'quarterly')),
  next_run_on   TEXT NOT NULL,                  -- YYYY-MM-DD(日本時間)
  last_run_at   TEXT,
  audience      TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'parents')),
  enabled       INTEGER NOT NULL DEFAULT 1,
  created_by    INTEGER REFERENCES members(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- お知らせ: ルーティンの結果や提案。タイムラインと部門のページにカードで出る
CREATE TABLE insights (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  department_id TEXT NOT NULL REFERENCES departments(id),
  routine_id    INTEGER REFERENCES routines(id),
  kind          TEXT NOT NULL DEFAULT 'research' CHECK (kind IN ('research', 'proposal', 'reminder', 'report')),
  title         TEXT NOT NULL,
  summary       TEXT NOT NULL,                  -- 2〜3文の要点(タイムラインに出る)
  body          TEXT,                           -- くわしい中身
  links         TEXT,                           -- [{"title","url"}] の JSON
  audience      TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'parents')),
  author        TEXT NOT NULL DEFAULT '家庭秘書',
  created_by    INTEGER REFERENCES members(id),
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX insights_dept ON insights (department_id, id);

-- はじめのルーティン(部門ごと)。next_run_on は今日にして、最初の実行ですぐ回るようにする
INSERT INTO routines (department_id, title, instructions, cadence, next_run_on, audience) VALUES
 ('learning', '子育ての情報', '家族のコンテキスト(住まいの地域・子どもの年齢・生まれる予定の子・好み)に合う子育ての情報を調べる。住んでいる自治体の制度・手当・イベント、年齢に合った遊びや知育、季節の注意など。実際に使えるものを3つまでに絞り、出典を付ける。', 'weekly', date('now', '+9 hours'), 'all'),
 ('learning', '習い事と進路', '子どもの年齢と今の習い事を踏まえ、近くの習い事・幼児教育・将来の進路(保育園から小学校、受験の有無など)について、今の時期に知っておくとよいことを調べる。判断に関わる期限があれば先に書く。', 'monthly', date('now', '+9 hours'), 'all'),
 ('health', '季節の健康と予防接種', '住んでいる地域で流行っている感染症、季節の健康の注意、家族の年齢に合った健診・予防接種の案内(自治体の情報)を調べる。妊娠中・新生児がいる場合はその注意も。医療の判断はかかりつけ医に確認するよう添える。', 'monthly', date('now', '+9 hours'), 'all'),
 ('relations', '贈り物とお返し', '家族OSのつきあいの記録・予定・季節の行事(誕生日・お歳暮・お中元・内祝いなど)から、近いうちに要る贈り物とお返しを洗い出し、相手と予算に合う品や土産を提案する。', 'monthly', date('now', '+9 hours'), 'all'),
 ('leisure', '週末のおでかけ', '次の週末に家族(子どもの年齢・ペット・好み)で行ける、住まいから近いおでかけ先やイベントを調べ、天気と混み具合も考えて2〜3件提案する。', 'weekly', date('now', '+9 hours'), 'all'),
 ('leisure', '旅行の提案', '家族のコンテキスト(子どもの年齢・妊娠や出産の予定・ペット・好きな宿)と家族OSの予定の空きを踏まえ、次の数か月で行ける旅行を1〜2件提案する。時期・行き先・概算の費用・予約の注意を書く。', 'monthly', date('now', '+9 hours'), 'all'),
 ('finance', 'お金の制度と見直し', '家計に関わる制度(税・社会保険・児童手当・出産や育児の給付・補助金・NISA など)の変更や締め切りを調べ、この家族に関係するものと、固定費の見直しの候補を挙げる。', 'monthly', date('now', '+9 hours'), 'parents'),
 ('living', '暮らしの手続きと防災', '住まいの自治体の手続き(期限のあるもの)・季節の家事・防災の備えについて、今月やっておくとよいことを調べてまとめる。家族OSのタスクと重ならないようにする。', 'monthly', date('now', '+9 hours'), 'all'),
 ('management', '月次の振り返り', '家族OSのデータ(今月完了したタスク・残っているタスク・決めたこと・次に話すこと・予定)から、今月の振り返りと、来月の目標と家族会議の議題の案をまとめる。調べ物ではなく家族OSを読む。', 'monthly', date('now', '+9 hours'), 'parents');
