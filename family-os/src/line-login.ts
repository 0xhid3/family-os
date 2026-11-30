// LINE ログイン。家族の登録と、パスキーをなくしたときの入り直しだけに使う(普段のログインはパスキーだけ)。
// LINE のアカウントを乗っ取られても家族OSに入られないよう、LINE で入ってきた人には「パスキーを作るだけ」の許可しか渡さない。
//
//   はじめて(LINE が結び付いた家族がいない) … 承認待ちの家族として受け付け、親に知らせる。管理者が「家族」の画面で承認する
//   承認済みで、パスキーをまだ持たない      … すぐパスキーを作れる(setup)
//   パスキーを持っている(入り直し)          … ほかの親が承認するまで待つ(recover)。本人と親全員に知らせる。
//                                             承認できる親がほかにいなければ、24時間たってから作れる
//   ログインしている人                      … 「ログインと端末」から自分の LINE を結び付ける(link)
//
// パスキーを作ると、そこで普段のログインになる(src/passkey.ts が許可を使い切る)。
// LINE の userId は、公式アカウント(Messaging API)と同じプロバイダーの LINE ログインのチャネルで取る(同じ人なら同じ値になる)。
//
//   GET  /auth/line/start?mode=enter|link   LINE の同意画面へ
//   GET  /auth/line/callback                LINE から戻る
//   GET  /auth/line/status                  { enabled, grant: { purpose, status, name, auto_ready_at } | null, linked? }
//   POST /auth/line/grant/cancel            許可をやめる
//   GET  /api/line-recovery                 承認を待っている入り直し(親だけ)
//   POST /api/line-recovery                 { id, approve } 承認・却下(本人以外の親)
//
// シークレット: LINE_LOGIN_CHANNEL_ID・LINE_LOGIN_CHANNEL_SECRET(なければ LINE ログインは出さない)

import type { Env, Member } from './types';
import { hashToken, newToken } from './mcp';
import { clientHash, escapeHtml, page, readCookie, sessionMember } from './web';
import { notifySafe } from './notify';
import { brandInfo } from './brand';

const STATE_COOKIE = 'fos_line_state';
const GRANT_COOKIE = 'fos_line_grant';
const STATE_MINUTES = 10;
const SETUP_MINUTES = 30;        // パスキーを作れるようになってから、作るまでの期限
const WAIT_HOURS = 24;           // 入り直しを承認してもらえるまで待つ時間(ほかに親がいないときは、たってから作れる)
const OPEN_STATE_LIMIT = 5000;   // ログインしていない人が作れる、使われていない state の数(全体。表があふれないように)
const OPEN_STATE_PER_IP = 20;    // 同じつなぎ元から作れる数

const enabled = (env: Env) => !!(env.LINE_LOGIN_CHANNEL_ID && env.LINE_LOGIN_CHANNEL_SECRET);
// テストのときだけ、手元のにせの LINE に向けられる(本番の値は受け付けない)
const authUrl = (env: Env) => (env.LINE_LOGIN_TEST_BASE?.startsWith('http://localhost') ? `${env.LINE_LOGIN_TEST_BASE}/authorize` : 'https://access.line.me/oauth2/v2.1/authorize');
const apiUrl = (env: Env) => (env.LINE_LOGIN_TEST_BASE?.startsWith('http://localhost') ? env.LINE_LOGIN_TEST_BASE : 'https://api.line.me/oauth2/v2.1');

