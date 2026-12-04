import { notifyThreadComment, notifyThreadLike } from './feed';
import type { Env, Member } from './types';
import { atOf, sqlNow, toAt, todayJST } from './time';
import { likeContains } from './like';

// アルバムの API(画面から使う。ログインした家族だけ)。
//   写真・動画の本体は R2 に置き、ここで権限を確かめてから配る。
//   上げ方: POST /api/albums/<id>/photos で枠を作る → PUT /api/photos/<id>/original に本体、
//           PUT /api/photos/<id>/thumb に画面で作った小さな JPEG を送る。
//   消せるのは、上げた本人か親。

const MAX_ORIGINAL = 95 * 1024 * 1024; // 1回で送れる大きさ(Worker が受け取れる大きさに収める)
// それより大きいもの(長い動画など)は、R2 のマルチパートで PART_SIZE ずつ分けて送る(R2 は最後以外の部分を同じ大きさにする決まり)
const PART_SIZE = 50 * 1024 * 1024;
const MAX_FILE = 4 * 1024 * 1024 * 1024;
const MAX_THUMB = 2 * 1024 * 1024;

type Json = Record<string, any>;
const json = (data: unknown, status = 200) => Response.json(data, { status });
const err = (message: string, status = 400) => json({ error: message }, status);
const isParent = (m: Member) => m.role === 'parent';

export async function handleAlbumApi(req: Request, env: Env, me: Member, path: string, defer?: (p: Promise<unknown>) => void): Promise<Response | null> {
  const method = req.method;
  let m: RegExpMatchArray | null;

  if (path === '/api/albums' && method === 'GET') return json(await listAlbums(env, me));
  if (path === '/api/albums/memories' && method === 'GET') return json(await memories(env));
  if (path === '/api/albums/search' && method === 'GET') return json(await searchComments(env, new URL(req.url).searchParams.get('q') ?? ''));
  if (path === '/api/albums' && method === 'POST') return createAlbum(env, me, await body(req));

  if ((m = path.match(/^\/api\/albums\/(\d+)$/))) {
    const id = Number(m[1]);
    if (method === 'GET') return getAlbum(env, me, id);
    if (method === 'PATCH') return updateAlbum(env, me, id, await body(req));
    if (method === 'DELETE') return deleteAlbum(env, me, id);
  }
  if ((m = path.match(/^\/api\/albums\/(\d+)\/photos$/)) && method === 'POST') return createPhoto(env, me, Number(m[1]), await body(req));

  if ((m = path.match(/^\/api\/photos\/(\d+)\/(original|thumb)$/)) && method === 'PUT') return putFile(req, env, me, Number(m[1]), m[2] as 'original' | 'thumb');
  if ((m = path.match(/^\/api\/photos\/(\d+)\/multipart$/)) && method === 'POST') return startMultipart(env, me, Number(m[1]));
  if ((m = path.match(/^\/api\/photos\/(\d+)\/parts\/(\d+)$/)) && method === 'PUT') return putPart(req, env, me, Number(m[1]), Number(m[2]));
  if ((m = path.match(/^\/api\/photos\/(\d+)\/complete$/)) && method === 'POST') return completeMultipart(env, me, Number(m[1]), await body(req));
  if ((m = path.match(/^\/api\/photos\/(\d+)\/file$/)) && (method === 'GET' || method === 'HEAD')) return getFile(req, env, Number(m[1]));
  if ((m = path.match(/^\/api\/photos\/(\d+)$/))) {
    const id = Number(m[1]);
    if (method === 'PATCH') return updatePhoto(env, me, id, await body(req));
    if (method === 'DELETE') return deletePhoto(env, me, id);
  }
  if ((m = path.match(/^\/api\/photos\/(\d+)\/like$/)) && method === 'POST') return toggleLike(env, me, Number(m[1]));
  if ((m = path.match(/^\/api\/photos\/(\d+)\/comments$/))) {
    const id = Number(m[1]);
    if (method === 'GET') return json(await comments(env, id));
    if (method === 'POST') return addComment(env, me, id, await body(req), defer);
  }
  return null;
}

async function body(req: Request): Promise<Json> {
  try { return (await req.json()) as Json; } catch { return {}; }
}

// ───────── アルバム ─────────

