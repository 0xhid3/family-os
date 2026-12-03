import { handleDocFilesApi } from './doc-files';
import { annotate, handleFeedApi } from './feed';
import { handleAgentApi } from './agent-target';
import { handlePoppinsApi } from './poppins';
import type { Env, Member } from './types';
import { hashToken, newToken } from './mcp';
import { runTool, toolSpecs } from './tools';
import { handleAlbumApi } from './album';
import { insightImage } from './insight-image';
import { handleAvatarApi } from './member-avatar';
import { handleMinutesAudioApi } from './minutes-audio';
import { brandInfo, handleBrandApi } from './brand';
import { handleLineRecoveryApi } from './line-login';
import { isAdmin } from './toolkit';
import { notify, vapidKeys } from './notify';
import { hiddenFeedGroups } from './prefs';
import { handleLineApi } from './line-archive';
import { demoAs, demoAsCookie, demoAvailable, demoCookie, demoEnv, demoFamily, demoMember, demoRequested, resetDemo } from './demo';

// 画面(Web)のログインと API。
//
// ログイン: パスキー(src/passkey.ts)か、LINE のリンク。
//   LINE で「家族OSを開いて」と頼むと、道具 create_login_link が10分だけ使える1回きりのリンクを作る。
//   リンクを開くと確認の画面が出て、「ログイン」を押すと30日ログインしたままになる。
//   (LINE はリンクのプレビューのためにページを読みに来るので、開いただけではリンクを使い切らない)
// API: POST /api/tools/<道具の名前> に引数の JSON を送る。LINE・MCP と同じ道具と権限で動く。

const LINK_MINUTES = 10;
const SESSION_DAYS = 30;
const COOKIE = 'fos_session';

export async function createLoginLink(env: Env, origin: string, member: Member) {
  const code = newToken();
  const expires = new Date(Date.now() + LINK_MINUTES * 60_000).toISOString();
  await env.DB.prepare(`INSERT INTO login_links (code_hash, member_id, expires_at) VALUES (?, ?, ?)`)
    .bind(await hashToken(code), member.id, expires).run();
  // openExternalBrowser=1: LINE で押すと、LINE の中の画面ではなく Safari などで開く(パスキーはそちらでしか使えない)
  return { url: `${origin}/login/${code}?openExternalBrowser=1`, expires_in_minutes: LINK_MINUTES, for: member.name };
}

export function appOrigin(env: Env, req?: Request): string {
  if (env.APP_URL) return env.APP_URL.replace(/\/$/, '');
  return req ? new URL(req.url).origin : '';
}

async function linkMember(env: Env, code: string): Promise<{ member: Member; hash: string } | null> {
  const hash = await hashToken(code);
  const row = await env.DB.prepare(
    `SELECT m.*, l.expires_at AS link_expires, l.used_at AS link_used FROM login_links l JOIN members m ON m.id = l.member_id WHERE l.code_hash = ?`,
  ).bind(hash).first<Member & { link_expires: string; link_used: string | null }>();
  if (!row || row.link_used || row.link_expires < new Date().toISOString() || row.status !== 'active') return null;
  return { member: row, hash };
}

export async function handleLogin(req: Request, env: Env, code: string): Promise<Response> {
  const found = await linkMember(env, code);
  if (!found) return page('リンクが使えません', `<p>このリンクは期限が切れたか、すでに使われています。</p><p>LINE で「画面を開いて」と頼んで、新しいリンクを受け取ってください。</p>`, 410);

  if (req.method === 'GET') {
    return page(`${(await brandInfo(env)).name}にログイン`, `
      <p>${escapeHtml(found.member.name)}さんとしてログインします。</p>
      <form method="post"><button class="fos-btn fos-btn--primary" type="submit">ログイン</button></form>
      <p class="fos-muted">このリンクは1回だけ使えます。ログインすると、この端末では${SESSION_DAYS}日間ログインしたままになります。</p>`);
  }
  if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
  if (crossSite(req)) return page('ログインできません', '<p>このページのボタンから、もう一度ログインしてください。</p>', 403);

  // 同時に押されても1回だけ通す
  const used = await env.DB.prepare(`UPDATE login_links SET used_at = ? WHERE code_hash = ? AND used_at IS NULL`)
    .bind(new Date().toISOString(), found.hash).run();
  if (!used.meta.changes) return page('リンクが使えません', '<p>このリンクはすでに使われています。</p>', 410);
  // 使ったリンク(ログインのコード入り)を、通知の表に残さない
  await env.DB.prepare(`UPDATE notifications SET url = '#/' WHERE member_id = ? AND kind = 'login_link'`).bind(found.member.id).run();

  return new Response(null, { status: 303, headers: { location: '/', 'set-cookie': await startSession(env, found.member.id) } });
}

