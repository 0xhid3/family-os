// 手元のアルバム(LINE アルバムから保存したフォルダなど)を、まとめて R2 に上げるための管理用の窓口。
// scripts/album-import.mjs から使う(ADMIN_TOKEN が要る)。
//   POST /admin/album-import/album  { title, event_date, as }  → 同じ名前のアルバムがあればそれを使う。上げ済みのファイルも返す(続きから上げられる)
//   POST /admin/album-import/photo  { album_id, as, file_name, content_type, size, width, height, taken_at }  → 写真の行を作る
//   PUT  /admin/album-import/photo/<id>/original | thumb  → 本体・サムネイルを R2 に置く
//   POST /admin/album-import/finish { album_id }  → アルバムの更新日時を思い出の日にもどす(一覧とタイムラインで、上げた時刻に並ばないように)
// アルバムと写真の作成日時は思い出の日(event_date)にする。
import type { Env } from './types';
import { ToolError } from './tools';
import { sqlNow, toAt } from './time';

const MAX_ORIGINAL = 95 * 1024 * 1024;
const MAX_THUMB = 2 * 1024 * 1024;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const stamp = (d: string) => `${d}T12:00:00+09:00`;   // 日本時間の正午

async function memberId(env: Env, name: unknown) {
  const m = await env.DB.prepare(`SELECT id FROM members WHERE name = ? AND status = 'active'`).bind(String(name ?? '')).first<{ id: number }>();
  if (!m) throw new ToolError(`as(上げる人の名前)が見つかりません: ${name}`);
  return m.id;
}

