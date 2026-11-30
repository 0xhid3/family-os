// Web Push(VAPID)の鍵を作る。1回だけ実行して、出てきた値を設定する。
//   node scripts/vapid-keys.mjs
// どちらも Worker の secret に入れる(Cloudflare の画面の「変数とシークレット」でも同じ):
//   npx wrangler secret put VAPID_PUBLIC_KEY
//   npx wrangler secret put VAPID_PRIVATE_KEY
// 鍵を作り直すと、今までに登録した端末には届かなくなる(各端末でベルから「届ける」を押し直す)。
const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const raw = new Uint8Array(await crypto.subtle.exportKey('raw', publicKey));
const jwk = await crypto.subtle.exportKey('jwk', privateKey);
const b64url = (u8) => Buffer.from(u8).toString('base64url');
console.log(`VAPID_PUBLIC_KEY  = ${b64url(raw)}`);
console.log(`VAPID_PRIVATE_KEY = ${jwk.d}`);