// ログインの状態を作り、Set-Cookie の値を返す(LINE のリンクとパスキーで共通)
export async function startSession(env: Env, memberId: number): Promise<string> {
  const sid = newToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await env.DB.prepare(`INSERT INTO sessions (id_hash, member_id, expires_at) VALUES (?, ?, ?)`)
    .bind(await hashToken(sid), memberId, expires.toISOString()).run();
  return `${COOKIE}=${sid}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}

export async function sessionMember(env: Env, req: Request): Promise<Member | null> {
  const sid = readCookie(req, COOKIE);
  if (!sid) return null;
  const m = await env.DB.prepare(
    `SELECT m.* FROM sessions s JOIN members m ON m.id = s.member_id WHERE s.id_hash = ? AND s.expires_at > ?`,
  ).bind(await hashToken(sid), new Date().toISOString()).first<Member>();
  return m && m.status === 'active' ? m : null;
}

// 別のサイトから送られた POST を断る(ログインさせる CSRF・ログアウトさせる CSRF を防ぐ)
export function crossSite(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (origin && origin !== 'null') return origin !== new URL(req.url).origin;
  // Origin が「null」(Referrer-Policy: no-referrer のページからのフォームなど)か、ないときは、ブラウザの Sec-Fetch-Site で見る
  const site = req.headers.get('sec-fetch-site');
  return !!site && site !== 'same-origin' && site !== 'none';
}

// ログアウト。?all=1 なら、その人のすべての端末からログアウトする(なくした端末・人に触られた端末を締め出す)
export async function handleLogout(req: Request, env: Env): Promise<Response> {
  if (crossSite(req)) return new Response('forbidden', { status: 403 });
  const sid = readCookie(req, COOKIE);
  const all = new URL(req.url).searchParams.get('all') === '1';
  if (sid && all) {
    const me = await sessionMember(env, req);
    if (me) {
      await env.DB.batch([
        env.DB.prepare(`DELETE FROM sessions WHERE member_id = ?`).bind(me.id),
        env.DB.prepare(`DELETE FROM line_grants WHERE member_id = ?`).bind(me.id),
      ]);
      await notify(env, [me.id], { kind: 'security', title: 'すべての端末からログアウトしました', body: 'もう一度入るときは、パスキーでログインしてください', url: '#/security', key: `logout_all:${me.id}:${Date.now()}` }).catch(() => 0);
    }
  }
  if (sid) await env.DB.prepare(`DELETE FROM sessions WHERE id_hash = ?`).bind(await hashToken(sid)).run();
  const headers = new Headers({ location: '/' });
  headers.append('set-cookie', `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  headers.append('set-cookie', demoCookie(false)); // ログアウトしたらデモモードも終える
  return new Response(null, { status: 303, headers });
}

// デモモードの切り替え(管理者だけ)
//   GET  /api/demo        → { available, on }
//   POST /api/demo        { on: true | false } → クッキーで切り替える。オンにするときはデモのデータを用意する
//   POST /api/demo/reset  → デモのデータを作り直す(本物のデータには触れない)
async function handleDemoApi(req: Request, env: Env, path: string, canDemo: boolean): Promise<Response> {
  const on = canDemo && demoRequested(req);
  if (req.method === 'GET' && path === '/api/demo') {
    if (!on) return Response.json({ available: canDemo, on });
    // デモの中: 誰として見ているかと、切り替えの候補
    const me = await demoMember(env, demoAs(req));
    return Response.json({ available: true, on, as: me.id, family: await demoFamily(env) });
  }
  if (req.method !== 'POST') return Response.json({ error: 'not found' }, { status: 404 });
  if (!canDemo) return Response.json({ error: 'デモモードは管理者だけが使えます' }, { status: 403 });
  if (path === '/api/demo/reset') return Response.json(await resetDemo(env));
  const body = (await req.json().catch(() => ({}))) as { on?: unknown; as?: unknown };
  const want = !!body.on;
  if (want) await demoMember(env); // 初めてなら、ここでデモのデータを作る
  const asId = want && Number.isInteger(Number(body.as)) && Number(body.as) > 0 ? Number(body.as) : null;
  const headers = new Headers();
  headers.append('set-cookie', demoCookie(want));
  headers.append('set-cookie', demoAsCookie(asId));
  return Response.json({ available: true, on: want, as: asId }, { headers });
}

