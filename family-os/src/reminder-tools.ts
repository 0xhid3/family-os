// 時刻を決めたリマインド(「明日15時に〇〇」)の道具。
// 登録だけを LINE の家庭秘書・MCP・画面から行い、知らせるのは家族OSの cron(10分ごと)。
// 知らせは画面のベルと Web Push で届く(LINE の push は使わない)。
import type { ToolSpec } from './types';
import { minuteOf, nowAt, toAt } from './time';
import { ToolError, type Handler, isParent, resolveMember, getRow, col, S, str, int } from './toolkit';

const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

export const reminderToolSpecs: ToolSpec[] = [
  {
    name: 'add_reminder',
    description: '時刻を決めたリマインドを登録する(家族みんな)。「明日15時に〇〇リマインドして」「金曜の朝8時に〇〇を思い出させて」と頼まれたら使う。時刻になると、相手の画面のベル(と通知を許可した端末)に届く(10分ごとに見るので最大10分遅れる)。LINE には送らない。タスクのリマインドなら task_id を入れる(知らせを押すとそのタスクが開く)。',
    parameters: S({
      text: str('知らせる文(例: 保育園の書類を出す)'),
      at: str('知らせる日時。日本時間の YYYY-MM-DDTHH:MM'),
      for: { type: 'array', items: { type: 'string' }, description: '知らせる家族の名前(省略すると自分)' },
      task_id: int('関係するタスクの id(list_tasks で調べる)。入れると、知らせを押したときにそのタスクが開く'),
      url: str('押したときに開く画面(#/tasks など。省略可。task_id があればそちらを使う)'),
    }, ['text', 'at']),
  },
  {
    name: 'list_reminders',
    description: 'これから知らせるリマインドを一覧する。親は家族全員の分、子は自分あて・自分が作った分。',
    parameters: S({ include_sent: { type: 'boolean', description: '知らせ済みも含める(直近30件)' } }),
  },
  {
    name: 'cancel_reminder',
    description: 'リマインドを取り消す。自分あて・自分が作ったものは誰でも、それ以外は親だけ。',
    parameters: S({ id: int('リマインドの id') }, ['id']),
  },
];

export const reminderHandlers: Record<string, Handler> = {
  async add_reminder(ctx, a) {
    const text = String(a.text ?? '').trim().slice(0, 500);
    if (!text) throw new ToolError('text に知らせる文を入れてください');
    const raw = String(a.at ?? '').trim();
    const at = AT.test(raw) ? toAt(raw) : null;
    if (!at) throw new ToolError('at は日本時間の YYYY-MM-DDTHH:MM で渡してください');
    if (minuteOf(at) < minuteOf(nowAt())) throw new ToolError(`${raw} はもう過ぎています`);
    const names: unknown[] = Array.isArray(a.for) && a.for.length ? a.for : ['自分'];
    const ids: number[] = [];
    for (const n of names) { const m = await resolveMember(ctx, n); if (m && !ids.includes(m.id)) ids.push(m.id); }
    let url = typeof a.url === 'string' && a.url.startsWith('#/') ? a.url.slice(0, 200) : null;
    if (a.task_id != null && a.task_id !== '') {
      const t = await getRow<{ id: number }>(ctx.env, 'tasks', Number(a.task_id));
      url = `#/tasks/${t.id}`;
    } else if (!url) {
      // task_id がなくても、文に名前が入っているやりかけのタスクが1つだけなら、そのタスクに結び付ける
      const hits = (await ctx.env.DB.prepare(
        `SELECT id FROM tasks WHERE status = 'open' AND length(title) >= 4 AND instr(?, title) > 0 LIMIT 2`,
      ).bind(text).all<{ id: number }>()).results;
      if (hits.length === 1) url = `#/tasks/${hits[0].id}`;
    }
    const made: number[] = [];
    for (const id of ids) {
      const r = await ctx.env.DB.prepare(
        `INSERT INTO reminders (member_id, text, remind_at, url, created_by) VALUES (?, ?, ?, ?, ?) RETURNING id`,
      ).bind(id, text, at, url, ctx.me.id).first<{ id: number }>();
      made.push(r!.id);
    }
    return { ok: true, ids: made, at, ...(url ? { opens: url } : {}) };
  },

  async list_reminders(ctx, a) {
    const where = [a.include_sent ? `r.status <> 'cancelled'` : `r.status = 'pending'`];
    const binds: unknown[] = [];
    if (!isParent(ctx)) { where.push('(r.member_id = ? OR r.created_by = ?)'); binds.push(ctx.me.id, ctx.me.id); }
    return (await ctx.env.DB.prepare(
      `SELECT r.id, r.text, r.remind_at, r.status, ${col('r.member_id', 'for')}, ${col('r.created_by', 'created_by')}, r.sent_at
       FROM reminders r WHERE ${where.join(' AND ')} ORDER BY ${a.include_sent ? 'r.remind_at DESC' : 'r.remind_at'} LIMIT ${a.include_sent ? 30 : 100}`,
    ).bind(...binds).all()).results;
  },

  async cancel_reminder(ctx, a) {
    const r = await getRow(ctx.env, 'reminders', a.id);
    if (!isParent(ctx) && r.member_id !== ctx.me.id && r.created_by !== ctx.me.id) throw new ToolError('このリマインドは取り消せません');
    if (r.status !== 'pending') throw new ToolError(`このリマインドはすでに ${r.status === 'sent' ? '知らせ済み' : '取り消し済み'}です`);
    await ctx.env.DB.prepare(`UPDATE reminders SET status = 'cancelled' WHERE id = ?`).bind(r.id).run();
    return { ok: true };
  },
};
