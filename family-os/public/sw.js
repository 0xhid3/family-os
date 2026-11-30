// 家族OS の Service Worker。Web Push の通知を出すだけ(ページのキャッシュはしない)。
'use strict';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { title: '通知', body: e.data ? e.data.text() : '' }; }
  const url = typeof d.url === 'string' && d.url.startsWith('#/') ? d.url : '#/';
  e.waitUntil(Promise.all([
    self.registration.showNotification(d.title || '通知', {
      body: d.body || '',
      icon: '/brand/icon.png',
      badge: '/logo-64.png',
      tag: d.id ? `fos-${d.id}` : undefined,
      data: { url, id: d.id || null },
    }),
    // アプリのアイコンの数字(対応している端末だけ)
    typeof d.unread === 'number' && self.navigator.setAppBadge ? self.navigator.setAppBadge(d.unread).catch(() => {}) : null,
    // 開いている画面にベルの数を読み直してもらう
    self.clients.matchAll({ type: 'window' }).then((cs) => cs.forEach((c) => c.postMessage({ type: 'fos-notification' }))),
  ]));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const { url, id } = e.notification.data || {};
  // ログインのリンク(/login/…)は、そのページをそのまま開く
  if (typeof url === 'string' && url.startsWith('/login/')) { e.waitUntil(self.clients.openWindow(url)); return; }
  const target = `/${id ? `?read=${id}` : ''}${url || '#/'}`;
  e.waitUntil((async () => {
    const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of cs) {
      if (new URL(c.url).origin === self.location.origin) {
        await c.focus();
        c.postMessage({ type: 'fos-open', url: url || '#/', id: id || null });
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});