// 画面の API。ほかのサイトから呼ばれないよう、JSON で送られ、同じオリジンから来たものだけ受ける。
export async function handleApi(req: Request, realEnv: Env, path: string, exec?: ExecutionContext): Promise<Response> {
  const realMe = await sessionMember(realEnv, req);
  if (!realMe) return Response.json({ error: 'ログインしていません' }, { status: 401 });

  // 書き込みは同じオリジンからだけ受ける(Origin がないときは、ブラウザの Sec-Fetch-Site で、よそのサイトからでないことを確かめる)
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    if (crossSite(req)) return Response.json({ error: 'forbidden' }, { status: 403 });
  }

  // 家族OSの名前とアイコンは、デモの中でも本物のものを使う(src/brand.ts)
  if (path === '/api/brand' || path === '/api/brand/icon') {
    const r = await handleBrandApi(req, realEnv, realMe, path);
    if (r) return r;
  }
  // デモモード(管理者だけ)。切り替えは本物の DB の権限で確かめる
  const canDemo = isAdmin(realMe) && demoAvailable(realEnv);
  if (path === '/api/demo' || path === '/api/demo/reset') return handleDemoApi(req, realEnv, path, canDemo);
  // 保育園(ポピンズ)のログイン。デモの中でも本物の DB で(親だけ。src/poppins.ts)
  if (path === '/api/poppins' || path === '/api/poppins/retry') { const r = await handlePoppinsApi(req, realEnv, realMe, path); if (r) return r; }
  // Web Push の端末の登録は、デモの中でも本物のアカウントに付ける
  if (path.startsWith('/api/push/')) return handlePushApi(req, realEnv, realMe, path);
  let env = realEnv, me = realMe;
  if (canDemo && demoRequested(req)) {
    env = demoEnv(realEnv);
    me = await demoMember(realEnv, demoAs(req));   // デモの中では、選んだ家族として見る(権限ごとの見え方)
  }

  if (path.startsWith('/api/albums') || path.startsWith('/api/photos')) {
    const res = await handleAlbumApi(req, env, me, path, exec ? (p) => exec.waitUntil(p) : undefined);
    if (res) return res;
  }
  if (path === '/api/line' || path.startsWith('/api/line/')) {
    const res = await handleLineApi(req, env, me, path);
    if (res) return res;
  }
  if (path.startsWith('/api/minutes/')) {
    const res = await handleMinutesAudioApi(req, env, me, path);
    if (res) return res;
  }
  if (path.startsWith('/api/members/')) {
    const res = await handleAvatarApi(req, env, me, path);
    if (res) return res;
  }
  if (path.startsWith('/api/documents/') || path.startsWith('/api/document-files/')) {
    const res = await handleDocFilesApi(req, env, me, path);
    if (res) return res;
  }

  const im = path.match(/^\/api\/insights\/(\d+)\/image$/);
  if (req.method === 'GET' && im) return insightImage(env, me, Number(im[1]));

  if (path === '/api/notifications' || path === '/api/notifications/read') return handleNotificationsApi(req, env, me, path);
  // LINE ログインでの入り直しの承認(本物の家族だけ。デモの中でも本物の DB で。src/line-login.ts)
  if (path === '/api/line-recovery') { const r = await handleLineRecoveryApi(req, realEnv, realMe, path); if (r) return r; }

  if (req.method === 'GET' && path === '/api/me') {
    return Response.json({ name: me.name, role: me.role });
  }
  // ルーティンの頼み先と、家庭秘書のルール(管理者だけ。src/agent-target.ts)
  if (path === '/api/agent' || path.startsWith('/api/agent/')) {
    if (!isAdmin(me)) return Response.json({ error: '管理者だけが使えます' }, { status: 403 });
    if (req.method !== 'GET' && crossSite(req)) return Response.json({ error: 'forbidden' }, { status: 403 });
    const r = await handleAgentApi(req, env, path);
    if (r) return r;
  }
  if (path.startsWith('/api/feed/')) {
    if (req.method !== 'GET' && crossSite(req)) return Response.json({ error: 'forbidden' }, { status: 403 });
    const r = await handleFeedApi(req, env, me, path, exec ? (p) => exec.waitUntil(p) : undefined);
    if (r) return r;
  }
  if (req.method === 'GET' && path === '/api/timeline') {
    const u = new URL(req.url);
    return Response.json(await timeline(env, me, u.searchParams.get('kind') ?? 'all', u.searchParams.get('before')));
  }

  const m = path.match(/^\/api\/tools\/([a-z_]+)$/);
  if (req.method === 'POST' && m) {
    if (crossSite(req)) return Response.json({ error: 'forbidden' }, { status: 403 });
    if (!(req.headers.get('content-type') ?? '').includes('application/json')) {
      return Response.json({ error: 'JSON で送ってください' }, { status: 415 });
    }
    const name = m[1];
    if (!toolSpecs.some((t) => t.name === name) || name === 'create_login_link') {
      return Response.json({ error: `不明な道具: ${name}` }, { status: 404 });
    }
    const args = await req.json().catch(() => ({}));
    const out = await runTool({ env, me, via: 'web', defer: exec ? (p) => exec.waitUntil(p) : undefined }, name, (args ?? {}) as Record<string, unknown>);
    const data = JSON.parse(out);
    return Response.json(data, { status: data && typeof data === 'object' && 'error' in data ? 400 : 200 });
  }
  return Response.json({ error: 'not found' }, { status: 404 });
}

