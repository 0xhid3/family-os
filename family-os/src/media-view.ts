import type { Env } from './types';

// 写真・動画の、画面で見る用の軽い版を作る。元のファイルには触らず、同じ場所(R2)の隣に置く。
//   写真: 上がったとき(なければ初めて開いたとき)に、Cloudflare Images で縮める
//   動画: 時間がかかるので、10分ごとの処理で少しずつ、Cloudflare の Media Transformations で縮める
// 作れなかったものは、今までどおり元のファイルを配る。

const VIEW_PX = 2048;
const VIDEO_PX = 1280;
const SMALL_IMAGE = 600 * 1024;                 // これより小さい写真は、元のままで足りる
const MAX_IMAGE_IN = 20 * 1024 * 1024;          // Images が受け取れる大きさ
const MAX_VIDEO_IN = 100 * 1000 * 1000;         // Media Transformations が受け取れる大きさ
const MAX_VIDEO_SEC = 60;                       // 出せる長さ。超えると途中で切れるので、作らない
const LIGHT_BPS = 3_500_000;                    // これより軽い動画は、元のままで足りる
const GIVE_UP = 3;

type Row = { id: number; r2_key: string; content_type: string; size: number; view_key: string | null; view_tries: number };
type Table = 'photos' | 'comment_files';

const viewKey = (key: string, ext: string) => (/\/original[^/]*$/.test(key) ? key.replace(/original[^/]*$/, `view${ext}`) : `${key}.view${ext}`);

// 作っている間に消されていたら、できたものも捨てる
async function save(env: Env, table: Table, id: number, key: string, data: ArrayBuffer, type: string): Promise<string | null> {
  await env.PHOTOS.put(key, data, { httpMetadata: { contentType: type } });
  const r = await env.DB.prepare(`UPDATE ${table} SET view_key = ? WHERE id = ?`).bind(key, id).run();
  if (r.meta.changes) return key;
  await env.PHOTOS.delete(key);
  return null;
}

/** 写真の軽い版の場所。なければ作る。要らない・作れないときは null(元のファイルを配る) */
export async function imageView(env: Env, p: Row): Promise<string | null> {
  if (p.view_key) return p.view_key;
  if (!env.IMAGES || p.view_tries >= GIVE_UP || p.size <= SMALL_IMAGE || p.size > MAX_IMAGE_IN || p.content_type === 'image/gif') return null;
  try {
    const obj = await env.PHOTOS.get(p.r2_key);
    if (!obj) return null;
    const out = await env.IMAGES.input(obj.body).transform({ width: VIEW_PX, height: VIEW_PX, fit: 'scale-down' }).output({ format: 'image/webp', quality: 80 });
    return await save(env, 'photos', p.id, viewKey(p.r2_key, '.webp'), await out.response().arrayBuffer(), 'image/webp');
  } catch (e) {
    console.error('image view failed', p.id, e);
    await env.DB.prepare(`UPDATE photos SET view_tries = view_tries + 1 WHERE id = ?`).bind(p.id).run();
    return null;
  }
}

/** MP4・MOV の長さ(秒)。箱(atom)の頭だけをたどって moov の mvhd を読む。分からなければ null */
export async function videoSeconds(bucket: Pick<R2Bucket, 'get'>, key: string, size: number): Promise<number | null> {
  const read = async (offset: number, length: number) => {
    const o = await bucket.get(key, { range: { offset, length: Math.min(length, size - offset) } });
    return o ? new DataView(await o.arrayBuffer()) : null;
  };
  const name = (v: DataView, at: number) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));
  for (let at = 0, n = 0; at + 8 <= size && n < 50; n++) {
    const v = await read(at, 256);
    if (!v || v.byteLength < 16) return null;
    let len = v.getUint32(0), head = 8;
    if (len === 1) { len = Number(v.getBigUint64(8)); head = 16; }
    if (name(v, 4) === 'moov') {
      if (v.byteLength < head + 40 || name(v, head + 4) !== 'mvhd') return null;
      const b = head + 8, long = v.getUint8(b) === 1;
      const scale = v.getUint32(b + (long ? 20 : 12));
      const dur = long ? Number(v.getBigUint64(b + 24)) : v.getUint32(b + 16);
      return scale ? dur / scale : null;
    }
    if (len < head) return null;
    at += len;
  }
  return null;
}