// 「1年前の今日」: 去年より前の、今日と同じ月日に撮った写真(新しい年から12枚まで)
async function memories(env: Env) {
  const today = todayJST();
  const photos = (await env.DB.prepare(
    `SELECT p.id, p.album_id, a.title AS album_title, p.kind, p.taken_at, p.thumb_key IS NOT NULL AS has_thumb
     FROM photos p JOIN albums a ON a.id = p.album_id
     WHERE p.status = 'ready' AND p.taken_at IS NOT NULL AND substr(p.taken_at, 6, 5) = ? AND p.taken_at < ?
     ORDER BY p.taken_at DESC, p.id LIMIT 12`,
  ).bind(today.slice(5, 10), today.slice(0, 4)).all<{ id: number; album_id: number; album_title: string; kind: string; taken_at: string; has_thumb: number }>()).results;
  return { today, photos: photos.map((p) => ({ ...p, years_ago: Number(today.slice(0, 4)) - Number(p.taken_at.slice(0, 4)) })) };
}

async function listAlbums(env: Env, me: Member) {
  // 一覧のカードの 2×2 のプレビュー用に、アルバムごとに最初の4枚(表紙を決めていればそれが先)
  const firsts = (await env.DB.prepare(
    `SELECT album_id, id FROM (
       SELECT p.album_id, p.id, row_number() OVER (PARTITION BY p.album_id ORDER BY (p.id = a.cover_photo_id) DESC, coalesce(p.taken_at, p.created_at), p.id) AS rn
       FROM photos p JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready')
     WHERE rn <= 4 ORDER BY album_id, rn`,
  ).all<{ album_id: number; id: number }>()).results;
  const preview = new Map<number, number[]>();
  for (const r of firsts) preview.set(r.album_id, [...(preview.get(r.album_id) ?? []), r.id]);
  // 上げた人ごとの枚数(一覧の「上げた人」の絞り込みとダウンロードに使う)
  const ups = (await env.DB.prepare(
    `SELECT album_id, (SELECT name FROM members WHERE id = uploaded_by) AS name, count(*) AS n, sum(size) AS bytes
     FROM photos WHERE status = 'ready' GROUP BY album_id, uploaded_by`,
  ).all<{ album_id: number; name: string | null; n: number; bytes: number }>()).results;
  const uploaders = new Map<number, { name: string; count: number; bytes: number }[]>();
  for (const u of ups) uploaders.set(u.album_id, [...(uploaders.get(u.album_id) ?? []), { name: u.name ?? '不明', count: u.n, bytes: u.bytes ?? 0 }]);
  return (await env.DB.prepare(
    `SELECT a.id, a.title, a.description, a.event_date, a.created_at, a.updated_at,
       (SELECT name FROM members WHERE id = a.created_by) AS created_by,
       -- ほかの人が、最後に見たあとに写真を足したか(一覧の「新着」)
       EXISTS (SELECT 1 FROM photos p WHERE p.album_id = a.id AND p.status = 'ready' AND p.uploaded_by <> ?
         AND p.created_at > coalesce((SELECT viewed_at FROM album_views v WHERE v.album_id = a.id AND v.member_id = ?), '')) AS is_new,
       (SELECT count(*) FROM photos p WHERE p.album_id = a.id AND p.status = 'ready') AS photo_count,
       coalesce(a.cover_photo_id, (SELECT p.id FROM photos p WHERE p.album_id = a.id AND p.status = 'ready' ORDER BY p.id DESC LIMIT 1)) AS cover_id
     FROM albums a ORDER BY a.event_date IS NULL, a.event_date DESC, a.updated_at DESC, a.id DESC`,
  ).bind(me.id, me.id).all<any>()).results.map((a) => ({ ...a, preview_ids: preview.get(a.id) ?? [], uploaders: uploaders.get(a.id) ?? [] }));
}

