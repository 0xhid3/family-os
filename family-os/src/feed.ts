// タイムラインのコメントと「しまう」
//   どの投稿にもコメントできる。タスク・提案・写真の投稿は、それぞれのコメント欄(task_comments・insight_comments・photo_comments)に入れ、
//   それ以外の投稿は feed_comments に入れる。投稿ごとのコメント欄を th(例 'task:12'・'feed:event_added:5')で表す。
//   GET  /api/feed/comments?th=feed:<type>:<id>  → feed_comments の一覧(タスク・提案・写真はそれぞれの API で読む)
//   POST /api/feed/comments { th, body }         → feed_comments に書く
//   POST /api/feed/hide { items: [{type, id}], undo } → 自分のタイムラインから外す(undo で戻す)
//   POST /api/feed/like { th, n }                → いいねを n 回足す(押すたびに増える。写真は photo_likes、それ以外は feed_likes)
//   コメント・いいねは、投稿した人などに知らせる(notifyThreadComment・notifyThreadLike。タスクのコメントは add_task_comment が知らせる)
import type { Env, Member } from './types';
import { notifySafe } from './notify';
import { feedItemVisible } from './web';

type Row = { type: string; id: number; d1?: unknown; d2?: unknown; th?: string; cc?: number; lc?: { by: string | null; body: string; at?: string } | null; lr?: { by: string | null; body: string; at?: string }[]; lk?: number; liked?: number };

// 親にだけ見せる投稿(子はコメントも読めない)
export const PARENT_ONLY = new Set(['mail_received', 'document_added', 'gift_logged']);

export function threadOf(r: Row): string {
  switch (r.type) {
    case 'task_added': case 'task_done': return `task:${r.id}`;
    case 'insight_posted': return `insight:${r.id}`;
    case 'photo_commented': case 'photo_liked': return `photo:${r.d1}`;
    case 'photos_added': return Number(r.d1) === 1 ? `photo:${Number(r.d2)}` : `feed:${r.type}:${r.id}`;
    default: return `feed:${r.type}:${r.id}`;
  }
}

// いいね(feed_likes)の種類と id。'feed:<種類>:<id>' はその種類、'task:<id>'・'insight:<id>' は task・insight
export function likeKey(th: string): [string, number] {
  const id = Number(th.slice(th.lastIndexOf(':') + 1));
  return [th.startsWith('feed:') ? th.slice(5, th.lastIndexOf(':')) : th.slice(0, th.indexOf(':')), id];
}

