// 提案(ルーティンの調べ物)のカードに出す画像。
// 出典のページの og:image(なければ twitter:image)を一度だけ探して insights.image_url に覚える。
// 画面は外の画像を直接読めない(CSP)ので、GET /api/insights/<id>/image で家族OSを通して出す。
import { readLimited } from './http';
import type { Env, Member } from './types';

const UA = 'Mozilla/5.0 (compatible; family-os/1.0)';

// 外のサーバーが返す Content-Type は信じない。決まった画像の形式だけを通し、返すときもこちらで付け直す
// (「image/png, text/html」や「image/SVG+xml」のような値で、同じオリジンに HTML や SVG を置かれないように)
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];
export function imageType(raw: string | null | undefined): string | null {
  const t = String(raw ?? '').split(/[;,]/)[0].trim().toLowerCase();
  return IMAGE_TYPES.includes(t) && !String(raw).includes(',') ? t : null;
}
const imageHeaders = (type: string) => ({
  'content-type': type, 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff',
  'content-security-policy': "sandbox; default-src 'none'",
});

export async function findOgImage(pageUrl: string): Promise<string | null> {
  if (!/^https:\/\//.test(pageUrl)) return null;
  try {
    const res = await fetch(pageUrl, { headers: { 'user-agent': UA, accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(6000) });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('html')) return null;
    const html = new TextDecoder().decode(await readLimited(res, 400_000, true) ?? new Uint8Array(0));
    const meta = (prop: string) => {
      const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*>`, 'i');
      const tag = html.match(re)?.[0];
      return tag?.match(/content=["']([^"']+)["']/i)?.[1] ?? null;
    };
    const raw = meta('og:image:secure_url') ?? meta('og:image') ?? meta('twitter:image') ?? meta('twitter:image:src');
    if (!raw) return null;
    const abs = new URL(raw.replace(/&amp;/g, '&'), res.url).toString();
    return abs.startsWith('https://') ? abs : null;
  } catch { return null; }
}

// まだ探していなければ探して覚える。見つかった画像の URL を返す
export async function ensureInsightImage(env: Env, row: { id: number; links: string | null; image_url: string | null; image_checked: number }) {
  if (row.image_checked) return row.image_url;
  let found: string | null = null;
  try {
    const links = (JSON.parse(row.links || '[]') as { url?: string }[]).map((l) => l.url).filter((u): u is string => !!u).slice(0, 3);
    for (const u of links) { found = await findOgImage(u); if (found) break; }
  } catch { /* links が壊れていても進める */ }
  await env.DB.prepare(`UPDATE insights SET image_url = ?, image_checked = 1 WHERE id = ?`).bind(found, row.id).run();
  return found;
}

// GET /api/insights/<id>/image
export async function insightImage(env: Env, me: Member, id: number): Promise<Response> {
  const row = await env.DB.prepare(`SELECT id, links, image_url, image_checked, image_key, audience, department_id,
    (SELECT photo_id FROM insight_photos WHERE insight_id = insights.id ORDER BY position LIMIT 1) AS first_photo FROM insights WHERE id = ?`).bind(id).first<any>();
  if (!row) return new Response('not found', { status: 404 });
  if (me.role !== 'parent' && (row.audience !== 'all' || row.department_id === 'finance')) return new Response('forbidden', { status: 403 });
  // アルバムの写真を付けた提案(思い出など)は、1枚目のサムネイル(なければ写真そのもの)を出す
  const first = Number(row.first_photo ?? 0);
  if (first) {
    const p = await env.DB.prepare(`SELECT kind, r2_key, thumb_key, size FROM photos WHERE id = ? AND status = 'ready'`).bind(first).first<{ kind: string; r2_key: string; thumb_key: string | null; size: number }>();
    const key = p?.thumb_key ?? (p?.kind === 'image' && p.size <= 8 * 1024 * 1024 ? p.r2_key : null);
    const obj = key ? await env.PHOTOS.get(key) : null;
    const type = imageType(obj?.httpMetadata?.contentType ?? 'image/jpeg');
    if (obj && type) return new Response(obj.body, { headers: imageHeaders(type) });
  }
  // 残した提案は、R2 に保存した画像を出す
  if (row.image_key) {
    const obj = await env.PHOTOS.get(row.image_key);
    const type = imageType(obj?.httpMetadata?.contentType ?? 'image/jpeg');
    if (obj && type) return new Response(obj.body, { headers: imageHeaders(type) });
  }
  const url = await ensureInsightImage(env, row);
  if (!url) return new Response('no image', { status: 404, headers: { 'cache-control': 'private, max-age=3600' } });
  try {
    const img = await fetch(url, { headers: { 'user-agent': UA, accept: 'image/*' }, signal: AbortSignal.timeout(8000), cf: { cacheEverything: true, cacheTtl: 86400 } } as RequestInit);
    const type = imageType(img.headers.get('content-type'));
    const len = Number(img.headers.get('content-length') ?? 0);
    if (!img.ok || !type || len > 8 * 1024 * 1024) return new Response('no image', { status: 404 });
    return new Response(img.body, { headers: imageHeaders(type) });
  } catch { return new Response('no image', { status: 404 }); }
}
