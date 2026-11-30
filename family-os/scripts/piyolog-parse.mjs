// ぴよログの PDF の書き出し(pdftotext -layout で文字にしたもの)を、家族OSの育児記録の形(JSON)にする。
//   pdftotext -layout piyolog.pdf piyolog.txt
//   node scripts/piyolog-parse.mjs piyolog.txt > piyolog.json
// 各日の頭の集計(母乳・ミルク・おしっこ・うんち)と読み取った結果を照らし合わせ、ずれた日を warnings に出す。
import fs from 'node:fs';

const lines = fs.readFileSync(process.argv[2], 'utf8').split('\n');
const HEAD = /^\s*(\d{4})年(\d{1,2})月(\d{1,2})日\([日月火水木金土]\)\s+\S+/;
const TIME = /(?:^|\s)(\d{1,2}:\d{2}|:\d{2})\s{2,}(?!\d{1,2}:\d{2}|:\d{2})(\S.*?)(?=\s{3,}(?:\d{1,2}:\d{2}|:\d{2})\s|\s{3,}\d{1,2}\s*$|\s*$)/g;
const RULER = /^\s*\d{1,2}\s*$/;
const DRINK = /(麦茶|お茶|ほうじ茶|水|白湯|ジュース|スープ|牛乳|豆乳|りんご|みかん|ポカリ|OS-1|アクア)/;
const CUSTOM = /^(爪切り|臍の緒消毒|カンチョー|口のマッサージ|ぷーさんタイム|ベビーマッサージ|カスタム\d+)$/;

const days = [];
let day = null, inDiary = false;
const pending = { L: null, R: null };   // 時刻の行より上に折り返して出た、書きかけの種類(「うんち (多め/やわらかめ」)
const sideOf = (col) => (col < 20 ? 'L' : 'R');
const TIME_ONLY = /^\s*(\d{1,2}:\d{2}|:\d{2})\s*$/;
const pad = (n) => String(n).padStart(2, '0');

for (const raw of lines) {
  if (/^Syntax Warning/.test(raw)) continue;
  const h = raw.match(HEAD);
  if (h) {
    const date = `${h[1]}-${pad(h[2])}-${pad(h[3])}`;
    if (day && day.date === date) { day.page = (day.page ?? 0) + 1; day.started = false; day.skipSummary = true; inDiary = false; continue; }  // ページをまたいだ同じ日
    day = { date, items: [], diary: [], summary: [], started: false };
    days.push(day); inDiary = false; continue;
  }
  if (!day) continue;
  if (/^\s*育児日記/.test(raw)) { inDiary = true; continue; }
  const line = raw.replace(/\s{3,}\d{1,2}\s*$/, '');      // 右端の時刻のものさし
  if (!line.trim() || RULER.test(raw)) continue;
  if (/^\s*成\s*長\s*曲\s*線/.test(line)) { day = null; inDiary = false; continue; }   // 最後の成長曲線のページ(日記ではない)
  if (inDiary) { day.diary.push(line.trim()); continue; }
  const only = line.match(TIME_ONLY);
  if (only && day.started !== undefined) {   // 時刻だけの行(種類はこの前後の行)
    const col = line.indexOf(only[1]);
    day.started = true;
    day.items.push({ time: only[1], col, textCol: col + only[1].length + 3, label: pending[sideOf(col)] ?? '', memo: null, open: !!pending[sideOf(col)], page: day.page ?? 0 });
    pending[sideOf(col)] = null;
    continue;
  }
  const found = [...line.matchAll(TIME)];
  if (found.length) {
    day.started = true;
    // 左の列の書きかけの種類と、右の列の時刻が同じ行に並ぶことがある(「うんち (多め/やわらかめ   16:15 寝る」)
    const pre = line.slice(0, found[0].index), preTrim = pre.trim();
    if (preTrim && /^(うんち|おしっこ|寝る|起きる|さんぽ|離乳食|母乳)\s*\([^)]*$/.test(preTrim)) pending[sideOf(pre.indexOf(preTrim))] = preTrim;
    const OPEN = /^(うんち|おしっこ|寝る|起きる|さんぽ|離乳食|母乳)\s*\([^)]*$/;
    const covered = [];
    for (const m of found) {
      const timeCol = m.index + (m[0].length - m[0].trimStart().length);
      const textCol = line.indexOf(m[2], timeCol + m[1].length);
      covered.push(timeCol);
      let [label, ...memo] = m[2].trim().split(/\s{3,}/);
      label = label.trim();
      const side = sideOf(timeCol);
      if (/^\)/.test(label) && pending[side]) { label = pending[side] + label; pending[side] = null; }
      // 反対の列の書きかけの種類が、メモの位置に入ってしまうことがある
      memo = memo.filter((s) => {
        const c = line.indexOf(s, textCol);
        if (OPEN.test(s.trim()) && sideOf(c) !== side) { pending[sideOf(c)] = s.trim(); return false; }
        return true;
      });
      day.items.push({ time: m[1], col: timeCol, textCol, label, memo: memo.join(' ').trim() || null, page: day.page ?? 0 });
    }
    // 種類の書かれていない時刻(種類はこの上の行に折り返し、「)」は次の行)
    for (const b of line.matchAll(/(?:^|\s)(\d{1,2}:\d{2}|:\d{2})(?=\s|$)/g)) {
      const col = b.index + (b[0].length - b[0].trimStart().length);
      if (covered.includes(col)) continue;
      day.items.push({ time: b[1], col, textCol: col + b[1].length + 3, label: pending[sideOf(col)] ?? '', memo: null, open: !!pending[sideOf(col)], page: day.page ?? 0 });
      pending[sideOf(col)] = null;
    }
  } else if (!day.started) {
    if (!day.skipSummary) day.summary.push(line.trim());  // 日の頭の集計(2ページ目の分は使わない)
  } else {
    // 時刻のない行: 同じ列の直前の記録のメモの続き
    for (const seg of line.matchAll(/\S(?:.*?\S)?(?=\s{3,}|\s*$)/g)) {
      const col = seg.index;
      // 書きかけの種類(「(」が閉じていない)は、次の時刻の記録のためにとっておく
      if (/^(うんち|おしっこ|寝る|起きる|さんぽ|離乳食|母乳)\s*\([^)]*$/.test(seg[0])) { pending[sideOf(col)] = seg[0]; continue; }
      // 時刻だけの行の次の「)」
      const lastSame = [...day.items].reverse().find((i) => sideOf(i.col) === sideOf(col));
      if (lastSame?.open && /^\)/.test(seg[0])) { lastSame.label += ')'; lastSame.open = false; const rest = seg[0].slice(1).trim(); if (rest) lastSame.memo = rest; continue; }
      let best = null;
      for (let i = day.items.length - 1; i >= 0; i--) {
        if (day.items[i].page === (day.page ?? 0) && Math.abs(day.items[i].textCol - col) <= 8) { best = day.items[i]; break; }
      }
      if (!best) continue;
      if (/\([^)]*$/.test(best.label) && /^[^(]*\)/.test(seg[0])) {  // 折り返した「(多め/やわらか」+「め)」
        const k = seg[0].indexOf(')');
        best.label += seg[0].slice(0, k + 1);
        const rest = seg[0].slice(k + 1).trim();
        if (rest) best.memo = best.memo ? `${best.memo} ${rest}` : rest;
      } else best.memo = best.memo ? `${best.memo} ${seg[0]}` : seg[0];
    }
  }
}