// タイムラインの各投稿に、コメント欄(th)・コメントの数(cc)・いちばん新しいコメント(lc)・新しい順に2つまでのコメント(lr、古い順)を付ける
export async function annotate(env: Env, rows: Row[], meId: number): Promise<void> {
  const by: Record<string, Set<string>> = { task: new Set(), insight: new Set(), photo: new Set(), feed: new Set() };
  for (const r of rows) {
    r.th = threadOf(r);
    const [k, ...rest] = r.th.split(':');
    by[k].add(rest.join(':'));
  }
  const ids = (s: Set<string>) => [...s].map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const q: { k: string; sql: string; binds: unknown[] }[] = [];
  const list = (n: number) => Array(n).fill('?').join(',');
  const t = ids(by.task), i = ids(by.insight), p = ids(by.photo);
  if (t.length) q.push({ k: 'task', sql: `SELECT c.task_id AS x, c.body, c.created_at AS at, COALESCE(c.author, m.name) AS by FROM task_comments c LEFT JOIN members m ON m.id = c.member_id WHERE c.task_id IN (${list(t.length)}) ORDER BY c.id`, binds: t });
  if (i.length) q.push({ k: 'insight', sql: `SELECT c.insight_id AS x, c.body, c.created_at AS at, COALESCE(c.author, m.name) AS by FROM insight_comments c LEFT JOIN members m ON m.id = c.member_id WHERE c.insight_id IN (${list(i.length)}) ORDER BY c.id`, binds: i });
  if (p.length) q.push({ k: 'photo', sql: `SELECT c.photo_id AS x, c.body, c.created_at AS at, COALESCE(c.author, m.name) AS by FROM photo_comments c LEFT JOIN members m ON m.id = c.member_id WHERE c.photo_id IN (${list(p.length)}) ORDER BY c.id`, binds: p });
  const f = [...by.feed].map((s) => { const j = s.lastIndexOf(':'); return [s.slice(0, j), Number(s.slice(j + 1))] as const; });
  if (f.length) q.push({
    k: 'feed',
    sql: `SELECT c.item_type || ':' || c.item_id AS x, c.body, c.created_at AS at, COALESCE(c.author, m.name) AS by FROM feed_comments c LEFT JOIN members m ON m.id = c.member_id
          WHERE ${f.map(() => '(c.item_type = ? AND c.item_id = ?)').join(' OR ')} ORDER BY c.id`,
    binds: f.flat(),
  });
  // いいね: 写真は photo_likes、それ以外は feed_likes(コメント欄の th を種類と id に分けて引き、th に戻して数える)
  const nonPhoto = [...new Set(rows.map((r) => r.th!).filter((th) => !th.startsWith('photo:')))];
  if (nonPhoto.length) q.push({
    k: 'like',
    sql: `SELECT CASE WHEN item_type IN ('task', 'insight') THEN '' ELSE 'feed:' END || item_type || ':' || item_id AS x, member_id, taps FROM feed_likes
          WHERE ${nonPhoto.map(() => '(item_type = ? AND item_id = ?)').join(' OR ')}`,
    binds: nonPhoto.flatMap(likeKey),
  });
  if (p.length) q.push({ k: 'plike', sql: `SELECT 'photo:' || photo_id AS x, member_id, taps FROM photo_likes WHERE photo_id IN (${list(p.length)})`, binds: p });
  const res = await env.DB.batch(q.map((x) => env.DB.prepare(x.sql).bind(...x.binds)));
  const likes = new Map<string, { n: number; mine: boolean }>();
  res.forEach((r, n) => {
    if (q[n].k !== 'like' && q[n].k !== 'plike') return;
    for (const l of r.results as { x: string; member_id: number; taps: number }[]) {
      const a = likes.get(l.x) ?? { n: 0, mine: false };
      a.n += l.taps; if (l.member_id === meId) a.mine = true;
      likes.set(l.x, a);
    }
  });
  for (const r of rows) { const a = likes.get(r.th!); r.lk = a?.n ?? 0; r.liked = a?.mine ? 1 : 0; }
  type C = { by: string | null; body: string; at?: string };
  const agg = new Map<string, { n: number; last: C; recent: C[] }>();
  res.forEach((r, n) => {
    if (q[n].k === 'like' || q[n].k === 'plike') return;
    for (const c of r.results as { x: unknown; body: string; by: string | null; at?: string }[]) {
      const key = `${q[n].k}:${c.x}`;
      const a = agg.get(key) ?? { n: 0, last: c, recent: [] };
      a.n++; a.last = { by: c.by, body: c.body, at: c.at };
      a.recent = [...a.recent, a.last].slice(-2);
      agg.set(key, a);
    }
  });
  for (const r of rows) { const a = agg.get(r.th!); r.cc = a?.n ?? 0; r.lc = a?.last ?? null; r.lr = a?.recent ?? []; }
}

