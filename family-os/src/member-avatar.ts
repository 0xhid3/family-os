import type { Env, Member } from './types';
import { isAdmin } from './toolkit';

// 家族のアイコン。
//   画像は R2(PHOTOS)の avatars/<member id>/<時刻>.<拡張子> に置き、members.avatar_key で指す。
//   画面で正方形に切って小さくしてから送る(256px の JPEG)。ここでは種類と大きさだけ確かめる。
//   変えられるのは本人と管理者(LINE を持たない子のアイコンは管理者が入れる)。見るのは家族みんな。
//
//   GET    /api/members/:id/avatar   画像(URL に ?v= を付けて呼ぶので、長くキャッシュしてよい)
//   PUT    /api/members/:id/avatar   本文が画像(image/jpeg・png・webp、1MB まで) → { avatar }
//   DELETE /api/members/:id/avatar   消す

const TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const MAX = 1024 * 1024;

export const avatarUrl = (id: number, key: string | null | undefined) =>
  key ? `/api/members/${id}/avatar?v=${encodeURIComponent(key.split('/').pop() ?? '')}` : null;

export async function handleAvatarApi(req: Request, env: Env, me: Member, path: string): Promise<Response | null> {
  const m = path.match(/^\/api\/members\/(\d+)\/avatar$/);
  if (!m) return null;
  const id = Number(m[1]);
  const row = await env.DB.prepare(`SELECT id, avatar_key FROM members WHERE id = ? AND status = 'active'`).bind(id).first<{ id: number; avatar_key: string | null }>();
  if (!row) return Response.json({ error: '家族が見つかりません' }, { status: 404 });

  if (req.method === 'GET') {
    const obj = row.avatar_key ? await env.PHOTOS.get(row.avatar_key) : null;
    if (!obj) return new Response('no avatar', { status: 404, headers: { 'cache-control': 'private, max-age=60' } });
    return new Response(obj.body, { headers: { 'content-type': obj.httpMetadata?.contentType ?? 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' } });
  }

  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return Response.json({ error: 'forbidden' }, { status: 403 });
  if (me.id !== id && !isAdmin(me)) return Response.json({ error: 'アイコンを変えられるのは本人と管理者だけです' }, { status: 403 });

  if (req.method === 'PUT') {
    const type = (req.headers.get('content-type') ?? '').split(';')[0].trim();
    const ext = TYPES[type];
    if (!ext) return Response.json({ error: 'JPEG・PNG・WebP の画像を送ってください' }, { status: 415 });
    const buf = await req.arrayBuffer();
    if (!buf.byteLength || buf.byteLength > MAX) return Response.json({ error: '画像は1MBまでです' }, { status: 413 });
    const key = `avatars/${id}/${Date.now()}.${ext}`;
    await env.PHOTOS.put(key, buf, { httpMetadata: { contentType: type } });
    await env.DB.prepare(`UPDATE members SET avatar_key = ? WHERE id = ?`).bind(key, id).run();
    if (row.avatar_key) await env.PHOTOS.delete(row.avatar_key).catch(() => {});
    return Response.json({ ok: true, avatar: avatarUrl(id, key) });
  }
  if (req.method === 'DELETE') {
    if (row.avatar_key) await env.PHOTOS.delete(row.avatar_key).catch(() => {});
    await env.DB.prepare(`UPDATE members SET avatar_key = NULL WHERE id = ?`).bind(id).run();
    return Response.json({ ok: true, avatar: null });
  }
  return null;
}
