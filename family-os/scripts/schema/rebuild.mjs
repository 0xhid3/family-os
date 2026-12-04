// target.sql(新しい表)と今の表から、作り直しの migration を作る
// node scripts/schema/rebuild.mjs scripts/schema/target.sql <今の形の DB(.db)> <出力 .sql> <展開した target の出力 .sql>
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync } from 'node:fs';
import { feedTriggers } from './feed.mjs';

const [targetFile, oldDbFile, outFile, expandedFile] = process.argv.slice(2);
const NOW = `(strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours'))`;
// 形の確かめ。D1 は LIKE・GLOB の型が 50 バイトを超えると失敗するので、GLOB ではなく「関数で往復させて同じ値に戻るか」で見る
//   時刻: strftime は +09:00 を読んで世界標準時にするので、9時間足して +09:00 を付けると、正しい形なら元に戻る
//   日付: date() に通して同じなら正しい日付(2026-02-30 のような日もはじける)
const TSOK = (c) => `${c} IS strftime('%Y-%m-%dT%H:%M:%S+09:00', ${c}, '+9 hours')`;
const DAYOK = (c) => `${c} IS date(${c})`;
const expand = (s) => s
  .replaceAll('$NOW', NOW)
  .replace(/\$TSD\((\w+)\)/g, (_, c) => `CHECK (${DAYOK(c)} OR ${TSOK(c)})`)
  .replace(/\$TS\((\w+)\)/g, (_, c) => `CHECK (${TSOK(c)})`)
  .replace(/\$DAY\((\w+)\)/g, (_, c) => `CHECK (${DAYOK(c)})`);
const src = readFileSync(targetFile, 'utf8');
const expanded = expand(src);
writeFileSync(expandedFile, expanded);

// 新しい表の形を、空の DB に作って読む
const nd = new DatabaseSync(':memory:');
nd.exec(expanded);
const tables = nd.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid`).all();
const indexes = nd.prepare(`SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY rowid`).all();
const cols = (db, t) => db.prepare(`PRAGMA table_info("${t}")`).all();
const od = new DatabaseSync(oldDbFile, { readOnly: true });
const oldTables = new Set(od.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'`).all().map((r) => r.name));
const names = new Set(tables.map((t) => t.name));
const gone = [...oldTables].filter((t) => !names.has(t));
if (gone.length) throw new Error('新しい形にない表: ' + gone.join(', '));

// 時刻の列の移し方。値の形を見て、世界標準時なら9時間足し、日本時間なら +09:00 を付ける
const F = `'%Y-%m-%dT%H:%M:%S+09:00'`;
const ts = (c, allowDate) => `CASE
      WHEN ${c} IS NULL THEN NULL
      WHEN length(${c}) = 19 AND substr(${c}, 11, 1) = ' ' THEN strftime(${F}, ${c}, '+9 hours')
      WHEN substr(${c}, 11, 1) = 'T' AND substr(${c}, -1) = 'Z' THEN strftime(${F}, ${c}, '+9 hours')
      WHEN length(${c}) = 16 AND substr(${c}, 11, 1) = 'T' THEN ${c} || ':00+09:00'
      WHEN length(${c}) = 19 AND substr(${c}, 11, 1) = 'T' THEN ${c} || '+09:00'
      ${allowDate ? `WHEN length(${c}) = 10 THEN ${c}\n      ` : ''}ELSE ${c} END`;
const kindOf = (table, col) => {
  const sql = tables.find((t) => t.name === table).sql;
  const line = sql.split('\n').find((l) => new RegExp(`^\\s*${col}\\s`).test(l)) ?? '';
  if (line.includes(`CHECK (${DAYOK(col)} OR`)) return 'tsd';
  if (line.includes(`CHECK (${TSOK(col)})`)) return 'ts';
  return 'plain';
};

