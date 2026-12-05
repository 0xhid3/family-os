import { handleDocFilesApi } from './doc-files';
import { handleCommentFilesApi } from './comment-files';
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
import { FEED_GROUPS, hiddenFeedGroups } from './prefs';
import { handleLineApi } from './line-archive';
import { demoAs, demoAsCookie, demoAvailable, demoCookie, demoEnv, demoFamily, demoMember, demoRequested, resetDemo } from './demo';
import { atOf, nowAt, toAt } from './time';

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
  const expires = atOf(Date.now() + LINK_MINUTES * 60_000);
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
  if (!row || row.link_used || row.link_expires < nowAt() || row.status !== 'active') return null;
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
    .bind(nowAt(), found.hash).run();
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
    .bind(await hashToken(sid), memberId, atOf(expires.getTime())).run();
  return `${COOKIE}=${sid}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}

export async function sessionMember(env: Env, req: Request): Promise<Member | null> {
  const sid = readCookie(req, COOKIE);
  if (!sid) return null;
  const m = await env.DB.prepare(
    `SELECT m.* FROM sessions s JOIN members m ON m.id = s.member_id WHERE s.id_hash = ? AND s.expires_at > ?`,
  ).bind(await hashToken(sid), nowAt()).first<Member>();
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
  if (path === '/api/comment-files' || path.startsWith('/api/comment-files/')) {
    const res = await handleCommentFilesApi(req, env, me, path);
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
    const now = nowAt();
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
// 時刻はデータベースのまま(日本時間の RFC 3339。docs/db.md)返す。
// どの投稿を・どの順に出すかは feed_items(元の表のトリガーが保つ。scripts/schema/feed.mjs)を新しい順に読んで決め、
// 投稿の中身(題・人の名前・補足)は、その投稿の id で元の表から引く(TIMELINE_PARTS)。

const TIMELINE_PAGE = 30;
const WHO = (col: string) => `(SELECT name FROM members WHERE id = ${col})`;

// 列: type, id, at, dept, actor, title, d1〜d5(種類ごとの補足)
// 投稿の決まり(どの行が投稿になるか・時刻・部門)は scripts/schema/feed.mjs と同じにする
const part = (type: string, id: string, at: string, dept: string, actor: string, title: string, d: string[], from: string) =>
  `SELECT ${type} AS type, ${id} AS id, ${at} AS at, ${dept} AS dept, ${actor} AS actor, ${title} AS title,
     ${d[0] ?? 'NULL'} AS d1, ${d[1] ?? 'NULL'} AS d2, ${d[2] ?? 'NULL'} AS d3, ${d[3] ?? 'NULL'} AS d4, ${d[4] ?? 'NULL'} AS d5 ${from}`;

// 写真の投稿の中身を引く写真の id(投稿の id = まとめた中でいちばん新しい写真)を入れる場所
const PHOTO_KEYS = '/*photo-keys*/';

const TIMELINE_PARTS: Record<string, string[]> = {
  tasks: [
    part(`'task_added'`, 't.id', 't.created_at', 't.department_id', WHO('t.created_by'), 't.title',
      ['t.due_date', WHO('t.assignee_id'), 't.status', 't.source', 't.recurrence'], `FROM tasks t WHERE t.recurrence_of IS NULL`),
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
    // 提案へのコメントは、コメントごとの投稿にせず、もとの提案をいちばん新しいコメントの時刻に上げる(feed_items の at)
  ],
  // 写真: 同じアルバムに同じ人が同じ時間(分)に上げたものを1つの投稿にまとめる
  album: [
    // 投稿の id の写真(k)と同じまとめの写真(p)を、写真の時刻の索引(photos_created_group)で引いてまとめてから、アルバムをつなぐ。
    // +p.album_id はアルバムの索引を使わせないため(時刻の順に読むと、ids が上げた順に並ぶ)
    part(`'photos_added'`, 'g.last_id', 'g.first_at', 'a.department_id', WHO('g.uploaded_by'), 'a.title',
      ['g.n', 'g.ids', 'a.id'],
      `FROM (SELECT p.album_id, p.uploaded_by, max(p.id) AS last_id, min(p.created_at) AS first_at, count(*) AS n, group_concat(p.id) AS ids
         FROM photos k CROSS JOIN photos p ON p.created_at >= substr(k.created_at, 1, 16) AND p.created_at < substr(k.created_at, 1, 16) || ':60'
           AND +p.album_id = k.album_id AND p.uploaded_by IS k.uploaded_by
         WHERE p.status = 'ready' AND k.id IN (${PHOTO_KEYS})
         GROUP BY p.album_id, p.uploaded_by, substr(p.created_at, 1, 16)) g
       CROSS JOIN albums a ON a.id = g.album_id`),
    part(`'album_created'`, 'a.id', 'a.created_at', 'a.department_id', WHO('a.created_by'), 'a.title',
      ['a.event_date', 'a.description'], 'FROM albums a'),
    // いいね(1枚に1人1行。何度押しても行は1つ)。id は写真と人の組から作る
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

// 子に見せない投稿(親だけのタブ・家計の部門・親向けの提案と贈り物・ほかの人の申請)。feed_items(f)の列で決める。
// タイムラインと、コメント・いいね(src/feed.ts の feedItemVisible)で同じ決まりを使う。? は子の id
const PARENT_GROUPS = FEED_GROUPS.filter((g) => g.parentOnly).map((g) => g.group);
const CHILD_FEED = [
  `f.grp NOT IN (${PARENT_GROUPS.map((g) => `'${g}'`).join(', ')})`,
  `(f.dept IS NULL OR f.dept <> 'finance')`,
  `f.audience IS NOT 'parents'`,
  // 申請は、子には自分が出したものだけ(owner_id = 申請した人)
  `(f.owner_id IS NULL OR f.owner_id = ?)`,
];

// その投稿を、この人がタイムラインで見られるか(親はすべて)
export async function feedItemVisible(env: Env, me: Member, type: string, id: number): Promise<boolean> {
  if (me.role === 'parent') return true;
  return !!(await env.DB.prepare(`SELECT 1 FROM feed_items f WHERE f.type = ? AND f.item_id = ? AND ${CHILD_FEED.join(' AND ')}`)
    .bind(type, id, me.id).first());
}

// 続きの位置(next・before)は、前のページの最後の投稿の「時刻|種類|id」。同じ時刻の投稿がページの境目にあっても落とさない
// (時刻だけのもの(前の画面)も受ける)
async function timeline(env: Env, me: Member, kind: string, before: string | null) {
  const child = me.role !== 'parent';
  const where: string[] = [], binds: unknown[] = [];
  if (kind === 'all') {
    // 「すべて」には、本人が外したタブを出さない(タブを選べば見られる。src/prefs.ts)
    const off = [...(await hiddenFeedGroups(env, me.id))];
    if (off.length) { where.push(`f.grp NOT IN (${off.map(() => '?').join(', ')})`); binds.push(...off); }
  } else {
    if (!Object.hasOwn(TIMELINE_PARTS, kind) || (child && PARENT_GROUPS.includes(kind))) return { items: [], next: null };
    where.push('f.grp = ?'); binds.push(kind);
  }
  if (child) { where.push(...CHILD_FEED); binds.push(me.id); }
  // 本人が「しまった」投稿は出さない(src/feed.ts)
  where.push(`NOT EXISTS (SELECT 1 FROM feed_hidden h WHERE h.member_id = ? AND h.item_type = f.type AND h.item_id = f.item_id)`); binds.push(me.id);
  const [bAt, bType, bId] = (before ?? '').split('|'), at = toAt(bAt);
  if (at && /^[a-z_]{1,40}$/.test(bType ?? '') && /^\d{1,12}$/.test(bId ?? '')) { where.push('(f.at, f.type, f.item_id) < (?, ?, ?)'); binds.push(at, bType, Number(bId)); }
  else if (at) { where.push('f.at < ?'); binds.push(at); }
  // 索引(feed_items_at・feed_items_grp)の並びのまま読むので、新しいほうから30件読めば止まる
  const rows = (await env.DB.prepare(
    `SELECT f.type, f.item_id, f.at FROM feed_items f WHERE ${where.join(' AND ')} ORDER BY f.at DESC, f.type DESC, f.item_id DESC LIMIT ${TIMELINE_PAGE}`,
  ).bind(...binds).all<FeedRow>()).results;
  const items = await feedContents(env, rows);
  await annotate(env, items, me.id);
  const last = rows[rows.length - 1];
  return { items, next: rows.length === TIMELINE_PAGE ? `${last.at}|${last.type}|${last.item_id}` : null };
}

type FeedRow = { type: string; item_id: number; at: string };

// 投稿の種類から、その中身を作る TIMELINE_PARTS の部分を引く(家族会議の項目は 'meeting_' || 種類)
const PART_OF = Object.values(TIMELINE_PARTS).flat().map((p) => {
  const m = /^SELECT '([a-z_]+)'( AS type| \|\|)/.exec(p)!;
  return { p, match: (t: string) => (m[2] === ' AS type' ? t === m[1] : t.startsWith(m[1])) };
});

// feed_items の行の順のまま、投稿の中身を元の表から引く(種類ごとに id でまとめて引く)。元の行が見つからないものは出さない
async function feedContents(env: Env, rows: FeedRow[]): Promise<any[]> {
  const ids = new Map<string, number[]>();
  for (const r of rows) ids.set(r.type, [...(ids.get(r.type) ?? []), r.item_id]);
  const reads = [...ids].flatMap(([type, list]) => {
    const part = PART_OF.find((x) => x.match(type));
    if (!part) return [];
    const marks = list.map(() => '?').join(', ');
    const keys = part.p.includes(PHOTO_KEYS) ? list : [];
    return [env.DB.prepare(`SELECT * FROM (${part.p.replace(PHOTO_KEYS, marks)}) WHERE type = ? AND id IN (${marks})`).bind(...keys, type, ...list)];
  });
  const got = new Map<string, any>();
  for (const res of reads.length ? await env.DB.batch(reads) : []) for (const r of res.results as any[]) got.set(`${r.type}:${r.id}`, r);
  return rows.flatMap((f) => got.get(`${f.type}:${f.item_id}`) ?? []);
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