// アルバムの検索のうち、写真へのコメントの文で探す分(アルバムの名前・日付・上げた人は画面で絞る)
async function searchComments(env: Env, q: string) {
  const words = q.normalize('NFKC').trim().split(/\s+/).filter(Boolean).slice(0, 5);
  if (!words.length) return { photos: [] };
  const like = (w: string) => likeContains(w, true);
  const rows = (await env.DB.prepare(
    `SELECT c.photo_id AS id, p.album_id, a.title AS album_title, p.kind, p.thumb_key IS NOT NULL AS has_thumb, c.body, m.name AS by, c.created_at
     FROM photo_comments c JOIN photos p ON p.id = c.photo_id JOIN albums a ON a.id = p.album_id LEFT JOIN members m ON m.id = c.member_id
     WHERE p.status = 'ready' AND ${words.map(() => `c.body LIKE ? ESCAPE '\\'`).join(' AND ')}
     ORDER BY c.id DESC LIMIT 60`,
  ).bind(...words.map(like)).all<Json>()).results;
  // 同じ写真に当たるコメントが何件あっても、写真は1回だけ
  const seen = new Set<number>();
  return { photos: rows.filter((r) => !seen.has(r.id) && seen.add(r.id)).slice(0, 30) };
}

async function createAlbum(env: Env, me: Member, b: Json) {
  const title = String(b.title ?? '').trim().slice(0, 100);
  if (!title) return err('アルバムの名前を入れてください');
  const r = await env.DB.prepare(
    `INSERT INTO albums (title, description, event_date, created_by) VALUES (?, ?, ?, ?) RETURNING id`,
  ).bind(title, b.description ? String(b.description).slice(0, 1000) : null, validDate(b.event_date) ?? atOf(Date.now() + 9 * 3600e3).slice(0, 10), me.id).first<{ id: number }>();
  return json({ ok: true, id: r!.id });
}

async function getAlbum(env: Env, me: Member, id: number) {
  const album = await env.DB.prepare(
    `SELECT a.*, (SELECT name FROM members WHERE id = a.created_by) AS created_by_name FROM albums a WHERE a.id = ?`,
  ).bind(id).first<Json>();
  if (!album) return err('アルバムが見つかりません', 404);
  const photos = (await env.DB.prepare(
    `SELECT p.id, p.kind, p.content_type, p.width, p.height, p.caption, p.taken_at, p.created_at, p.thumb_key IS NOT NULL AS has_thumb, p.file_name, p.size,
       p.uploaded_by, (SELECT name FROM members WHERE id = p.uploaded_by) AS uploaded_by_name,
       (SELECT count(*) FROM photo_likes l WHERE l.photo_id = p.id) AS likes,
       EXISTS (SELECT 1 FROM photo_likes l WHERE l.photo_id = p.id AND l.member_id = ?) AS liked,
       (SELECT count(*) FROM photo_comments c WHERE c.photo_id = p.id) AS comments
     FROM photos p WHERE p.album_id = ? AND p.status = 'ready'
     ORDER BY coalesce(p.taken_at, p.created_at), p.id`,
  ).bind(me.id, id).all()).results;
  // 最後に見た時刻を残す(一覧の「新着」に使う。だれが見たかは画面に出さない)
  await env.DB.prepare(`INSERT INTO album_views (album_id, member_id, viewed_at) VALUES (?, ?, ${sqlNow()})
    ON CONFLICT (album_id, member_id) DO UPDATE SET viewed_at = excluded.viewed_at`).bind(id, me.id).run();
  return json({
    ...album,
    can_edit: isParent(me) || album.created_by === me.id,
    photos: photos.map((p: any) => ({ ...p, can_delete: isParent(me) || p.uploaded_by === me.id })),
  });
}

async function updateAlbum(env: Env, me: Member, id: number, b: Json) {
  const album = await env.DB.prepare(`SELECT * FROM albums WHERE id = ?`).bind(id).first<Json>();
  if (!album) return err('アルバムが見つかりません', 404);
  if (!isParent(me) && album.created_by !== me.id) return err('アルバムを直せるのは、作った人か親だけです', 403);
  const f: Json = {};
  if (b.title !== undefined) { const t = String(b.title).trim().slice(0, 100); if (!t) return err('名前を入れてください'); f.title = t; }
  if (b.description !== undefined) f.description = b.description ? String(b.description).slice(0, 1000) : null;
  if (b.event_date !== undefined) f.event_date = validDate(b.event_date);
  if (b.cover_photo_id !== undefined) {
    const p = await env.DB.prepare(`SELECT id FROM photos WHERE id = ? AND album_id = ?`).bind(b.cover_photo_id, id).first();
    if (!p) return err('このアルバムの写真を選んでください');
    f.cover_photo_id = b.cover_photo_id;
  }
  const keys = Object.keys(f);
  if (!keys.length) return err('変更する項目がありません');
  await env.DB.prepare(`UPDATE albums SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ${sqlNow()} WHERE id = ?`)
    .bind(...keys.map((k) => f[k]), id).run();
  // アルバムの日付を変えたら、撮影日が分からない写真(空か、前のアルバムの日付のまま)も新しい日付にそろえる
  if (f.event_date !== undefined && f.event_date !== album.event_date) {
    const old = album.event_date ? `${album.event_date}T12:00:00+09:00` : null;
    await env.DB.prepare(
      `UPDATE photos SET taken_at = ? WHERE album_id = ? AND (taken_at IS NULL OR taken_at = ?)`,
    ).bind(f.event_date ? `${f.event_date}T12:00:00+09:00` : null, id, old ?? '').run();
  }
  return json({ ok: true });
}

