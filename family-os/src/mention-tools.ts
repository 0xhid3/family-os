import type { ToolSpec } from './types';
import { notifyThreadComment, PARENT_ONLY } from './feed';
import { SECRETARY } from './insight-reply';
import { afterMention, mentionsIn } from './mentions';
import { ToolError, type Handler, requireParent, isParent, S, str } from './toolkit';

// 道具の定義は tools.ts からだけ読む(ほかから読むと、読み込みの輪で tools.ts が先に動いて、ここがまだ空になる)
// どのコメント欄にも書く(家庭秘書の返信に使う)。src/mentions.ts
export const mentionToolSpecs: ToolSpec[] = [
  {
    name: 'reply_in_thread',
    description: 'コメント欄(th)にコメントを書く。th は task:<id>・insight:<id>・photo:<id>・feed:<種類>:<id>(メールのメモは feed:mail_received:<メールの id>)。comment.mention の依頼で返信するときは as_secretary: true(「家庭秘書」の名前で出る。代理のトークンからだけ)。本文の「@名前」の家族には知らせる。Markdown で表示される。',
    parameters: S({
      th: str('コメント欄'), body: str('コメント(Markdown)'),
      as_secretary: { type: 'boolean', description: '家庭秘書が自分で調べたこと・答え・まとめを書くときは true(LINE で頼まれて書くときも)。「家庭秘書」の名前で出る。家族が言ったことをそのまま残すときは付けない。代理のトークンからだけ使える' },
    }, ['th', 'body']),
  },
];

export const mentionHandlers: Record<string, Handler> = {
  async reply_in_thread(ctx, a) {
    const th = String(a.th ?? '');
    const m = th.match(/^(task|insight|photo):(\d{1,12})$|^feed:([a-z_]{1,40}):(\d{1,12})$/);
    if (!m) throw new ToolError('th は task:<id>・insight:<id>・photo:<id>・feed:<種類>:<id> の形で入れてください');
    const body = String(a.body ?? '').trim().slice(0, 4000);
    if (!body) throw new ToolError('コメントを入れてください');
    const secretary = a.as_secretary === true && ctx.via === 'delegate';
    const author = secretary ? SECRETARY : null;
    const me = ctx.me, env = ctx.env;
    let r: { id: number } | null;
    if (m[1] === 'task') {
      const t = await env.DB.prepare(`SELECT id, department_id FROM tasks WHERE id = ?`).bind(Number(m[2])).first<{ id: number; department_id: string }>();
      if (!t) throw new ToolError('タスクが見つかりません');
      if (t.department_id === 'finance' && !isParent(ctx)) throw new ToolError('家計のタスクは親だけです');
      r = await env.DB.prepare(`INSERT INTO task_comments (task_id, member_id, body, author) VALUES (?, ?, ?, ?) RETURNING id`).bind(t.id, me.id, body, author).first();
    } else if (m[1] === 'insight') {
      const i = await env.DB.prepare(`SELECT id, audience, department_id FROM insights WHERE id = ?`).bind(Number(m[2])).first<{ id: number; audience: string; department_id: string }>();
      if (!i) throw new ToolError('提案が見つかりません');
      if (!isParent(ctx) && (i.audience !== 'all' || i.department_id === 'finance')) throw new ToolError('この提案は見られません');
      r = await env.DB.prepare(`INSERT INTO insight_comments (insight_id, member_id, body, author) VALUES (?, ?, ?, ?) RETURNING id`).bind(i.id, secretary ? null : me.id, body, author).first();
    } else if (m[1] === 'photo') {
      if (!(await env.DB.prepare(`SELECT 1 FROM photos WHERE id = ? AND status = 'ready'`).bind(Number(m[2])).first())) throw new ToolError('写真が見つかりません');
      r = await env.DB.prepare(`INSERT INTO photo_comments (photo_id, member_id, body, author) VALUES (?, ?, ?, ?) RETURNING id`).bind(Number(m[2]), me.id, body.slice(0, 500), author).first();
    } else {
      if (PARENT_ONLY.has(m[3])) requireParent(ctx, 'このコメント欄');
      r = await env.DB.prepare(`INSERT INTO feed_comments (item_type, item_id, member_id, body, author) VALUES (?, ?, ?, ?, ?) RETURNING id`).bind(m[3], Number(m[4]), me.id, body, author).first();
    }
    const who = secretary ? { ...me, id: 0, name: SECRETARY } : me;
    const men = await mentionsIn(env, body);
    const { notified } = await afterMention(env, who, th, body, r!.id, men, { via: ctx.via, defer: ctx.defer, skipSecretary: true });
    await notifyThreadComment(env, who, th, body, r!.id, notified);
    return { ok: true, id: r!.id, ...(secretary ? { as: SECRETARY } : {}) };
  },
};
