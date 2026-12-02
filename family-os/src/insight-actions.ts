// 提案(ルーティンの調べ物)へのアクション。画面のボタンと、LINE の家庭秘書(MCP)から使う。
//   save: 残す(流れても消えない。画像もこのときだけ R2 に保存する) / unsave: 残すのをやめる
//   task: タスクにする / untask: タスクにしたのを取り消す(まだ済んでいなければタスクを取り消しにする) / meeting: 家族会議で話す(次に話すこと) / unmeeting: 会議に入れたのを取り消す(まだ話していなければ議題を消す) / dismiss: いらない(親だけ) / restore: 戻す
//   コメント: 提案を見られる人はだれでも書ける(add_insight_comment)
import { notifyThreadComment } from './feed';
import { readLimited } from './http';
import type { ToolSpec } from './types';
import { todayJST } from './time';
import { ToolError, type Ctx, type Handler, isParent, requireParent, resolveMember, col, S, str, int } from './toolkit';
import { ensureInsightImage, imageType } from './insight-image';
import { askAgentToReply, SECRETARY } from './insight-reply';
import { afterMention, mentionsIn } from './mentions';
import { agentTarget } from './agent-target';

const UA = 'Mozilla/5.0 (compatible; family-os/1.0)';

// 「いらない」の理由。テーマごと避けるのは topic だけ(ほかは、くり返さない・時期をずらす・調べ方を良くする)
export const DISMISS_REASONS: Record<string, string> = {
  known: 'もう知っている・済んだ',
  timing: '今は時期じゃない',
  quality: '中身が浅い・まちがい',
  topic: 'このテーマ自体いらない',
  other: 'その他',
};

export const insightActionToolSpecs: ToolSpec[] = [
  {
    name: 'get_insight',
    description: '提案(ルーティンの調べ物)を1件くわしく見る。残したか・タスクや会議の議題にしたか・コメントも返す。',
    parameters: S({ id: int('提案の id') }, ['id']),
  },
  {
    name: 'act_on_insight',
    description: '提案(以前の呼び名は「お知らせ」)へのアクション。save=残す(流れても消えない)、unsave=残すのをやめる、task=タスクにする(担当は assignee か頼んだ人)、untask=タスクにしたのを取り消す(作ったタスクは取り消しになる。済んだタスクは取り消せない)、meeting=家族会議で話す(次に話すことに入れる)、unmeeting=会議に入れたのを取り消す(議題は消える。話し終えた議題は取り消せない)、dismiss=いらない(親だけ。家庭秘書は似た調べ物を減らす)、restore=いらないを取り消す。',
    parameters: S({
      id: int('提案の id'),
      action: { type: 'string', enum: ['save', 'unsave', 'task', 'untask', 'meeting', 'unmeeting', 'dismiss', 'restore'] },
      assignee: str('task のときの担当(省略で頼んだ人)'),
      reason: { type: 'string', enum: Object.keys(DISMISS_REASONS), description: 'dismiss のときの理由(任意)。known=もう知っている・済んだ、timing=今は時期じゃない、quality=中身が浅い・まちがい、topic=このテーマ自体いらない、other=その他。家族が言っていないときは付けない' },
      note: str('dismiss のときのひとこと(任意)'),
    }, ['id', 'action']),
  },
  {
    name: 'add_insight_comment',
    description: '提案(以前の呼び名は「お知らせ」)にコメントを書く(感想・疑問・決めたこと・保留の理由など)。書いた人と日時が残る。本文は Markdown で表示される(改行・空行で段落・「1. 」の番号付きの手順・「- 」の箇条書き・**太字**・[ページの名前](URL) のリンク)。',
    parameters: S({
      id: int('提案の id'), body: str('コメント(Markdown。手順は「1. 」で1行ずつ、リンクは [ページの名前](URL) の形で。URL をそのまま書かない)'),
      as_secretary: { type: 'boolean', description: '家庭秘書が自分で調べたこと・答え・まとめを書くときは true(LINE で頼まれて書くときも)。「家庭秘書」の名前で出る。家族が言ったことをそのまま残すときは付けない。代理のトークンからだけ使える(insight.comment の依頼への返信も)' },
    }, ['id', 'body']),
  },
];

async function visibleInsight(ctx: Ctx, id: number) {
  const row = await ctx.env.DB.prepare(`SELECT * FROM insights WHERE id = ?`).bind(id).first<any>();
  if (!row) throw new ToolError('提案が見つかりません');
  if (!isParent(ctx) && (row.audience !== 'all' || row.department_id === 'finance' || row.status === 'archived')) throw new ToolError('この提案は見られません');
  return row;
}
const firstLink = (links: string | null) => { try { return (JSON.parse(links || '[]') as { title?: string; url?: string }[]).find((l) => l.url) ?? null; } catch { return null; } };