// ───────── 通知(上の帯のベル) ─────────
//   GET  /api/notifications       → { items, unread, push: { key } }(新しい順に30件)
//   POST /api/notifications/read  { ids: [..] } か { all: true } → 既読にする
async function handleNotificationsApi(req: Request, env: Env, me: Member, path: string): Promise<Response> {
  if (req.method === 'GET' && path === '/api/notifications') {
    const items = (await env.DB.prepare(
      `SELECT id, kind, title, body, url, created_at, read_at FROM notifications WHERE member_id = ? ORDER BY id DESC LIMIT 30`,
    ).bind(me.id).all()).results;
    const unread = (await env.DB.prepare(`SELECT count(*) AS n FROM notifications WHERE member_id = ? AND read_at IS NULL`)
      .bind(me.id).first<{ n: number }>())?.n ?? 0;
    return Response.json({ items, unread, push: { key: vapidKeys(env)?.publicKey ?? null } });
  }
  if (req.method === 'POST' && path === '/api/notifications/read') {
    const body = (await req.json().catch(() => ({}))) as { ids?: unknown; all?: unknown };
    const now = new Date().toISOString();
    if (body.all) {
      await env.DB.prepare(`UPDATE notifications SET read_at = ? WHERE member_id = ? AND read_at IS NULL`).bind(now, me.id).run();
    } else if (Array.isArray(body.ids)) {
      const ids = body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 100);
      if (ids.length) {
        await env.DB.prepare(`UPDATE notifications SET read_at = ? WHERE member_id = ? AND read_at IS NULL AND id IN (${ids.map(() => '?').join(',')})`)
          .bind(now, me.id, ...ids).run();
      }
    }
    return Response.json({ ok: true });
  }
  return Response.json({ error: 'not found' }, { status: 404 });
}

// ───────── Web Push の端末 ─────────
//   POST /api/push/subscribe    { endpoint, keys: { p256dh, auth }, device } → この端末に届ける
//   POST /api/push/unsubscribe  { endpoint } → この端末に届けない
//   POST /api/push/test         → 自分の端末に試しに送る
async function handlePushApi(req: Request, env: Env, me: Member, path: string): Promise<Response> {
  if (req.method !== 'POST') return Response.json({ error: 'not found' }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as any;
  if (path === '/api/push/subscribe') {
    if (!vapidKeys(env)) return Response.json({ error: 'Web Push の鍵が設定されていません' }, { status: 503 });
    const endpoint = String(body?.endpoint ?? ''), p256dh = String(body?.keys?.p256dh ?? ''), auth = String(body?.keys?.auth ?? '');
    if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !/^[A-Za-z0-9_-]{80,100}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,32}$/.test(auth)) {
      return Response.json({ error: '購読の形が正しくありません' }, { status: 400 });
    }
    const device = body?.device ? String(body.device).slice(0, 60) : null;
    // 同じ端末を別の人が使うようになったら付け替える
    await env.DB.prepare(
      `INSERT INTO push_subscriptions (member_id, endpoint, p256dh, auth, device) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET member_id = excluded.member_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device, fail_count = 0`,
    ).bind(me.id, endpoint, p256dh, auth, device).run();
    return Response.json({ ok: true });
  }
  if (path === '/api/push/unsubscribe') {
    await env.DB.prepare(`DELETE FROM push_subscriptions WHERE endpoint = ? AND member_id = ?`).bind(String(body?.endpoint ?? ''), me.id).run();
    return Response.json({ ok: true });
  }
  if (path === '/api/push/test') {
    const n = await env.DB.prepare(`SELECT count(*) AS n FROM push_subscriptions WHERE member_id = ?`).bind(me.id).first<{ n: number }>();
    await notify(env, [me.id], { kind: 'test', title: 'テストの通知', body: `この端末に${(await brandInfo(env)).name}の通知が届きます`, url: '#/' });
    return Response.json({ ok: true, devices: n?.n ?? 0 });
  }
  return Response.json({ error: 'not found' }, { status: 404 });
}

// ───────── タイムライン ─────────
// 各部門で起きたこと(タスクの追加・完了、予定、家族会議、申請、書類、ルール)を新しい順に並べる。
// 時刻は UTC の ISO 8601 にそろえて返す(画面で日本時間に直す)。

const TIMELINE_PAGE = 30;
const ISO = (col: string) => `CASE WHEN ${col} LIKE '%T%' THEN ${col} ELSE replace(${col}, ' ', 'T') || 'Z' END`;
const WHO = (col: string) => `(SELECT name FROM members WHERE id = ${col})`;

