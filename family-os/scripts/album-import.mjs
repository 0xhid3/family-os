// 手元のアルバムのフォルダ(LINE アルバムから保存したものなど)を、家族OSのアルバム(R2)にまとめて上げる。
//   FAMILY_OS_URL=https://... node scripts/album-import.mjs <フォルダ> --as 美咲 [--only <アルバム名の一部>] [--dry-run] [--parallel 4]
// - <フォルダ> の中の1つのフォルダ = 1つのアルバム(名前はフォルダ名)。写真・動画だけを上げる
// - アルバムの日付は、ファイル名の「LINE_ALBUM_20240324 …」から。なければフォルダ名の日付、それもなければ動画の撮影日
// - 並びは LINE と同じ(ファイル名の最後の番号の順)
// - サムネイルは 写真は sips、動画は ffmpeg で作る(長い辺 480px)
// - 止まっても、もう一度同じコマンドで続きから上がる(上げ済みのファイルは飛ばす)
// ADMIN_TOKEN は環境変数か .admin-token から読む。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const root = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && !['--dry-run'].includes(args[i - 1])));
const as = opt('--as'), only = opt('--only'), dry = args.includes('--dry-run'), parallel = Number(opt('--parallel', 4));
const base = (process.env.FAMILY_OS_URL || '').replace(/\/$/, '');
const token = process.env.ADMIN_TOKEN || (fs.existsSync('.admin-token') ? fs.readFileSync('.admin-token', 'utf8').trim() : '');
if (!root || !as || (!dry && (!base || !token))) {
  console.error('使い方: FAMILY_OS_URL=https://... node scripts/album-import.mjs <フォルダ> --as <上げる人> [--only <名前の一部>] [--dry-run]');
  process.exit(1);
}

const TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.m4v': 'video/mp4' };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'album-import-'));
const orderOf = (f) => +(f.match(/_(\d+)\.[^.]+$/)?.[1] ?? 1e9);

// 動画に記録された撮影日(写真は LINE で撮影日の情報が消えている)
function videoDates(dir, files) {
  return files.filter((f) => /\.(mp4|mov|m4v)$/i.test(f)).map((f) => {
    try { return execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags=creation_time', '-of', 'csv=p=0', path.join(dir, f)], { encoding: 'utf8' }).trim().slice(0, 10); } catch { return ''; }
  }).filter((d) => /^20\d{2}-\d{2}-\d{2}$/.test(d)).sort();
}
// アルバムの日付: ファイル名の LINE アルバムの日付 → フォルダ名の日付 → 動画のいちばん早い撮影日。未来の日付(打ちまちがい)は動画の日付にする
function albumDate(dir, folder, files) {
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const m = files.map((f) => f.match(/LINE_ALBUM_(\d{4})(\d{2})(\d{2})/)).find(Boolean);
  const z = folder.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  const d = z.match(/(20\d{2})\s*[.／/\-年]\s*(\d{1,2})\s*[.／/\-月]\s*(\d{1,2})/);
  const named = m ? `${m[1]}-${m[2]}-${m[3]}` : d ? `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}` : null;
  if (named && named <= today) return { date: named, from: '名前' };
  const v = videoDates(dir, files)[0];
  return v ? { date: v, from: named ? `動画(名前の ${named} は未来)` : '動画' } : { date: null, from: '' };
}

function meta(file, type) {
  const thumb = path.join(tmp, `${process.hrtime.bigint()}.jpg`);
  if (type.startsWith('image/')) {
    const out = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file], { encoding: 'utf8' });
    const w = +out.match(/pixelWidth: (\d+)/)?.[1], h = +out.match(/pixelHeight: (\d+)/)?.[1];
    execFileSync('sips', ['-Z', '480', '-s', 'format', 'jpeg', '-s', 'formatOptions', '80', file, '--out', thumb], { stdio: 'ignore' });
    return { width: w || null, height: h || null, thumb };
  }
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:stream_side_data=rotation:stream_tags=rotate', '-of', 'json', file], { encoding: 'utf8' }));
  const s = info.streams?.[0] ?? {};
  const rot = Math.abs(Number(s.side_data_list?.[0]?.rotation ?? s.tags?.rotate ?? 0)) % 180 === 90;
  const [w, h] = rot ? [s.height, s.width] : [s.width, s.height];
  const scale = "scale='if(gt(iw,ih),480,-2)':'if(gt(iw,ih),-2,480)'";
  for (const ss of ['0.5', '0']) {
    try { execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', ss, '-i', file, '-frames:v', '1', '-vf', scale, '-q:v', '4', thumb], { stdio: 'ignore' }); if (fs.existsSync(thumb) && fs.statSync(thumb).size) break; } catch {}
  }
  return { width: w || null, height: h || null, thumb: fs.existsSync(thumb) ? thumb : null };
}