async function deleteAlbum(env: Env, me: Member, id: number) {
  const album = await env.DB.prepare(`SELECT * FROM albums WHERE id = ?`).bind(id).first<Json>();
  if (!album) return err('アルバムが見つかりません', 404);
  if (!isParent(me) && album.created_by !== me.id) return err('アルバムを消せるのは、作った人か親だけです', 403);
  const photos = (await env.DB.prepare(`SELECT r2_key, thumb_key FROM photos WHERE album_id = ?`).bind(id).all<{ r2_key: string; thumb_key: string | null }>()).results;
  const keys = photos.flatMap((p) => [p.r2_key, p.thumb_key].filter(Boolean) as string[]);
  for (let i = 0; i < keys.length; i += 1000) await env.PHOTOS.delete(keys.slice(i, i + 1000));
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM photo_likes WHERE photo_id IN (SELECT id FROM photos WHERE album_id = ?)`).bind(id),
    env.DB.prepare(`DELETE FROM photo_comments WHERE photo_id IN (SELECT id FROM photos WHERE album_id = ?)`).bind(id),
    env.DB.prepare(`DELETE FROM photos WHERE album_id = ?`).bind(id),
    env.DB.prepare(`DELETE FROM albums WHERE id = ?`).bind(id),
  ]);
  return json({ ok: true, deleted_files: keys.length });
}

// ───────── 写真・動画 ─────────

// 受け付ける写真・動画の形式。SVG や HTML は、開くとアプリと同じドメインでスクリプトが動くので受け付けない
const MEDIA_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif',
  'video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v', 'video/3gpp',
]);
// iPhone の Safari などは、ファイルの種類を空や application/octet-stream で渡すことがある。そのときは拡張子から決める
const TYPE_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
  heic: 'image/heic', heif: 'image/heif', avif: 'image/avif',
  mp4: 'video/mp4', mov: 'video/quicktime', qt: 'video/quicktime', m4v: 'video/x-m4v', webm: 'video/webm', '3gp': 'video/3gpp',
};
export function mediaType(contentType: unknown, fileName: unknown): string {
  const type = String(contentType ?? '').split(';')[0].trim().toLowerCase();
  if (MEDIA_TYPES.has(type)) return type;
  const ext = String(fileName ?? '').match(/\.([A-Za-z0-9]{1,5})$/)?.[1].toLowerCase() ?? '';
  return TYPE_BY_EXT[ext] ?? type;
}

async function createPhoto(env: Env, me: Member, albumId: number, b: Json) {
  const album = await env.DB.prepare(`SELECT id FROM albums WHERE id = ?`).bind(albumId).first();
  if (!album) return err('アルバムが見つかりません', 404);
  const type = mediaType(b.content_type, b.file_name);
  const kind = !MEDIA_TYPES.has(type) ? null : type.startsWith('image/') ? 'image' : 'video';
  if (!kind) return err(`写真(JPEG・PNG・HEIC など)か動画(MP4・MOV など)のファイルを選んでください(届いた形式: ${type || '不明'})`);
  const size = Number(b.size) || 0;
  if (size > MAX_FILE) return err(`1つのファイルは${MAX_FILE / 1024 / 1024 / 1024}GBまでです`);
  const ext = extOf(String(b.file_name ?? ''), type);
  const token = crypto.randomUUID();
  const key = `albums/${albumId}/${token}/original${ext}`;
  const r = await env.DB.prepare(
    `INSERT INTO photos (album_id, r2_key, kind, content_type, size, width, height, file_name, taken_at, uploaded_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
  ).bind(albumId, key, kind, type, size, intOrNull(b.width), intOrNull(b.height),
    b.file_name ? String(b.file_name).slice(0, 200) : null, validDateTime(b.taken_at), me.id).first<{ id: number }>();
  return json({ ok: true, id: r!.id });
}