// ───── だれに知らせるか: 投稿のもとになったものを作った人など ─────
type Item = { owners: number[]; title: string; url: string };
const ITEM_SQL: Record<string, string> = {
  event_added: `SELECT created_by AS o1, driver_id AS o2, title FROM events WHERE id = ?`,
  rule_added: `SELECT created_by AS o1, NULL AS o2, title FROM rules WHERE id = ?`,
  request_added: `SELECT requester_id AS o1, decided_by AS o2, title FROM requests WHERE id = ?`,
  request_decided: `SELECT requester_id AS o1, decided_by AS o2, title FROM requests WHERE id = ?`,
  document_added: `SELECT created_by AS o1, owner_id AS o2, title FROM documents WHERE id = ?`,
  visit_logged: `SELECT created_by AS o1, member_id AS o2, reason AS title FROM medical_visits WHERE id = ?`,
  growth_logged: `SELECT created_by AS o1, NULL AS o2, '成長の記録' AS title FROM growth_records WHERE id = ?`,
  gift_logged: `SELECT created_by AS o1, NULL AS o2, item AS title FROM gifts WHERE id = ?`,
  baby_milestone: `SELECT created_by AS o1, NULL AS o2, coalesce(text, note, 'できた') AS title FROM baby_logs WHERE id = ?`,
  minutes_added: `SELECT created_by AS o1, NULL AS o2, title FROM minutes WHERE id = ?`,
  goal_added: `SELECT created_by AS o1, NULL AS o2, title FROM goals WHERE id = ?`,
  album_created: `SELECT created_by AS o1, NULL AS o2, title FROM albums WHERE id = ?`,
  photos_added: `SELECT p.uploaded_by AS o1, NULL AS o2, a.title, a.id AS album FROM photos p JOIN albums a ON a.id = p.album_id WHERE p.id = ?`,
  mail_received: `SELECT NULL AS o1, NULL AS o2, subject AS title FROM mails WHERE id = ?`,
};
export async function itemOf(env: Env, th: string): Promise<Item | null> {
  const [k] = th.split(':');
  const id = Number(th.split(':').pop());
  type R = { o1: number | null; o2: number | null; title: string | null; album?: number; day?: string; who?: string };
  const own = (r: R | null) => [r?.o1, r?.o2].filter((x): x is number => typeof x === 'number');
  if (k === 'task') {
    const r = await env.DB.prepare(`SELECT created_by AS o1, assignee_id AS o2, title FROM tasks WHERE id = ?`).bind(id).first<R>();
    return r && { owners: own(r), title: r.title ?? 'タスク', url: `#/tasks/${id}` };
  }
  if (k === 'insight') {
    const r = await env.DB.prepare(`SELECT NULL AS o1, NULL AS o2, title FROM insights WHERE id = ?`).bind(id).first<R>();
    return r && { owners: [], title: r.title ?? '提案', url: `#/insights/${id}` };
  }
  if (k === 'photo') {
    const r = await env.DB.prepare(`SELECT p.uploaded_by AS o1, NULL AS o2, a.title, a.id AS album FROM photos p JOIN albums a ON a.id = p.album_id WHERE p.id = ?`).bind(id).first<R>();
    return r && { owners: own(r), title: `${r.title ?? 'アルバム'}の写真`, url: `#/albums/${r.album}/${id}` };
  }
  const type = th.slice(5, th.lastIndexOf(':'));
  let r: R | null = null;
  if (type === 'baby_diary') {
    r = await env.DB.prepare(`SELECT d.updated_by AS o1, NULL AS o2, '育児日記' AS title, d.day, m.name AS who FROM baby_diary d JOIN members m ON m.id = d.member_id WHERE d.member_id = ? AND cast(replace(d.day, '-', '') AS INTEGER) % 100000 = ?`)
      .bind(Math.floor(id / 100000), id % 100000).first<R>();
  } else if (type.startsWith('meeting_')) {
    r = await env.DB.prepare(`SELECT created_by AS o1, NULL AS o2, content AS title FROM meeting_items WHERE id = ?`).bind(id).first<R>();
  } else if (ITEM_SQL[type]) {
    r = await env.DB.prepare(ITEM_SQL[type]).bind(id).first<R>();
  }
  if (!r) return { owners: [], title: '投稿', url: '#/' };
  return { owners: own(r), title: r.title ?? '投稿', url: itemUrl(type, id, r) };
}