async function call(method, p, body, type = 'application/json') {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`${base}${p}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': type }, body: type === 'application/json' ? JSON.stringify(body) : body });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`${res.status} ${out.error ?? JSON.stringify(out)}`);
      return out;
    } catch (e) {
      if (attempt >= 4 || /^4\d\d /.test(e.message)) throw e;
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

// macOS のファイル名は濁点が分かれた形(NFD)のことがあるので、比べるときとアルバム名は NFC にそろえる
const nfc = (x) => x.normalize('NFC');
const folders = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && (!only || nfc(d.name).includes(nfc(only)))).map((d) => d.name);
const plan = folders.map((name) => {
  const files = fs.readdirSync(path.join(root, name)).filter((f) => TYPES[path.extname(f).toLowerCase()]).sort((a, b) => orderOf(a) - orderOf(b) || a.localeCompare(b));
  return { name, files, ...albumDate(path.join(root, name), name, files) };
}).filter((a) => a.files.length).sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.name.localeCompare(b.name));

const totalFiles = plan.reduce((s, a) => s + a.files.length, 0);
console.log(`${plan.length}個のアルバム・${totalFiles}ファイル${dry ? '(確かめるだけ)' : ''}`);
if (dry) { for (const a of plan) console.log(`  ${a.date ?? '日付なし  '}  ${a.name}  ${a.files.length}${a.from && a.from !== '名前' ? `  ← ${a.from}` : ''}`); process.exit(0); }

let done = 0, skipped = 0, bytes = 0;
const failed = [], dupes = [];
const t0 = Date.now();
for (const a of plan) {
  const album = await call('POST', '/admin/album-import/album', { title: nfc(a.name), event_date: a.date, as });
  const have = new Map(album.files.map((f) => [nfc(f.file_name ?? ''), f]));
  const queue = [...a.files];
  const worker = async () => {
    for (let f; (f = queue.shift()); ) {
      const file = path.join(root, a.name, f), type = TYPES[path.extname(f).toLowerCase()];
      const prev = have.get(nfc(f));
      if (prev?.status === 'ready' && prev.has_thumb) { skipped++; done++; continue; }
      try {
        const m = meta(file, type);
        const size = fs.statSync(file).size;
        const id = prev?.id ?? (await call('POST', '/admin/album-import/photo', {
          album_id: album.id, as, file_name: nfc(f), content_type: type, size, width: m.width, height: m.height, taken_at: a.date ? `${a.date}T12:00:00` : undefined,
        })).id;
        if (m.thumb) { await call('PUT', `/admin/album-import/photo/${id}/thumb`, fs.readFileSync(m.thumb), 'image/jpeg'); fs.rmSync(m.thumb, { force: true }); }
        if (prev?.status !== 'ready') await call('PUT', `/admin/album-import/photo/${id}/original`, fs.readFileSync(file), type);
        bytes += size;
      } catch (e) { failed.push(`${a.name}/${f}: ${e.message}`); }
      done++;
      const sec = (Date.now() - t0) / 1000;
      process.stdout.write(`\r${done}/${totalFiles}  ${(bytes / 1048576).toFixed(0)}MB  ${(bytes / 1048576 / Math.max(sec, 1)).toFixed(1)}MB/s  ${a.name.slice(0, 24)}            `);
    }
  };
  await Promise.all(Array.from({ length: parallel }, worker));
  const fin = await call('POST', '/admin/album-import/finish', { album_id: album.id });
  if (fin.ready < a.files.length) failed.push(`${a.name}: ${fin.ready}/${a.files.length} しか上がっていません`);
  else if (fin.ready > a.files.length) dupes.push(`${a.name}: ${fin.ready - a.files.length}件`);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n終わりました: ${totalFiles - failed.length}ファイル(うち上げ済みで飛ばした ${skipped})・${(bytes / 1073741824).toFixed(2)}GB・${Math.round((Date.now() - t0) / 60000)}分`);
if (dupes.length) console.log(`同じファイルが2つ以上あるアルバム ${dupes.length}個(上げる処理を同時に2つ走らせたときなど)。POST /admin/album-import/dedupe で1つにできます:\n  ${dupes.join('\n  ')}`);
if (failed.length) { console.log(`うまくいかなかったもの ${failed.length}件(もう一度同じコマンドで続きから上がります):`); for (const x of failed.slice(0, 30)) console.log('  ' + x); }
