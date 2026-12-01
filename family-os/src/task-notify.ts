// タスクの知らせ: 依頼した人(作った人 = created_by)と担当の人に、動きを知らせる。
//
//   notifyTaskChange() … update_task のあとに呼ぶ。完了・中止・着手・期限の変更・担当の変更を、動かした本人以外に知らせる
//   runOverdueTasks()  … 毎朝7時: 期限を過ぎたタスクを、依頼した人に知らせる(担当の人には朝のまとめで出るので送らない)
//
// 家計のタスクは親にだけ知らせる。知らせ先は active な家族だけ。押すと、そのタスクを開く(#/tasks/<id>)。

import type { Env } from './types';
import { notify, notifySafe } from './notify';
import { addDays, todayJST } from './time';

export const taskUrl = (id: number) => `#/tasks/${id}`;

export interface TaskRow {
  id: number;
  title: string;
  department_id: string;
  assignee_id: number | null;
  created_by: number | null;
  due_date: string | null;
  status: string;
  progress: string | null;
}

async function recipients(env: Env, ids: (number | null | undefined)[], exclude: number | null, financeOnlyParents: boolean): Promise<number[]> {
  const want = [...new Set(ids.filter((x): x is number => typeof x === 'number' && x !== exclude))];
  if (!want.length) return [];
  return (await env.DB.prepare(
    `SELECT id FROM members WHERE status = 'active' ${financeOnlyParents ? `AND role = 'parent'` : ''} AND id IN (${want.map(() => '?').join(',')})`,
  ).bind(...want).all<{ id: number }>()).results.map((m) => m.id);
}

async function nameOf(env: Env, id: number | null | undefined): Promise<string | null> {
  if (!id) return null;
  return (await env.DB.prepare(`SELECT name FROM members WHERE id = ?`).bind(id).first<{ name: string }>())?.name ?? null;
}

const md = (d: string | null) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : 'なし');
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

// before: 直す前の行、after: 直したあとの行、actor: 直した人
export async function notifyTaskChange(env: Env, before: TaskRow, after: TaskRow, actor: { id: number; name: string }): Promise<void> {
  const fin = after.department_id === 'finance';
  const title = after.title;
  const url = taskUrl(after.id);
  const stamp = Date.now();
  // 依頼した人と担当の人(動かした本人は除く)
  const both = await recipients(env, [after.created_by, after.assignee_id], actor.id, fin);

  // 完了
  if (after.status === 'done' && before.status !== 'done') {
    const today = todayJST();
    const late = after.due_date && after.due_date < today ? `(期限 ${md(after.due_date)} から ${daysBetween(after.due_date, today)}日遅れ)` : after.due_date ? `(期限 ${md(after.due_date)})` : '';
    await notifySafe(env, both, { kind: 'task_done', title: `${actor.name}さんが完了: ${title}`, body: `完了しました${late}`, url, key: `task_done:${after.id}:${stamp}` });
    return;   // 完了と同時に直したこと(期限など)は知らせない
  }
  // 中止
  if (after.status === 'cancelled' && before.status !== 'cancelled') {
    await notifySafe(env, both, { kind: 'task_update', title: `${actor.name}さんが中止: ${title}`, body: '中止にしました', url, key: `task_cancel:${after.id}:${stamp}` });
    return;
  }
  // 完了・中止から戻した
  if (after.status === 'open' && before.status !== 'open') {
    await notifySafe(env, both, { kind: 'task_update', title: `${actor.name}さんが未完了に戻しました: ${title}`, body: null, url, key: `task_reopen:${after.id}:${stamp}` });
  }
  // 着手
  if (after.status === 'open' && after.progress === 'doing' && before.progress !== 'doing') {
    await notifySafe(env, both, { kind: 'task_update', title: `${actor.name}さんが着手: ${title}`, body: '進行中にしました', url, key: `task_doing:${after.id}:${stamp}` });
  }
  // 期限の変更(遅れる・早まる)
  if ((after.due_date ?? null) !== (before.due_date ?? null)) {
    const shift = before.due_date && after.due_date ? daysBetween(before.due_date, after.due_date) : 0;
    const word = shift > 0 ? `${shift}日延びました` : shift < 0 ? `${-shift}日早まりました` : '';
    await notifySafe(env, both, {
      kind: 'task_update', title: `${actor.name}さんが期限を変えました: ${title}`,
      body: `${md(before.due_date)} → ${md(after.due_date)}${word ? `(${word})` : ''}`, url, key: `task_due:${after.id}:${stamp}`,
    });
  }
  // 担当の変更: 新しい担当には「任された」、依頼した人には変更を
  if ((after.assignee_id ?? null) !== (before.assignee_id ?? null)) {
    const to = await nameOf(env, after.assignee_id);
    const newAssignee = await recipients(env, [after.assignee_id], actor.id, fin);
    await notifySafe(env, newAssignee, {
      kind: 'task_assigned', title: `${actor.name}さんからタスク`, body: `${title}${after.due_date ? `(期限 ${md(after.due_date)})` : ''}`, url, key: `task_assigned:${after.id}:${stamp}`,
    });
    const req = await recipients(env, [after.created_by], actor.id, fin);
    const rest = req.filter((id) => !newAssignee.includes(id));
    await notifySafe(env, rest, {
      kind: 'task_update', title: `${actor.name}さんが担当を変えました: ${title}`, body: `担当: ${to ?? 'なし'}`, url, key: `task_assignee:${after.id}:${stamp}`,
    });
  }
}

// ───────── 期限を過ぎたタスク(毎朝) ─────────
// 人に頼んだタスク(作った人 ≠ 担当)が期限を過ぎたら、頼んだ人に1回だけ知らせる(期限を変えたら、新しい期限でまた1回)。
// 古いものが一度に届かないよう、期限が直近3日のものだけを見る(dedupe_key で同じ期限は2回送らない)
export async function runOverdueTasks(env: Env): Promise<{ made: number }> {
  const today = todayJST();
  const rows = (await env.DB.prepare(
    `SELECT t.id, t.title, t.department_id, t.assignee_id, t.created_by, t.due_date, m.name AS assignee
     FROM tasks t JOIN members m ON m.id = t.assignee_id
     WHERE t.status = 'open' AND t.progress IS NOT 'someday' AND t.due_date < ? AND t.due_date >= ?
       AND t.created_by IS NOT NULL AND t.created_by <> t.assignee_id`,
  ).bind(today, addDays(today, -3)).all<{ id: number; title: string; department_id: string; assignee_id: number; created_by: number; due_date: string; assignee: string }>()).results;
  let made = 0;
  for (const t of rows) {
    const to = await recipients(env, [t.created_by], null, t.department_id === 'finance');
    if (!to.length) continue;
    const late = daysBetween(t.due_date, today);
    try {
      made += await notify(env, to, {
        kind: 'task_overdue', title: `${t.assignee}さんのタスクが期限を過ぎています`,
        body: `${t.title}(期限 ${md(t.due_date)}、${late}日遅れ)`, url: taskUrl(t.id), key: `task_overdue:${t.id}:${t.due_date}`,
      });
    } catch (e) { console.error('overdue notify failed', t.id, e); }
  }
  return { made };
}
