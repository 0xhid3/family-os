import PostalMime from 'postal-mime';
import { handleInviteReply } from './school-run';
import type { Env } from './types';
import { addDays, atOf, todayJST } from './time';
import { transactionFromMail } from './finance';
import { notifySafe } from './notify';
import { queuePoppins } from './poppins';

// 家族メールの受け口(Cloudflare Email Routing → この Worker)。
//   1. まず夫婦の Gmail などに転送する(家族OS に何かあっても、メールは失われない)
//   2. 中身を読み、差出人のルールで部門とサービス名を決める
//   3. 支払い・期限・更新などの言葉があれば「要対応」にし、本文から期限らしい日付を拾う
//   4. mails に保存する(タイムラインと「メール」の画面に出る。Grok は道具で読んでタスクにできる)
//   5. 親のベル(と Web Push)に「メールが届いた」と出す

const MAX_BODY = 20_000;

const ACTION_WORDS = /(お支払い?|支払(い)?期限|お振込|振込期限|請求(書|金額)|引き?落(と)?し|口座振替|更新(の)?(手続|期限|のご案内|のお知らせ)|有効期限|期限(が|まで|切れ)|締(め)?切|提出|ご対応|要対応|再設定|ご本人確認|未払い|督促)/;
const DUE_WORDS = /(期限|期日|締(め)?切|まで|引き?落(と)?し日|振替日|お支払日|支払日|有効期限|更新日)/;

export async function handleEmail(message: ForwardableEmailMessage, env: Env): Promise<void> {
  // 1. 転送(Email Routing で確認済みのアドレスにだけ送れる)
  for (const to of (env.MAIL_FORWARD_TO ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    try { await message.forward(to); } catch (e) { console.error('forward failed', to, e); }
  }

  // 2. 読む
  const email = await PostalMime.parse(message.raw);
  const fromAddress = (email.from?.address || message.from || '').toLowerCase();
  // 差出人を偽ったメールに、カード会社などのルール(部門・サービス名・家計の取引)を当てない。
  // 受け取ったサーバーの判定(Authentication-Results)で DMARC か SPF・DKIM が失敗していたら、差出人を信じない
  const auth = senderAuth(email.headers ?? []);
  // 送り・お迎えの招待への返事(承諾など)は、返事を記録するだけにして家族メールには入れない(src/school-run.ts)
  for (const a of email.attachments ?? []) {
    if (!/text\/calendar/i.test(a.mimeType ?? '')) continue;
    const ics = typeof a.content === 'string' ? a.content : new TextDecoder().decode(a.content as ArrayBuffer);
    if (await handleInviteReply(env, ics, { from: fromAddress, auth })) return;
  }
  const text = (email.text || htmlToText(email.html || '')).slice(0, MAX_BODY);
  const subject = (email.subject || '').slice(0, 500);
  if (auth !== 'pass') console.log('mail auth', auth, fromAddress.split('@')[1] ?? '');
  const rule = auth === 'fail' ? null : await matchRule(env, fromAddress);

  // 3. 要対応か、期限らしい日付
  const haystack = `${subject}\n${text}`;
  const needsAction = ACTION_WORDS.test(haystack) ? 1 : 0;
  const due = needsAction ? findDueDate(haystack) : null;

  // 4. 保存(同じ Message-ID は二重に入れない)
  const messageId = email.messageId || `${fromAddress}|${email.date ?? ''}|${subject}`;
  const saved = await env.DB.prepare(
    `INSERT OR IGNORE INTO mails (message_id, from_address, from_name, to_address, subject, sent_at, body_text, snippet, department_id, service, needs_action, due_hint)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
  ).bind(
    messageId, fromAddress, email.from?.name || null, (message.to || '').toLowerCase(), subject,
    email.date && !Number.isNaN(Date.parse(email.date)) ? atOf(Date.parse(email.date)) : null, text, snippetOf(text),
    rule?.department_id ?? null, rule?.service ?? null, needsAction, due,
  ).first<{ id: number }>();

  // 5. 親に知らせる(メールの画面は親だけが見られる。同じメールは2回知らせない)
  if (saved) {
    const parents = (await env.DB.prepare(`SELECT id FROM members WHERE role = 'parent' AND status = 'active'`).all<{ id: number }>()).results;
    const who = rule?.service || email.from?.name || fromAddress || '差出人不明';
    const flag = needsAction ? `要対応${due ? `(期限 ${due.replace(/-/g, '/')})` : ''}: ` : '';
    await notifySafe(env, parents.map((p) => p.id), {
      kind: 'mail', title: auth === 'fail' ? `メール(差出人を確かめられません): ${who}` : `メール: ${who}`, body: `${flag}${subject || '(件名なし)'}`, url: `#/mail/${saved.id}`, key: `mail:${saved.id}`,
    });
  }

  // 6. 保育園(ポピンズ)の日誌のメールなら、読みに行く日誌に入れる(読むのは src/index.ts から processPoppins)
  if (saved) {
    try { await queuePoppins(env, { mailId: saved.id, from: fromAddress, auth, subject, text, sentAt: email.date && !Number.isNaN(Date.parse(email.date)) ? atOf(Date.parse(email.date)) : null }); } catch (e) { console.error('poppins queue failed', e); }
  }

  // 7. 家計のメール(カードの利用通知など)なら、確認待ちの取引を作る
  // 家計の取引は、DMARC が通った(差出人が確かな)メールからだけ作る
  if (saved && rule?.department_id === 'finance' && auth === 'pass') {
    try {
      await transactionFromMail(env, { id: saved.id, subject, text, service: rule.service, department_id: rule.department_id, message_id: messageId });
    } catch (e) { console.error('transaction from mail failed', e); }
  }
}