// 知らせを押したときに開く画面(投稿の種類ごと)。合う画面がなければホーム
function itemUrl(type: string, id: number, r: { album?: number; day?: string; who?: string }): string {
  if (r.album) return `#/albums/${r.album}`;
  if (type === 'baby_diary' && r.day && r.who) return `#/baby/day/${r.day}/${encodeURIComponent(r.who)}`;
  if (type.startsWith('meeting_')) return '#/meetings';
  const fixed: Record<string, string> = {
    mail_received: `#/mail/${id}`, album_created: `#/albums/${id}`,
    event_added: '#/calendar', rule_added: '#/rules', request_added: '#/requests', request_decided: '#/requests',
    document_added: '#/documents', minutes_added: '#/meetings', goal_added: '#/dept/management',
    visit_logged: '#/dept/health', gift_logged: '#/dept/relations', growth_logged: '#/baby/growth', baby_milestone: '#/baby/day',
  };
  return fixed[type] ?? '#/';
}
// 知らせる相手は、いる家族のうち: 親・もとを作った人・これまでコメントした人(本人は除く)
async function recipients(env: Env, me: Member, th: string, extra: number[]): Promise<number[]> {
  const [k] = th.split(':');
  const id = Number(th.split(':').pop());
  const prior = k === 'insight' ? `SELECT member_id FROM insight_comments WHERE insight_id = ${id}`
    : k === 'photo' ? `SELECT member_id FROM photo_comments WHERE photo_id = ${id}`
    : k === 'feed' ? `SELECT member_id FROM feed_comments WHERE item_type = ? AND item_id = ${id}` : null;
  const binds: unknown[] = k === 'feed' ? [th.slice(5, th.lastIndexOf(':'))] : [];
  const parentOnly = k === 'feed' && PARENT_ONLY.has(String(binds[0]));
  const ids = [...extra];
  const rows = (await env.DB.prepare(
    `SELECT id FROM members WHERE status = 'active' AND id <> ? AND (role = 'parent'${prior ? ` OR id IN (${prior})` : ''}${ids.length ? ` OR id IN (${ids.map(() => '?').join(',')})` : ''})${parentOnly ? ` AND role = 'parent'` : ''}`,
  ).bind(me.id, ...binds, ...ids).all<{ id: number }>()).results;
  return rows.map((r) => r.id);
}
// exclude: メンションで先に知らせた家族(2通にしない)
export async function notifyThreadComment(env: Env, me: Member, th: string, body: string, commentId: number, exclude: number[] = []): Promise<void> {
  try {
    const it = await itemOf(env, th);
    if (!it) return;
    const to = (await recipients(env, me, th, it.owners)).filter((id) => !exclude.includes(id));
    // メールへのコメントは「メモ」と呼び、家庭秘書が書いたものは「返信」(src/mail-notes.ts)
    const verb = !th.startsWith('feed:mail_received:') ? 'コメント' : me.id ? 'メモ' : '返信';
    await notifySafe(env, to, { kind: 'comment', title: `${me.id ? `${me.name}さん` : me.name}が${verb}: ${it.title}`.slice(0, 120), body, url: it.url, key: `comment:${th}:${commentId}` });
  } catch (e) { console.error('notifyThreadComment', e); }
}
// いいねは、もとを作った人にだけ知らせる(同じ人の同じ投稿へのいいねは1回だけ)
export async function notifyThreadLike(env: Env, me: Member, th: string): Promise<void> {
  try {
    const it = await itemOf(env, th);
    if (!it?.owners.length) return;
    const to = (await env.DB.prepare(`SELECT id FROM members WHERE status = 'active' AND id <> ? AND id IN (${it.owners.map(() => '?').join(',')})`)
      .bind(me.id, ...it.owners).all<{ id: number }>()).results.map((r) => r.id);
    await notifySafe(env, to, { kind: 'like', title: `${me.name}さんがいいね: ${it.title}`.slice(0, 120), url: it.url, key: `like:${th}:${me.id}` });
  } catch (e) { console.error('notifyThreadLike', e); }
}

// いいねを n 回足す(押すたびに増える。取り消しはない。画面は続けて押した分をまとめて送る)。1人1行で、回数を taps に足していく。
// 知らせるのは、その人がその投稿に初めて押したときだけ(何度押しても通知は増えない)。返すのは投稿のいいねの合計の回数
export async function addLike(env: Env, me: Member, th: string, n: unknown = 1): Promise<{ likes: number } | null> {
  const k = Math.min(Math.max(Math.trunc(Number(n)) || 1, 1), 100);
  let r: { taps: number } | null, likes: number;
  if (th.startsWith('photo:')) {
    const id = Number(th.slice(6));
    if (!await env.DB.prepare(`SELECT 1 FROM photos WHERE id = ? AND status = 'ready'`).bind(id).first()) return null;
    r = await env.DB.prepare(`INSERT INTO photo_likes (photo_id, member_id, taps) VALUES (?, ?, ?) ON CONFLICT (photo_id, member_id) DO UPDATE SET taps = taps + excluded.taps RETURNING taps`)
      .bind(id, me.id, k).first<{ taps: number }>();
    likes = (await env.DB.prepare(`SELECT sum(taps) AS n FROM photo_likes WHERE photo_id = ?`).bind(id).first<{ n: number }>())?.n ?? 0;
  } else {
    const [type, id] = likeKey(th);
    r = await env.DB.prepare(`INSERT INTO feed_likes (item_type, item_id, member_id, taps) VALUES (?, ?, ?, ?) ON CONFLICT (item_type, item_id, member_id) DO UPDATE SET taps = taps + excluded.taps RETURNING taps`)
      .bind(type, id, me.id, k).first<{ taps: number }>();
    likes = (await env.DB.prepare(`SELECT sum(taps) AS n FROM feed_likes WHERE item_type = ? AND item_id = ?`).bind(type, id).first<{ n: number }>())?.n ?? 0;
  }
  if (r?.taps === k) await notifyThreadLike(env, me, th);   // 足したあとの回数が今回の分だけ = 初めて押した
  return { likes };
}

async function parseThread(env: Env, me: Member, th: unknown): Promise<string | null> {
  const s = String(th ?? '');
  if (/^(task|insight|photo):\d{1,12}$/.test(s)) return s;
  return (await parseFeedThread(env, me, s)) ? s : null;
}