const b64url = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const iso = (ms: number) => new Date(ms).toISOString();
const cookie = (name: string, value: string, maxAge: number, path = '/') => `${name}=${value}; Path=${path}; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

export type Grant = { id: number; member_id: number; purpose: 'setup' | 'recover'; status: 'waiting' | 'ready'; auto_ready_at: string | null; ready_until: string | null; expires_at: string };

// この端末の許可。待っている入り直しは、承認されるか、待つ時間が過ぎたら使えるようになる
async function grantOf(env: Env, req: Request): Promise<(Grant & { name: string }) | null> {
  const raw = readCookie(req, GRANT_COOKIE);
  if (!raw) return null;
  const now = new Date().toISOString();
  const g = await env.DB.prepare(
    `SELECT g.*, m.name FROM line_grants g JOIN members m ON m.id = g.member_id WHERE g.id_hash = ? AND g.expires_at > ? AND m.status = 'active'`,
  ).bind(await hashToken(raw), now).first<Grant & { name: string }>();
  if (!g) return null;
  if (g.status === 'waiting' && g.auto_ready_at && g.auto_ready_at <= now) {
    const until = iso(Date.now() + SETUP_MINUTES * 60_000);
    await env.DB.prepare(`UPDATE line_grants SET status = 'ready', ready_until = ?, expires_at = ? WHERE id = ?`).bind(until, until, g.id).run();
    return { ...g, status: 'ready', ready_until: until };
  }
  return g;
}

// パスキーを作ってよい人(src/passkey.ts の登録で使う)。使えるようになった許可だけ
export async function grantMember(env: Env, req: Request): Promise<{ member: Member; grantId: number; purpose: Grant['purpose'] } | null> {
  const g = await grantOf(env, req);
  if (!g || g.status !== 'ready' || (g.ready_until && g.ready_until < new Date().toISOString())) return null;
  const m = await env.DB.prepare(`SELECT * FROM members WHERE id = ? AND status = 'active'`).bind(g.member_id).first<Member>();
  return m ? { member: m, grantId: g.id, purpose: g.purpose } : null;
}

// パスキーを作ったら許可を使い切り、知らせる。返す値は Cookie を消す Set-Cookie
export async function finishGrant(env: Env, grantId: number, member: Member, purpose: Grant['purpose']): Promise<string> {
  await env.DB.prepare(`DELETE FROM line_grants WHERE id = ?`).bind(grantId).run();
  const parents = await otherParents(env, member.id);
  await notifySafe(env, purpose === 'recover' ? [member.id, ...parents] : [member.id], {
    kind: 'security', title: `${member.name}さんのパスキーを、LINE ログインから登録しました`,
    body: purpose === 'recover' ? '入り直しが終わりました。心当たりがなければ、すぐに「ログインと端末」から消してください' : '次からは、この端末のパスキーでログインできます',
    url: '#/security', key: `line_grant_done:${grantId}:${Date.now()}`,
  });
  return cookie(GRANT_COOKIE, '', 0);
}

async function otherParents(env: Env, memberId: number): Promise<number[]> {
  return (await env.DB.prepare(`SELECT id FROM members WHERE role = 'parent' AND status = 'active' AND id != ?`).bind(memberId).all<{ id: number }>()).results.map((r) => r.id);
}

function fail(title: string, msg: string, status = 400) {
  return page(title, `<p>${escapeHtml(msg)}</p><p><a class="fos-btn" href="/">戻る</a></p>`, status);
}

export async function handleLineAuth(req: Request, env: Env, path: string): Promise<Response> {
  const url = new URL(req.url);

  if (req.method === 'GET' && path === '/auth/line/status') {
    const g = await grantOf(env, req);
    const me = await sessionMember(env, req);
    return Response.json({
      enabled: enabled(env),
      grant: g ? { purpose: g.purpose, status: g.status, name: g.name, auto_ready_at: g.auto_ready_at } : null,
      ...(me ? { linked: !!me.line_user_id } : {}),
    }, { headers: { 'cache-control': 'no-store' } });
  }
  if (req.method === 'POST' && path === '/auth/line/grant/cancel') {
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin) return Response.json({ error: 'forbidden' }, { status: 403 });
    const raw = readCookie(req, GRANT_COOKIE);
    if (raw) await env.DB.prepare(`DELETE FROM line_grants WHERE id_hash = ?`).bind(await hashToken(raw)).run();
    return Response.json({ ok: true }, { headers: { 'set-cookie': cookie(GRANT_COOKIE, '', 0) } });
  }

  if (!enabled(env)) return fail('LINE ログインは使えません', 'LINE ログインの設定がまだです。', 404);

  // ── LINE の同意画面へ ──
  if (req.method === 'GET' && path === '/auth/line/start') {
    const mode = url.searchParams.get('mode') === 'link' ? 'link' : 'enter';
    let memberId: number | null = null;
    const ip = await clientHash(req);
    if (mode === 'link') {
      const me = await sessionMember(env, req);
      if (!me) return fail('ログインしていません', 'LINE を結び付けるには、先にログインしてください。', 401);
      memberId = me.id;
    } else {
      const now = new Date().toISOString();
      await env.DB.prepare(`DELETE FROM line_auth WHERE expires_at < ?`).bind(now).run();
      const open = await env.DB.prepare(`SELECT count(*) AS n, sum(CASE WHEN ip_hash = ? THEN 1 ELSE 0 END) AS mine FROM line_auth WHERE expires_at > ?`)
        .bind(ip, now).first<{ n: number; mine: number | null }>();
      if ((open?.mine ?? 0) >= OPEN_STATE_PER_IP || (open?.n ?? 0) >= OPEN_STATE_LIMIT) return fail('混み合っています', '少し待ってから、もう一度試してください。', 429);
    }
    const state = newToken(), nonce = newToken(), verifier = newToken() + newToken();
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    await env.DB.prepare(`INSERT INTO line_auth (state_hash, nonce, verifier, mode, member_id, expires_at, ip_hash) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(await hashToken(state), nonce, verifier, mode, memberId, iso(Date.now() + STATE_MINUTES * 60_000), ip).run();
    const to = new URL(authUrl(env));
    to.search = new URLSearchParams({
      response_type: 'code', client_id: env.LINE_LOGIN_CHANNEL_ID!, redirect_uri: `${url.origin}/auth/line/callback`,
      state, scope: 'openid profile', nonce, code_challenge: challenge, code_challenge_method: 'S256',
    }).toString();
    return new Response(null, { status: 302, headers: { location: to.toString(), 'set-cookie': cookie(STATE_COOKIE, state, STATE_MINUTES * 60, '/auth/line/') } });
  }

  // ── LINE から戻る ──
  if (req.method === 'GET' && path === '/auth/line/callback') {
    const state = url.searchParams.get('state') ?? '';
    const clear = cookie(STATE_COOKIE, '', 0, '/auth/line/');
    // ほかの人のブラウザで始めたログインを、この端末で終わらせない(ログインの CSRF)
    if (!state || readCookie(req, STATE_COOKIE) !== state) return withCookie(fail('LINE ログインをやり直してください', 'ログインを始めた画面と、戻ってきた画面がちがいます。もう一度はじめから試してください。'), clear);
    const row = await env.DB.prepare(`DELETE FROM line_auth WHERE state_hash = ? AND expires_at > ? RETURNING *`)
      .bind(await hashToken(state), new Date().toISOString()).first<{ nonce: string; verifier: string; mode: 'enter' | 'link'; member_id: number | null }>();
    if (!row) return withCookie(fail('LINE ログインをやり直してください', '時間が過ぎたか、すでに使われています。もう一度はじめから試してください。'), clear);
    const code = url.searchParams.get('code');
    if (!code) return withCookie(fail('LINE ログインをやめました', 'LINE での同意がされませんでした。'), clear);

    let who: { sub: string; name: string };
    try { who = await verifyLine(env, code, row.verifier, row.nonce, `${url.origin}/auth/line/callback`); }
    catch (e) { console.error('line login failed', String(e).slice(0, 200)); return withCookie(fail('LINE ログインに失敗しました', 'LINE とのやり取りがうまくいきませんでした。もう一度試してください。', 502), clear); }

    if (row.mode === 'link') return withCookie(await linkLine(env, req, row.member_id, who), clear);
    return withCookie(await enter(env, who), clear);
  }

  return fail('見つかりません', 'このページはありません。', 404);
}