async function videoView(env: Env, table: Table, f: Row): Promise<'made' | 'skipped'> {
  const skip = async () => { await env.DB.prepare(`UPDATE ${table} SET view_tries = ? WHERE id = ?`).bind(GIVE_UP, f.id).run(); return 'skipped' as const; };
  if (f.size >= MAX_VIDEO_IN) return skip();
  const sec = await videoSeconds(env.PHOTOS, f.r2_key, f.size);
  if (!sec || sec > MAX_VIDEO_SEC || (f.size * 8) / sec < LIGHT_BPS) return skip();
  const obj = await env.PHOTOS.get(f.r2_key);
  if (!obj) return skip();
  const res = await env.MEDIA!.input(obj.body).transform({ width: VIDEO_PX, height: VIDEO_PX, fit: 'scale-down' }).output({ mode: 'video', time: '0s' }).response();
  if (!res.ok) throw new Error(`media ${res.status}`);
  const data = await res.arrayBuffer();
  if (!data.byteLength || data.byteLength > f.size * 0.8) return skip();
  return (await save(env, table, f.id, viewKey(f.r2_key, '.mp4'), data, 'video/mp4')) ? 'made' : 'skipped';
}

/** 軽い版のない動画を、重いものから少しずつ作る(10分ごと。次の回と重ならないよう、4分たったら新しく始めない) */
export async function makeVideoViews(env: Env, max = 30, budgetMs = 4 * 60_000): Promise<{ made: number; skipped: number; failed: number }> {
  const r = { made: 0, skipped: 0, failed: 0 };
  if (!env.MEDIA) return r;
  const until = Date.now() + budgetMs;
  for (const table of ['photos', 'comment_files'] as const) {
    const rows = (await env.DB.prepare(
      `SELECT id, r2_key, content_type, size, view_key, view_tries FROM ${table}
       WHERE kind = 'video' AND status = 'ready' AND view_key IS NULL AND view_tries < ? ORDER BY view_tries, size DESC, id DESC LIMIT ?`,
    ).bind(GIVE_UP, max).all<Row>()).results;
    for (const f of rows) {
      if (Date.now() > until) return r;
      await env.DB.prepare(`UPDATE ${table} SET view_tries = view_tries + 1 WHERE id = ?`).bind(f.id).run();
      try { r[await videoView(env, table, f)]++; }
      catch (e) { r.failed++; console.error('video view failed', table, f.id, e); }
    }
  }
  return r;
}

// ───── R2 のファイルを配る(動画の途中から読めるように Range に対応) ─────

export function parseRange(req: Request): R2Range | undefined {
  const m = req.headers.get('range')?.match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return undefined;
  return m[1] ? { offset: Number(m[1]), ...(m[2] ? { length: Number(m[2]) - Number(m[1]) + 1 } : {}) } : { suffix: Number(m[2]) };
}

/** headers に長さと範囲を足して返す。本文がないとき(If-None-Match が合った)は 304 */
export function sendObject(req: Request, obj: R2Object | R2ObjectBody, headers: Headers, range?: R2Range): Response {
  headers.set('etag', obj.httpEtag);
  headers.set('accept-ranges', 'bytes');
  if (!('body' in obj)) return new Response(null, { status: 304, headers });
  const body = req.method === 'HEAD' ? null : obj.body;
  if (!range) {
    headers.set('content-length', String(obj.size));
    return new Response(body, { headers });
  }
  const r = range as { offset?: number; length?: number; suffix?: number };
  const start = r.suffix != null ? Math.max(0, obj.size - r.suffix) : r.offset ?? 0;
  const end = Math.min(obj.size, r.length != null ? start + r.length : obj.size) - 1;
  headers.set('content-range', `bytes ${start}-${end}/${obj.size}`);
  headers.set('content-length', String(end - start + 1));
  return new Response(body, { status: 206, headers });
}