async function putFile(req: Request, env: Env, me: Member, id: number, which: 'original' | 'thumb') {
  const p = await env.DB.prepare(`SELECT * FROM photos WHERE id = ?`).bind(id).first<Json>();
  if (!p) return err('写真が見つかりません', 404);
  // サムネイルがまだない動画は、見た親の画面で作って足せる(上げたときに作れなかったもの)。子はほかの人の写真には足せない
  const fillThumb = which === 'thumb' && !p.thumb_key && p.status === 'ready' && me.role === 'parent';
  if (p.uploaded_by !== me.id && !fillThumb) return err('上げた本人だけが送れます', 403);
  const len = Number(req.headers.get('content-length') ?? 0);
  if (!req.body || !len) return err('ファイルが空です');
  if (which === 'original') {
    if (p.status === 'ready') return err('この写真はもう上がっています', 409);
    if (len > MAX_ORIGINAL) return err('ファイルが大きすぎます', 413);
    await env.PHOTOS.put(p.r2_key, req.body, { httpMetadata: { contentType: p.content_type } });
    await env.DB.batch([
      env.DB.prepare(`UPDATE photos SET status = 'ready', size = ? WHERE id = ?`).bind(len, id),
      env.DB.prepare(`UPDATE albums SET updated_at = ${sqlNow()} WHERE id = ?`).bind(p.album_id),
    ]);
  } else {
    if (len > MAX_THUMB) return err('サムネイルが大きすぎます', 413);
    const type = req.headers.get('content-type') ?? '';
    if (!/^image\/(jpeg|webp|png)$/.test(type)) return err('サムネイルは JPEG・WebP・PNG で送ってください');
    const key = p.r2_key.replace(/original[^/]*$/, 'thumb.' + type.split('/')[1].replace('jpeg', 'jpg'));
    await env.PHOTOS.put(key, req.body, { httpMetadata: { contentType: type } });
    await env.DB.prepare(`UPDATE photos SET thumb_key = ? WHERE id = ?`).bind(key, id).run();
  }
  return json({ ok: true });
}

// ───── 大きいファイル: マルチパートで分けて上げる ─────
async function uploadingPhoto(env: Env, me: Member, id: number): Promise<Json | Response> {
  const p = await env.DB.prepare(`SELECT * FROM photos WHERE id = ?`).bind(id).first<Json>();
  if (!p) return err('写真が見つかりません', 404);
  if (p.uploaded_by !== me.id) return err('上げた本人だけが送れます', 403);
  if (p.status === 'ready') return err('この写真はもう上がっています', 409);
  return p;
}

async function startMultipart(env: Env, me: Member, id: number) {
  const p = await uploadingPhoto(env, me, id);
  if (p instanceof Response) return p;
  const up = await env.PHOTOS.createMultipartUpload(p.r2_key, { httpMetadata: { contentType: p.content_type } });
  await env.DB.prepare(`UPDATE photos SET upload_id = ? WHERE id = ?`).bind(up.uploadId, id).run();
  return json({ ok: true, part_size: PART_SIZE });
}

async function putPart(req: Request, env: Env, me: Member, id: number, n: number) {
  const p = await uploadingPhoto(env, me, id);
  if (p instanceof Response) return p;
  if (!p.upload_id) return err('分けて上げる準備ができていません', 409);
  if (!Number.isInteger(n) || n < 1 || n > 10000) return err('部分の番号が正しくありません');
  const len = Number(req.headers.get('content-length') ?? 0);
  if (!req.body || !len) return err('ファイルが空です');
  if (len > PART_SIZE) return err('部分が大きすぎます', 413);
  const part = await env.PHOTOS.resumeMultipartUpload(p.r2_key, p.upload_id).uploadPart(n, req.body);
  return json({ ok: true, part_number: part.partNumber, etag: part.etag });
}

