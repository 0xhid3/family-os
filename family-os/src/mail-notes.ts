import type { Env, Member, ToolSpec } from './types';
import { notifyThreadComment } from './feed';
import { SECRETARY } from './insight-reply';
import { afterMention, mentionsIn } from './mentions';
import { ToolError, type Handler, requireParent, S, str, int } from './toolkit';

// メールのメモ: 家族がメールに残すひとこと(「来月払う」「これ要る？」など)。親だけ(メールは親だけが見る)。
// タイムラインのメールの投稿のコメント欄(feed_comments の item_type 'mail_received'、item_id はメールの id)と同じ所にしまう。
// メモに「@家庭秘書」と書くと、家庭秘書が返信する(ほかのコメント欄と同じメンション。src/mentions.ts)。
// 家庭秘書は reply_in_thread(または add_mail_note)を as_secretary: true で呼んで書き戻す(「家庭秘書」の名前で出る。member_id は頼んだ家族)。
const TYPE = 'mail_received';
const th = (mailId: number) => `feed:${TYPE}:${mailId}`;

export type MailNote = { id: number; by: string | null; body: string; created_at: string };
export async function mailNotes(env: Env, mailId: number): Promise<MailNote[]> {
  return (await env.DB.prepare(
    `SELECT c.id, COALESCE(c.author, m.name) AS by, c.body, c.created_at FROM feed_comments c LEFT JOIN members m ON m.id = c.member_id
     WHERE c.item_type = ? AND c.item_id = ? ORDER BY c.id`,
  ).bind(TYPE, mailId).all<MailNote>()).results;
}

type Opts = { via?: string; secretary?: boolean; defer?: (p: Promise<unknown>) => void };
export async function addMailNote(env: Env, me: Member, mailId: number, text: string, o: Opts = {}): Promise<{ ok: true; id: number; as?: string; secretary?: true }> {
  if (me.role !== 'parent') throw new ToolError('メールのメモは親だけが書けます');
  const mail = await env.DB.prepare(`SELECT id FROM mails WHERE id = ?`).bind(mailId).first();
  if (!mail) throw new ToolError(`メールの id ${mailId} は見つかりません`);
  const body = text.trim().slice(0, 4000);
  if (!body) throw new ToolError('メモを入れてください');
  const c = await env.DB.prepare(`INSERT INTO feed_comments (item_type, item_id, member_id, body, author) VALUES (?, ?, ?, ?, ?) RETURNING id`)
    .bind(TYPE, mailId, me.id, body, o.secretary ? SECRETARY : null).first<{ id: number }>();
  // @名前 の家族に知らせ、@家庭秘書 なら返信を頼む(src/mentions.ts)
  const who = o.secretary ? { ...me, id: 0, name: SECRETARY } : me;
  const m = await afterMention(env, who, th(mailId), body, c!.id, await mentionsIn(env, body), { via: o.via, defer: o.defer, skipSecretary: o.secretary });
  await notifyThreadComment(env, who, th(mailId), body, c!.id, m.notified);
  return { ok: true, id: c!.id, ...(o.secretary ? { as: SECRETARY } : {}), ...(m.secretary ? { secretary: true as const } : {}) };
}

export const mailNoteToolSpecs: ToolSpec[] = [
  {
    name: 'add_mail_note',
    description: '家族メールの1通にメモを残す(親だけ)。メールの画面とタイムラインのメールの投稿に、書いた人と日時つきで出る。本文は Markdown で表示される。',
    parameters: S({
      id: int('メールの id'), body: str('メモ(Markdown。手順は「1. 」で1行ずつ、リンクは [ページの名前](URL) の形で)'),
      as_secretary: { type: 'boolean', description: '家庭秘書が自分で調べたこと・答え・まとめを書くときは true(LINE で頼まれて書くときも)。「家庭秘書」の名前で出る。家族が言ったことをそのまま残すときは付けない。代理のトークンからだけ使える' },
    }, ['id', 'body']),
  },
];

export const mailNoteHandlers: Record<string, Handler> = {
  async add_mail_note(ctx, a) {
    requireParent(ctx, 'メールのメモ');
    return addMailNote(ctx.env, ctx.me, Number(a.id), String(a.body ?? ''), {
      via: ctx.via, secretary: a.as_secretary === true && ctx.via === 'delegate', defer: ctx.defer,
    });
  },
};
