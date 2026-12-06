// 保育園・学校の日と、送り・お迎え。
//   1. 保育園の日を入れる(add_nursery_days。Grok が保育園の予定表のスクショから読み取って呼ぶ)
//   2. その日の送り・お迎えの予定を、始まり・終わりの少し前(既定45分)から置く。担当は曜日ごとの決まり(set_school_run)
//   3. 担当がつないでいる外のカレンダー(会社など。send_invites を付けたもの)に、招待のメールを送る(syncRunInvites)
// 招待は10分ごとの Cron と、予定を変えたときに、あるべき姿と送った記録(event_invites)を付き合わせて、
// 新しいもの・時刻が変わったものに REQUEST、なくなったもの・担当が替わったものに CANCEL を送る。
// 会社のカレンダーに出す名前は既定で「私用」(家族の事情を会社側に出さない)。
import { EmailMessage } from 'cloudflare:email';
import type { Env, Member } from './types';
import { ToolError, type Ctx, type Handler, requireParent, resolveMember, S, str, int } from './toolkit';
import { addDays, atFromMinute, dayAfter, sqlNow, toAt, todayJST, weekdayOf } from './time';
import { LISTED, setParticipants } from './event-people';
import { notifySafe } from './notify';
import { brandInfo } from './brand';

// 家庭秘書へのルールの既定(送り・お迎え)。家族OSの「家庭秘書のルール」(src/agent-target.ts)の最初の項目になり、MCP の最初の説明と頼み先の Webhook で渡す
export const SCHOOL_RUN_RULES = [
  '- 保育園・学校の予定表(スクショ)が送られてきたら、登園日ごとの登園とお迎えの時刻を読み取り、add_nursery_days(child は子の名前、days は [{date, start, end}]、休みの日は off: true)で入れる。送り・お迎えの予定は自動で置かれる(始まり・終わりの45分前から)。読み取れない日・時刻は推測せずに聞き返す',
  '- 「送り・お迎えの担当は月水金が〇〇、火木が△△」は set_school_run(dropoff・pickup に曜日 → 名前)。「明日のお迎えは△△に代わって」は list_events で明日のお迎え(kind が pickup)を探し、update_event の driver を変える',
  '- 担当の会社のカレンダーへの招待は自動で送られるので、ほかに何もしない',
].join('\n');

type RunKind = 'dropoff' | 'pickup';
type DriverMap = Record<string, number | null>;   // 曜日(0=日)→ 担当の id
// changes: ある日からの担当の変わり目(「臨月からお迎えは健太」など)。from 以降はその曜日の担当を上書きする
type Settings = { lead: number; title: string; dropoff: DriverMap; pickup: DriverMap; changes?: { from: string; kind: RunKind; map: DriverMap }[] };
// その日の担当(曜日の決まりに、その日までに始まった変わり目を順に重ねる)
export function driverFor(s: Settings, kind: RunKind, date: string): number | null {
  const key = String(dow(date));
  let id = s[kind][key] ?? null;
  for (const c of [...(s.changes ?? [])].filter((c) => c.kind === kind && c.from <= date).sort((x, y) => (x.from < y.from ? -1 : 1))) {
    if (key in c.map) id = c.map[key];
  }
  return id;
}
const DEFAULTS: Settings = { lead: 45, title: '私用', dropoff: {}, pickup: {} };
const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
const RUN_TITLE: Record<RunKind, string> = { dropoff: '送り', pickup: 'お迎え' };
const MAX_SENDS = 20;           // 1回に送る招待の上限(残りは次の10分で)
const HORIZON_DAYS = 60;        // 先60日の送り・お迎えまで招待する
const RETRY_HOURS = 6;          // 送れなかった招待は、6時間あけて送り直す

