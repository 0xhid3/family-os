// ステップ離乳食(カラダノート)の「食べた食材の履歴」(PDF の書き出し)を、家族OSの食材リストに取り込む。
//   node scripts/stepbaby-import.mjs stepbabyfood-memory.pdf <子どもの名前> --dry-run   読み取った食材・日付・好みを見るだけ
//   FAMILY_OS_URL=https://... node scripts/stepbaby-import.mjs stepbabyfood-memory.pdf <子どもの名前>
// poppler(pdftotext・pdftoppm)を使う。macOS なら brew install poppler。
// ADMIN_TOKEN は環境変数か .admin-token から読む。何度取り込んでも同じ食材は増えない(初めての日の早いほうが残る)。
// 好み(すき・ふつう・にがて)は、行の右の顔の絵の色で読む(ピンク=すき・緑=ふつう・黄=にがて・絵なし=まだ)。
// 家族OSで好みをもう付けた食材は上書きしない。pdftotext -layout で作った .txt を渡すと、好みは読まない。
// 書き出しのファイルは家族のデータなので、リポジトリに入れないこと。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const [file, member] = args.filter((a) => !a.startsWith('--'));
if (!file || !member) {
  console.error('使い方: FAMILY_OS_URL=https://... node scripts/stepbaby-import.mjs <書き出し.pdf か .txt> <子どもの名前> [--dry-run]');
  process.exit(1);
}
const isPdf = file.toLowerCase().endsWith('.pdf');
const run = (cmd, a) => execFileSync(cmd, a, { encoding: 'utf8', maxBuffer: 64 << 20 });

// 「食材名      2025/4/1」の行を拾う(見出しの「生後5ヶ月 2025年3月10日~…」や、表紙の行は日付の形がちがうので拾わない)
const ROW = /^\s*(\S.*?)\s{2,}(\d{4})\/(\d{1,2})\/(\d{1,2})\s*$/;
function rowsOf(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const m = line.match(ROW);
    if (!m) continue;
    out.push({ food: m[1].normalize('NFKC').replace(/\s+/g, ''), date: `${m[2]}/${+m[3]}/${+m[4]}`, first_on: `${m[2]}-${m[3].padStart(2, '0')}-${m[4].padStart(2, '0')}` });
  }
  return out;
}

// 顔の絵の色 → 好み。顔の地の色で見分ける(ほおのピンクはどの顔にもあるので、いちばん多い色で決める)
const FACE = [
  ['like', (r, g, b) => r > 240 && g > 170 && g < 215 && b > 190 && b < 225],    // ピンク
  ['normal', (r, g, b) => r > 170 && r < 215 && g > 215 && b < 160],             // 緑
  ['dislike', (r, g, b) => r > 235 && g > 210 && g < 240 && b < 160],            // 黄
];
function readPpm(f) {
  const b = fs.readFileSync(f);
  let p = 0;
  const parts = [];
  while (parts.length < 4) {
    while (/\s/.test(String.fromCharCode(b[p]))) p++;
    let s = '';
    while (!/\s/.test(String.fromCharCode(b[p]))) s += String.fromCharCode(b[p++]);
    parts.push(s);
  }
  return { b, off: p + 1, w: +parts[1], h: +parts[2] };
}
function likingAt(img, x0, x1, y) {
  const cnt = Object.fromEntries(FACE.map(([k]) => [k, 0]));
  for (let x = Math.max(0, x0); x < Math.min(img.w, x1); x++) {
    for (let dy = -12; dy <= 12; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= img.h) continue;
      const i = img.off + 3 * (yy * img.w + x);
      for (const [k, is] of FACE) if (is(img.b[i], img.b[i + 1], img.b[i + 2])) { cnt[k]++; break; }
    }
  }
  const [k, n] = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0];
  return n > 30 ? k : null;
}

