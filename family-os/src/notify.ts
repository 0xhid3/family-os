// 通知: 画面のベルに出し、Web Push で端末にも届ける。LINE の push(月の通数に数えられる)は使わない。
//
//   notify()          … 通知を作る。同じ dedupe_key は2回作らない。作ったら購読している端末に送る
//                       人ごとの設定(src/prefs.ts)で、出さない・ベルだけ にできる
//   runMorning()      … 毎朝7時: 1人1通の「今日のまとめ」
//   runDueReminders() … 10分ごと: 時刻が来たリマインド(reminders)を通知にする
//
// Web Push の鍵(VAPID_PUBLIC_KEY・VAPID_PRIVATE_KEY)がなければ、ベルに出すだけにする。

import type { Env, Member } from './types';
import { nowJST, todayJST } from './time';
import { sendWebPush, type VapidKeys } from './webpush';
import { digestParts } from './reminders';
import { notifyLevels } from './prefs';

export interface NewNotification {
  kind: string;
  title: string;
  body?: string | null;
  url?: string | null;
  key?: string | null; // dedupe_key
}

export function vapidKeys(env: Env): VapidKeys | null {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return null;
  const subject = env.VAPID_SUBJECT || env.APP_URL || 'mailto:admin@example.com';
  return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject };
}

export async function notify(env: Env, memberIds: number[], n: NewNotification): Promise<number> {
  let made = 0;
  const ids = [...new Set(memberIds)];
  const levels = await notifyLevels(env, ids, n.kind);
  for (const memberId of ids) {
    const level = levels.get(memberId) ?? 'push';
    if (level === 'off') continue;
    const row = await env.DB.prepare(
      `INSERT INTO notifications (member_id, kind, title, body, url, dedupe_key) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (member_id, dedupe_key) DO NOTHING RETURNING id`,
    ).bind(memberId, n.kind, n.title.slice(0, 200), n.body ? n.body.slice(0, 2000) : null, n.url ?? null, n.key ?? null)
      .first<{ id: number }>();
    if (!row) continue;
    made++;
    if (level === 'bell') continue;
    // Web Push は暗号化したあとで4KBまで。長い本文(朝のまとめなど)は切り詰めて送る(画面のベルには全文が残る)
    await pushTo(env, memberId, { id: row.id, title: cutBytes(n.title, 300), body: cutBytes(n.body ?? '', 2400), url: n.url ?? '#/' });
  }
  return made;
}

// UTF-8 で max バイトまでに切り詰める(切ったときは … を付ける)
export function cutBytes(text: string, max: number): string {
  const enc = new TextEncoder();
  if (enc.encode(text).length <= max) return text;
  let out = '', bytes = 3;   // 3 は … の分
  for (const ch of text) { const n = enc.encode(ch).length; if (bytes + n > max) break; out += ch; bytes += n; }
  return out + '…';
}

// 道具の中から呼ぶとき用。通知に失敗しても道具そのものは失敗させない
export async function notifySafe(env: Env, memberIds: number[], n: NewNotification): Promise<void> {
  try { await notify(env, memberIds, n); } catch (e) { console.error('notify failed', n.kind, e); }
}

async function pushTo(env: Env, memberId: number, data: { id: number; title: string; body: string; url: string }) {
  const keys = vapidKeys(env);
  if (!keys) return;
  const subs = (await env.DB.prepare(`SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE member_id = ?`)
    .bind(memberId).all<{ id: number; endpoint: string; p256dh: string; auth: string }>()).results;
  // 未読の数(アプリのアイコンのバッジに使う)
  const unread = (await env.DB.prepare(`SELECT count(*) AS n FROM notifications WHERE member_id = ? AND read_at IS NULL`)
    .bind(memberId).first<{ n: number }>())?.n ?? 0;
  let delivered = false;
  for (const s of subs) {
    try {
      const r = await sendWebPush(s, { ...data, unread }, keys);
      if (r.ok) {
        delivered = true;
        await env.DB.prepare(`UPDATE push_subscriptions SET last_ok_at = ?, fail_count = 0 WHERE id = ?`).bind(new Date().toISOString(), s.id).run();
      } else if (r.status === 404 || r.status === 410) {
        // 端末で通知を切った・アプリを消した
        await env.DB.prepare(`DELETE FROM push_subscriptions WHERE id = ?`).bind(s.id).run();
      } else {
        console.error('push rejected', s.id, r.status);
        await failed(env, s.id);
      }
    } catch (e) {
      console.error('push failed', s.id, e);
      await failed(env, s.id);
    }
  }
  if (delivered) await env.DB.prepare(`UPDATE notifications SET pushed_at = ? WHERE id = ?`).bind(new Date().toISOString(), data.id).run();
}