function withCookie(res: Response, setCookie: string): Response {
  const out = new Response(res.body, res);
  out.headers.append('set-cookie', setCookie);
  return out;
}

// 認可コードを ID トークンに替え、LINE に確かめてもらう(署名・期限・aud・nonce を LINE が確かめる)
async function verifyLine(env: Env, code: string, verifier: string, nonce: string, redirectUri: string): Promise<{ sub: string; name: string }> {
  const tok = await fetch(`${apiUrl(env)}/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: env.LINE_LOGIN_CHANNEL_ID!, client_secret: env.LINE_LOGIN_CHANNEL_SECRET!, code_verifier: verifier }),
  });
  const t = await tok.json<{ id_token?: string; error?: string }>().catch(() => ({} as { id_token?: string; error?: string }));
  if (!tok.ok || !t.id_token) throw new Error(`token ${tok.status} ${t.error ?? ''}`);
  const ver = await fetch(`${apiUrl(env)}/verify`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ id_token: t.id_token, client_id: env.LINE_LOGIN_CHANNEL_ID!, nonce }),
  });
  const v = await ver.json<{ sub?: string; name?: string; aud?: string; nonce?: string; error?: string }>().catch(() => ({} as { sub?: string; name?: string; aud?: string; nonce?: string; error?: string }));
  if (!ver.ok || !v.sub || !/^U[0-9a-f]{32}$/.test(v.sub) || v.aud !== env.LINE_LOGIN_CHANNEL_ID || v.nonce !== nonce) throw new Error(`verify ${ver.status} ${v.error ?? ''}`);
  return { sub: v.sub, name: String(v.name ?? '').trim().slice(0, 40) || 'LINE の家族' };
}

// ログインしている人に LINE を結び付ける
async function linkLine(env: Env, req: Request, startedBy: number | null, who: { sub: string; name: string }): Promise<Response> {
  const me = await sessionMember(env, req);
  if (!me || me.id !== startedBy) return fail('LINE を結び付けられません', '結び付けを始めた人と、いまログインしている人がちがいます。', 403);
  const other = await env.DB.prepare(`SELECT id, name, status FROM members WHERE line_user_id = ? AND id != ?`).bind(who.sub, me.id).first<{ id: number; name: string; status: string }>();
  if (other && other.status === 'pending') {
    // LINE で登録を求めていた人が本人だったときは、その承認待ちをしまって本人に付け替える
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM members WHERE id = ?`).bind(other.id),
      env.DB.prepare(`UPDATE members SET line_user_id = ? WHERE id = ?`).bind(who.sub, me.id),
    ]);
  } else if (other) {
    return fail('LINE を結び付けられません', `この LINE は、すでに${other.name}さんに結び付いています。`, 409);
  } else {
    await env.DB.prepare(`UPDATE members SET line_user_id = ? WHERE id = ?`).bind(who.sub, me.id).run();
  }
  await notifySafe(env, [me.id], { kind: 'security', title: 'LINE を結び付けました', body: 'パスキーをなくしたときは、ログインの画面の「LINE で登録・入り直し」から入り直せます', url: '#/security', key: `line_linked:${me.id}:${Date.now()}` });
  return new Response(null, { status: 303, headers: { location: '/#/security' } });
}

