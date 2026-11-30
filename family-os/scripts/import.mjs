// 既存データを家族OSに取り込む。使い方は docs/import-format.md を参照。
//   node scripts/import.mjs data.json            # dry run(書き込まない)
//   node scripts/import.mjs data.json --write    # 書き込む
import fs from 'node:fs';

const [file, flag] = process.argv.slice(2);
const base = process.env.FAMILY_OS_URL;
const token = process.env.ADMIN_TOKEN || (fs.existsSync('.admin-token') ? fs.readFileSync('.admin-token', 'utf8').trim() : '');
if (!file || !base || !token) {
  console.error('使い方: FAMILY_OS_URL=https://... ADMIN_TOKEN=... node scripts/import.mjs data.json [--write]');
  process.exit(1);
}

const write = flag === '--write';
const res = await fetch(`${base.replace(/\/$/, '')}/admin/import?dry_run=${write ? 0 : 1}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
  body: fs.readFileSync(file, 'utf8'),
});
const out = await res.json();
console.log(JSON.stringify(out, null, 2));
if (!res.ok || out.problems?.length) process.exit(1);
if (!write) console.log('\n問題がなければ --write を付けてもう一度実行すると書き込みます。');