// 列ごとの移し方(今の表にない列・意味が変わる列)
const special = {
  'tasks.source': `CASE WHEN source LIKE 'recurrence:%' THEN NULL ELSE source END`,
  'tasks.recurrence_of': `CASE WHEN source LIKE 'recurrence:%' THEN (SELECT x.id FROM tasks x WHERE x.id = CAST(substr(tasks.source, 12) AS INTEGER)) END`,
  'baby_logs.kind': `CASE WHEN kind LIKE 'custom:%' THEN 'custom' ELSE kind END`,
  'baby_logs.custom_kind_id': `CASE WHEN kind LIKE 'custom:%' THEN CAST(substr(kind, 8) AS INTEGER) END`,
  'events.for_all': `CASE WHEN participant_ids IS NULL OR trim(participant_ids) IN ('', '[]') THEN 1 ELSE 0 END`,
};
const fromRows = {
  event_participants: `SELECT DISTINCT e.id, CAST(j.value AS INTEGER) FROM events e, json_each(e.participant_ids) j WHERE json_valid(e.participant_ids)`,
  insight_photos: `SELECT i.id, CAST(j.value AS INTEGER), CAST(j.key AS INTEGER) FROM insights i, json_each(i.photo_ids) j WHERE i.photo_ids IS NOT NULL AND json_valid(i.photo_ids) AND CAST(j.value AS INTEGER) IN (SELECT id FROM photos)`,
  // th は 'feed:<種類>:<id>'(タイムラインの投稿)か '<種類>:<id>'(提案・タスクなど)。種類と id に分ける
  feed_likes: `SELECT CASE WHEN th LIKE 'feed:%' THEN substr(th, 6, instr(substr(th, 6), ':') - 1) ELSE substr(th, 1, instr(th, ':') - 1) END,
      CAST(CASE WHEN th LIKE 'feed:%' THEN substr(substr(th, 6), instr(substr(th, 6), ':') + 1) ELSE substr(th, instr(th, ':') + 1) END AS INTEGER),
      member_id, ${ts('created_at')} FROM feed_likes WHERE th LIKE '%:%'`,
};

