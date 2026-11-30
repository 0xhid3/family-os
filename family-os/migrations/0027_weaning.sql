-- 離乳食: 食材の好み・分類、食べたもの記録の食材ごとの量とごきげん

-- 食材リスト: 好み(すき・ふつう・にがて)は反応(問題なし・様子見・アレルギーの疑い)とは別に持つ
ALTER TABLE baby_foods ADD COLUMN liking TEXT;          -- like・normal・dislike(まだなら空)
ALTER TABLE baby_foods ADD COLUMN category TEXT;        -- 見本の一覧にない食材の分類(energy・protein・vitamin・other)
ALTER TABLE baby_foods ADD COLUMN source TEXT;          -- 取り込んだもとの名前(例: stepbaby)。手で入れたものは空

-- 食べたもの記録(離乳食・おやつ・ごはん)のごきげん
ALTER TABLE baby_logs ADD COLUMN mood TEXT;             -- good(いい感じ)・soso(まあまあ)・bad(ぜんぜんダメ)

-- 食べたもの記録の、食材ごとの量
CREATE TABLE baby_meal_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  log_id      INTEGER NOT NULL REFERENCES baby_logs(id) ON DELETE CASCADE,
  food        TEXT NOT NULL,
  amount      TEXT,                   -- 1さじ・30g・少し など
  sort        INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX baby_meal_items_log ON baby_meal_items (log_id);
