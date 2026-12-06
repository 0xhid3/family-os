// 予定のメモに書いた段取り(だれが何時に何をするか)を、その日の前の晩と朝に届ける。
//   朝のまとめ(src/reminders.ts の digestParts)… 今日の予定に、メモの段取りを8行まで添える
//   前の晩 20時(runEveningPlan)            … 明日の予定のうちメモのあるものを、メモの全文で親に届ける
// 親には、自分が参加者でなくても、メモのある家族の予定を出す。だれかが出かける日に、家に残る側が段取りを知らないままにならないように。
// 出かける人の帰りの時刻が予定にないときは、そのことも書き添える(残る側が「何時まで?」と聞かなくてすむように)。

import type { Env, Member } from './types';
import { addDays, dayAfter, nowJST, todayJST, weekdayOf } from './time';
import { LISTED } from './event-people';
import { notify } from './notify';

interface DayEvent {
  id: number; title: string; starts_at: string; ends_at: string | null; location: string | null;
  driver_id: number | null; notes: string | null; pids: string | null;
}

// その人のその日の予定。参加者か送迎の担当の予定と、親ならメモのある家族の予定
export async function dayEvents(env: Env, m: Member, date: string): Promise<DayEvent[]> {
  const parent = m.role === 'parent';
  return (await env.DB.prepare(
    `SELECT e.id, e.title, e.starts_at, e.ends_at, e.location, e.driver_id, e.notes,
            (SELECT group_concat(member_id) FROM event_participants WHERE event_id = e.id) AS pids
     FROM events e
     WHERE e.starts_at >= ? AND e.starts_at < ? ${parent ? '' : `AND e.department_id <> 'finance'`}
       AND (e.driver_id = ? OR ${LISTED('e')} ${parent ? `OR trim(coalesce(e.notes, '')) <> ''` : ''})
     ORDER BY e.starts_at`,
  ).bind(date, dayAfter(date), m.id, m.id).all<DayEvent>()).results;
}

// メモを段取りの行に分ける。「 / 」や「→」でつないだ1行のメモも、1つずつの行にする。
// AI が書き添える出どころ(「2026-11-30 LINE ○○発言より」)は省き、「2026-11-30 LINE ○○: …」は「○○: …」にする
export function planLines(notes: string | null): string[] {
  if (!notes) return [];
  return notes.replace(/\r\n?/g, '\n').split(/\n| \/ /)
    .map((s) => s.replace(/[。\s]*\d{4}-\d{2}-\d{2} ?LINE ?\S+?発言より[。]?/g, '').replace(/^\d{4}-\d{2}-\d{2} ?LINE ?(\S+?)[:：]\s*/, '$1: ').trim())
    .flatMap((s) => { const p = s.split(/\s*→\s*/); return p.length > 2 ? p : [s]; })
    .map((s) => s.replace(/[。、\s]+$/, '').trim())
    .filter(Boolean);
}

const cut = (s: string, n: number) => ([...s].length > n ? [...s].slice(0, n).join('') + '…' : s);

// 予定1件の見出しと段取り。full なら全部、そうでなければ8行まで(1行40文字まで)
export function eventBlock(e: DayEvent, m: Member, members: Map<number, Member>, full: boolean): string {
  const time = e.starts_at.length > 10 ? e.starts_at.slice(11, 16) + ' ' : '';
  const head = `・${time}${e.title}${e.location && !e.title.includes(e.location) ? `(${e.location})` : ''}${e.driver_id === m.id ? ' ※送迎担当' : ''}`;
  let lines = planLines(e.notes);
  if (!full && lines.length > 8) lines = [...lines.slice(0, 8).map((l) => cut(l, 40)), `ほか${lines.length - 8}行(予定のメモ)`];
  else if (!full) lines = lines.map((l) => cut(l, 40));
  // ほかの親が出かける予定で、帰りの時刻がないとき
  const ids = (e.pids ?? '').split(',').map(Number).filter(Boolean);
  const goers = ids.map((id) => members.get(id)).filter((x): x is Member => !!x);
  if (e.starts_at.length > 10 && !e.ends_at && goers.length && !ids.includes(m.id) && goers.every((g) => g.role === 'parent')) {
    lines.push(`※ ${goers.map((g) => g.name).join('・')}の帰りの時刻は、まだ予定に入っていません`);
  }
  return [head, ...lines.map((l) => `　${l}`)].join('\n');
}

async function activeMembers(env: Env): Promise<Member[]> {
  return (await env.DB.prepare(`SELECT * FROM members WHERE status = 'active'`).all<Member>()).results;
}

// 前の晩の「明日の段取り」の本文。メモのある予定がなければ null
export async function eveningPlanBody(env: Env, m: Member, date: string, members?: Member[]): Promise<string | null> {
  const all = members ?? await activeMembers(env);
  const byId = new Map(all.map((x) => [x.id, x]));
  const events = (await dayEvents(env, m, date)).filter((e) => planLines(e.notes).length);
  if (!events.length) return null;
  return events.map((e) => eventBlock(e, m, byId, true)).join('\n\n');
}

// 毎晩20時(10分ごとの cron のうち 20:00〜20:09 の回)。明日の予定のうちメモのあるものを、親1人1通で届ける。同じ日は2回作らない
export async function runEveningPlan(env: Env, opts: { force?: boolean } = {}): Promise<{ made: number }> {
  const now = nowJST();
  if (!opts.force && !(now.getUTCHours() === 20 && now.getUTCMinutes() < 10)) return { made: 0 };
  const date = addDays(todayJST(), 1);
  const members = await activeMembers(env);
  const [, mo, d] = date.split('-').map(Number);
  let made = 0;
  for (const m of members.filter((x) => x.role === 'parent')) {
    try {
      const body = await eveningPlanBody(env, m, date, members);
      if (!body) continue;
      made += await notify(env, [m.id], {
        kind: 'plan', title: `明日の段取り(${mo}/${d} ${weekdayOf(date)})`, body, url: '#/calendar', key: `plan:${date}`,
      });
    } catch (e) {
      console.error('evening plan failed', m.id, e);
    }
  }
  return { made };
}
