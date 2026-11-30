-- 人ごとの設定(通知の出し方・タイムラインの「すべて」に出すもの)。行がなければ既定(src/prefs.ts)
--   notify:<種類> = push(端末にも届ける)・bell(ベルだけ)・off(出さない)
--   feed:<タブ>   = on・off(タイムラインの「すべて」に出すか)
CREATE TABLE member_prefs (
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  key        TEXT NOT NULL,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (member_id, key)
);
