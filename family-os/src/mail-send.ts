import { EmailMessage } from 'cloudflare:email';
import type { ToolSpec } from './types';
import { ToolError, type Handler, requireParent, S, str, int } from './toolkit';
import { todayJST } from './time';
import { brandInfo } from './brand';
import { b64, header } from './school-run';

// 家族のアドレス(MAIL_FROM。os@ など)からメールを送る。空メールで登録する配信サービスなどに使う。
//   send_mail       … 1通送る(親だけ)。件名・本文は空でもよい。返信は家族メール(list_mails)に届く
//   list_sent_mails … 送った記録
// 送れる宛先は Cloudflare の Email Sending(ドメインを登録済み・Workers の有料プラン)しだい。送り手は MAIL_FROM だけ。
// 家族の外に出るので、AI は送る前に宛先と中身を家族に見せて OK をもらう(confirmed)。1日に送れるのは家族で DAILY_MAX 通まで

const DAILY_MAX = 10;
const ADDR = /^[^\s@<>()\[\],;:"\\]+@[^\s@<>()\[\],;:"\\]+\.[^\s@<>()\[\],;:"\\]+$/;

export const mailSendToolSpecs: ToolSpec[] = [
  {
    name: 'send_mail',
    description: `家族のアドレス(os@ など)からメールを1通送る(親だけ)。空メールで登録する配信サービス(学校・自治体・お店のお知らせなど)や、短い問い合わせに使う。件名・本文は省けば空のまま送る。返信は家族メール(list_mails)に届く。家族の外に送るので、送る前に宛先・件名・本文を家族に見せて OK をもらい、confirmed に true を入れる。1日に家族で${DAILY_MAX}通まで。`,
    parameters: S({
      to: str('宛先のメールアドレス(1つ)'),
      subject: str('件名(省くと空)'),
      body: str('本文(省くと空)'),
      confirmed: { type: 'boolean', description: '宛先と中身を家族に見せて OK をもらったら true' },
    }, ['to', 'confirmed']),
  },
  {
    name: 'list_sent_mails',
    description: '家族のアドレスから送ったメールの記録を新しい順に見る(親だけ)。',
    parameters: S({ limit: int('件数(既定20、最大100)') }),
  },
];

export const mailSendHandlers: Record<string, Handler> = {
  async send_mail(ctx, a) {
    requireParent(ctx, 'メールを送ること');
    const { env } = ctx;
    if (!env.MAILER || !env.MAIL_FROM) throw new ToolError('メールを送る設定(MAILER・MAIL_FROM)がありません');
    if (a.confirmed !== true) throw new ToolError('送る前に、宛先と件名・本文を家族に見せて OK をもらい、confirmed に true を入れてください');
    const to = String(a.to ?? '').trim();
    if (!ADDR.test(to)) throw new ToolError('宛先はメールアドレスを1つ入れてください(例: info@example.com)');
    const subject = String(a.subject ?? '').replace(/[\r\n]+/g, ' ').trim();
    const body = String(a.body ?? '').replace(/\r\n?/g, '\n');
    if ([...subject].length > 200) throw new ToolError('件名は200文字までです');
    if ([...body].length > 5000) throw new ToolError('本文は5000文字までです');
    const n = (await env.DB.prepare(`SELECT count(*) AS n FROM sent_mails WHERE status = 'sent' AND created_at >= ?`).bind(todayJST()).first<{ n: number }>())?.n ?? 0;
    if (n >= DAILY_MAX) throw new ToolError(`今日はもう${DAILY_MAX}通送りました。明日また送ってください`);

    const from = env.MAIL_FROM, domain = from.split('@')[1];
    const name = (await brandInfo(env)).name;
    const raw = [
      `From: ${header(name)} <${from}>`, `To: <${to}>`, `Subject: ${header(subject)}`,
      `Message-ID: <${crypto.randomUUID()}@${domain}>`, `Date: ${new Date().toUTCString()}`, 'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(body), '',
    ].join('\r\n');
    try {
      await env.MAILER.send(new EmailMessage(from, to, raw));
    } catch (e) {
      const msg = `${(e as { code?: string }).code ?? ''} ${String((e as Error).message ?? e)}`.trim().slice(0, 300);
      await env.DB.prepare(`INSERT INTO sent_mails (to_address, subject, body_text, sent_by, status, error) VALUES (?, ?, ?, ?, 'failed', ?)`)
        .bind(to, subject, body, ctx.me.id, msg).run();
      throw new ToolError(`送れませんでした(${msg})`);
    }
    const r = await env.DB.prepare(`INSERT INTO sent_mails (to_address, subject, body_text, sent_by, status) VALUES (?, ?, ?, ?, 'sent') RETURNING id`)
      .bind(to, subject, body, ctx.me.id).first<{ id: number }>();
    return { ok: true, id: r?.id, from, to, subject, note: '返信は家族メールに届きます(list_mails)' };
  },
  async list_sent_mails(ctx, a) {
    requireParent(ctx, '送ったメール');
    const limit = Math.min(Math.max(Number(a.limit) || 20, 1), 100);
    return (await ctx.env.DB.prepare(
      `SELECT s.id, s.to_address AS "to", s.subject, s.body_text AS body, s.status, s.error, s.created_at, m.name AS sent_by
       FROM sent_mails s LEFT JOIN members m ON m.id = s.sent_by ORDER BY s.id DESC LIMIT ?`,
    ).bind(limit).all()).results;
  },
};
