import type { Env, Member } from './types';
import { MEDIA_TYPES, mediaType } from './album';
import { parseFeedThread } from './feed';

// 返信・メモ(コメント)に付ける写真・動画・ファイル。画面の返信の欄(タイムライン)とメールのメモから使う。
//   付ける: POST /api/comment-files { th, comment_id, file_name, content_type, size, width, height } → { id }
//           続けて PUT /api/comment-files/<id>/original(本文にファイルそのもの)と、写真・動画なら PUT …/thumb(画面で作った縮小画像)
//   一覧:   GET  /api/comment-files?th=<コメント欄> → 上がり終えたものを、コメントの id ごとに
//   見る:   GET  /api/comment-files/<id>/file(?v=thumb で縮小画像、?download=1 で保存)
//   消す:   DELETE /api/comment-files/<id>(上げ終える前の、本人のものだけ。送れなかったときの片づけ)
// 付けられるのは、書いた本人が、自分のコメントに。見られるのは、そのコメント欄を見られる人だけ(親だけのメールのメモは親だけ)。
// 本体は R2(PHOTOS のバケットの comments/ の下)。アルバムには入れない。

const MAX_SIZE = 95 * 1024 * 1024;   // 1回で送れる大きさ(Worker が受け取れる大きさに収める)。長い動画はアルバムへ
const MAX_THUMB = 2 * 1024 * 1024;
const MAX_FILES = 10;                 // 1つのコメントに付けられる数
// 写真・動画のほかに付けられるもの(PDF・テキスト・Office の文書)
const DOC_TYPES = /^(application\/pdf|text\/plain|application\/(msword|vnd\.openxmlformats-officedocument\.[a-z.]+|vnd\.ms-excel|vnd\.ms-powerpoint))$/;
const DOC_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf', txt: 'text/plain', doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
// ブラウザでそのまま開くもの(それ以外は保存)。HEIC はブラウザによって開けないので保存にする
const INLINE = /^(image\/(jpeg|png|webp|gif|avif)|video\/(mp4|quicktime|webm|x-m4v)|application\/pdf|text\/plain)$/;

const json = (data: unknown, status = 200) => Response.json(data, { status });
const err = (message: string, status = 400) => json({ error: message }, status);

export async function handleCommentFilesApi(req: Request, env: Env, me: Member, path: string): Promise<Response | null> {
  let m: RegExpMatchArray | null;
  if (path === '/api/comment-files' && req.method === 'POST') return create(env, me, (await req.json().catch(() => ({}))) as Record<string, unknown>);
  if (path === '/api/comment-files' && req.method === 'GET') return list(env, me, new URL(req.url).searchParams.get('th'));
  if ((m = path.match(/^\/api\/comment-files\/(\d+)\/(original|thumb)$/)) && req.method === 'PUT') return put(req, env, me, Number(m[1]), m[2] as 'original' | 'thumb');
  if ((m = path.match(/^\/api\/comment-files\/(\d+)\/file$/)) && (req.method === 'GET' || req.method === 'HEAD')) return serve(req, env, me, Number(m[1]));
  if ((m = path.match(/^\/api\/comment-files\/(\d+)$/)) && req.method === 'DELETE') return remove(env, me, Number(m[1]));
  return null;
}

// このコメント欄を見られるか(コメントの API と同じ決まり)
async function threadVisible(env: Env, me: Member, th: unknown): Promise<string | null> {
  const s = String(th ?? '');
  const parent = me.role === 'parent';
  let m = s.match(/^(task|insight|photo):(\d{1,12})$/);
  if (m) {
    const id = Number(m[2]);
    if (m[1] === 'task') {
      const t = await env.DB.prepare(`SELECT department_id FROM tasks WHERE id = ?`).bind(id).first<{ department_id: string | null }>();
      return t && (parent || t.department_id !== 'finance') ? s : null;
    }
    if (m[1] === 'insight') {
      const i = await env.DB.prepare(`SELECT audience, department_id, status FROM insights WHERE id = ?`).bind(id).first<{ audience: string; department_id: string; status: string }>();
      return i && (parent || (i.audience === 'all' && i.department_id !== 'finance' && i.status !== 'archived')) ? s : null;
    }
    return (await env.DB.prepare(`SELECT 1 FROM photos WHERE id = ? AND status = 'ready'`).bind(id).first()) ? s : null;
  }
  return (await parseFeedThread(env, me, s)) ? s : null;
}