// 続けて失敗した購読(10回)は消す
async function failed(env: Env, id: number) {
  await env.DB.prepare(`UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = ?`).bind(id).run();
  await env.DB.prepare(`DELETE FROM push_subscriptions WHERE id = ? AND fail_count >= 10`).bind(id).run();
}

export async function hasPush(env: Env, memberId: number): Promise<boolean> {
  return !!(await env.DB.prepare(`SELECT 1 FROM push_subscriptions WHERE member_id = ? LIMIT 1`).bind(memberId).first());
}

// ───────── 朝のまとめ ─────────
export async function runMorning(env: Env): Promise<{ made: number }> {
  const today = todayJST();
  const members = (await env.DB.prepare(`SELECT * FROM members WHERE status = 'active'`).all<Member>()).results;
  let made = 0;
  // 月のはじめは、前の月のアルバムのふりかえりも届ける
  if (today.endsWith('-01')) made += await albumMonthRecap(env, today, members.map((m) => m.id)).catch((e) => { console.error('album recap failed', e); return 0; });
  for (const m of members) {
    try {
      const parts = await digestParts(env, m, today);
      if (!parts.length) continue;
      const [, mo, d] = today.split('-').map(Number);
      made += await notify(env, [m.id], {
        kind: 'digest', title: `今日のまとめ(${mo}/${d})`, body: parts.join('\n\n'), url: '#/tasks', key: `digest:${today}`,
      });
    } catch (e) {
      console.error('morning failed', m.id, e);
    }
  }
  return { made };
}

// 前の月に残した写真・動画の数と、いちばんいいねが多かった写真を知らせる(撮影日で数える。撮影日がなければ上げた日)
export async function albumMonthRecap(env: Env, today: string, memberIds: number[]): Promise<number> {
  const [y, m] = today.split('-').map(Number);
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  const when = `substr(coalesce(p.taken_at, datetime(p.created_at, '+9 hours')), 1, 7)`;
  const c = await env.DB.prepare(
    `SELECT sum(p.kind = 'image') AS images, sum(p.kind = 'video') AS videos, count(DISTINCT p.album_id) AS albums FROM photos p WHERE p.status = 'ready' AND ${when} = ?`,
  ).bind(prev).first<{ images: number | null; videos: number | null; albums: number }>();
  const images = c?.images ?? 0, videos = c?.videos ?? 0;
  if (!images && !videos) return 0;
  const top = await env.DB.prepare(
    `SELECT p.id, p.album_id, a.title, (SELECT count(*) FROM photo_likes l WHERE l.photo_id = p.id) AS likes
     FROM photos p JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready' AND ${when} = ? ORDER BY likes DESC, p.id DESC LIMIT 1`,
  ).bind(prev).first<{ id: number; album_id: number; title: string; likes: number }>();
  const mo = Number(prev.slice(5));
  const counts = [images ? `写真${images}枚` : '', videos ? `動画${videos}本` : ''].filter(Boolean).join('・');
  const best = top && top.likes > 0 ? `いちばんいいねが多かったのは「${top.title}」の写真(♥${top.likes})です。` : top ? `「${top.title}」などに残っています。` : '';
  return notify(env, memberIds, {
    kind: 'album_month', title: `${mo}月のアルバムのふりかえり`,
    body: `${mo}月は${counts}を残しました(アルバム${c?.albums ?? 0}冊)。${best}`,
    url: top ? `#/albums/${top.album_id}/${top.id}` : '#/albums', key: `album_month:${prev}`,
  });
}

// ───────── 時刻を決めたリマインド ─────────
export async function runDueReminders(env: Env): Promise<{ sent: number }> {
  const now = nowJST().toISOString().slice(0, 16); // 日本時間 YYYY-MM-DDTHH:MM
  const due = (await env.DB.prepare(
    `SELECT id, member_id, text, url FROM reminders WHERE status = 'pending' AND remind_at <= ? ORDER BY remind_at LIMIT 100`,
  ).bind(now).all<{ id: number; member_id: number; text: string; url: string | null }>()).results;
  let sent = 0;
  for (const r of due) {
    // 重なって動いても1回だけ送る
    const claimed = await env.DB.prepare(`UPDATE reminders SET status = 'sent', sent_at = ? WHERE id = ? AND status = 'pending'`)
      .bind(new Date().toISOString(), r.id).run();
    if (!claimed.meta.changes) continue;
    sent += await notify(env, [r.member_id], { kind: 'reminder', title: 'リマインド', body: r.text, url: r.url ?? '#/', key: `reminder:${r.id}` });
  }
  return { sent };
}