// k は、データベースに入っているままの時刻。新しい順に並べるときと、前のページの続きから引くときに使う。
// at(ISO に直したもの)で並べると索引が使えず、表を丸ごと読むことになるため。
// 時刻の書き方は列ごとにそろっている。ほとんどは SQLite の 'YYYY-MM-DD HH:MM:SS'。下の列だけは ISO(Z 付き)で入る
const ISO_KEYS = new Set(['t.completed_at', 'r.decided_at']);
const ISO_KEY_MARK = '/*iso-key*/';

// 列: type, id, at, dept, actor, title, d1〜d4(種類ごとの補足), k
const part = (type: string, id: string, at: string, dept: string, actor: string, title: string, d: string[], from: string) =>
  `SELECT ${type} AS type, ${id} AS id, ${ISO(at)} AS at, ${dept} AS dept, ${actor} AS actor, ${title} AS title,
     ${d[0] ?? 'NULL'} AS d1, ${d[1] ?? 'NULL'} AS d2, ${d[2] ?? 'NULL'} AS d3, ${d[3] ?? 'NULL'} AS d4, ${d[4] ?? 'NULL'} AS d5,
     ${at} AS k ${ISO_KEYS.has(at) ? ISO_KEY_MARK : ''} ${from}`;

// 写真の投稿は、同じアルバム・同じ人・同じ分の写真を1つにまとめるので、まとめる前に読む範囲を分の単位で区切る(timeline の photoWindow)
const PHOTO_WINDOW = '/*photo-window*/';