const out = [];
const P = (s) => out.push(s);
P(`-- 表の作り直し(STRICT・時刻は日本時間の RFC 3339・参照の決まり・中間の表・お金の変更の記録)`);
P(`-- このファイルは scripts で作った。決めごとは docs/db.md`);
P(`-- 手順: 新しい表(__new)を作って写す → 古い表を消す → 名前を付け替える → 索引・トリガー → 参照を確かめる`);
P(`PRAGMA defer_foreign_keys = on;`);
P('');
const newName = (t) => `${t}__new`;
const rewriteRefs = (sql) => sql.replace(/REFERENCES (\w+)\(/g, (m, t) => names.has(t) ? `REFERENCES ${newName(t)}(` : m);
for (const { name, sql } of tables) {
  P(rewriteRefs(sql.replace(/^CREATE TABLE (\w+)/, `CREATE TABLE ${newName(name)}`)) + ';');
}
P('');
P('-- 行を写す');
for (const { name } of tables) {
  const nc = cols(nd, name).map((c) => c.name);
  if (fromRows[name]) { P(`INSERT INTO ${newName(name)} (${nc.join(', ')})\n  ${fromRows[name]};`); continue; }
  if (!oldTables.has(name)) continue;
  const oc = new Set(cols(od, name).map((c) => c.name));
  const exprs = nc.map((c) => {
    if (special[`${name}.${c}`]) return special[`${name}.${c}`];
    const k = kindOf(name, c);
    if (oc.has(c)) return k === 'plain' ? c : ts(c, k === 'tsd');
    if (c === 'updated_at') return oc.has('created_at') ? ts('created_at') : NOW;
    throw new Error(`移し方がない列: ${name}.${c}`);
  });
  P(`INSERT INTO ${newName(name)} (${nc.join(', ')})\n  SELECT ${exprs.join(',\n    ')}\n  FROM ${name};`);
}
P('');
P('-- id の続き番号を引き継ぐ(消した行の id をもう一度使わない)');
for (const { name, sql } of tables) {
  if (!/AUTOINCREMENT/.test(sql) || !oldTables.has(name)) continue;
  P(`INSERT INTO sqlite_sequence (name, seq) SELECT '${newName(name)}', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = '${newName(name)}');`);
  P(`UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT s.seq FROM sqlite_sequence s WHERE s.name = '${name}'), 0)) WHERE name = '${newName(name)}';`);
}
P('');
// 古い表を、参照する側から消す(親を先に消すと、ON DELETE CASCADE で古い子の行が動いてむだになる)
const deps = new Map([...oldTables].map((t) => [t, od.prepare(`PRAGMA foreign_key_list("${t}")`).all().map((f) => f.table).filter((p) => p !== t && oldTables.has(p))]));
const order = [], seen = new Set();
const visit = (t, stack = new Set()) => {
  if (seen.has(t)) return; if (stack.has(t)) return; stack.add(t);
  for (const [child, parents] of deps) if (parents.includes(t)) visit(child, stack);
  seen.add(t); order.push(t);
};
for (const t of oldTables) visit(t);
P('-- 古い表を消す(参照する側から)');
for (const t of order) P(`DROP TABLE ${t};`);
P('');
P('-- 名前を付け替える(ほかの表からの参照も、新しい名前に合わせて付け替わる)');
for (const { name } of tables) P(`ALTER TABLE ${newName(name)} RENAME TO ${name};`);
P('');
P('-- 索引');
for (const i of indexes) P(i.sql + ';');
P('');
P('-- 直した時刻(updated_at)を自動で入れる。アプリが updated_at を自分で変えたときは何もしない');
for (const { name } of tables) {
  if (!cols(nd, name).some((c) => c.name === 'updated_at')) continue;
  P(`CREATE TRIGGER ${name}_touch AFTER UPDATE ON ${name} FOR EACH ROW WHEN NEW.updated_at IS OLD.updated_at\nBEGIN UPDATE ${name} SET updated_at = ${NOW} WHERE rowid = NEW.rowid; END;`);
}
P('');
P('-- お金の記録は、直す・消す前の行を change_log に残す(updated_at だけが変わったときは残さない)');
const money = { fin_accounts: 'id', fin_balances: 'id', fin_recurring: 'id', fin_transactions: 'id', fin_plans: `OLD.month || ':' || OLD.metric`, kid_pots: 'id', kid_savings: 'id', gifts: 'id' };
for (const [t, key] of Object.entries(money)) {
  const cs = cols(nd, t).map((c) => c.name);
  const k = key === 'id' ? 'CAST(OLD.id AS TEXT)' : key;
  const obj = `json_object(${cs.map((c) => `'${c}', OLD.${c}`).join(', ')})`;
  const changed = cs.filter((c) => c !== 'updated_at').map((c) => `OLD.${c} IS NOT NEW.${c}`).join(' OR ');
  P(`CREATE TRIGGER ${t}_log_update AFTER UPDATE ON ${t} FOR EACH ROW WHEN ${changed}\nBEGIN INSERT INTO change_log (table_name, row_key, op, old) VALUES ('${t}', ${k}, 'update', ${obj}); END;`);
  P(`CREATE TRIGGER ${t}_log_delete AFTER DELETE ON ${t} FOR EACH ROW\nBEGIN INSERT INTO change_log (table_name, row_key, op, old) VALUES ('${t}', ${k}, 'delete', ${obj}); END;`);
}
P('');
P('-- タイムラインの表(feed_items)を保つトリガー(scripts/schema/feed.mjs)。表を作り直すと消えるので付け直す');
for (const t of feedTriggers()) P(t);
P('');
P('-- 参照の確かめ。行き先のない参照が1件でもあれば、ここで止めて全部を取り消す');
P(`CREATE TABLE _fk_guard (n INTEGER NOT NULL CHECK (n = 0)) STRICT;`);
P(`INSERT INTO _fk_guard SELECT count(*) FROM pragma_foreign_key_check;`);
P(`DROP TABLE _fk_guard;`);
P(`-- 確かめたので、消して付け替えたときに数えた分を捨てる`);
P(`PRAGMA defer_foreign_keys = off;`);
P(`PRAGMA optimize;`);
writeFileSync(outFile, out.join('\n') + '\n');
console.log('tables', tables.length, 'indexes', indexes.length, 'lines', out.length, 'bytes', Buffer.byteLength(out.join('\n')));