// コメント欄(th)を読む。子には、タイムラインで見せない投稿(家計・親向け・ほかの人の申請など)のコメント欄は開かない
export async function parseFeedThread(env: Env, me: Member, th: unknown): Promise<{ type: string; id: number } | null> {
  const m = String(th ?? '').match(/^feed:([a-z_]{1,40}):(\d{1,12})$/);
  if (!m) return null;
  if (me.role !== 'parent' && PARENT_ONLY.has(m[1])) return null;
  if (!(await feedItemVisible(env, me, m[1], Number(m[2])))) return null;
  return { type: m[1], id: Number(m[2]) };
}

export async function handleFeedApi(req: Request, env: Env, me: Member, path: string, defer?: (p: Promise<unknown>) => void): Promise<Response | null> {
  const bad = (msg: string, status = 400) => Response.json({ error: msg }, { status });
  if (path === '/api/feed/comments' && req.method === 'GET') {
    const t = await parseFeedThread(env, me, new URL(req.url).searchParams.get('th'));
    if (!t) return bad('コメント欄が見つかりません', 404);
    const rows = (await env.DB.prepare(
      `SELECT c.id, c.body, c.created_at, COALESCE(c.author, m.name) AS by FROM feed_comments c LEFT JOIN members m ON m.id = c.member_id WHERE c.item_type = ? AND c.item_id = ? ORDER BY c.id`,
    ).bind(t.type, t.id).all()).results;
    return Response.json({ comments: rows });
  }
  if (path === '/api/feed/comments' && req.method === 'POST') {
    const b = (await req.json().catch(() => ({}))) as { th?: string; body?: string };
    const t = await parseFeedThread(env, me, b.th);
    if (!t) return bad('コメント欄が見つかりません', 404);
    const body = String(b.body ?? '').trim().slice(0, 4000);
    if (!body) return bad('コメントを入れてください');
    // メールへのメモは、家庭秘書に返信を頼む(src/mail-notes.ts)
    if (t.type === 'mail_received') {
      // 読み込みの輪(feed → mail-notes → agent-target → mcp → tools → mail-notes)を作らないよう、ここで読む
      const { addMailNote } = await import('./mail-notes');
      try { return Response.json(await addMailNote(env, me, t.id, body, { via: 'web', defer })); }
      catch (e) { return bad(e instanceof Error ? e.message : String(e)); }
    }
    const r = await env.DB.prepare(`INSERT INTO feed_comments (item_type, item_id, member_id, body) VALUES (?, ?, ?, ?) RETURNING id`)
      .bind(t.type, t.id, me.id, body).first<{ id: number }>();
    // @名前 の家族に知らせ、@家庭秘書 なら返信を頼む(src/mentions.ts)
    const { mentionsIn, afterMention } = await import('./mentions');
    const m = await afterMention(env, me, String(b.th), body, r!.id, await mentionsIn(env, body), { via: 'web', defer });
    await notifyThreadComment(env, me, String(b.th), body, r!.id, m.notified);
    return Response.json({ ok: true, id: r!.id, ...(m.secretary ? { secretary: true } : {}) });
  }
  if (path === '/api/feed/like' && req.method === 'POST') {
    const b = (await req.json().catch(() => ({}))) as { th?: string; n?: number };
    const th = await parseThread(env, me, b.th);
    if (!th) return bad('投稿が見つかりません', 404);
    const r = await addLike(env, me, th, b.n);
    if (!r) return bad('写真が見つかりません', 404);
    return Response.json({ ok: true, liked: true, likes: r.likes });
  }
  if (path === '/api/feed/hide' && req.method === 'POST') {
    const b = (await req.json().catch(() => ({}))) as { items?: { type?: string; id?: number }[]; undo?: boolean };
    const items = (Array.isArray(b.items) ? b.items : [])
      .filter((x) => /^[a-z_]{1,40}$/.test(String(x?.type ?? '')) && Number.isInteger(Number(x?.id)))
      .slice(0, 100);
    if (!items.length) return bad('しまう投稿がありません');
    await env.DB.batch(items.map((x) => b.undo
      ? env.DB.prepare(`DELETE FROM feed_hidden WHERE member_id = ? AND item_type = ? AND item_id = ?`).bind(me.id, x.type, Number(x.id))
      : env.DB.prepare(`INSERT OR IGNORE INTO feed_hidden (member_id, item_type, item_id) VALUES (?, ?, ?)`).bind(me.id, x.type, Number(x.id))));
    return Response.json({ ok: true, count: items.length });
  }
  return null;
}