const TIMELINE_PARTS: Record<string, string[]> = {
  tasks: [
    part(`'task_added'`, 't.id', 't.created_at', 't.department_id', WHO('t.created_by'), 't.title',
      ['t.due_date', WHO('t.assignee_id'), 't.status', 't.source', 't.recurrence'], `FROM tasks t WHERE t.source IS NULL OR t.source NOT LIKE 'recurrence:%'`),
    // 繰り返しのタスクは、完了で次の回が自動で作られる(その回は「追加」としては出さず、完了のほうに「次の回」を添える)
    part(`'task_done'`, 't.id', 't.completed_at', 't.department_id', WHO('coalesce(t.completed_by, t.assignee_id)'), 't.title',
      ['t.due_date', WHO('t.assignee_id'), 't.status', 't.recurrence', WHO('t.created_by')], `FROM tasks t WHERE t.completed_at IS NOT NULL AND t.status = 'done'`),
  ],
  events: [
    part(`'event_added'`, 'e.id', 'e.created_at', 'e.department_id', WHO('e.created_by'), 'e.title',
      ['e.starts_at', 'e.location', WHO('e.driver_id'), 'e.source'], 'FROM events e'),
  ],
  family: [
    part(`'meeting_' || m.kind`, 'm.id', 'm.created_at', 'm.department_id', WHO('m.created_by'), 'm.content',
      ['m.held_on', 'm.status', 'NULL', 'm.source'], 'FROM meeting_items m'),
    part(`'request_added'`, 'r.id', 'r.created_at', 'r.department_id', WHO('r.requester_id'), 'r.title',
      ['r.amount', 'r.status', 'NULL', 'NULL', 'r.requester_id'], 'FROM requests r'),
    part(`'request_decided'`, 'r.id', 'r.decided_at', 'r.department_id', WHO('r.decided_by'), 'r.title',
      ['r.amount', 'r.status', WHO('r.requester_id'), 'NULL', 'r.requester_id'], `FROM requests r WHERE r.decided_at IS NOT NULL AND r.status IN ('approved', 'rejected')`),
    part(`'rule_added'`, 'x.id', 'x.created_at', 'x.department_id', WHO('x.created_by'), 'x.title',
      ['x.kind', 'NULL', 'NULL', 'x.source'], 'FROM rules x'),
  ],
  records: [
    part(`'visit_logged'`, 'v.id', 'v.created_at', `'health'`, WHO('v.created_by'), 'v.reason',
      [WHO('v.member_id'), 'v.facility', 'v.visited_on', 'v.next_visit'], 'FROM medical_visits v'),
    part(`'growth_logged'`, 'g.id', 'g.created_at', `'health'`, WHO('g.created_by'), WHO('g.member_id'),
      ['g.measured_on', 'g.height_cm', 'g.weight_kg', 'g.head_cm'], 'FROM growth_records g'),
    part(`'gift_logged'`, 'g.id', 'g.created_at', `'relations'`, WHO('g.created_by'), 'g.item',
      ['g.direction', 'coalesce((SELECT name FROM contacts WHERE id = g.contact_id), g.person)', 'g.occasion', `'parents'`], 'FROM gifts g'),
    part(`'baby_milestone'`, 'b.id', 'b.created_at', `'health'`, WHO('b.created_by'), `coalesce(b.text, b.note, 'できた')`,
      [WHO('b.member_id'), 'b.at'], `FROM baby_logs b WHERE b.kind = 'milestone'`),
    part(`'baby_diary'`, 'd.member_id * 100000 + cast(replace(d.day, \'-\', \'\') AS INTEGER) % 100000', 'd.updated_at', `'health'`, WHO('d.updated_by'), 'd.body',
      [WHO('d.member_id'), 'd.day', 'd.photo_id'], `FROM baby_diary d WHERE d.body IS NOT NULL OR d.photo_id IS NOT NULL`),
    part(`'minutes_added'`, 'm.id', 'm.created_at', `'management'`, WHO('m.created_by'), 'm.title',
      ['m.held_on', '(SELECT count(*) FROM meeting_items WHERE minutes_id = m.id AND kind = \'decision\')', '(SELECT count(*) FROM tasks WHERE minutes_id = m.id)'], 'FROM minutes m'),
    part(`'goal_added'`, 'g.id', 'g.created_at', `coalesce(g.department_id, 'management')`, WHO('g.created_by'), 'g.title',
      ['g.period', 'g.kind', 'g.target'], 'FROM goals g'),
  ],
  insights: [
    part(`'insight_posted'`, 'i.id', 'i.created_at', 'i.department_id', 'i.author', 'i.title',
      ['i.summary', 'i.kind', '(SELECT title FROM routines WHERE id = i.routine_id)', 'i.audience',
        `(i.saved_at IS NOT NULL) || ',' || coalesce(i.task_id, '') || ',' || coalesce(i.meeting_item_id, '')`], `FROM insights i WHERE i.status = 'active'`),
    // 提案へのコメント。d4 は提案が誰向けか(子には親向けの提案のコメントを出さない)
    part(`'insight_commented'`, 'c.id', 'c.created_at', 'i.department_id', `COALESCE(c.author, ${WHO('c.member_id')})`, 'i.title',
      ['i.id', 'c.body', 'NULL', 'i.audience'], `FROM insight_comments c JOIN insights i ON i.id = c.insight_id WHERE i.status = 'active'`),
  ],
  // 写真: 同じアルバムに同じ人が同じ時間(分)に上げたものを1つの投稿にまとめる
  album: [
    // 写真の表だけでまとめてから(索引だけで読める)、まとめた投稿ごとにアルバムをつなぐ
    part(`'photos_added'`, 'g.last_id', 'g.first_at', 'a.department_id', WHO('g.uploaded_by'), 'a.title',
      ['g.n', 'g.ids', 'a.id'],
      `FROM (SELECT p.album_id, p.uploaded_by, max(p.id) AS last_id, min(p.created_at) AS first_at, count(*) AS n, group_concat(p.id) AS ids
         FROM photos p WHERE p.status = 'ready' ${PHOTO_WINDOW}
         GROUP BY p.album_id, p.uploaded_by, substr(p.created_at, 1, 16)) g
       CROSS JOIN albums a ON a.id = g.album_id`),
    part(`'album_created'`, 'a.id', 'a.created_at', 'a.department_id', WHO('a.created_by'), 'a.title',
      ['a.event_date', 'a.description'], 'FROM albums a'),
    // いいね(1枚に1人1つ)。id は写真と人の組から作る
    part(`'photo_liked'`, 'l.photo_id * 1000 + l.member_id', 'l.created_at', 'a.department_id', WHO('l.member_id'), 'a.title',
      ['l.photo_id', 'a.id', `(SELECT name FROM members WHERE id = p.uploaded_by)`],
      // CROSS JOIN は、いいねの表から読むための指定(ふつうの JOIN だと、写真の表を丸ごと読む順を選ぶことがある)
      `FROM photo_likes l CROSS JOIN photos p ON p.id = l.photo_id CROSS JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready'`),
    part(`'photo_commented'`, 'c.id', 'c.created_at', 'a.department_id', WHO('c.member_id'), 'a.title',
      ['c.photo_id', 'a.id', 'c.body'],
      `FROM photo_comments c CROSS JOIN photos p ON p.id = c.photo_id CROSS JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready'`),
  ],
  mail: [
    part(`'mail_received'`, 'x.id', 'x.received_at', 'x.department_id', 'NULL', 'x.subject',
      [`coalesce(x.service, x.from_name, x.from_address)`, 'x.snippet', `CASE WHEN x.task_id IS NOT NULL THEN 'task' WHEN x.needs_action = 1 AND x.status = 'new' THEN 'action' ELSE x.status END`, 'x.due_hint'], 'FROM mails x'),
  ],
  documents: [
    part(`'document_added'`, 'x.id', 'x.created_at', 'x.department_id', WHO('x.created_by'), 'x.title',
      ['x.expires_on', WHO('x.owner_id'), 'NULL', 'x.source'], 'FROM documents x'),
  ],
};

