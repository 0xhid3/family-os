// MCP のトークンを発行する。トークンはこのときだけ表示されるので、そのまま接続先の設定に貼る。
//   node scripts/mcp-token.mjs --member 健太      # 個人のトークン(Claude などから本人が使う)
//   node scripts/mcp-token.mjs --client grok-line     # 代理のトークン(Grok の LINE ボットなど)
//   node scripts/mcp-token.mjs --client grok-line --revoke
// 環境変数 FAMILY_OS_URL と ADMIN_TOKEN が要る(ADMIN_TOKEN は .admin-token ファイルからも読む)。
import fs from 'node:fs';

const args = process.argv.slice(2);
const get = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const body = { member: get('--member'), client: get('--client'), revoke: args.includes('--revoke') };

const base = (process.env.FAMILY_OS_URL || '').replace(/\/$/, '');
const token = process.env.ADMIN_TOKEN || (fs.existsSync('.admin-token') ? fs.readFileSync('.admin-token', 'utf8').trim() : '');
if (!base || !token || (!body.member && !body.client)) {
  console.error('使い方: FAMILY_OS_URL=https://... node scripts/mcp-token.mjs --member <名前> | --client <名前> [--revoke]');
  process.exit(1);
}

const res = await fetch(`${base}/admin/mcp-token`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
  body: JSON.stringify(body),
});
const out = await res.json();
if (!res.ok) { console.error(out); process.exit(1); }
if (out.token) {
  console.log(`${out.kind === 'delegate' ? '代理' : '個人'}のトークンを発行しました(${out.member ?? out.client})。`);
  console.log(`\nヘッダーで設定する場合(おすすめ):\n  URL: ${base}/mcp\n  Authorization: Bearer ${out.token}`);
  // 代理のトークンは URL では使えない(家族のだれとしても動けるので、ログに残る URL に載せない)
  if (out.kind === 'delegate') console.log('\n代理のトークンは URL(/mcp/<トークン>)では使えません。ヘッダーで設定してください。');
  else console.log(`\nURL しか設定できない場合(URL がログや設定に残るので、ヘッダーで渡せるならそちらに):\n  ${base}/mcp/${out.token}`);
  console.log('\nこのトークンは二度と表示されません。なくしたら発行し直してください。');
} else {
  console.log(out);
}