// ログインしていない人: 登録・パスキーを作る・入り直し
async function enter(env: Env, who: { sub: string; name: string }): Promise<Response> {
  const appName = (await brandInfo(env)).name;
  const m = await env.DB.prepare(`SELECT * FROM members WHERE line_user_id = ?`).bind(who.sub).first<Member>();

  if (!m) {
    const r = await env.DB.prepare(`INSERT INTO members (line_user_id, name, role, status) VALUES (?, ?, 'parent', 'pending') RETURNING id`)
      .bind(who.sub, who.name).first<{ id: number }>();
    const admins = (await env.DB.prepare(`SELECT id FROM members WHERE role = 'parent' AND status = 'active'`).all<{ id: number }>()).results.map((x) => x.id);
    await notifySafe(env, admins, {
      kind: 'member_pending', title: `${who.name}さんが LINE で登録を求めています`,
      body: '家族なら「家族」の画面で承認してください。心当たりがなければ、そのままにしてください', url: '#/family', key: `member_pending:${r?.id}:${Date.now()}`,
    });
    return page('登録を受け付けました', `<p>${escapeHtml(who.name)}さんの登録を受け付けました。</p><p>管理者が承認したら、もう一度「LINE で登録・入り直し」から入って、この端末のパスキーを作ってください。</p><p><a class="fos-btn" href="/">${escapeHtml(appName)}へ</a></p>`);
  }
  if (m.status === 'pending') return page('承認を待っています', `<p>${escapeHtml(m.name)}さんの登録は、まだ管理者の承認を待っています。</p><p><a class="fos-btn" href="/">戻る</a></p>`);
  if (m.status !== 'active') return fail('ログインできません', 'このアカウントは使えなくなっています。管理者に聞いてください。', 403);

  const hasPasskey = await env.DB.prepare(`SELECT 1 FROM passkeys WHERE member_id = ? LIMIT 1`).bind(m.id).first();
  const raw = newToken();
  const now = Date.now();
  // 同じ人の前の許可は、新しいものに置き換える
  await env.DB.prepare(`DELETE FROM line_grants WHERE member_id = ?`).bind(m.id).run();
  if (!hasPasskey) {
    const until = iso(now + SETUP_MINUTES * 60_000);
    await env.DB.prepare(`INSERT INTO line_grants (id_hash, member_id, purpose, status, ready_until, expires_at) VALUES (?, ?, 'setup', 'ready', ?, ?)`)
      .bind(await hashToken(raw), m.id, until, until).run();
  } else {
    const parents = await otherParents(env, m.id);
    const expires = iso(now + WAIT_HOURS * 3600_000 + SETUP_MINUTES * 60_000);
    const g = await env.DB.prepare(`INSERT INTO line_grants (id_hash, member_id, purpose, status, auto_ready_at, expires_at) VALUES (?, ?, 'recover', 'waiting', ?, ?) RETURNING id`)
      .bind(await hashToken(raw), m.id, parents.length ? null : iso(now + WAIT_HOURS * 3600_000), expires).first<{ id: number }>();
    await notifySafe(env, [m.id, ...parents], {
      kind: 'security', title: `${m.name}さんが LINE で入り直そうとしています`,
      body: parents.length ? '本人に確かめてから、承認してください。心当たりがなければ却下してください' : `心当たりがなければ、「入り直しの承認」から却下してください。${WAIT_HOURS}時間たつと、パスキーを作れるようになります`,
      url: '#/recovery', key: `line_recover:${g?.id}:${now}`,
    });
  }
  return new Response(null, { status: 303, headers: { location: '/', 'set-cookie': cookie(GRANT_COOKIE, raw, Math.ceil((WAIT_HOURS * 3600) + SETUP_MINUTES * 60)) } });
}