// 子に見せない投稿(家計の部門・親向けの提案と贈り物・ほかの人の申請)。タイムラインと、コメント・いいね(src/feed.ts)で同じ決まりを使う
function childWhere(me: Member): { where: string[]; binds: unknown[] } {
  return {
    where: [
      `(dept IS NULL OR dept <> 'finance')`,
      `(type NOT IN ('insight_posted', 'insight_commented', 'gift_logged') OR d4 <> 'parents')`,
      // 申請は、子には自分が出したものだけ(d5 = 申請した人の id)
      `(type NOT IN ('request_added', 'request_decided') OR d5 = ?)`,
    ],
    binds: [me.id],
  };
}

// その投稿を、この人がタイムラインで見られるか(親はすべて。子は childWhere の決まりで、メールと書類は見られない)
export async function feedItemVisible(env: Env, me: Member, type: string, id: number): Promise<boolean> {
  if (me.role === 'parent') return true;
  const c = childWhere(me);
  // その種類の投稿を作る部分だけを調べる(ほかの部分まで読むと、写真の表などを丸ごと読むことになる)
  const parts = Object.entries(TIMELINE_PARTS).filter(([g]) => g !== 'documents' && g !== 'mail').flatMap(([, ps]) => ps)
    .filter((p) => {
      const m = /^SELECT '([a-z_]+)'( AS type| \|\|)/.exec(p);
      return !m || (m[2] === ' AS type' ? m[1] === type : type.startsWith(m[1]));
    });
  if (!parts.length) return false;
  const res = await env.DB.batch(parts.map((p) => env.DB.prepare(
    `SELECT 1 FROM (${p}) WHERE type = ? AND id = ? AND ${c.where.join(' AND ')} LIMIT 1`,
  ).bind(type, id, ...c.binds)));
  return res.some((r) => r.results.length > 0);
}

async function timeline(env: Env, me: Member, kind: string, before: string | null) {
  // 「すべて」には、本人が外したタブを出さない(タブを選べば見られる。src/prefs.ts)
  const hidden = kind === 'all' ? await hiddenFeedGroups(env, me.id) : new Set<string>();
  const groups = kind === 'all' ? Object.keys(TIMELINE_PARTS).filter((g) => !hidden.has(g)) : [kind];
  const parts = groups
    .filter((g) => Object.hasOwn(TIMELINE_PARTS, g) && !((g === 'documents' || g === 'mail') && me.role !== 'parent'))
    .flatMap((g) => TIMELINE_PARTS[g]);
  if (!parts.length) return { items: [], next: null };
  const where: string[] = [];
  const binds: unknown[] = [];
  if (me.role !== 'parent') { const c = childWhere(me); where.push(...c.where); binds.push(...c.binds); }
  // 本人が「しまった」投稿は出さない(src/feed.ts)
  where.push(`NOT EXISTS (SELECT 1 FROM feed_hidden h WHERE h.member_id = ? AND h.item_type = type AND h.item_id = id)`); binds.push(me.id);
  const baseWhere = [...where], baseBinds = [...binds];
  where.push('k IS NOT NULL');
  const win = parts.some((p) => p.includes(PHOTO_WINDOW)) ? await photoWindow(env, before) : null;
  // D1 は1つの SELECT で束ねられる数に上限があるので、種類ごとに引いてから並べる。
  // 種類ごとに、入っているままの時刻(k)で絞って並べる。こうすると索引が使え、新しいほうから必要なぶんだけ読む
  const results = await env.DB.batch(parts.map((p) => {
    const w = [...where], b: unknown[] = [];
    let sql = p;
    if (p.includes(PHOTO_WINDOW)) { sql = p.replace(PHOTO_WINDOW, 'AND p.created_at >= ? AND p.created_at < ?'); b.push(win!.floor, win!.ceil); }
    b.push(...binds);
    if (before) { w.push('k < ?'); b.push(p.includes(ISO_KEY_MARK) ? before : sqliteTime(before)); }
    return env.DB.prepare(`SELECT * FROM (${sql}) WHERE ${w.join(' AND ')} ORDER BY k DESC, id DESC LIMIT ${TIMELINE_PAGE}`).bind(...b);
  }));
  let rows = results.flatMap((r) => r.results as any[])
    .filter((r) => r.at)
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.id - a.id));
  // 写真の読む範囲より古い投稿は、このページに出さない(その間の写真の投稿を飛ばさないため)。次のページは範囲の端から
  const floorAt = win?.full && win.floor ? `${win.floor.replace(' ', 'T')}:00Z` : null;
  if (floorAt) rows = rows.filter((r) => r.at >= floorAt);
  rows = rows.slice(0, TIMELINE_PAGE);
  const next = rows.length === TIMELINE_PAGE ? rows[rows.length - 1].at : floorAt;
  for (const r of rows) delete r.k;
  const items = await bumpInsightThreads(env, rows, baseWhere, baseBinds);
  await annotate(env, items, me.id);
  return { items, next };
}

