// ぴよログの正式な書き出し(日ごとの集計の CSV)で、PDF から読んだ記録を答え合わせして直す。
//   node scripts/piyolog-reconcile.mjs piyolog.json piyolog_daily_summary.csv > piyolog.fixed.json
//   - 育児日記は CSV の元の文に置き換える(PDF は折り返しで文が切れる)
//   - ミルクの回数・量が CSV より多い日は、回数と量がぴったり合うように一部を「のみもの」に直す
//   - 全日について ミルク・母乳・睡眠・おしっこ・うんち を比べ、合わない日を標準エラーに出す
import fs from 'node:fs';

const [jsonFile, csvFile] = process.argv.slice(2);
const data = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));

function parseCSV(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}
const rows = parseCSV(fs.readFileSync(csvFile, 'utf8').replace(/^﻿/, ''));
const head = rows[0];
const col = (n) => head.indexOf(n);
const csv = new Map(rows.slice(1).map((r) => [r[col('日付')], {
  breast: +r[col('母乳回数')], L: +r[col('母乳_左(分)')], R: +r[col('母乳_右(分)')], milk: +r[col('ミルク回数')], ml: +r[col('ミルク量(ml)')],
  sleep: +r[col('睡眠時間(分)')], pee: +r[col('おしっこ回数')], poop: +r[col('うんち回数')], diary: r[col('育児日記')] ?? '',
}]));

const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const byDay = new Map();
for (const e of data.events) { const d = e.at.slice(0, 10); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(e); }

// 1. ミルクを のみもの に直す(回数と量の差にぴったり合う組み合わせを、少ない量から探す)
const fixes = [];
for (const [d, c] of csv) {
  const milks = (byDay.get(d) ?? []).filter((e) => e.kind === 'formula');
  const drinks = (byDay.get(d) ?? []).filter((e) => e.kind === 'drink');
  const n0 = milks.length - c.milk, ml0 = milks.reduce((s, e) => s + e.amount_ml, 0) - c.ml;
  const toMilk = n0 < 0 && ml0 < 0;   // メモに「牛乳」などとあって のみもの にしたが、ぴよログではミルクに数えている
  const n = Math.abs(n0), ml = Math.abs(ml0);
  if (!n || !ml || n > 4 || (n0 > 0) !== (ml0 > 0)) continue;
  const cand = [...(toMilk ? drinks : milks)].sort((a, b) => a.amount_ml - b.amount_ml);
  if (toMilk) {
    const pickM = (start, k, rest, chosen) => {
      if (k === 0) return rest === 0 ? chosen : null;
      for (let i = start; i < cand.length; i++) { if (cand[i].amount_ml > rest) break; const r = pickM(i + 1, k - 1, rest - cand[i].amount_ml, [...chosen, cand[i]]); if (r) return r; }
      return null;
    };
    const got = pickM(0, n, ml, []);
    if (got) { for (const e of got) e.kind = 'formula'; fixes.push(`${d}: ${got.map((e) => `${e.at.slice(11)} ${e.amount_ml}ml`).join('、')} → ミルク`); }
    continue;
  }
  const pick = (start, k, rest, chosen) => {
    if (k === 0) return rest === 0 ? chosen : null;
    for (let i = start; i < cand.length; i++) { if (cand[i].amount_ml > rest) break; const r = pick(i + 1, k - 1, rest - cand[i].amount_ml, [...chosen, cand[i]]); if (r) return r; }
    return null;
  };
  const found = pick(0, n, ml, []);
  if (found) { for (const e of found) { e.kind = 'drink'; e.note = e.note ? `${e.note} / のみもの(ぴよログの集計から)` : 'のみもの(ぴよログの集計から)'; } fixes.push(`${d}: ${found.map((e) => `${e.at.slice(11)} ${e.amount_ml}ml`).join('、')} → のみもの`); }
}

// 2. 育児日記を CSV の元の文に
const diaries = [...csv].filter(([, c]) => c.diary.trim()).map(([day, c]) => ({ day, body: c.diary.trim() }));

// 3. 全日の照らし合わせ(睡眠は 寝る→起きる を組にして 0時で区切る。家族OSと同じ数え方)
const ev = [...data.events].sort((a, b) => (a.at < b.at ? -1 : 1));
const intervals = []; let start = null;
for (const e of ev) { if (e.kind === 'sleep') start = start ?? e.at; else if (e.kind === 'wake' && start) { intervals.push([start, e.at]); start = null; } }
const minOf = (at) => +at.slice(11, 13) * 60 + +at.slice(14, 16);
const sleepOn = (d) => intervals.reduce((s, [a, b]) => {
  const s0 = `${d}T00:00`, e0 = `${addDays(d, 1)}T00:00`;
  if (b <= s0 || a >= e0) return s;
  return s + ((b >= e0 ? 1440 : minOf(b)) - (a < s0 ? 0 : minOf(a)));
}, 0);
const diff = { milk: [], breast: [], sleep: [], pee: [], poop: [] };
for (const [d, c] of csv) {
  const es = byDay.get(d) ?? [];
  const m = es.filter((e) => e.kind === 'formula');
  const b = es.filter((e) => e.kind === 'breast');
  if (m.length !== c.milk || m.reduce((s, e) => s + e.amount_ml, 0) !== c.ml) diff.milk.push(`${d} ミルク ${c.milk}回${c.ml}ml / 読み ${m.length}回${m.reduce((s, e) => s + e.amount_ml, 0)}ml`);
  const L = b.reduce((s, e) => s + (e.left_min ?? 0), 0), R = b.reduce((s, e) => s + (e.right_min ?? 0), 0);
  if (b.length !== c.breast || L !== c.L || R !== c.R) diff.breast.push(`${d} 母乳 ${c.breast}回 ${c.L}/${c.R}分 / 読み ${b.length}回 ${L}/${R}分`);
  const sl = sleepOn(d);
  if (Math.abs(sl - c.sleep) > 1) diff.sleep.push(`${d} 睡眠 ${c.sleep}分 / 計算 ${sl}分`);
  const pee = es.filter((e) => e.kind === 'pee' || e.kind === 'both').length, poop = es.filter((e) => e.kind === 'poop' || e.kind === 'both').length;
  if (pee !== c.pee) diff.pee.push(`${d} おしっこ ${c.pee} / 読み ${pee}`);
  if (poop !== c.poop) diff.poop.push(`${d} うんち ${c.poop} / 読み ${poop}`);
}

data.diaries = diaries;
data.replace_diaries = true;
data.reconciled = { csv_days: csv.size, drink_fixes: fixes, mismatches: Object.fromEntries(Object.entries(diff).map(([k, v]) => [k, v.length])) };
process.stdout.write(JSON.stringify(data));
console.error(`CSV ${csv.size}日 / のみものに直した日 ${fixes.length}`);
for (const f of fixes) console.error('  ' + f);
for (const [k, v] of Object.entries(diff)) { console.error(`合わない日(${k}): ${v.length}`); for (const x of v.slice(0, 60)) console.error('  ' + x); }