// そのコメント欄にある、本人が書いたコメントか
async function ownComment(env: Env, me: Member, th: string, commentId: number): Promise<boolean> {
  const [k, rest] = [th.slice(0, th.indexOf(':')), th.slice(th.indexOf(':') + 1)];
  const q = k === 'feed'
    ? env.DB.prepare(`SELECT 1 FROM feed_comments WHERE id = ? AND item_type = ? AND item_id = ? AND member_id = ? AND author IS NULL`)
      .bind(commentId, rest.slice(0, rest.lastIndexOf(':')), Number(rest.slice(rest.lastIndexOf(':') + 1)), me.id)
    : env.DB.prepare(`SELECT 1 FROM ${k}_comments WHERE id = ? AND ${k}_id = ? AND member_id = ? AND author IS NULL`).bind(commentId, Number(rest), me.id);
  return !!(await q.first());
}

function typeOf(contentType: unknown, fileName: unknown): { type: string; kind: 'image' | 'video' | 'file' } | null {
  const media = mediaType(contentType, fileName);
  if (MEDIA_TYPES.has(media)) return { type: media, kind: media.startsWith('image/') ? 'image' : 'video' };
  const raw = String(contentType ?? '').split(';')[0].trim().toLowerCase();
  if (DOC_TYPES.test(raw)) return { type: raw, kind: 'file' };
  const ext = String(fileName ?? '').match(/\.([A-Za-z0-9]{1,5})$/)?.[1].toLowerCase() ?? '';
  return DOC_BY_EXT[ext] ? { type: DOC_BY_EXT[ext], kind: 'file' } : null;
}

const intOrNull = (v: unknown) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);

