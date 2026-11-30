// パスキー(WebAuthn)でのログイン。
//
// 登録(ログインしている人だけ): 一度 LINE のリンクで入った端末で「この端末を登録」を押すと、
//   端末が鍵の組を作り、公開鍵だけをここに送る。秘密の鍵は端末から出ない。
// ログイン: ログインの画面で「パスキーでログイン」を押すと、Face ID などで本人確認して、
//   端末が問いかけ(challenge)に署名する。公開鍵で署名を確かめて、ログインの状態を作る。
//
//   POST /auth/passkey/login/options      → 問いかけ
//   POST /auth/passkey/login              → 署名を確かめてログイン
//   POST /auth/passkey/register/options   → 登録のための問いかけ(ログインしている人)
//   POST /auth/passkey/register           → 公開鍵を保存(ログインしている人)
//   GET  /auth/passkey/list               → 自分のパスキー
//   POST /auth/passkey/delete  { id }     → 自分のパスキーを消す
//
// 公開鍵は、ブラウザの getPublicKey()(SPKI 形式)で受け取り、authenticatorData の中の鍵と同じかを確かめる。証明書(attestation)は求めない。
import type { Env } from './types';
import { clientHash, sessionMember, startSession } from './web';
import { brandInfo } from './brand';
import { finishGrant, grantMember } from './line-login';
import { notifySafe } from './notify';

const CHALLENGE_MINUTES = 5;
const LOGIN_CHALLENGE_LIMIT = 5000; // 5分のあいだに作れる、ログインの問いかけの数(全体。表があふれないように)
const LOGIN_CHALLENGE_PER_IP = 20;  // 同じつなぎ元から作れる数(1か所から大量に作られても、ほかの家族のログインを止めない)
const ALGS = [-7, -257];   // ES256(ほとんどの端末)・RS256(Windows Hello の一部)