// ISO の時刻('YYYY-MM-DDTHH:MM:SS(.sss)Z')を、SQLite の書き方('YYYY-MM-DD HH:MM:SS')に直す。
// 秒より細かいところは切り捨てる(at < before と k < この値は、同じ行を選ぶ)
function sqliteTime(iso: string): string {
  return iso.replace('T', ' ').replace(/Z$/, '').slice(0, 19);
}

// 写真の投稿をまとめる範囲。続きの位置から古いほうへ、写真のある分を TIMELINE_PAGE + 1 個たどる(索引で1件ずつ引くので、表は丸ごと読まない)。
// floor はいちばん古い分('YYYY-MM-DD HH:MM')、ceil は続きの位置の分の終わり。full は、もっと古い写真が残っていること
async function photoWindow(env: Env, before: string | null): Promise<{ floor: string | null; ceil: string; full: boolean }> {
  const ceil = before ? `${sqliteTime(before).slice(0, 16)}:60` : '9999';
  const hops = TIMELINE_PAGE + 1;
  const r = await env.DB.prepare(
    `WITH RECURSIVE hop(m, n) AS (
       SELECT (SELECT substr(created_at, 1, 16) FROM photos WHERE status = 'ready' AND created_at < ?1 ORDER BY created_at DESC LIMIT 1), 1
       UNION ALL
       SELECT (SELECT substr(created_at, 1, 16) FROM photos WHERE status = 'ready' AND created_at < hop.m ORDER BY created_at DESC LIMIT 1), n + 1
       FROM hop WHERE hop.m IS NOT NULL AND n < ?2
     ) SELECT min(m) AS floor, count(m) AS n FROM hop`,
  ).bind(ceil, hops).first<{ floor: string | null; n: number }>();
  return { floor: r?.floor ?? null, ceil, full: (r?.n ?? 0) >= hops };
}

// 提案へのコメントは、コメントごとの投稿にせず、もとの提案の投稿を新しいコメントの位置に上げる(X のように、同じ投稿は1つだけ)。
// 同じページに同じ提案が何度も出るときは、いちばん新しい位置の1つだけにする。もとの提案が見られない(しまった・子に見せないなど)ときは出さない。
// 次のページとの重なりは、画面のほうで消す(すでに出した投稿は出さない)
async function bumpInsightThreads(env: Env, rows: any[], where: string[], binds: unknown[]): Promise<any[]> {
  const ids = [...new Set(rows.filter((r) => r.type === 'insight_commented').map((r) => Number(r.d1)))];
  const posts = new Map<number, any>();
  if (ids.length) {
    const r = await env.DB.prepare(
      `SELECT * FROM (${TIMELINE_PARTS.insights[0]}) WHERE ${[...where, `id IN (${ids.map(() => '?').join(',')})`].join(' AND ')}`,
    ).bind(...binds, ...ids).all<any>();
    for (const p of r.results) posts.set(Number(p.id), p);
  }
  const seen = new Set<number>();
  const out: any[] = [];
  for (const r of rows) {
    if (r.type !== 'insight_commented' && r.type !== 'insight_posted') { out.push(r); continue; }
    const id = Number(r.type === 'insight_commented' ? r.d1 : r.id);
    if (seen.has(id)) continue;
    const post = r.type === 'insight_posted' ? r : posts.get(id);
    if (!post) continue;
    seen.add(id);
    out.push({ ...post, bumped_at: r.type === 'insight_commented' ? r.at : undefined });
  }
  return out;
}

// つなぎ元(IP)のハッシュ。ログインしていない人の回数を、つなぎ元ごとに数えるのに使う(IP そのものは残さない)
export async function clientHash(req: Request): Promise<string> {
  const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
  return (await hashToken(`client:${ip}`)).slice(0, 32);
}

export function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.get('cookie') ?? '';
  for (const part of raw.split(/;\s*/)) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i) === name) return part.slice(i + 1);
  }
  return null;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function page(title: string, body: string, status = 200): Response {
  return new Response(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${escapeHtml(title)}</title><link rel="stylesheet" href="/app.css"></head>
<body class="fos-plain"><main class="fos-plain__card"><h1 class="fos-title">${escapeHtml(title)}</h1>${body}</main></body></html>`, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
  });
}
