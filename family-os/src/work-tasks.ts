// 家族の仕事のタスク。本人が経営OSなどから写し(sync_work_tasks)、家族OSのタスクの画面に並べる。
//   本人が画面か本人のトークン(MCP)で見るときだけ件名を出す。家族と、LINE の家庭秘書など代理の入口には「仕事」とだけ出す。
//   出すのは期限・開始日・進み具合・件数だけで、相手の名前・会社名・案件は出さない(件名に入っているので、件名ごと隠す)。
// 写すたびに、渡された一覧を今の全部として置き換える(済んだ・消えたタスクは消える)。重要の印は写し直しても残す。
import type { ToolSpec } from './types';
import { ToolError, type Ctx, type Handler, resolveMember, S, str, int } from './toolkit';
import { sqlNow } from './time';

const MAX = 300;
const PROGRESS: Record<string, 'someday' | 'todo' | 'doing'> = {
  someday: 'someday', todo: 'todo', doing: 'doing', 'いつかやる': 'someday', '未着手': 'todo', '進行中': 'doing',
};
const day = (v: unknown, what: string): string | null => {
  if (v == null || v === '') return null;
  const s = String(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s))) throw new ToolError(`${what}は YYYY-MM-DD で入れてください(${v})`);
  return s;
};
// 件名を見せてよいか: 本人が、画面か本人のトークンで見るときだけ
const canSee = (ctx: Ctx, memberId: number) => (ctx.via === 'web' || ctx.via === 'mcp') && memberId === ctx.me.id;

interface Row {
  id: number; member_id: number; member: string; source: string; ext_key: string; title: string;
  start_date: string | null; due_date: string | null; progress: string; waiting: number; important: number; first_seen_at: string;
}

export const workTaskToolSpecs: ToolSpec[] = [
  {
    name: 'sync_work_tasks',
    description: '自分の仕事のタスク(経営OSなど)を家族OSに写す。渡した一覧が今の未完了の全部で、渡さなかったものは済んだとして消す。件名は自分だけが見え、家族と LINE には「仕事」とだけ出る(期限・開始日・進み具合・件数は家族にも見える)。本人のトークンか画面からだけ使える。',
    parameters: S({
      source: str('どこのタスクか(省くと「経営OS」)'),
      tasks: {
        type: 'array', description: `未完了の仕事のタスクの全部(${MAX}件まで)`,
        items: {
          type: 'object', required: ['key', 'title'],
          properties: {
            key: str('元のタスクの番号(例 PM-1234)'), title: str('件名'),
            start_date: str('着手日 YYYY-MM-DD'), due_date: str('期日 YYYY-MM-DD'),
            progress: str('いつかやる・未着手・進行中(someday・todo・doing でもよい)'),
            waiting: { type: 'boolean', description: '相手の返事待ちなら true' },
          },
        },
      },
    }, ['tasks']),
  },
  {
    name: 'list_work_tasks',
    description: '家族の仕事のタスクを一覧する。件名は自分の分を画面か本人のトークンで見るときだけ出て、ほかは「仕事」と出る(masked)。どれくらい忙しいかを見るのに使う。',
    parameters: S({ member: str('だれの分か(省くと全員)') }),
  },
  {
    name: 'set_work_task',
    description: '自分の仕事のタスクに、重要の印を付ける・外す(優先順位の画面で、緊急×重要に分けるのに使う)。',
    parameters: S({ id: int('仕事のタスクの id'), important: { type: 'boolean', description: '重要なら true' } }, ['id', 'important']),
  },
];

