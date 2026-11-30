// ぴよログの記録を家族OSに取り込む(1,000件ずつ送る)。
//   pdftotext -layout piyolog.pdf piyolog.txt
//   node scripts/piyolog-parse.mjs piyolog.txt > piyolog.json
//   (正式な書き出しの CSV があれば) node scripts/piyolog-reconcile.mjs piyolog.json piyolog_daily_summary.csv > piyolog.fixed.json
//   FAMILY_OS_URL=https://... node scripts/piyolog-import.mjs piyolog.json 陽菜
// ADMIN_TOKEN は環境変数か .admin-token から読む。取り込み直すと、前にぴよログから入れた分は入れ替わる。
import fs from 'node:fs';

const [file, member] = process.argv.slice(2);
const base = (process.env.FAMILY_OS_URL || '').replace(/\/$/, '');
const token = process.env.ADMIN_TOKEN || (fs.existsSync('.admin-token') ? fs.readFileSync('.admin-token', 'utf8').trim() : '');
if (!file || !member || !base || !token) {
  console.error('使い方: FAMILY_OS_URL=https://... node scripts/piyolog-import.mjs piyolog.json <子どもの名前>');
  process.exit(1);
}
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const post = async (body) => {
  const res = await fetch(`${base}/admin/import-baby`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const out = await res.json();
  if (!res.ok) throw new Error(JSON.stringify(out));
  return out;
};
const CHUNK = 1000;
let total = 0;
for (let i = 0; i < data.events.length || i === 0; i += CHUNK) {
  const first = i === 0;
  const r = await post({
    member, source: 'piyolog', reset: first, custom_kinds: first ? data.custom_kinds : [],
    events: data.events.slice(i, i + CHUNK), growth: first ? data.growth : [], diaries: first ? data.diaries : [], replace_diaries: first && !!data.replace_diaries,
  });
  total += r.statements;
  process.stdout.write(`\r${Math.min(i + CHUNK, data.events.length)} / ${data.events.length} 件`);
}
console.log(`\n取り込みました(${data.from}〜${data.to}・${data.days}日分・日記 ${data.diaries.length}日・成長 ${data.growth.length}件)`);
if (data.reconciled) console.log(`ぴよログの集計(CSV)と照らし合わせ済み: ${JSON.stringify(data.reconciled.mismatches)}`);
else if (data.warnings?.length) console.log(`ぴよログの集計とミルクが合わない日: ${data.warnings.length / 2}日(麦茶などのみものがミルクとして読まれた可能性)`);