async function completeMultipart(env: Env, me: Member, id: number, b: Json) {
  const p = await uploadingPhoto(env, me, id);
  if (p instanceof Response) return p;
  if (!p.upload_id) return err('分けて上げる準備ができていません', 409);
  const parts = Array.isArray(b.parts) ? (b.parts as Json[]).map((x) => ({ partNumber: Number(x.part_number), etag: String(x.etag ?? '') })) : [];
  if (!parts.length || parts.some((x) => !Number.isInteger(x.partNumber) || !x.etag)) return err('部分の一覧が正しくありません');
  const obj = await env.PHOTOS.resumeMultipartUpload(p.r2_key, p.upload_id).complete(parts.sort((x, y) => x.partNumber - y.partNumber));
  // 申告した大きさ(MAX_FILE まで)を超えて分けて上げられていたら、捨てる
  if (obj.size > MAX_FILE || (Number(p.size) > 0 && obj.size > Number(p.size))) {
    await env.PHOTOS.delete(p.r2_key);
    await env.DB.prepare(`UPDATE photos SET upload_id = NULL WHERE id = ?`).bind(id).run();
    return err('申告したより大きいファイルです。もう一度上げ直してください', 413);
  }
  await env.DB.batch([
    env.DB.prepare(`UPDATE photos SET status = 'ready', size = ?, upload_id = NULL WHERE id = ?`).bind(obj.size, id),
    env.DB.prepare(`UPDATE albums SET updated_at = ${sqlNow()} WHERE id = ?`).bind(p.album_id),
  ]);
  return json({ ok: true, size: obj.size });
}