// 入り直しの承認(画面の API。ログインした親だけ。本人は承認できない)
export async function handleLineRecoveryApi(req: Request, env: Env, me: Member, path: string): Promise<Response | null> {
  if (path !== '/api/line-recovery') return null;
  if (me.role !== 'parent') return Response.json({ error: '入り直しを承認できるのは親だけです' }, { status: 403 });
  const now = new Date().toISOString();
  if (req.method === 'GET') {
    const rows = (await env.DB.prepare(
      `SELECT g.id, g.member_id, m.name, g.created_at, g.auto_ready_at, g.expires_at FROM line_grants g JOIN members m ON m.id = g.member_id
       WHERE g.purpose = 'recover' AND g.status = 'waiting' AND g.expires_at > ? ORDER BY g.id`,
    ).bind(now).all<{ id: number; member_id: number; name: string; created_at: string; auto_ready_at: string | null; expires_at: string }>()).results;
    return Response.json(rows.map((r) => ({ ...r, mine: r.member_id === me.id })));
  }
  if (req.method !== 'POST') return Response.json({ error: 'not found' }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as { id?: unknown; approve?: unknown };
  const g = await env.DB.prepare(`SELECT g.*, m.name FROM line_grants g JOIN members m ON m.id = g.member_id WHERE g.id = ? AND g.purpose = 'recover' AND g.status = 'waiting' AND g.expires_at > ?`)
    .bind(Number(b.id), now).first<Grant & { name: string }>();
  if (!g) return Response.json({ error: 'この入り直しは、もう終わっているか見つかりません' }, { status: 404 });
  if (g.member_id === me.id) return Response.json({ error: '自分の入り直しは、ほかの親に承認してもらってください' }, { status: 403 });
  if (b.approve === true) {
    const until = iso(Date.now() + SETUP_MINUTES * 60_000);
    await env.DB.prepare(`UPDATE line_grants SET status = 'ready', approved_by = ?, ready_until = ?, expires_at = ? WHERE id = ?`).bind(me.id, until, until, g.id).run();
    await notifySafe(env, [g.member_id], { kind: 'security', title: `${me.name}さんが入り直しを承認しました`, body: `${SETUP_MINUTES}分のうちに、LINE で入った端末でパスキーを作ってください`, url: '#/', key: `line_recover_ok:${g.id}:${Date.now()}` });
    return Response.json({ ok: true, approved: true });
  }
  await env.DB.prepare(`DELETE FROM line_grants WHERE id = ?`).bind(g.id).run();
  await notifySafe(env, [g.member_id, ...(await otherParents(env, g.member_id))], { kind: 'security', title: `${g.name}さんの入り直しを、${me.name}さんが却下しました`, body: '本人でなければ、LINE のアカウントが乗っ取られていないか確かめてください', url: '#/security', key: `line_recover_ng:${g.id}:${Date.now()}` });
  return Response.json({ ok: true, approved: false });
}