// PDF はページごとに、行の文字(食材名・日付)と、日付の右にある顔の絵の色を合わせて読む
function readPdf(pdf) {
  const pages = +run('pdfinfo', [pdf]).match(/Pages:\s+(\d+)/)[1];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stepbaby-'));
  const out = [];
  let unread = 0;
  try {
    for (let pg = 1; pg <= pages; pg++) {
      const range = ['-f', `${pg}`, '-l', `${pg}`];
      const rows = rowsOf(run('pdftotext', ['-layout', ...range, pdf, '-']));
      if (!rows.length) continue;
      const bbox = run('pdftotext', ['-bbox', ...range, pdf, '-']);
      const pw = +bbox.match(/<page width="([\d.]+)"/)[1];
      const dates = [...bbox.matchAll(/<word xMin="[\d.]+" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(\d{4}\/\d{1,2}\/\d{1,2})<\/word>/g)]
        .map((m) => ({ y: (+m[1] + +m[3]) / 2, xMax: +m[2], date: m[4] }));
      const base = path.join(tmp, `p${pg}`);
      execFileSync('pdftoppm', [...range, '-r', '72', '-singlefile', pdf, base]);
      const img = readPpm(`${base}.ppm`);
      const sc = img.w / pw;
      rows.forEach((r, i) => {
        const d = dates[i];
        // 行と日付の並びが合わないページは、好みを読まない(食材と日付はそのまま取り込む)
        if (dates.length !== rows.length || d.date !== r.date) { unread++; out.push(r); return; }
        out.push({ ...r, liking: likingAt(img, Math.round((d.xMax + 2) * sc), Math.round((d.xMax + 60) * sc), Math.round(d.y * sc)) });
      });
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  if (unread) console.warn(`※ 好みを読めなかった行: ${unread}件(食材と日付は取り込みます)`);
  return out;
}

const text = isPdf ? run('pdftotext', ['-layout', file, '-']) : fs.readFileSync(file, 'utf8');
const rows = isPdf ? readPdf(file) : rowsOf(text);
const foods = rows.map(({ food, first_on, liking }) => (liking ? { food, first_on, liking } : { food, first_on }));

const head = text.match(/食べた食材は\s*(\d+)\s*品目/);
console.log(`読み取った食材: ${foods.length}件${head ? `(書き出しの表紙では ${head[1]}品目)` : ''}`);
if (head && +head[1] !== foods.length) console.warn('※ 表紙の品目数と合いません。PDF の読み取りを確かめてください');
const LABEL = { like: 'すき', normal: 'ふつう', dislike: 'にがて' };
if (isPdf) {
  const n = (k) => foods.filter((f) => f.liking === k).length;
  console.log(`好み: すき ${n('like')}・ふつう ${n('normal')}・にがて ${n('dislike')}・まだ ${foods.filter((f) => !f.liking).length}`);
}

if (dry) {
  for (const f of foods) console.log(`${f.first_on}  ${f.food}${f.liking ? `  (${LABEL[f.liking]})` : ''}`);
  process.exit(0);
}

const base = (process.env.FAMILY_OS_URL || '').replace(/\/$/, '');
const token = process.env.ADMIN_TOKEN || (fs.existsSync('.admin-token') ? fs.readFileSync('.admin-token', 'utf8').trim() : '');
if (!base || !token) {
  console.error('FAMILY_OS_URL と ADMIN_TOKEN(または .admin-token)を入れてください');
  process.exit(1);
}
const res = await fetch(`${base}/admin/import-foods`, {
  method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
  body: JSON.stringify({ member, source: 'stepbaby', foods }),
});
const out = await res.json();
if (!res.ok) { console.error(out); process.exit(1); }
console.log(`取り込みました: 新しく ${out.created.length}品目・初めての日を早めた ${out.earlier.length}品目・そのまま ${out.unchanged}品目`);
if (out.tidied) console.log(`見本の一覧の名前にそろえた食材: ${out.tidied}件`);
if (out.not_in_catalog.length) console.log(`見本の一覧にない名前(そのまま入れました): ${out.not_in_catalog.join('、')}`);
if (out.skipped) console.log(`読めなかった行: ${out.skipped}件`);