const b64u = {
  enc(buf: ArrayBuffer | Uint8Array): string {
    const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let s = ''; for (const x of b) s += String.fromCharCode(x);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  dec(s: string): Uint8Array {
    const t = String(s).replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  },
};
const sha256 = async (b: Uint8Array | string) => new Uint8Array(await crypto.subtle.digest('SHA-256', typeof b === 'string' ? new TextEncoder().encode(b) : b));
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const fail = (msg: string, status = 400) => Response.json({ error: msg }, { status });

async function newChallenge(env: Env, kind: 'register' | 'login', memberId: number | null, ipHash: string | null = null) {
  const challenge = b64u.enc(crypto.getRandomValues(new Uint8Array(32)));
  const expires = new Date(Date.now() + CHALLENGE_MINUTES * 60_000).toISOString();
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM auth_challenges WHERE expires_at < ?`).bind(new Date().toISOString()),
    env.DB.prepare(`INSERT INTO auth_challenges (challenge, kind, member_id, expires_at, ip_hash) VALUES (?, ?, ?, ?, ?)`).bind(challenge, kind, memberId, expires, ipHash),
  ]);
  return challenge;
}
// 問いかけは1回だけ使える(使ったら消す)
async function takeChallenge(env: Env, challenge: string, kind: string) {
  const row = await env.DB.prepare(`DELETE FROM auth_challenges WHERE challenge = ? AND kind = ? RETURNING member_id, expires_at`)
    .bind(challenge, kind).first<{ member_id: number | null; expires_at: string }>();
  return row && row.expires_at > new Date().toISOString() ? row : null;
}

// clientDataJSON と authenticatorData の共通の確かめ
async function checkClient(req: Request, env: Env, clientDataB64: string, authDataB64: string, type: 'webauthn.create' | 'webauthn.get', kind: 'register' | 'login') {
  const url = new URL(req.url);
  let client: any;
  try { client = JSON.parse(new TextDecoder().decode(b64u.dec(clientDataB64))); } catch { return { error: '送られた内容が読めません' }; }
  if (client.type !== type) return { error: '種類がちがいます' };
  if (client.origin !== url.origin) return { error: 'このサイトのパスキーではありません' };
  const ch = await takeChallenge(env, String(client.challenge ?? ''), kind);
  if (!ch) return { error: '時間が切れました。もう一度やり直してください' };
  const auth = b64u.dec(authDataB64);
  if (auth.length < 37) return { error: '送られた内容が読めません' };
  if (!same(auth.slice(0, 32), await sha256(url.hostname))) return { error: 'このサイトのパスキーではありません' };
  const flags = auth[32];
  if (!(flags & 0x01)) return { error: '本人の操作が確かめられませんでした' };   // UP: ユーザーがその場にいる
  const signCount = new DataView(auth.buffer, auth.byteOffset + 33, 4).getUint32(0);
  return { challenge: ch, auth, signCount };
}

// 登録のとき、authenticatorData の中の「端末が作った鍵」(attestedCredentialData)を読む。
//   rpIdHash(32) flags(1) signCount(4) aaguid(16) credIdLen(2) credId(L) 公開鍵(COSE / CBOR)
// ブラウザが別に渡す id・公開鍵(SPKI)がこれと同じかを確かめ、自前の鍵を差し込まれないようにする
type Cose = Map<number, number | Uint8Array>;
function attestedCredential(auth: Uint8Array): { credId: Uint8Array; cose: Cose } | null {
  if (!(auth[32] & 0x40) || auth.length < 55) return null; // AT: 鍵の情報が入っている
  const len = (auth[53] << 8) | auth[54];
  if (auth.length < 55 + len + 1) return null;
  const credId = auth.slice(55, 55 + len);
  let i = 55 + len;
  const head = () => {
    const ib = auth[i++]; const major = ib >> 5, ai = ib & 31;
    let n = ai;
    if (ai === 24) n = auth[i++];
    else if (ai === 25) { n = (auth[i] << 8) | auth[i + 1]; i += 2; }
    else if (ai === 26) { n = ((auth[i] << 24) >>> 0) + (auth[i + 1] << 16) + (auth[i + 2] << 8) + auth[i + 3]; i += 4; }
    else if (ai > 26) throw new Error('cbor');
    return { major, n };
  };
  try {
    const m = head();
    if (m.major !== 5 || m.n > 20) return null;
    const cose: Cose = new Map();
    for (let k = 0; k < m.n; k++) {
      const kh = head();
      if (kh.major > 1) return null;
      const key = kh.major === 0 ? kh.n : -1 - kh.n;
      const vh = head();
      if (vh.major === 0) cose.set(key, vh.n);
      else if (vh.major === 1) cose.set(key, -1 - vh.n);
      else if (vh.major === 2 || vh.major === 3) { const v = auth.slice(i, i + vh.n); i += vh.n; if (v.length !== vh.n) return null; if (vh.major === 2) cose.set(key, v); }
      else return null;
    }
    return { credId, cose };
  } catch { return null; }
}

// SPKI の公開鍵と COSE の公開鍵が同じ鍵かを確かめる
async function sameKey(spki: Uint8Array, alg: number, cose: Cose): Promise<boolean> {
  if (cose.get(3) !== alg) return false;
  const bytes = (k: number) => { const v = cose.get(k); return v instanceof Uint8Array ? b64u.enc(v) : null; };
  if (alg === -7) {
    const key = await crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']);
    const jwk = await crypto.subtle.exportKey('jwk', key) as JsonWebKey;
    return cose.get(1) === 2 && cose.get(-1) === 1 && jwk.x === bytes(-2) && jwk.y === bytes(-3);
  }
  if (alg === -257) {
    const key = await crypto.subtle.importKey('spki', spki, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, true, ['verify']);
    const jwk = await crypto.subtle.exportKey('jwk', key) as JsonWebKey;
    return cose.get(1) === 3 && jwk.n === bytes(-1) && jwk.e === bytes(-2);
  }
  return false;
}

// ECDSA の署名は DER で来るので、WebCrypto の形(r と s を32バイトずつ)にする
function derToRaw(der: Uint8Array): Uint8Array {
  let i = 2;
  const read = () => { i++; let len = der[i++]; let v = der.slice(i, i + len); i += len; while (v.length > 32 && v[0] === 0) v = v.slice(1); const out = new Uint8Array(32); out.set(v, 32 - v.length); return out; };
  const r = read(), s = read();
  const raw = new Uint8Array(64); raw.set(r, 0); raw.set(s, 32);
  return raw;
}

async function verifySignature(alg: number, spki: Uint8Array, sig: Uint8Array, data: Uint8Array) {
  if (alg === -7) {
    const key = await crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, derToRaw(sig), data);
  }
  if (alg === -257) {
    const key = await crypto.subtle.importKey('spki', spki, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sig, data);
  }
  return false;
}

export async function handlePasskey(req: Request, env: Env, path: string): Promise<Response> {
  if (req.method !== 'GET') {
    const origin = req.headers.get('origin');
    if (origin && origin !== new URL(req.url).origin) return fail('forbidden', 403);
  }
  const body: any = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
  const rpId = new URL(req.url).hostname;

  // ── ログイン(まだログインしていない人) ──
  if (req.method === 'POST' && path === '/auth/passkey/login/options') {
    // ログインしていない人が何度でも呼べるので、使われていない問いかけがたまりすぎたら断る。
    // 同じつなぎ元からは少しだけ(1か所から大量に作られても、ほかの家族は入れる)、全体では表があふれない数まで
    const now = new Date().toISOString(), ip = await clientHash(req);
    const open = await env.DB.prepare(
      `SELECT count(*) AS n, sum(CASE WHEN ip_hash = ? THEN 1 ELSE 0 END) AS mine FROM auth_challenges WHERE kind = 'login' AND expires_at > ?`,
    ).bind(ip, now).first<{ n: number; mine: number | null }>();
    if ((open?.mine ?? 0) >= LOGIN_CHALLENGE_PER_IP) return fail('ログインを何度も試しています。数分待ってからもう一度試してください', 429);
    if ((open?.n ?? 0) >= LOGIN_CHALLENGE_LIMIT) return fail('いまはログインが混み合っています。少し待ってからもう一度試してください', 429);
    return Response.json({ challenge: await newChallenge(env, 'login', null, ip), rpId, timeout: CHALLENGE_MINUTES * 60_000, userVerification: 'required' });
  }
  if (req.method === 'POST' && path === '/auth/passkey/login') {
    const pk = await env.DB.prepare(`SELECT p.*, m.status AS member_status FROM passkeys p JOIN members m ON m.id = p.member_id WHERE p.id = ?`)
      .bind(String(body.id ?? '')).first<any>();
    if (!pk) return fail('このパスキーは登録されていません。LINE のリンクでログインしてから、この端末を登録してください', 404);
    if (pk.member_status !== 'active') return fail('この人は今は使えません', 403);
    const c = await checkClient(req, env, body.clientDataJSON, body.authenticatorData, 'webauthn.get', 'login');
    if ('error' in c) return fail(c.error!);
    // ログインには、端末での本人確認(Face ID・指紋・PIN。UV)を求める。端末を手にしただけでは入れないように
    if (!(c.auth[32] & 0x04)) return fail('端末での本人確認(Face ID・指紋・PIN)ができませんでした', 401);
    const data = new Uint8Array([...c.auth, ...(await sha256(b64u.dec(body.clientDataJSON)))]);
    const ok = await verifySignature(pk.alg, b64u.dec(pk.public_key), b64u.dec(body.signature ?? ''), data).catch(() => false);
    if (!ok) return fail('署名を確かめられませんでした', 401);
    // 数が戻っていたら、鍵が複製された疑い(iCloud キーチェーンなどは いつも 0)
    if (pk.sign_count > 0 && c.signCount <= pk.sign_count) return fail('このパスキーは使えません(複製の疑い)', 401);
    await env.DB.prepare(`UPDATE passkeys SET sign_count = ?, last_used_at = datetime('now') WHERE id = ?`).bind(c.signCount, pk.id).run();
    const cookie = await startSession(env, pk.member_id);
    return Response.json({ ok: true }, { headers: { 'set-cookie': cookie } });
  }

  // ── ここから下は、ログインしている人だけ ──
  // ただしパスキーの登録だけは、LINE ログインで「パスキーを作るだけ」の許可を受けた人もできる(src/line-login.ts)
  let me = await sessionMember(env, req);
  const grant = !me && path.startsWith('/auth/passkey/register') ? await grantMember(env, req) : null;
  if (grant) me = grant.member;
  if (!me) return fail('ログインしていません', 401);

  if (req.method === 'POST' && path === '/auth/passkey/register/options') {
    const mine = (await env.DB.prepare(`SELECT id, transports FROM passkeys WHERE member_id = ?`).bind(me.id).all<{ id: string; transports: string | null }>()).results;
    return Response.json({
      challenge: await newChallenge(env, 'register', me.id),
      rp: { id: rpId, name: (await brandInfo(env)).name },
      user: { id: b64u.enc(new TextEncoder().encode(`member:${me.id}`)), name: me.name, displayName: me.name },
      pubKeyCredParams: ALGS.map((alg) => ({ type: 'public-key', alg })),
      excludeCredentials: mine.map((p) => ({ type: 'public-key', id: p.id, transports: p.transports ? p.transports.split(',') : undefined })),
      authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'preferred' },
      attestation: 'none',
      timeout: CHALLENGE_MINUTES * 60_000,
    });
  }
  if (req.method === 'POST' && path === '/auth/passkey/register') {
    const c = await checkClient(req, env, body.clientDataJSON, body.authenticatorData, 'webauthn.create', 'register');
    if ('error' in c) return fail(c.error!);
    if (c.challenge.member_id !== me.id) return fail('登録を始めた人とちがいます', 403);
    const alg = Number(body.alg);
    if (!ALGS.includes(alg) || !body.publicKey || !body.id) return fail('この端末の鍵の形には対応していません');
    // 送られた id と公開鍵が、端末の作った鍵(authenticatorData の中)と同じかを確かめる
    const att = attestedCredential(c.auth);
    if (!att) return fail('端末の鍵の情報が読めませんでした');
    let idBytes: Uint8Array;
    try { idBytes = b64u.dec(String(body.id)); } catch { return fail('鍵が読めませんでした'); }
    if (!same(att.credId, idBytes)) return fail('端末の鍵と、送られた鍵がちがいます');
    const ok = await sameKey(b64u.dec(String(body.publicKey)), alg, att.cose).catch(() => false);
    if (!ok) return fail('端末の鍵と、送られた鍵がちがいます');
    const name = String(body.name ?? '').trim().slice(0, 40) || null;
    const transports = Array.isArray(body.transports) ? body.transports.filter((t: unknown) => typeof t === 'string').join(',').slice(0, 100) : null;
    await env.DB.prepare(`INSERT INTO passkeys (id, member_id, public_key, alg, sign_count, transports, name) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(String(body.id), me.id, String(body.publicKey), alg, c.signCount, transports, name).run();
    if (grant) {
      // LINE ログインの許可で作ったときは、許可を使い切って、ここから普段のログインにする
      const headers = new Headers({ 'content-type': 'application/json' });
      headers.append('set-cookie', await finishGrant(env, grant.grantId, me, grant.purpose));
      headers.append('set-cookie', await startSession(env, me.id));
      return new Response(JSON.stringify({ ok: true, signed_in: true }), { headers });
    }
    await notifySafe(env, [me.id], { kind: 'security', title: 'パスキーを登録しました', body: `「${name ?? 'パスキー'}」を登録しました。心当たりがなければ、すぐに「ログインと端末」から消してください`, url: '#/security', key: `passkey_added:${String(body.id).slice(0, 40)}` });
    return Response.json({ ok: true });
  }
  if (req.method === 'GET' && path === '/auth/passkey/list') {
    return Response.json((await env.DB.prepare(`SELECT id, name, created_at, last_used_at FROM passkeys WHERE member_id = ? ORDER BY created_at`).bind(me.id).all()).results);
  }
  if (req.method === 'POST' && path === '/auth/passkey/delete') {
    const r = await env.DB.prepare(`DELETE FROM passkeys WHERE id = ? AND member_id = ?`).bind(String(body.id ?? ''), me.id).run();
    return r.meta.changes ? Response.json({ ok: true }) : fail('見つかりません', 404);
  }
  return fail('not found', 404);
}

