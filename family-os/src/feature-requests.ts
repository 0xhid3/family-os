// 家族OSへの機能改善のリクエスト。家族の誰でも出せる(LINE の家庭秘書・MCP・画面)。
// 状態と返事を付けるのは管理者。管理者(と Claude Code などの開発の道具)は list_feature_requests で一覧を読んで対応する。
import type { ToolSpec } from './types';
import { ToolError, type Handler, requireAdmin, isAdmin, getRow, update, col, S, str, int } from './toolkit';

export const FR_STATUS: Record<string, string> = { new: '受付', accepted: '対応する', doing: '対応中', done: '済み', declined: '見送り' };

export const featureRequestToolSpecs: ToolSpec[] = [
  {
    name: 'request_feature',
    description: 'このアプリへの機能改善のリクエストを出す(家族みんな)。「〇〇できるようにして」「〇〇が使いにくい」「〇〇がほしい」と言われたら、困っていることと、こうなってほしいことを detail にまとめて入れる。家族の記録(タスクなど)とは別に、このアプリそのものへの要望を集める。',
    parameters: S({ title: str('ひとことで(例: タスクを担当ごとに見たい)'), detail: str('くわしく: 困っていること・こうなってほしいこと・例'), area: str('どの画面・機能か(タスク・アルバム・家計 など)') }, ['title']),
  },
  {
    name: 'list_feature_requests',
    description: '機能改善のリクエストを一覧する。管理者は全部、それ以外の人は自分が出したものだけ。状態は new(受付)・accepted(対応する)・doing(対応中)・done(済み)・declined(見送り)。',
    parameters: S({ status: { type: 'string', enum: ['new', 'accepted', 'doing', 'done', 'declined', 'open'], description: 'open = 済み・見送り以外' }, limit: int('件数(既定50)') }),
  },
  {
    name: 'update_feature_request',
    description: '機能改善のリクエストの状態を変え、返事を書く(管理者だけ)。',
    parameters: S({ id: int('リクエストの id'), status: { type: 'string', enum: ['new', 'accepted', 'doing', 'done', 'declined'] }, response: str('返事') }, ['id']),
  },
];

export const featureRequestHandlers: Record<string, Handler> = {
  async request_feature(ctx, a) {
    const title = String(a.title ?? '').trim().slice(0, 120);
    if (!title) throw new ToolError('title に、ひとことで入れてください');
    const r = await ctx.env.DB.prepare(
      `INSERT INTO feature_requests (title, detail, area, requested_by, via) VALUES (?, ?, ?, ?, ?) RETURNING id`,
    ).bind(title, a.detail ? String(a.detail).slice(0, 4000) : null, a.area ? String(a.area).slice(0, 40) : null, ctx.me.id,
      ctx.via === 'delegate' || ctx.via === 'line' ? 'line' : ctx.via ?? null).first<{ id: number }>();
    return { ok: true, id: r!.id, message: '受け付けました。管理者が確認します' };
  },

  async list_feature_requests(ctx, a) {
    const where: string[] = [], binds: unknown[] = [];
    if (!isAdmin(ctx.me)) { where.push('f.requested_by = ?'); binds.push(ctx.me.id); }
    if (a.status === 'open') where.push(`f.status NOT IN ('done', 'declined')`);
    else if (a.status) { where.push('f.status = ?'); binds.push(a.status); }
    const rows = (await ctx.env.DB.prepare(
      `SELECT f.id, f.title, f.detail, f.area, f.status, f.response, ${col('f.requested_by', 'requested_by')}, f.via, f.created_at, f.updated_at
       FROM feature_requests f ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY CASE f.status WHEN 'doing' THEN 0 WHEN 'accepted' THEN 1 WHEN 'new' THEN 2 ELSE 3 END, f.created_at DESC LIMIT ?`,
    ).bind(...binds, Math.min(200, Number(a.limit) || 50)).all<any>()).results;
    return rows.map((r) => ({ ...r, status_label: FR_STATUS[r.status] }));
  },

  async update_feature_request(ctx, a) {
    requireAdmin(ctx, '機能改善のリクエストの対応');
    const row = await getRow(ctx.env, 'feature_requests', Number(a.id));
    const f: Record<string, unknown> = { updated_at: new Date().toISOString().replace('T', ' ').slice(0, 19) };
    if (a.status) { if (!FR_STATUS[a.status]) throw new ToolError('status が違います'); f.status = a.status; }
    if (a.response !== undefined) f.response = a.response ? String(a.response).slice(0, 2000) : null;
    await update(ctx.env, 'feature_requests', row.id, f);
    return { ok: true, id: row.id };
  },
};