export const workTaskHandlers: Record<string, Handler> = {
  async sync_work_tasks(ctx, a) {
    if (ctx.via !== 'web' && ctx.via !== 'mcp') throw new ToolError('仕事のタスクは、本人のトークンか画面からだけ写せます');
    const source = String(a.source ?? '経営OS').trim().slice(0, 40) || '経営OS';
    const list = Array.isArray(a.tasks) ? a.tasks : null;
    if (!list) throw new ToolError('tasks に仕事のタスクの一覧を渡してください(なければ空の一覧)');
    if (list.length > MAX) throw new ToolError(`一度に写せるのは ${MAX} 件までです`);
    const seen = new Set<string>();
    const rows: { key: string; title: string; start: string | null; due: string | null; progress: string; waiting: number }[] = list.map((t: any, i: number) => {
      const key = String(t?.key ?? '').trim().slice(0, 60), title = String(t?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!key || !title) throw new ToolError(`${i + 1}件目: key と title が要ります`);
      if (seen.has(key)) throw new ToolError(`番号 ${key} が2回あります`);
      seen.add(key);
      const start = day(t.start_date, `${key} の着手日`), due = day(t.due_date, `${key} の期日`);
      const progress = PROGRESS[String(t.progress ?? 'todo').trim()] ?? 'todo';
      return { key, title, start: start && due && start > due ? due : start, due, progress, waiting: t.waiting ? 1 : 0 };
    });
    const db = ctx.env.DB, me = ctx.me.id;
    const before = (await db.prepare(`SELECT count(*) AS n FROM work_tasks WHERE member_id = ? AND source = ?`).bind(me, source).first<{ n: number }>())?.n ?? 0;
    await db.batch([
      db.prepare(`DELETE FROM work_tasks WHERE member_id = ? AND source = ? AND ext_key NOT IN (SELECT value FROM json_each(?))`).bind(me, source, JSON.stringify([...seen])),
      ...rows.map((r: (typeof rows)[number]) => db.prepare(
        `INSERT INTO work_tasks (member_id, source, ext_key, title, start_date, due_date, progress, waiting) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (member_id, source, ext_key) DO UPDATE SET title = excluded.title, start_date = excluded.start_date, due_date = excluded.due_date,
           progress = excluded.progress, waiting = excluded.waiting, synced_at = ${sqlNow()}`,
      ).bind(me, source, r.key, r.title, r.start, r.due, r.progress, r.waiting)),
    ]);
    return { ok: true, source, count: rows.length, before, note: '件名は自分だけに見え、家族と LINE には「仕事」とだけ出ます' };
  },

  async list_work_tasks(ctx, a) {
    const who = a.member ? await resolveMember(ctx, a.member) : null;
    if (a.member && !who) throw new ToolError(`${a.member} という家族はいません`);
    const rows = (await ctx.env.DB.prepare(
      `SELECT w.*, m.name AS member FROM work_tasks w JOIN members m ON m.id = w.member_id
       WHERE m.status = 'active' ${who ? 'AND w.member_id = ?' : ''} ORDER BY w.due_date IS NULL, w.due_date, w.id LIMIT 1000`,
    ).bind(...(who ? [who.id] : [])).all<Row>()).results;
    return rows.map((r) => {
      const open = canSee(ctx, r.member_id);
      return {
        id: r.id, member: r.member, mine: r.member_id === ctx.me.id, masked: !open,
        title: open ? r.title : '仕事', key: open ? r.ext_key : null, source: open ? r.source : null,
        start_date: r.start_date, due_date: r.due_date, progress: r.progress, waiting: !!r.waiting,
        important: open ? !!r.important : false, first_seen: r.first_seen_at.slice(0, 10),
      };
    });
  },

  async set_work_task(ctx, a) {
    const r = await ctx.env.DB.prepare(`SELECT member_id FROM work_tasks WHERE id = ?`).bind(a.id).first<{ member_id: number }>();
    if (!r) throw new ToolError(`仕事のタスクの id ${a.id} は見つかりません`);
    if (r.member_id !== ctx.me.id) throw new ToolError('重要の印は、自分の仕事のタスクにだけ付けられます');
    await ctx.env.DB.prepare(`UPDATE work_tasks SET important = ? WHERE id = ?`).bind(a.important ? 1 : 0, a.id).run();
    return { ok: true };
  },
};
