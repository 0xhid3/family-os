import type { Env, Member } from './types';
import { isAdmin } from './toolkit';
import { sessionMember } from './web';

// 家族OSの名前とアイコン(右上のメニューの「名前とアイコン」から管理者が変える)。
//   名前は D1 の settings(brand)、アイコンは R2(PHOTOS)の brand/ に置く。家族ごとの値なのでリポジトリには置かない。
//   アイコンは家族の写真や絵になりうるので、ログインしている人にだけ出す(ログイン前の画面などには既定のロゴ)。
//   アイコンは画面で正方形に切って 512px の PNG にして送る。ファビコン・ホーム画面のアイコン・左上のロゴに使う。
//
//   GET    /brand/icon.png          アイコン(なければ既定のロゴ)
//   GET    /brand/manifest.webmanifest  ホーム画面に足すときの名前とアイコン
//   GET    /api/brand               { name, icon }
//   POST   /api/brand               { name }(管理者)
//   PUT    /api/brand/icon          本文が PNG・JPEG(管理者)
//   DELETE /api/brand/icon          既定のロゴに戻す(管理者)
export const DEFAULT_NAME = '家族OS';
type Stored = { name?: string; icon_key?: string };

async function stored(env: Env): Promise<Stored> {
  const v = (await env.DB.prepare(`SELECT value FROM settings WHERE key = 'brand'`).first<{ value: string }>())?.value;
  try { return v ? JSON.parse(v) : {}; } catch { return {}; }
}
async function store(env: Env, s: Stored) {
  await env.DB.prepare(`INSERT INTO settings (key, value) VALUES ('brand', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(JSON.stringify(s)).run();
}
const iconUrl = (key?: string) => (key ? `/brand/icon.png?v=${encodeURIComponent(key.split('/').pop() ?? '')}` : '/brand/icon.png');
export async function brandInfo(env: Env) {
  const s = await stored(env);
  return { name: s.name || DEFAULT_NAME, icon: iconUrl(s.icon_key), custom_icon: !!s.icon_key };
}

// /brand/* (ログインしていなくても呼ばれる)
export async function handleBrandAsset(req: Request, env: Env, path: string): Promise<Response | null> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return null;
  if (path === '/brand/icon.png') {
    const s = await stored(env);
    if (s.icon_key && (await sessionMember(env, req))) {
      const obj = await env.PHOTOS.get(s.icon_key);
      if (obj) {
        const versioned = new URL(req.url).searchParams.has('v');
        return new Response(obj.body, { headers: { 'content-type': obj.httpMetadata?.contentType ?? 'image/png', 'cache-control': versioned ? 'private, max-age=31536000, immutable' : 'private, max-age=300', vary: 'cookie', 'x-content-type-options': 'nosniff' } });
      }
    }
    const def = await env.ASSETS?.fetch(new Request(new URL('/logo-180.png', req.url)));
    return new Response(def?.body ?? null, { status: def?.ok ? 200 : 404, headers: { 'content-type': 'image/png', 'cache-control': 'private, max-age=300', vary: 'cookie' } });
  }
  if (path === '/brand/manifest.webmanifest') {
    const b = await brandInfo(env);
    return new Response(JSON.stringify({
      name: b.name, short_name: b.name, start_url: '/', scope: '/', display: 'standalone',
      background_color: '#f5f5f7', theme_color: '#ffffff', lang: 'ja',
      icons: [{ src: b.icon, sizes: '512x512', type: 'image/png', purpose: 'any' }, { src: b.icon, sizes: '180x180', type: 'image/png' }],
    }), { headers: { 'content-type': 'application/manifest+json', 'cache-control': 'private, max-age=300' } });
  }
  return null;
}

// /api/brand*(ログインした人。変えるのは管理者だけ)
export async function handleBrandApi(req: Request, env: Env, me: Member, path: string): Promise<Response | null> {
  if (path !== '/api/brand' && path !== '/api/brand/icon') return null;
  if (req.method === 'GET' && path === '/api/brand') return Response.json(await brandInfo(env));
  if (!isAdmin(me)) return Response.json({ error: '名前とアイコンを変えられるのは管理者だけです' }, { status: 403 });
  const s = await stored(env);
  if (req.method === 'POST' && path === '/api/brand') {
    const b = (await req.json().catch(() => ({}))) as { name?: string };
    const name = String(b.name ?? '').trim().slice(0, 20);
    await store(env, { ...s, name: name && name !== DEFAULT_NAME ? name : undefined });
    return Response.json(await brandInfo(env));
  }
  if (req.method === 'PUT' && path === '/api/brand/icon') {
    const type = (req.headers.get('content-type') ?? '').split(';')[0].trim();
    if (type !== 'image/png' && type !== 'image/jpeg') return Response.json({ error: 'PNG か JPEG の画像を送ってください' }, { status: 415 });
    const buf = await req.arrayBuffer();
    if (!buf.byteLength || buf.byteLength > 2 * 1024 * 1024) return Response.json({ error: '画像は2MBまでです' }, { status: 413 });
    const key = `brand/icon-${Date.now()}.${type === 'image/png' ? 'png' : 'jpg'}`;
    await env.PHOTOS.put(key, buf, { httpMetadata: { contentType: type } });
    await store(env, { ...s, icon_key: key });
    if (s.icon_key) await env.PHOTOS.delete(s.icon_key).catch(() => {});
    return Response.json(await brandInfo(env));
  }
  if (req.method === 'DELETE' && path === '/api/brand/icon') {
    if (s.icon_key) await env.PHOTOS.delete(s.icon_key).catch(() => {});
    await store(env, { ...s, icon_key: undefined });
    return Response.json(await brandInfo(env));
  }
  return null;
}