async function getFile(req: Request, env: Env, id: number) {
  const url = new URL(req.url);
  const p = await env.DB.prepare(`SELECT * FROM photos WHERE id = ? AND status = 'ready'`).bind(id).first<Json>();
  if (!p) return new Response('not found', { status: 404 });
  const wantThumb = url.searchParams.get('v') === 'thumb' && p.thumb_key;
  const key = wantThumb ? p.thumb_key : p.r2_key;

  // 動画のシークのため Range に対応する
  const range = req.headers.get('range');
  let r2Range: R2Range | undefined;
  const mm = range?.match(/^bytes=(\d*)-(\d*)$/);
  if (mm && (mm[1] || mm[2])) {
    r2Range = mm[1] ? { offset: Number(mm[1]), ...(mm[2] ? { length: Number(mm[2]) - Number(mm[1]) + 1 } : {}) } : { suffix: Number(mm[2]) };
  }
  const obj = await env.PHOTOS.get(key, { range: r2Range, onlyIf: req.headers });
  if (!obj) return new Response('not found', { status: 404 });

  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('etag', obj.httpEtag);
  headers.set('cache-control', 'private, max-age=31536000, immutable'); // キーは上げ直すと変わる
  headers.set('accept-ranges', 'bytes');
  headers.set('x-content-type-options', 'nosniff');
  // 直接開かれても、中のスクリプトが動かないようにする。写真・動画の形式でないもの(以前に上がったものも)はダウンロードにする
  headers.set('content-security-policy', "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'");
  const safeType = MEDIA_TYPES.has(String(obj.httpMetadata?.contentType ?? '').toLowerCase());
  if (!safeType) headers.set('content-type', 'application/octet-stream');
  if (url.searchParams.get('download') || !safeType) {
    const name = p.file_name || `photo-${id}${extOf('', p.content_type)}`;
    headers.set('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
  }
  if (!('body' in obj)) return new Response(null, { status: 304, headers }); // If-None-Match が合った
  if (r2Range && obj.range) {
    const rr = obj.range as { offset?: number; length?: number };
    const start = rr.offset ?? 0;
    const end = start + (rr.length ?? obj.size - start) - 1;
    headers.set('content-range', `bytes ${start}-${end}/${obj.size}`);
    headers.set('content-length', String(end - start + 1));
    return new Response(req.method === 'HEAD' ? null : obj.body, { status: 206, headers });
  }
  headers.set('content-length', String(obj.size));
  return new Response(req.method === 'HEAD' ? null : obj.body, { headers });
}

async function updatePhoto(env: Env, me: Member, id: number, b: Json) {
  const p = await env.DB.prepare(`SELECT * FROM photos WHERE id = ?`).bind(id).first<Json>();
  if (!p) return err('写真が見つかりません', 404);
  if (!isParent(me) && p.uploaded_by !== me.id) return err('説明を直せるのは、上げた本人か親だけです', 403);
  await env.DB.prepare(`UPDATE photos SET caption = ? WHERE id = ?`).bind(b.caption ? String(b.caption).slice(0, 500) : null, id).run();
  return json({ ok: true });
}

async function deletePhoto(env: Env, me: Member, id: number) {
  const p = await env.DB.prepare(`SELECT * FROM photos WHERE id = ?`).bind(id).first<Json>();
  if (!p) return err('写真が見つかりません', 404);
  if (!isParent(me) && p.uploaded_by !== me.id) return err('消せるのは、上げた本人か親だけです', 403);
  // 分けて上げている途中なら、途中の部分を捨てる
  if (p.upload_id && p.status !== 'ready') { try { await env.PHOTOS.resumeMultipartUpload(p.r2_key, p.upload_id).abort(); } catch { /* もう終わっている */ } }
  await env.PHOTOS.delete([p.r2_key, p.thumb_key].filter(Boolean));
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM photo_likes WHERE photo_id = ?`).bind(id),
    env.DB.prepare(`DELETE FROM photo_comments WHERE photo_id = ?`).bind(id),
    env.DB.prepare(`UPDATE albums SET cover_photo_id = NULL WHERE cover_photo_id = ?`).bind(id),
    env.DB.prepare(`DELETE FROM photos WHERE id = ?`).bind(id),
  ]);
  return json({ ok: true });
}

async function toggleLike(env: Env, me: Member, id: number) {
  const p = await env.DB.prepare(`SELECT id FROM photos WHERE id = ? AND status = 'ready'`).bind(id).first();
  if (!p) return err('写真が見つかりません', 404);
  const del = await env.DB.prepare(`DELETE FROM photo_likes WHERE photo_id = ? AND member_id = ?`).bind(id, me.id).run();
  if (!del.meta.changes) await env.DB.prepare(`INSERT INTO photo_likes (photo_id, member_id) VALUES (?, ?)`).bind(id, me.id).run();
  const n = await env.DB.prepare(`SELECT count(*) AS n FROM photo_likes WHERE photo_id = ?`).bind(id).first<{ n: number }>();
  if (!del.meta.changes) await notifyThreadLike(env, me, `photo:${id}`);
  return json({ ok: true, liked: !del.meta.changes, likes: n?.n ?? 0 });
}

async function comments(env: Env, id: number) {
  return (await env.DB.prepare(
    `SELECT c.id, c.body, c.created_at, COALESCE(c.author, m.name) AS by FROM photo_comments c LEFT JOIN members m ON m.id = c.member_id WHERE c.photo_id = ? ORDER BY c.id`,
  ).bind(id).all()).results;
}

async function addComment(env: Env, me: Member, id: number, b: Json, defer?: (p: Promise<unknown>) => void) {
  const text = String(b.body ?? '').trim().slice(0, 500);
  if (!text) return err('コメントを入れてください');
  const p = await env.DB.prepare(`SELECT id FROM photos WHERE id = ? AND status = 'ready'`).bind(id).first();
  if (!p) return err('写真が見つかりません', 404);
  const c = await env.DB.prepare(`INSERT INTO photo_comments (photo_id, member_id, body) VALUES (?, ?, ?) RETURNING id`).bind(id, me.id, text).first<{ id: number }>();
  // @名前 の家族に知らせ、@家庭秘書 なら返信を頼む(src/mentions.ts)
  const { mentionsIn, afterMention } = await import('./mentions');
  const m = await afterMention(env, me, `photo:${id}`, text, c!.id, await mentionsIn(env, text), { via: 'web', defer });
  await notifyThreadComment(env, me, `photo:${id}`, text, c!.id, m.notified);
  return json({ ok: true, ...(m.secretary ? { secretary: true } : {}) });
}

// ───────── 小物 ─────────

function extOf(name: string, type: string): string {
  const m = name.match(/\.([A-Za-z0-9]{1,5})$/);
  if (m) return '.' + m[1].toLowerCase();
  const map: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/heic': '.heic', 'image/webp': '.webp', 'image/gif': '.gif', 'video/mp4': '.mp4', 'video/quicktime': '.mov' };
  return map[type] ?? '';
}
function intOrNull(v: unknown) { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n) : null; }
function validDate(v: unknown) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null; }
// 撮影日時(画面がファイルから読んだもの。時差がなければ日本時間)を DB の形に
function validDateTime(v: unknown) { return typeof v === 'string' ? toAt(v.slice(0, 25)) : null; }