const events = [], growth = [], diaries = [], customKinds = new Set(), warnings = [];
const last = { height_cm: 47, head_cm: 33, chest_cm: 32 };
for (const d of days) {
  // 左の列 → 右の列 の順が時刻の順。「:20」は直前の記録と同じ時
  // 「)」だけの記録は、同じ列の直前の「(」が閉じていない記録につなげる
  for (let i = d.items.length - 1; i >= 0; i--) {
    const it = d.items[i];
    if (!/^[^(]*\)$/.test(it.label)) continue;
    const prev = d.items.slice(0, i).reverse().find((p) => Math.abs(p.col - it.col) <= 8 && /\([^)]*$/.test(p.label));
    if (prev) { prev.label += it.label; if (it.memo) prev.memo = prev.memo ? `${prev.memo} ${it.memo}` : it.memo; d.items.splice(i, 1); }
  }
  // ページごとに 左の列 → 右の列(2ページにまたがる日は 1ページ目の左・右 → 2ページ目の左・右)
  const ordered = [];
  for (const pg of [...new Set(d.items.map((i) => i.page))].sort((a, b) => a - b)) {
    ordered.push(...d.items.filter((i) => i.page === pg && i.col < 18), ...d.items.filter((i) => i.page === pg && i.col >= 18));
  }
  const cmAt = new Map();  // 同じ時刻の cm の数(2つめ以降は 頭囲 → 胸囲)
  let hour = 0;
  const counts = { breast: 0, breastL: 0, breastR: 0, formula: 0, ml: 0, pee: 0, poop: 0 };
  let growthIdx = 0;
  for (const it of ordered) {
    if (/^\d/.test(it.time)) hour = +it.time.split(':')[0];
    const at = `${d.date}T${pad(hour)}:${it.time.split(':')[1]}`;
    const L = it.label, memo = it.memo;
    let m;
    const ev = (kind, extra = {}) => events.push({ kind, at, note: memo ?? undefined, ...extra });
    if ((m = L.match(/^(\d+)ml$/)) && DRINK.test(memo ?? '')) ev('drink', { amount_ml: +m[1] });   // 麦茶など(のみもの)
    else if ((m = L.match(/^(\d+)ml$/))) { ev('formula', { amount_ml: +m[1] }); counts.formula++; counts.ml += +m[1]; }
    else if ((m = L.match(/^左(\d+)分 \/ 右(\d+)分$/))) { ev('breast', { left_min: +m[1], right_min: +m[2] }); counts.breast++; counts.breastL += +m[1]; counts.breastR += +m[2]; }
    else if ((m = L.match(/^左(\d+)分$/))) { ev('breast', { left_min: +m[1] }); counts.breast++; counts.breastL += +m[1]; }
    else if ((m = L.match(/^右(\d+)分$/))) { ev('breast', { right_min: +m[1] }); counts.breast++; counts.breastR += +m[1]; }
    else if (L === '母乳') { ev('breast'); counts.breast++; }
    else if (/^寝る/.test(L)) ev('sleep', /!/.test(L) ? { note: [memo, '時刻あいまい'].filter(Boolean).join(' / ') } : {});
    else if (/^起きる/.test(L)) ev('wake', /!/.test(L) ? { note: [memo, '時刻あいまい'].filter(Boolean).join(' / ') } : {});
    else if (L === 'おしっこ') { ev('pee'); counts.pee++; }
    else if ((m = L.match(/^うんち(?:\s*\((.*)\)?)?$/))) { ev('poop', { note: [m[1]?.replace(/\)$/, ''), memo].filter(Boolean).join(' / ') || undefined }); counts.poop++; }
    else if (L === '離乳食' || L === 'おやつ' || L === 'ごはん') events.push({ kind: { 離乳食: 'solids', おやつ: 'snack', ごはん: 'meal' }[L], at, text: memo ?? undefined });
    else if (L === 'くすり' || L === '予防接種') events.push({ kind: L === 'くすり' ? 'medicine' : 'vaccine', at, text: memo ?? undefined });
    else if ((m = L.match(/^さんぽ(?:\s*\((.+)\))?$/))) ev('walk', { note: [m[1], memo].filter(Boolean).join(' / ') || undefined });
    else if (L === 'お風呂') ev('bath');
    else if (L === '病院') ev('hospital');
    else if (L === '吐く') ev('vomit');
    else if (L === 'せき') ev('cough');
    else if (L === 'その他') ev('other');
    else if ((m = L.match(/^(\d+(?:\.\d+)?)°C$/))) ev('temp', { value: +m[1] });
    else if ((m = L.match(/^(\d+(?:\.\d+)?)kg$/))) { growth.push({ date: d.date, weight_kg: +m[1] }); growthIdx = 1; }
    else if ((m = L.match(/^(\d+(?:\.\d+)?)cm$/))) {
      const v = +m[1];
      // 体重のすぐあとに続く cm は 身長 → 頭囲 → 胸囲 の順。単独なら大きさで判断
      let key;
      const seen = cmAt.get(at) ?? [];
      if (v < 20) key = 'foot_cm';
      else if (v >= last.height_cm - 3 && !seen.includes('height_cm')) key = 'height_cm';   // 身長は前回より小さくならない(誤差3cm)
      else if (seen.includes('head_cm')) key = 'chest_cm';                                   // 同じ時刻の2つめは胸囲
      else if (seen.includes('height_cm') || seen.length === 0 && Math.abs(v - last.head_cm) <= Math.abs(v - last.chest_cm) + 1) key = 'head_cm';
      else key = 'chest_cm';
      seen.push(key); cmAt.set(at, seen);
      if (key !== 'foot_cm') last[key] = v;
      growth.push({ date: d.date, [key]: v });
    }
    else if (CUSTOM.test(L)) { customKinds.add(L); events.push({ kind: `custom:${L}`, at, note: memo ?? undefined }); }
    else if (/^[^(]*\)/.test(L)) { events.push({ kind: 'poop', at, note: [L.replace(/\)$/, ''), memo].filter(Boolean).join(' / ') }); counts.poop++; }  // 折り返したうんちの様子の残り
    else events.push({ kind: 'memo', at, note: [L, memo].filter(Boolean).join(' / ') });
    if (!/kg$|cm$/.test(L)) growthIdx = 0;
  }
  // 日の頭の集計と照らし合わせる(1行目: 母乳 ミルク 睡眠 おしっこ うんち の回数 / 2行目: 母乳の分 ミルクの量 …)
  const s1 = (d.summary[0] ?? '').match(/(\d+)回/g)?.map((x) => parseInt(x)) ?? [];
  const ml = (d.summary[1] ?? '').match(/(\d+)ml/);
  if (ml && +ml[1] !== counts.ml) warnings.push(`${d.date}: ミルクの量 ぴよログ ${ml[1]}ml / 読み取り ${counts.ml}ml`);
  if (s1.length >= 2 && s1[1] !== counts.formula && ml) warnings.push(`${d.date}: ミルクの回数 ぴよログ ${s1[1]} / 読み取り ${counts.formula}`);
  if (d.diary.length) diaries.push({ day: d.date, body: d.diary.join('\n').replace(/\n(?=[^\n]{0,3}$)/g, '').trim() });
}

const out = { source: 'piyolog', days: days.length, from: days[0]?.date, to: days.at(-1)?.date, custom_kinds: [...customKinds], events, growth, diaries, warnings };
process.stdout.write(JSON.stringify(out));
console.error(`日数 ${out.days}(${out.from}〜${out.to}) / 記録 ${events.length} / 成長 ${growth.length} / 日記 ${diaries.length} / 自分で作った種類 ${out.custom_kinds.join('・')} / 合わない日 ${warnings.length}`);