async function create(env: Env, me: Member, b: Record<string, unknown>) {
  const th = await threadVisible(env, me, b.th);
  if (!th) return err('コメント欄が見つかりません', 404);
  const commentId = Number(b.comment_id);
  if (!Number.isInteger(commentId) || !(await ownComment(env, me, th, commentId))) return err('自分のコメントにだけ付けられます', 403);
  const t = typeOf(b.content_type, b.file_name);
  if (!t) return err('写真・動画・PDF・Word・Excel・PowerPoint・テキストのファイルを付けてください');
  const size = Number(b.size) || 0;
  if (size > MAX_SIZE) return err(`1つのファイルは${MAX_SIZE / 1024 / 1024}MBまでです(長い動画はアルバムに上げてください)`, 413);
  const n = await env.DB.prepare(`SELECT count(*) AS n FROM comment_files WHERE th = ? AND comment_id = ?`).bind(th, commentId).first<{ n: number }>();
  if ((n?.n ?? 0) >= MAX_FILES) return err(`1つのコメントに付けられるのは${MAX_FILES}個までです`);
  let name = String(b.file_name ?? 'file').replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 200) || 'file';
  if (!name.includes('.') && t.kind !== 'file') name += `.${t.type.split('/')[1].replace('jpeg', 'jpg').replace('quicktime', 'mov')}`;
  const key = `comments/${crypto.randomUUID()}`;
  const r = await env.DB.prepare(
    `INSERT INTO comment_files (th, comment_id, kind, name, content_type, size, width, height, r2_key, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
  ).bind(th, commentId, t.kind, name, t.type, size, intOrNull(b.width), intOrNull(b.height), key, me.id).first<{ id: number }>();
  return json({ ok: true, id: r!.id });
}

async function put(req: Request, env: Env, me: Member, id: number, which: 'original' | 'thumb') {
  const f = await env.DB.prepare(`SELECT * FROM comment_files WHERE id = ?`).bind(id).first<any>();
  if (!f) return err('ファイルが見つかりません', 404);
  if (f.uploaded_by !== me.id) return err('付けた本人だけが送れます', 403);
  const len = Number(req.headers.get('content-length') ?? 0);
  if (!req.body || !len) return err('ファイルが空です');
  if (which === 'original') {
    if (f.status === 'ready') return err('このファイルはもう上がっています', 409);
    if (len > MAX_SIZE) return err('ファイルが大きすぎます', 413);
    await env.PHOTOS.put(f.r2_key, req.body, { httpMetadata: { contentType: f.content_type } });
    await env.DB.prepare(`UPDATE comment_files SET status = 'ready', size = ? WHERE id = ?`).bind(len, id).run();
  } else {
    if (f.kind === 'file') return err('縮小画像は写真・動画だけです');
    if (len > MAX_THUMB) return err('縮小画像が大きすぎます', 413);
    const type = req.headers.get('content-type') ?? '';
    if (!/^image\/(jpeg|webp|png)$/.test(type)) return err('縮小画像は JPEG・WebP・PNG で送ってください');
    const key = `${f.r2_key}.thumb`;
    await env.PHOTOS.put(key, req.body, { httpMetadata: { contentType: type } });
    await env.DB.prepare(`UPDATE comment_files SET thumb_key = ? WHERE id = ?`).bind(key, id).run();
  }
  return json({ ok: true });
}

async function list(env: Env, me: Member, th: unknown) {
  const t = await threadVisible(env, me, th);
  if (!t) return err('コメント欄が見つかりません', 404);
  const files = (await env.DB.prepare(
    `SELECT id, comment_id, kind, name, content_type, size, width, height, thumb_key IS NOT NULL AS has_thumb
     FROM comment_files WHERE th = ? AND status = 'ready' ORDER BY comment_id, id`,
  ).bind(t).all()).results;
  return json({ files });
}

async function serve(req: Request, env: Env, me: Member, id: number) {
  const url = new URL(req.url);
  const f = await env.DB.prepare(`SELECT * FROM comment_files WHERE id = ? AND status = 'ready'`).bind(id).first<any>();
  if (!f || !(await threadVisible(env, me, f.th))) return new Response('not found', { status: 404 });
  const thumb = url.searchParams.get('v') === 'thumb' && f.thumb_key;
  // 動画のシークのため Range に対応する(src/album.ts の getFile と同じ)
  const mm = req.headers.get('range')?.match(/^bytes=(\d*)-(\d*)$/);
  let range: R2Range | undefined;
  if (!thumb && mm && (mm[1] || mm[2])) range = mm[1] ? { offset: Number(mm[1]), ...(mm[2] ? { length: Number(mm[2]) - Number(mm[1]) + 1 } : {}) } : { suffix: Number(mm[2]) };
  const obj = await env.PHOTOS.get(thumb ? f.thumb_key : f.r2_key, { range, onlyIf: req.headers });
  if (!obj) return new Response('not found', { status: 404 });
  const headers = new Headers();
  headers.set('content-type', thumb ? (obj.httpMetadata?.contentType ?? 'image/jpeg') : f.content_type);
  headers.set('etag', obj.httpEtag);
  headers.set('cache-control', 'private, max-age=31536000, immutable');   // キーはファイルごとに変わる
  headers.set('accept-ranges', 'bytes');
  headers.set('x-content-type-options', 'nosniff');
  // 直接開かれても、中のスクリプトが動かないようにする
  headers.set('content-security-policy', "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'");
  const inline = thumb || (INLINE.test(f.content_type) && !url.searchParams.get('download'));
  headers.set('content-disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  if (!('body' in obj)) return new Response(null, { status: 304, headers });
  if (range && obj.range) {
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

async function remove(env: Env, me: Member, id: number) {
  const f = await env.DB.prepare(`SELECT * FROM comment_files WHERE id = ?`).bind(id).first<any>();
  if (!f) return err('ファイルが見つかりません', 404);
  if (f.uploaded_by !== me.id || f.status === 'ready') return err('上げている途中の、自分のファイルだけ消せます', 403);
  await env.PHOTOS.delete([f.r2_key, ...(f.thumb_key ? [f.thumb_key] : [])]);
  await env.DB.prepare(`DELETE FROM comment_files WHERE id = ?`).bind(id).run();
  return json({ ok: true });
}