export async function runSettings(env: Env): Promise<Settings> {
  const v = (await env.DB.prepare(`SELECT value FROM settings WHERE key = 'school_run'`).first<{ value: string }>())?.value;
  try { return { ...DEFAULTS, ...(v ? JSON.parse(v) : {}) }; } catch { return { ...DEFAULTS }; }
}
async function saveSettings(env: Env, s: Settings) {
  await env.DB.prepare(`INSERT INTO settings (key, value) VALUES ('school_run', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(JSON.stringify(s)).run();
}

const dow = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const toMin = (hm: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(hm.trim()); if (!m) throw new ToolError(`時刻は HH:MM で入れてください(${hm})`); return +m[1] * 60 + +m[2]; };
const fromMin = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
const okDate = (d: unknown) => { const s = String(d ?? ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new ToolError(`日付は YYYY-MM-DD で入れてください(${s})`); return s; };
const weekdayKey = (k: string) => {
  const t = k.trim().replace(/曜日?$/, '');
  const i = WEEK.indexOf(t);
  if (i >= 0) return String(i);
  const en = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(t.toLowerCase().slice(0, 3));
  if (en >= 0) return String(en);
  if (/^[0-6]$/.test(t)) return t;
  throw new ToolError(`曜日が分かりません: ${k}`);
};

// 保育園の日から、送り・お迎えの予定を置き直す(時刻は追いかける。担当は、まだなければ曜日の決まりから)
export async function refreshRuns(env: Env, nurseryId: number): Promise<{ dropoff: number; pickup: number }> {
  const n = await env.DB.prepare(`SELECT * FROM events WHERE id = ? AND kind = 'nursery'`).bind(nurseryId).first<any>();
  if (!n) throw new ToolError('保育園の日の予定が見つかりません');
  const s = await runSettings(env);
  const date = String(n.starts_at).slice(0, 10);
  const start = String(n.starts_at).slice(11, 16), end = String(n.ends_at ?? '').slice(11, 16);
  const people = (await env.DB.prepare(`SELECT member_id FROM event_participants WHERE event_id = ? ORDER BY member_id`).bind(nurseryId).all<{ member_id: number }>()).results.map((r) => r.member_id);
  const child = people[0];
  const childName = child ? (await env.DB.prepare(`SELECT name FROM members WHERE id = ?`).bind(child).first<{ name: string }>())?.name : null;
  const out = { dropoff: 0, pickup: 0 };
  for (const kind of ['dropoff', 'pickup'] as RunKind[]) {
    const base = kind === 'dropoff' ? start : end;
    const existing = await env.DB.prepare(`SELECT id FROM events WHERE parent_event_id = ? AND kind = ?`).bind(nurseryId, kind).first<{ id: number }>();
    if (!base) { if (existing) await env.DB.prepare(`DELETE FROM events WHERE id = ?`).bind(existing.id).run(); continue; }
    const at = toMin(base);
    const startsAt = atFromMinute(`${date}T${fromMin(Math.max(0, at - s.lead))}`), endsAt = atFromMinute(`${date}T${fromMin(at)}`);
    const title = `${RUN_TITLE[kind]}${childName ? `(${childName})` : ''}`;
    if (existing) {
      await env.DB.batch([
        env.DB.prepare(`UPDATE events SET title = ?, starts_at = ?, ends_at = ?, location = ? WHERE id = ?`).bind(title, startsAt, endsAt, n.location, existing.id),
        ...setParticipants(env, existing.id, people),
      ]);
      out[kind] = existing.id;
    } else {
      const driver = driverFor(s, kind, date);
      const r = await env.DB.prepare(
        `INSERT INTO events (title, department_id, starts_at, ends_at, location, driver_id, notes, source, created_by, kind, parent_event_id)
         VALUES (?, ?, ?, ?, ?, ?, NULL, 'school_run', ?, ?, ?) RETURNING id`,
      ).bind(title, n.department_id, startsAt, endsAt, n.location, driver, n.created_by, kind, nurseryId).first<{ id: number }>();
      await env.DB.batch(setParticipants(env, r!.id, people));
      out[kind] = r!.id;
    }
  }
  return out;
}

// 予定を直した・消したあと(tools.ts の update_event から)。保育園の日なら送り・お迎えを追いかけ、招待を送り直す
export async function afterEventChange(env: Env, before: { id: number; kind?: string | null }, deleted: boolean) {
  if (!before.kind) return;
  if (before.kind === 'nursery') {
    if (deleted) await env.DB.prepare(`DELETE FROM events WHERE parent_event_id = ?`).bind(before.id).run();
    else await refreshRuns(env, before.id);
  }
  await syncRunInvites(env).catch((e) => console.error('run invites', e));
}

// ───────── 招待のメール ─────────

// Google カレンダーの「iCal 形式の非公開 URL」(/calendar/ical/<アドレス>/private-…/basic.ics)から宛先を読み取る
export function inviteAddress(c: { url: string; invite_email: string | null }): string | null {
  if (c.invite_email) return c.invite_email.trim().toLowerCase();
  const m = /^https:\/\/calendar\.google\.com\/calendar\/ical\/([^/]+)\//.exec(c.url);
  if (!m) return null;
  const addr = decodeURIComponent(m[1]).toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr) && !addr.endsWith('calendar.google.com') ? addr : null;
}

export const b64 = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  let bin = ''; for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin).replace(/.{76}/g, '$&\r\n');
};
export const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s).replace(/\r\n/g, '')}?=`);
// 予定の時刻(日本時間の RFC 3339)を、iCalendar の UTC(YYYYMMDDTHHMMSSZ)に
const icsTime = (at: string) => new Date(toAt(at) ?? at).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const fold = (line: string) => { const out: string[] = []; let rest = line; while (new TextEncoder().encode(rest).length > 73) { let cut = 60; while (new TextEncoder().encode(rest.slice(0, cut)).length > 73) cut--; out.push(rest.slice(0, cut)); rest = ' ' + rest.slice(cut); } out.push(rest); return out.join('\r\n'); };

function buildInvite(o: { name: string; from: string; to: string; uid: string; seq: number; method: 'REQUEST' | 'CANCEL'; title: string; starts: string; ends: string }) {
  const now = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const ics = [
    'BEGIN:VCALENDAR', 'PRODID:-//family-os//school-run//JA', 'VERSION:2.0', 'CALSCALE:GREGORIAN', `METHOD:${o.method}`,
    'BEGIN:VEVENT', `UID:${o.uid}`, `SEQUENCE:${o.seq}`, `DTSTAMP:${now}`, `DTSTART:${icsTime(o.starts)}`, `DTEND:${icsTime(o.ends)}`,
    `SUMMARY:${o.title}`, `ORGANIZER;CN="${o.name.replace(/["\\;,\r\n]/g, '')}":mailto:${o.from}`,
    `ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${o.to}`,
    'TRANSP:OPAQUE', `STATUS:${o.method === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED'}`, 'END:VEVENT', 'END:VCALENDAR',
  ].map(fold).join('\r\n') + '\r\n';
  const when = `${o.starts.slice(5, 10).replace('-', '/')} ${o.starts.slice(11, 16)}–${o.ends.slice(11, 16)}`;
  const text = o.method === 'CANCEL' ? `この時間のブロックは取り消されました(${when})。` : `この時間はふさがっています(${when})。${o.name}から送っています。`;
  const boundary = `fos-${crypto.randomUUID()}`;
  const domain = o.from.split('@')[1];
  const raw = [
    `From: ${header(o.name)} <${o.from}>`, `To: <${o.to}>`, `Subject: ${header(`${o.method === 'CANCEL' ? '取り消し: ' : ''}${o.title} ${when}`)}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`, `Date: ${new Date().toUTCString()}`, 'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`, '',
    `--${boundary}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(text), '',
    `--${boundary}`, `Content-Type: text/calendar; charset=UTF-8; method=${o.method}`, 'Content-Transfer-Encoding: base64', '', b64(ics), '',
    `--${boundary}--`, '',
  ].join('\r\n');
  return raw;
}

type Desired = { event_id: number; email: string; starts: string; ends: string; date: string };

// あるべき招待と送った記録を付き合わせて、送る・取り消す
export async function syncRunInvites(env: Env): Promise<{ sent: number; cancelled: number; failed: number; skipped?: string }> {
  if (!env.MAILER || !env.MAIL_FROM) return { sent: 0, cancelled: 0, failed: 0, skipped: 'メールを送る設定(MAILER・MAIL_FROM)がありません' };
  const today = todayJST();
  const s = await runSettings(env);
  const rows = (await env.DB.prepare(
    `SELECT e.id, e.starts_at, e.ends_at, c.url, c.invite_email FROM events e
     JOIN calendars c ON c.member_id = e.driver_id AND c.status = 'active' AND c.send_invites = 1
     WHERE e.kind IN ('dropoff', 'pickup') AND e.starts_at >= ? AND e.starts_at < ? AND e.ends_at IS NOT NULL`,
  ).bind(today, dayAfter(addDays(today, HORIZON_DAYS))).all<{ id: number; starts_at: string; ends_at: string; url: string; invite_email: string | null }>()).results;
  const desired = new Map<string, Desired>();
  for (const r of rows) {
    const email = inviteAddress(r);
    if (email) desired.set(`${r.id}|${email}`, { event_id: r.id, email, starts: r.starts_at, ends: r.ends_at, date: r.starts_at.slice(0, 10) });
  }
  const sentRows = (await env.DB.prepare(`SELECT * FROM event_invites`).all<{ event_id: number; email: string; sequence: number; starts_at: string; ends_at: string; status: string; updated_at: string }>()).results;
  const known = new Map(sentRows.map((r) => [`${r.event_id}|${r.email}`, r]));
  const from = env.MAIL_FROM, domain = from.split('@')[1];
  const name = (await brandInfo(env)).name;
  const result = { sent: 0, cancelled: 0, failed: 0 };
  const errors: string[] = [];
  let budget = MAX_SENDS;
  const retryOk = (r: { updated_at: string }) => Date.parse(r.updated_at) < Date.now() - RETRY_HOURS * 3600_000;

  const send = async (method: 'REQUEST' | 'CANCEL', d: { event_id: number; email: string; starts: string; ends: string }, seq: number) => {
    budget--;
    const raw = buildInvite({ name, from, to: d.email, uid: `school-run-${d.event_id}@${domain}`, seq, method, title: s.title, starts: d.starts, ends: d.ends });
    try {
      await env.MAILER!.send(new EmailMessage(from, d.email, raw));
      await env.DB.prepare(
        `INSERT INTO event_invites (event_id, email, sequence, starts_at, ends_at, status, last_error, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ${sqlNow()})
         ON CONFLICT(event_id, email) DO UPDATE SET sequence = excluded.sequence, starts_at = excluded.starts_at, ends_at = excluded.ends_at, status = excluded.status, last_error = NULL, updated_at = excluded.updated_at`,
      ).bind(d.event_id, d.email, seq, d.starts, d.ends, method === 'CANCEL' ? 'cancelled' : 'sent').run();
      if (method === 'CANCEL') result.cancelled++; else result.sent++;
    } catch (e) {
      const msg = `${(e as { code?: string }).code ?? ''} ${String((e as Error).message ?? e)}`.trim().slice(0, 300);
      errors.push(msg);
      await env.DB.prepare(
        `INSERT INTO event_invites (event_id, email, sequence, starts_at, ends_at, status, last_error, updated_at) VALUES (?, ?, ?, ?, ?, 'failed', ?, ${sqlNow()})
         ON CONFLICT(event_id, email) DO UPDATE SET status = CASE WHEN event_invites.status = 'sent' THEN 'sent' ELSE 'failed' END, last_error = excluded.last_error, updated_at = excluded.updated_at`,
      ).bind(d.event_id, d.email, seq, d.starts, d.ends, msg).run();
      result.failed++;
    }
  };

  // 新しい・時刻が変わった・送れなかったもの
  for (const [key, d] of desired) {
    if (budget <= 0) break;
    const k = known.get(key);
    if (k?.status === 'sent' && k.starts_at === d.starts && k.ends_at === d.ends) continue;
    if (k?.status === 'failed' && k.starts_at === d.starts && k.ends_at === d.ends && !retryOk(k)) continue;
    await send('REQUEST', d, k ? k.sequence + (k.status === 'failed' ? 0 : 1) : 0);
  }
  // なくなった・担当が替わったもの(過ぎた日の分はそのまま)
  for (const [key, k] of known) {
    if (budget <= 0) break;
    if (k.status !== 'sent' || desired.has(key) || (k.starts_at ?? '').slice(0, 10) < today) continue;
    await send('CANCEL', { event_id: k.event_id, email: k.email, starts: k.starts_at, ends: k.ends_at }, k.sequence + 1);
  }

  if (errors.length) {
    console.error('run invites failed', errors.join(' / '));
    const admins = (await env.DB.prepare(`SELECT id FROM members WHERE is_admin = 1 AND status = 'active'`).all<{ id: number }>()).results;
    await notifySafe(env, admins.map((a) => a.id), {
      kind: 'invite_failed', title: '会社のカレンダーに招待を送れませんでした',
      body: `${errors[0].slice(0, 150)}。宛先を Cloudflare の Email Routing で「確認済み」にしているか確かめてください`, url: '#/calendars', key: `invite_failed:${today}`,
    });
  }
  return result;
}

// 返事(METHOD:REPLY)のメールを受けたら、相手の返事を記録する。招待への返事なら true(家族メールには入れない)
// 返事は、招待した宛先(ATTENDEE)本人から届いたものだけを記録する(差出人が違う・差出人の判定が失敗したものは、記録せずに捨てる)
export async function handleInviteReply(env: Env, ics: string, sender: { from: string; auth: 'pass' | 'fail' | 'unknown' }): Promise<boolean> {
  if (!/METHOD:REPLY/i.test(ics)) return false;
  const uid = /UID:school-run-(\d+)@/i.exec(ics.replace(/\r?\n[ \t]/g, ''));
  if (!uid) return false;
  const unfolded = ics.replace(/\r?\n[ \t]/g, '');
  const att = /ATTENDEE[^:\n]*PARTSTAT=([A-Z-]+)[^:\n]*:mailto:([^\s\r\n]+)/i.exec(unfolded);
  if (att && sender.auth !== 'fail' && att[2].toLowerCase() === sender.from.toLowerCase()) {
    await env.DB.prepare(`UPDATE event_invites SET response = ? WHERE event_id = ? AND email = ?`).bind(att[1].toUpperCase(), +uid[1], att[2].toLowerCase()).run();
  } else if (att) {
    console.log('invite reply ignored', sender.auth, (sender.from.split('@')[1] ?? ''));
  }
  return true;
}

// ───────── 道具 ─────────

export const schoolRunToolSpecs = [
  {
    name: 'add_nursery_days',
    description: '保育園(学校)の日を入れる。保育園の予定表(スクショ)から読み取った登園日の、始まり・終わりの時刻を渡す。入れると、その日の送り・お迎えの予定が、始まり・終わりの少し前(既定45分)から自動で入り、曜日ごとの担当が付く。担当がつないでいる会社のカレンダーには招待が届く。休みの日は off を true にすると、その日の保育園の日と送り・お迎えを消す。同じ子・同じ日をもう一度入れると時刻を直す(担当はそのまま)。親だけ。',
    parameters: S({
      child: str('子の名前'),
      days: {
        type: 'array', description: '登園日', items: {
          type: 'object', properties: { date: str('YYYY-MM-DD'), start: str('登園の時刻 HH:MM'), end: str('お迎えの時刻 HH:MM'), off: { type: 'boolean', description: '休み(その日を消す)' } }, required: ['date'],
        },
      },
      place: str('保育園の名前・場所'),
      title: str('予定の名前(既定: 保育園)'),
    }, ['child', 'days']),
  },
  {
    name: 'set_school_run',
    description: '送り・お迎えの決まりを見る・変える。曜日ごとの担当(dropoff は送り、pickup はお迎え。{"月":"健太","火":"美咲"} のように。空にすると担当なし)、始まり・終わりの何分前から置くか(lead_minutes)、会社のカレンダーに出す名前(invite_title。既定「私用」)。from を付けると、その日からの変わり目として足す(「12/19からお迎えは健太」)。reassign を true にすると、今日から先の送り・お迎えの担当も決まりに合わせて付け直す。1日だけ担当を替えるときは update_event の driver。親だけ。',
    parameters: S({
      dropoff: { type: 'object', description: '送りの担当(曜日 → 名前)' },
      pickup: { type: 'object', description: 'お迎えの担当(曜日 → 名前)' },
      lead_minutes: int('始まり・終わりの何分前から置くか(既定45)'),
      invite_title: str('会社のカレンダーに出す名前(既定「私用」)'),
      reassign: { type: 'boolean', description: '今日から先の送り・お迎えの担当を決まりに合わせて付け直す' },
      from: str('この日(YYYY-MM-DD)から担当を変える(臨月からお迎えを替えるなど)。省くといつもの決まりを変える'),
      clear_changes: { type: 'boolean', description: 'from で足した変わり目をすべて消す' },
    }),
  },
];

async function describe(env: Env, s: Settings) {
  const names = new Map((await env.DB.prepare(`SELECT id, name FROM members`).all<{ id: number; name: string }>()).results.map((m) => [m.id, m.name]));
  const show = (m: Record<string, number | null>) => Object.fromEntries(WEEK.map((w, i) => [w, m[String(i)] ? names.get(m[String(i)]!) ?? null : null]).filter(([, v]) => v));
  return { lead_minutes: s.lead, invite_title: s.title, dropoff: show(s.dropoff), pickup: show(s.pickup), changes: (s.changes ?? []).map((c) => ({ from: c.from, kind: c.kind === 'dropoff' ? '送り' : 'お迎え', ...show(c.map) })) };
}

export const schoolRunHandlers: Record<string, Handler> = {
  async add_nursery_days(ctx: Ctx, a) {
    requireParent(ctx, '保育園の日の登録');
    const child = await resolveMember(ctx, a.child);
    if (!child) throw new ToolError('子の名前を入れてください');
    if (!Array.isArray(a.days) || !a.days.length) throw new ToolError('days に登園日を入れてください');
    if (a.days.length > 62) throw new ToolError('一度に入れられるのは62日までです');
    const title = String(a.title || '保育園').slice(0, 40);
    const out: unknown[] = [];
    for (const d of a.days as { date: string; start?: string; end?: string; off?: boolean }[]) {
      const date = okDate(d.date);
      const existing = await ctx.env.DB.prepare(
        `SELECT id FROM events WHERE kind = 'nursery' AND starts_at >= ? AND starts_at < ? AND ${LISTED('events')}`,
      ).bind(date, dayAfter(date), child.id).first<{ id: number }>();
      if (d.off) {
        if (existing) await ctx.env.DB.batch([
          ctx.env.DB.prepare(`DELETE FROM events WHERE parent_event_id = ?`).bind(existing.id),
          ctx.env.DB.prepare(`DELETE FROM events WHERE id = ?`).bind(existing.id),
        ]);
        out.push({ date, off: true });
        continue;
      }
      if (!d.start || !d.end) throw new ToolError(`${date} の登園(start)とお迎え(end)の時刻を入れてください`);
      if (toMin(d.end) <= toMin(d.start)) throw new ToolError(`${date} のお迎えの時刻が登園より前になっています`);
      const startsAt = atFromMinute(`${date}T${fromMin(toMin(d.start))}`), endsAt = atFromMinute(`${date}T${fromMin(toMin(d.end))}`);
      let id = existing?.id;
      if (id) {
        await ctx.env.DB.prepare(`UPDATE events SET title = ?, starts_at = ?, ends_at = ?, location = COALESCE(?, location) WHERE id = ?`).bind(title, startsAt, endsAt, a.place ?? null, id).run();
      } else {
        id = (await ctx.env.DB.prepare(
          `INSERT INTO events (title, department_id, starts_at, ends_at, location, notes, source, created_by, kind)
           VALUES (?, 'learning', ?, ?, ?, NULL, 'nursery', ?, 'nursery') RETURNING id`,
        ).bind(title, startsAt, endsAt, a.place ?? null, ctx.me.id).first<{ id: number }>())!.id;
        await ctx.env.DB.batch(setParticipants(ctx.env, id, [child.id]));
      }
      const runs = await refreshRuns(ctx.env, id);
      const drivers = (await ctx.env.DB.prepare(`SELECT e.kind, e.starts_at, m.name FROM events e LEFT JOIN members m ON m.id = e.driver_id WHERE e.id IN (?, ?)`).bind(runs.dropoff, runs.pickup).all<{ kind: string; starts_at: string; name: string | null }>()).results;
      out.push({ date, weekday: weekdayOf(date), id, ...Object.fromEntries(drivers.map((r) => [r.kind, { at: r.starts_at.slice(11, 16), driver: r.name ?? '担当なし' }])) });
    }
    const invites = await syncRunInvites(ctx.env);
    const unassigned = out.filter((x: any) => x.dropoff?.driver === '担当なし' || x.pickup?.driver === '担当なし').length;
    return { ok: true, days: out, unassigned_days: unassigned, invites, hint: unassigned ? '担当のない日があります。set_school_run で曜日ごとの担当を決めるか、update_event の driver で付けてください' : undefined };
  },

  async set_school_run(ctx: Ctx, a) {
    const s = await runSettings(ctx.env);
    const changing = a.dropoff !== undefined || a.pickup !== undefined || a.lead_minutes !== undefined || a.invite_title !== undefined || a.reassign || a.clear_changes;
    if (!changing) return await describe(ctx.env, s);
    requireParent(ctx, '送り・お迎えの決まりの変更');
    // 会社のカレンダーに出す名前は勤め先に届くので、AI(代理のトークン)からは変えさせない(外から入った指示で、任意の文を送らせないように)
    if (a.invite_title !== undefined && ctx.via === 'delegate') throw new ToolError('会社のカレンダーに出す名前は、画面で本人がログインして変えてください');
    const from = a.from ? okDate(a.from) : null;
    for (const kind of ['dropoff', 'pickup'] as RunKind[]) {
      if (a[kind] === undefined) continue;
      // from があれば、その日からの変わり目として足す(同じ日・同じ送り迎えの変わり目は置き換える)
      const target: DriverMap = from ? {} : s[kind];
      if (typeof a[kind] !== 'object' || a[kind] === null) throw new ToolError(`${kind} は {"月":"名前"} の形で入れてください`);
      for (const [k, v] of Object.entries(a[kind] as Record<string, unknown>)) {
        const m: Member | null = v ? await resolveMember(ctx, v) : null;
        target[weekdayKey(k)] = m?.id ?? null;
      }
      if (from) s.changes = [...(s.changes ?? []).filter((c) => !(c.from === from && c.kind === kind)), { from, kind, map: target }];
    }
    if (a.lead_minutes !== undefined) {
      const n = Number(a.lead_minutes);
      if (!Number.isInteger(n) || n < 0 || n > 240) throw new ToolError('lead_minutes は 0〜240 の分で入れてください');
      s.lead = n;
    }
    if (a.clear_changes) s.changes = [];
    if (a.invite_title !== undefined) s.title = String(a.invite_title).trim().slice(0, 40) || DEFAULTS.title;
    await saveSettings(ctx.env, s);
    // 名前を変えたら、送った招待を新しい名前で送り直す
    if (a.invite_title !== undefined) await ctx.env.DB.prepare(`UPDATE event_invites SET starts_at = NULL WHERE status = 'sent'`).run();
    const today = todayJST();
    // 何分前を変えたら、今日から先の送り・お迎えの時刻を置き直す
    if (a.lead_minutes !== undefined) {
      for (const n of (await ctx.env.DB.prepare(`SELECT id FROM events WHERE kind = 'nursery' AND starts_at >= ?`).bind(today).all<{ id: number }>()).results) await refreshRuns(ctx.env, n.id);
    }
    if (a.reassign) {
      for (const r of (await ctx.env.DB.prepare(`SELECT id, kind, starts_at FROM events WHERE kind IN ('dropoff', 'pickup') AND starts_at >= ?`).bind(today).all<{ id: number; kind: RunKind; starts_at: string }>()).results) {
        await ctx.env.DB.prepare(`UPDATE events SET driver_id = ? WHERE id = ?`).bind(driverFor(s, r.kind, r.starts_at.slice(0, 10)), r.id).run();
      }
    }
    const invites = await syncRunInvites(ctx.env);
    return { ok: true, ...(await describe(ctx.env, s)), invites };
  },
};