export async function albumImport(req: Request, env: Env, path: string): Promise<Response | null> {
  let m: RegExpMatchArray | null;
  if (req.method === 'POST' && path === '/admin/album-import/album') {
    const b: any = await req.json();
    const title = String(b.title ?? '').trim().slice(0, 100);
    if (!title) throw new ToolError('title が要ります');
    const date = DATE.test(String(b.event_date)) ? String(b.event_date) : null;
    const who = await memberId(env, b.as);
    let album = await env.DB.prepare(`SELECT id FROM albums WHERE title = ?`).bind(title).first<{ id: number }>();
    if (!album) {
      const at = date ? stamp(date) : null;
      album = await env.DB.prepare(
        `INSERT INTO albums (title, description, event_date, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, coalesce(?, ${sqlNow()}), coalesce(?, ${sqlNow()})) RETURNING id`,
      ).bind(title, b.description ? String(b.description).slice(0, 1000) : null, date, who, at, at).first<{ id: number }>();
    }
    const files = (await env.DB.prepare(`SELECT id, file_name, status, thumb_key IS NOT NULL AS has_thumb FROM photos WHERE album_id = ?`).bind(album!.id).all()).results;
    return Response.json({ id: album!.id, files });
  }
  if (req.method === 'POST' && path === '/admin/album-import/photo') {
    const b: any = await req.json();
    const album = await env.DB.prepare(`SELECT id, event_date FROM albums WHERE id = ?`).bind(Number(b.album_id)).first<{ id: number; event_date: string | null }>();
    if (!album) throw new ToolError('アルバムが見つかりません');
    const type = String(b.content_type ?? '');
    const kind = type.startsWith('image/') ? 'image' : type.startsWith('video/') ? 'video' : null;
    if (!kind) throw new ToolError('写真か動画のファイルだけです');
    if (Number(b.size) > MAX_ORIGINAL) throw new ToolError('1つのファイルは95MBまでです');
    const ext = (String(b.file_name ?? '').match(/\.[a-z0-9]{2,5}$/i)?.[0] ?? '').toLowerCase();
    const key = `albums/${album.id}/${crypto.randomUUID()}/original${ext}`;
    const int = (v: unknown) => (Number.isFinite(Number(v)) && v != null ? Math.round(Number(v)) : null);
    const taken = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(String(b.taken_at)) ? toAt(b.taken_at) : null;
    const r = await env.DB.prepare(
      `INSERT INTO photos (album_id, r2_key, kind, content_type, size, width, height, file_name, taken_at, uploaded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, coalesce(?, ${sqlNow()})) RETURNING id`,
    ).bind(album.id, key, kind, type, int(b.size) ?? 0, int(b.width), int(b.height), String(b.file_name ?? '').slice(0, 200) || null, taken,
      await memberId(env, b.as), album.event_date ? stamp(album.event_date) : null).first<{ id: number }>();
    return Response.json({ id: r!.id });
  }
  if (req.method === 'PUT' && (m = path.match(/^\/admin\/album-import\/photo\/(\d+)\/(original|thumb)$/))) {
    const p = await env.DB.prepare(`SELECT * FROM photos WHERE id = ?`).bind(Number(m[1])).first<any>();
    if (!p) throw new ToolError('写真が見つかりません');
    const len = Number(req.headers.get('content-length') ?? 0);
    if (!req.body || !len) throw new ToolError('ファイルが空です');
    if (m[2] === 'original') {
      if (len > MAX_ORIGINAL) throw new ToolError('ファイルが大きすぎます');
      await env.PHOTOS.put(p.r2_key, req.body, { httpMetadata: { contentType: p.content_type } });
      await env.DB.prepare(`UPDATE photos SET status = 'ready', size = ? WHERE id = ?`).bind(len, p.id).run();
    } else {
      if (len > MAX_THUMB) throw new ToolError('サムネイルが大きすぎます');
      const key = String(p.r2_key).replace(/original[^/]*$/, 'thumb.jpg');
      await env.PHOTOS.put(key, req.body, { httpMetadata: { contentType: 'image/jpeg' } });
      await env.DB.prepare(`UPDATE photos SET thumb_key = ? WHERE id = ?`).bind(key, p.id).run();
    }
    return Response.json({ ok: true });
  }
  // 同じアルバムに同じファイル名が2つ以上あるとき(上げ直しを同時に2つ走らせたなど)、1つだけ残す。
  // 残すのは、上げ終わっていてサムネイルがある、いちばん古いもの。dry_run なら数えるだけ
  if (req.method === 'POST' && path === '/admin/album-import/dedupe') {
    const b: any = await req.json().catch(() => ({}));
    const rows = (await env.DB.prepare(
      `SELECT id, album_id, file_name, status, r2_key, thumb_key, view_key FROM photos
       WHERE (album_id, file_name) IN (SELECT album_id, file_name FROM photos WHERE file_name IS NOT NULL GROUP BY album_id, file_name HAVING count(*) > 1)
       ORDER BY album_id, file_name, (status = 'ready' AND thumb_key IS NOT NULL) DESC, id`,
    ).all<any>()).results;
    const drop: any[] = [];
    let groups = 0;
    for (let i = 0; i < rows.length; i++) {
      const first = i === 0 || rows[i].album_id !== rows[i - 1].album_id || rows[i].file_name !== rows[i - 1].file_name;
      if (first) groups++; else drop.push(rows[i]);
    }
    if (!b.dry_run) {
      for (let i = 0; i < drop.length; i += 100) {
        const part = drop.slice(i, i + 100);
        await env.PHOTOS.delete(part.flatMap((p) => [p.r2_key, p.thumb_key, p.view_key].filter(Boolean)));
        const ids = part.map((p) => p.id);
        const q = ids.map(() => '?').join(',');
        await env.DB.batch([
          env.DB.prepare(`UPDATE albums SET cover_photo_id = NULL WHERE cover_photo_id IN (${q})`).bind(...ids),
          env.DB.prepare(`DELETE FROM photo_likes WHERE photo_id IN (${q})`).bind(...ids),
          env.DB.prepare(`DELETE FROM photo_comments WHERE photo_id IN (${q})`).bind(...ids),
          env.DB.prepare(`DELETE FROM photos WHERE id IN (${q})`).bind(...ids),
        ]);
      }
    }
    return Response.json({ dry_run: !!b.dry_run, files_with_copies: groups, extra_copies: drop.length, removed: b.dry_run ? 0 : drop.length });
  }
  // 撮影日時をまとめて入れる(写真・動画のファイルに残っていたものを、scripts/album-dates.mjs が読んで送る)
  //   { album: アルバム名, items: [{ file_name, taken_at: 'YYYY-MM-DDTHH:MM:SS'(日本時間) }] }
  if (req.method === 'POST' && path === '/admin/album-import/taken') {
    const b: any = await req.json();
    const album = await env.DB.prepare(`SELECT id FROM albums WHERE title = ?`).bind(String(b.album ?? '')).first<{ id: number }>();
    if (!album) throw new ToolError(`アルバムが見つかりません: ${b.album}`);
    const items = (Array.isArray(b.items) ? b.items : []).filter((x: any) => x?.file_name && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(String(x.taken_at)));
    let updated = 0;
    for (let i = 0; i < items.length; i += 100) {
      const rs = await env.DB.batch(items.slice(i, i + 100).map((x: any) =>
        env.DB.prepare(`UPDATE photos SET taken_at = ? WHERE album_id = ? AND file_name = ?`).bind(toAt(x.taken_at), album.id, String(x.file_name))));
      updated += rs.reduce((n, r) => n + (r.meta.changes ?? 0), 0);
    }
    return Response.json({ ok: true, album: b.album, sent: items.length, updated });
  }
  if (req.method === 'POST' && path === '/admin/album-import/finish') {
    const b: any = await req.json();
    await env.DB.prepare(`UPDATE albums SET updated_at = coalesce(event_date || 'T12:00:00+09:00', updated_at) WHERE id = ?`).bind(Number(b.album_id)).run();
    const c = await env.DB.prepare(`SELECT count(*) AS ready FROM photos WHERE album_id = ? AND status = 'ready'`).bind(Number(b.album_id)).first<{ ready: number }>();
    return Response.json({ ok: true, ready: c?.ready ?? 0 });
  }
  return null;
}
