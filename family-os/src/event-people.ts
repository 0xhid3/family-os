// 予定の参加者と時刻を DB に書く・読むときの決まり(docs/db.md)
//   参加者は event_participants(予定と人の組)。家族全員の予定は events.for_all = 1 で、参加者の行は持たない。
//   画面と AI には今までどおり participant_ids(JSON の配列。空なら全員)で返す。
//   starts_at・ends_at は、終日なら日付('YYYY-MM-DD')、時刻があれば日本時間の RFC 3339。
import type { Env } from './types';
import { toAt } from './time';

// SELECT に入れる participant_ids(e は予定の表の別名)
export const PARTICIPANT_IDS = (e = 'e') => `(SELECT json_group_array(member_id) FROM event_participants WHERE event_id = ${e}.id) AS participant_ids`;

// その人が参加する予定か(全員の予定も入る)
export const JOINS = (e: string) => `(${e}.for_all = 1 OR EXISTS (SELECT 1 FROM event_participants WHERE event_id = ${e}.id AND member_id = ?))`;
// その人が参加者として名前のある予定か(全員の予定は入らない)
export const LISTED = (e: string) => `EXISTS (SELECT 1 FROM event_participants WHERE event_id = ${e}.id AND member_id = ?)`;

// 参加者を置き直す文(batch に入れる)。空なら全員の予定にする
export function setParticipants(env: Env, eventId: number, ids: number[]): D1PreparedStatement[] {
  const uniq = [...new Set(ids)];
  return [
    env.DB.prepare(`DELETE FROM event_participants WHERE event_id = ?`).bind(eventId),
    ...uniq.map((m) => env.DB.prepare(`INSERT INTO event_participants (event_id, member_id) VALUES (?, ?)`).bind(eventId, m)),
    env.DB.prepare(`UPDATE events SET for_all = ? WHERE id = ?`).bind(uniq.length ? 0 : 1, eventId),
  ];
}

// participant_ids(JSON の文字列)を id の配列に
export function idsOf(v: unknown): number[] {
  try { const a = JSON.parse(String(v ?? '[]')); return Array.isArray(a) ? a.map(Number).filter(Number.isInteger) : []; } catch { return []; }
}

// 予定の時刻を DB の形にする。日付だけならそのまま、時刻があれば日本時間の RFC 3339。読めなければ null
export function eventTime(v: unknown): string | null {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return Number.isNaN(Date.parse(s)) ? null : s;
  return toAt(s);
}
