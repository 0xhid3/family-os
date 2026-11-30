// 手元のアルバムのフォルダから、写真・動画に残っている撮影日時を読んで、家族OSのアルバムの撮影日に入れる。
//   FAMILY_OS_URL=https://... node scripts/album-dates.mjs <フォルダ> [--only <アルバム名の一部>] [--dry-run]
// - 動画(mp4・mov): 中の mvhd に記録された撮影日時(UTC)を日本時間にする
// - 写真(jpg): Exif の撮影日時(DateTimeOriginal)。LINE アルバムから保存した写真は、ここが消されていることが多い
// - 読めなかったファイルは変えない(アルバムの日付のまま)
// - LINE アルバムから保存したファイル(LINE_ALBUM_…)は、写真の撮影日が消され、動画の日時も LINE に上げたときのものになっている。
//   本当の撮影日ではないので、LINE のファイルは読み飛ばす(どうしても入れるときは --line)
// ADMIN_TOKEN は環境変数か .admin-token から読む。
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const root = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--only');
const only = opt('--only'), dry = args.includes('--dry-run'), allowLine = args.includes('--line');
const base = (process.env.FAMILY_OS_URL || '').replace(/\/$/, '');
const token = process.env.ADMIN_TOKEN || (fs.existsSync('.admin-token') ? fs.readFileSync('.admin-token', 'utf8').trim() : '');
if (!root || (!dry && (!base || !token))) {
  console.error('使い方: FAMILY_OS_URL=https://... node scripts/album-dates.mjs <フォルダ> [--only <名前の一部>] [--dry-run]');
  process.exit(1);
}
const nfc = (x) => x.normalize('NFC');
const jst = (ms) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 19);

// 動画: mvhd の作成日時(1904年からの秒、UTC)。先頭か末尾の 4MB を探す
function videoDate(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size, n = Math.min(size, 4 << 20);
    for (const pos of [0, size - n]) {
      const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, pos);
      const k = b.indexOf('mvhd'); if (k < 0) continue;
      const secs = b[k + 4] === 1 ? Number(b.readBigUInt64BE(k + 8)) : b.readUInt32BE(k + 8);
      const ms = (secs - 2082844800) * 1000;
      if (secs && ms > Date.UTC(2000, 0, 1) && ms < Date.now() + 86400e3) return jst(ms);
    }
    return null;
  } finally { fs.closeSync(fd); }
}
// 写真: Exif の日時(カメラの時計のまま=日本時間)
function photoDate(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const b = Buffer.alloc(131072); fs.readSync(fd, b, 0, b.length, 0);
    const i = b.indexOf(Buffer.from('Exif\0\0')); if (i < 0) return null;
    const m = b.toString('latin1', i, Math.min(b.length, i + 65536)).match(/(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
    return m && m[1] > '2000' ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : null;
  } finally { fs.closeSync(fd); }
}

let found = 0, files = 0, updated = 0, skippedLine = 0;
for (const d of fs.readdirSync(root, { withFileTypes: true }).filter((x) => x.isDirectory() && (!only || nfc(x.name).includes(nfc(only))))) {
  const items = [];
  for (const f of fs.readdirSync(path.join(root, d.name))) {
    const p = path.join(root, d.name, f), ext = path.extname(f).toLowerCase();
    if (!/^\.(jpe?g|mp4|mov|m4v)$/.test(ext)) continue;
    files++;
    if (/^LINE_ALBUM_/.test(nfc(f)) && !allowLine) { skippedLine++; continue; }
    const t = /^\.(jpe?g)$/.test(ext) ? photoDate(p) : videoDate(p);
    if (t) items.push({ file_name: nfc(f), taken_at: t });
  }
  found += items.length;
  if (!items.length) continue;
  if (dry) { console.log(`${String(items.length).padStart(4)}件  ${nfc(d.name)}  (${items.map((x) => x.taken_at.slice(0, 10)).sort()[0]}〜${items.map((x) => x.taken_at.slice(0, 10)).sort().at(-1)})`); continue; }
  const res = await fetch(`${base}/admin/album-import/taken`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ album: nfc(d.name), items }) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) { console.log(`うまくいかなかった: ${nfc(d.name)}: ${out.error ?? res.status}`); continue; }
  updated += out.updated;
  process.stdout.write(`\r${updated}件 入れました  ${nfc(d.name).slice(0, 24)}            `);
}
console.log(`\n${files}ファイルのうち、撮影日時が読めたのは ${found}件${dry ? '(確かめるだけ)' : `。家族OSで入れたのは ${updated}件`}`);
if (skippedLine) console.log(`LINE アルバムから保存したファイル ${skippedLine}件は、撮影日が残っていないので読み飛ばしました`);