// 受け取った Cloudflare(mx.cloudflare.net)の判定(ARC-Authentication-Results か Authentication-Results)から、差出人の確かさを読む。
// 差出人は自分でこれらのヘッダーを書けるので、いちばん上(Cloudflare が受け取ったときに足したもの)の1つだけを読む。
// いちばん上の判定が Cloudflare のものでなければ、わからない(unknown)とする。
// pass: DMARC が通った / fail: DMARC が失敗、または SPF と DKIM のどちらも通らなかった / unknown: 判定が見当たらない
export function senderAuth(headers: { key: string; value: string }[]): 'pass' | 'fail' | 'unknown' {
  const top = headers.find((h) => /^(arc-)?authentication-results$/i.test(h.key));
  if (!top) return 'unknown';
  const v = top.value.toLowerCase().replace(/\s+/g, ' ');
  // 「i=1; mx.cloudflare.net; …」(ARC)か「mx.cloudflare.net; …」の形で、判定したサーバー(authserv-id)が Cloudflare のものだけ
  const authserv = v.replace(/^i=\d+;\s*/, '').split(';')[0].trim();
  if (authserv !== 'mx.cloudflare.net') return 'unknown';
  const result = (method: string) => v.match(new RegExp(`\\b${method}=([a-z]+)`))?.[1] ?? null;
  const dmarc = result('dmarc'), spf = result('spf'), dkim = result('dkim');
  if (dmarc === 'pass') return 'pass';
  if (dmarc === 'fail') return 'fail';
  if (dkim === 'pass' || spf === 'pass') return 'unknown';
  if ((spf && spf !== 'none' && spf !== 'neutral') || (dkim && dkim !== 'none')) return 'fail';
  return 'unknown';
}

async function matchRule(env: Env, address: string): Promise<{ department_id: string; service: string | null } | null> {
  const domain = address.split('@')[1] ?? '';
  const rules = (await env.DB.prepare(`SELECT match, department_id, service FROM mail_rules`).all<{ match: string; department_id: string; service: string | null }>()).results;
  // いちばん具体的(長い)ルールを使う: アドレスの完全一致 > ドメインの一致 > 親ドメインの一致
  const hits = rules.filter((r) => {
    const m = r.match.toLowerCase();
    return m.includes('@') ? m === address : domain === m || domain.endsWith('.' + m);
  });
  hits.sort((a, b) => b.match.length - a.match.length);
  return hits[0] ?? null;
}

// 本文から、期限らしい言葉の近くにある今日以降の日付を拾う(YYYY-MM-DD)
export function findDueDate(s: string): string | null {
  const today = todayJST();
  const year = Number(today.slice(0, 4));
  const re = /(?:(\d{4})\s*[年\/\-.]\s*)?(\d{1,2})\s*[月\/\-.]\s*(\d{1,2})\s*日?/g;
  let best: string | null = null;
  for (const m of s.matchAll(re)) {
    const [, y, mo, d] = m;
    const month = Number(mo), day = Number(d);
    if (month < 1 || month > 12 || day < 1 || day > 31) continue;
    const near = s.slice(Math.max(0, m.index! - 30), m.index! + m[0].length + 15);
    if (!DUE_WORDS.test(near)) continue;
    let yy = y ? Number(y) : year;
    let date = ymd(yy, month, day);
    if (!y && date < today) date = ymd(++yy, month, day); // 年がなく過去なら来年
    if (date < today || date > addDays(today, 730)) continue;
    if (!best || date < best) best = date;
  }
  return best;
}

function ymd(y: number, m: number, d: number) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function snippetOf(text: string) {
  return text.replace(/\s+/g, ' ').trim().slice(0, 160);
}

function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n');
}