export const insightActionHandlers: Record<string, Handler> = {
  async get_insight(ctx, a) {
    const r = await visibleInsight(ctx, Number(a.id));
    const row = await ctx.env.DB.prepare(
      `SELECT i.id, d.name AS department, i.department_id AS dept_key, i.kind, i.title, i.summary, i.body, i.links, i.author, i.status, i.audience,
         (SELECT title FROM routines WHERE id = i.routine_id) AS routine, i.created_at, i.saved_at, ${col('i.saved_by', 'saved_by')},
         i.task_id, (SELECT status FROM tasks WHERE id = i.task_id) AS task_status, i.meeting_item_id, i.format, i.data, i.photo_ids
       FROM insights i JOIN departments d ON d.id = i.department_id WHERE i.id = ?`,
    ).bind(r.id).first<any>();
    const comments = (await ctx.env.DB.prepare(
      `SELECT c.id, c.body, COALESCE(c.author, (SELECT name FROM members WHERE id = c.member_id)) AS by, c.created_at FROM insight_comments c WHERE c.insight_id = ? ORDER BY c.created_at, c.id`,
    ).bind(r.id).all()).results;
    // 付けたアルバムの写真(消えたものは出さない)
    const ids: number[] = row.photo_ids ? JSON.parse(row.photo_ids) : [];
    const photos = ids.length ? (await ctx.env.DB.prepare(
      `SELECT p.id, p.album_id, a.title AS album_title, p.kind, p.taken_at, p.thumb_key IS NOT NULL AS has_thumb FROM photos p JOIN albums a ON a.id = p.album_id
       WHERE p.status = 'ready' AND p.id IN (${ids.map(() => '?').join(',')})`,
    ).bind(...ids).all<{ id: number }>()).results.sort((x, y) => ids.indexOf(x.id) - ids.indexOf(y.id)) : [];
    const { photo_ids: _p, ...rest } = row;
    return { ...rest, links: row.links ? JSON.parse(row.links) : [], data: row.data ? JSON.parse(row.data) : null, photos, comments, can_dismiss: isParent(ctx) };
  },

  async add_insight_comment(ctx, a) {
    const r = await visibleInsight(ctx, Number(a.id));
    const body = String(a.body ?? '').trim().slice(0, 4000);
    if (!body) throw new ToolError('コメントを入れてください');
    // 家庭秘書の返信(代理のトークンから as_secretary)は、家族の名前ではなく「家庭秘書」で残す
    const secretary = a.as_secretary === true && ctx.via === 'delegate';
    const c = await ctx.env.DB.prepare(`INSERT INTO insight_comments (insight_id, member_id, body, author) VALUES (?, ?, ?, ?) RETURNING id`)
      .bind(r.id, secretary ? null : ctx.me.id, body, secretary ? SECRETARY : null).first<{ id: number }>();
    const who = secretary ? { ...ctx.me, id: 0, name: SECRETARY } : ctx.me;
    // @名前 の家族に知らせる。家庭秘書へは、メンションがなくても下で頼む(家庭秘書の提案への返信なので)
    const men = await afterMention(ctx.env, who, `insight:${r.id}`, body, c!.id, await mentionsIn(ctx.env, body), { via: ctx.via, skipSecretary: true });
    await notifyThreadComment(ctx.env, who, `insight:${r.id}`, body, c!.id, men.notified);
    // 画面でのコメントは、家庭秘書に渡して返信してもらう(src/insight-reply.ts)
    const asked = ctx.via === 'web' && !!(await agentTarget(ctx.env));
    if (asked) {
      const job = askAgentToReply(ctx.env, r.id, c!.id).catch((e) => console.error('insight reply request failed', e));
      if (ctx.defer) ctx.defer(job); else await job;
    }
    return { ok: true, id: c!.id, ...(secretary ? { as: SECRETARY } : {}), ...(asked ? { secretary: true } : {}) };
  },

  async act_on_insight(ctx, a) {
    const r = await visibleInsight(ctx, Number(a.id));
    const db = ctx.env.DB;
    switch (a.action) {
      case 'save': {
        if (r.saved_at) return { ok: true, already: true };
        // 残したものだけ、画像も R2 に保存する(元のページが消えても残るように)
        let key: string | null = null;
        const url = await ensureInsightImage(ctx.env, r);
        if (url) {
          try {
            const img = await fetch(url, { headers: { 'user-agent': UA, accept: 'image/*' }, signal: AbortSignal.timeout(8000) });
            const type = imageType(img.headers.get('content-type'));
            if (img.ok && type) {
              const buf = await readLimited(img, 8 * 1024 * 1024);
              if (buf) { key = `insights/${r.id}/image`; await ctx.env.PHOTOS.put(key, buf, { httpMetadata: { contentType: type } }); }
            }
          } catch { /* 画像が取れなくても残す */ }
        }
        // 残すと「いらない」も戻る。子は「いらない」にした提案には触れない(visibleInsight)ので、戻せるのは親だけ
        await db.prepare(`UPDATE insights SET saved_at = datetime('now'), saved_by = ?, image_key = ?, status = 'active' WHERE id = ?`).bind(ctx.me.id, key, r.id).run();
        return { ok: true, saved: true, image_saved: !!key };
      }
      case 'unsave': {
        if (r.image_key) await ctx.env.PHOTOS.delete(r.image_key);
        await db.prepare(`UPDATE insights SET saved_at = NULL, saved_by = NULL, image_key = NULL WHERE id = ?`).bind(r.id).run();
        return { ok: true, saved: false };
      }
      case 'task': {
        if (r.task_id) return { ok: true, task_id: r.task_id, already: true };
        const who = a.assignee ? await resolveMember(ctx, a.assignee) : ctx.me;
        const link = firstLink(r.links);
        const notes = [r.summary, link ? `出典: ${link.title ? `${link.title} ` : ''}${link.url}` : null].filter(Boolean).join('\n\n');
        const t = await db.prepare(
          `INSERT INTO tasks (title, department_id, assignee_id, notes, source, created_by) VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
        ).bind(String(r.title).slice(0, 200), r.department_id, who?.id ?? ctx.me.id, notes.slice(0, 4000), `insight:${r.id}`, ctx.me.id).first<{ id: number }>();
        await db.prepare(`UPDATE insights SET task_id = ? WHERE id = ?`).bind(t!.id, r.id).run();
        return { ok: true, task_id: t!.id };
      }
      case 'untask': {
        if (!r.task_id) return { ok: true, task_id: null, already: true };
        const t = await db.prepare(`SELECT id, status, assignee_id, created_by FROM tasks WHERE id = ?`).bind(r.task_id).first<{ id: number; status: string; assignee_id: number | null; created_by: number | null }>();
        if (t) {
          if (!isParent(ctx) && t.assignee_id !== ctx.me.id && t.created_by !== ctx.me.id) throw new ToolError('自分が担当か自分が作ったタスクだけ取り消せます');
          if (t.status === 'done') throw new ToolError('もう済んだタスクなので取り消せません');
          if (t.status === 'open') await db.prepare(`UPDATE tasks SET status = 'cancelled' WHERE id = ?`).bind(t.id).run();
        }
        await db.prepare(`UPDATE insights SET task_id = NULL WHERE id = ?`).bind(r.id).run();
        return { ok: true, task_id: null, cancelled_task_id: t?.id ?? null };
      }
      case 'meeting': {
        if (r.meeting_item_id) return { ok: true, meeting_item_id: r.meeting_item_id, already: true };
        // 議題は題だけ。どの提案からかは source に持ち、画面では提案のカードで出す
        const m = await db.prepare(
          `INSERT INTO meeting_items (kind, content, department_id, source, created_by) VALUES ('topic', ?, ?, ?, ?) RETURNING id`,
        ).bind(String(r.title).slice(0, 1000), r.department_id, `insight:${r.id}`, ctx.me.id).first<{ id: number }>();
        await db.prepare(`UPDATE insights SET meeting_item_id = ? WHERE id = ?`).bind(m!.id, r.id).run();
        return { ok: true, meeting_item_id: m!.id };
      }
      case 'unmeeting': {
        if (!r.meeting_item_id) return { ok: true, meeting_item_id: null, already: true };
        const m = await db.prepare(`SELECT id, status, minutes_id, created_by FROM meeting_items WHERE id = ?`).bind(r.meeting_item_id).first<{ id: number; status: string; minutes_id: number | null; created_by: number | null }>();
        if (m) {
          if (!isParent(ctx) && m.created_by !== ctx.me.id) throw new ToolError('自分が出した議題だけ直せます');
          if (m.status === 'closed' || m.minutes_id) throw new ToolError('もう話し終えた議題なので取り消せません');
        }
        // 議題は取り消しの状態を持たないので、紐づけを外してから行を消す
        await db.prepare(`UPDATE insights SET meeting_item_id = NULL WHERE id = ?`).bind(r.id).run();
        if (m) await db.prepare(`DELETE FROM meeting_items WHERE id = ?`).bind(m.id).run();
        return { ok: true, meeting_item_id: null, removed_item_id: m?.id ?? null };
      }
      case 'dismiss': {
        requireParent(ctx, '提案を「いらない」にすること');
        const reason = a.reason && Object.hasOwn(DISMISS_REASONS, a.reason) ? String(a.reason) : null;
        const note = a.note ? String(a.note).trim().slice(0, 300) || null : null;
        await db.prepare(`UPDATE insights SET status = 'archived', archived_by = ?, dismiss_reason = ?, dismiss_note = ?, dismissed_at = datetime('now') WHERE id = ?`)
          .bind(ctx.me.id, reason, note, r.id).run();
        return { ok: true, dismissed: true, reason };
      }
      case 'restore': {
        requireParent(ctx, '提案を戻すこと');
        await db.prepare(`UPDATE insights SET status = 'active', archived_by = NULL, dismiss_reason = NULL, dismiss_note = NULL, dismissed_at = NULL WHERE id = ?`).bind(r.id).run();
        return { ok: true };
      }
      default: throw new ToolError('action は save・unsave・task・untask・meeting・unmeeting・dismiss・restore のどれかです');
    }
  },
};
