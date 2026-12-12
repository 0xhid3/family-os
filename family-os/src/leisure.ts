// 第4段階: 余暇
//   - 外のカレンダー(Google カレンダーの iCal の非公開 URL)を3時間ごとに読み込む(予定名は既定で持ち主だけに見せ、家族には「予定あり」)
//   - 日本の祝日(振替休日・国民の休日を含む)を計算し、土日祝のうち予定の入っていない連休を探す
//   - 旅行の計画と記録。計画・予約済みならカレンダーに入れる。提案のための材料(空いている連休・家計・家族)をまとめて返す
import { readLimited } from './http';
import { inviteAddress, syncRunInvites } from './school-run';
import type { Env, ToolSpec } from './types';
import { addDays, sqlNow, todayJST } from './time';
import { ToolError, type Ctx, type Handler, requireParent, requireAdmin, resolveMember, activeMembers, familyProfile, update, getRow, S, str, int } from './toolkit';
import { parseIcs } from './ical';
import { idsOf, PARTICIPANT_IDS, setParticipants } from './event-people';

// ───────── 祝日 ─────────
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const dow = (date: string) => new Date(date + 'T00:00:00Z').getUTCDay();
function nthMonday(y: number, m: number, n: number) {
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  return ymd(y, m, 1 + ((8 - first) % 7) + (n - 1) * 7);
}
const holidayCache = new Map<number, Map<string, string>>();
export function holidays(y: number): Map<string, string> {
  if (holidayCache.has(y)) return holidayCache.get(y)!;
  const h = new Map<string, string>([
    [`${y}-01-01`, '元日'], [`${y}-02-11`, '建国記念の日'], [`${y}-02-23`, '天皇誕生日'], [`${y}-04-29`, '昭和の日'],
    [`${y}-05-03`, '憲法記念日'], [`${y}-05-04`, 'みどりの日'], [`${y}-05-05`, 'こどもの日'], [`${y}-08-11`, '山の日'],
    [`${y}-11-03`, '文化の日'], [`${y}-11-23`, '勤労感謝の日'],
    [nthMonday(y, 1, 2), '成人の日'], [nthMonday(y, 7, 3), '海の日'], [nthMonday(y, 9, 3), '敬老の日'], [nthMonday(y, 10, 2), 'スポーツの日'],
  ]);
  const k = y - 1980;
  h.set(ymd(y, 3, Math.floor(20.8431 + 0.242194 * k) - Math.floor(k / 4)), '春分の日');
  h.set(ymd(y, 9, Math.floor(23.2488 + 0.242194 * k) - Math.floor(k / 4)), '秋分の日');
  // 国民の休日: 祝日に挟まれた平日
  for (const d of [...h.keys()]) {
    const next = addDays(d, 1), after = addDays(d, 2);
    if (!h.has(next) && h.has(after) && dow(next) !== 0) h.set(next, '国民の休日');
  }
  // 振替休日: 日曜の祝日の次の、祝日でない日
  for (const d of [...h.keys()].sort()) {
    if (dow(d) !== 0) continue;
    let n = addDays(d, 1);
    while (h.has(n)) n = addDays(n, 1);
    h.set(n, '振替休日');
  }
  holidayCache.set(y, h);
  return h;
}
// 祝日でなくても、多くの家庭が休みの年末年始(12/29〜1/3)
const yearEnd = (date: string) => (date.slice(5) >= '12-29' || date.slice(5) <= '01-03' ? '年末年始' : null);
export const holidayName = (date: string) => holidays(+date.slice(0, 4)).get(date) ?? yearEnd(date);
const isOff = (date: string) => dow(date) === 0 || dow(date) === 6 || !!holidayName(date);
const WD = ['日', '月', '火', '水', '木', '金', '土'];
const label = (d: string) => `${+d.slice(5, 7)}/${+d.slice(8)}(${WD[dow(d)]}${holidayName(d) ? `・${holidayName(d)}` : ''})`;

// ───────── 空いている日 ─────────
async function freeWindows(env: Env, opts: { from: string; to: string; memberIds: number[]; minDays: number; includeWeekdays: boolean }) {
  const { from, to } = opts;
  const fam = (await env.DB.prepare(
    `SELECT title, starts_at, coalesce(ends_at, starts_at) AS ends_at, ${PARTICIPANT_IDS('events')} FROM events WHERE substr(starts_at, 1, 10) <= ? AND substr(coalesce(ends_at, starts_at), 1, 10) >= ?`,
  ).bind(to, from).all<any>()).results;
  const ext = opts.memberIds.length ? (await env.DB.prepare(
    `SELECT e.start_at, e.end_at, e.all_day, c.member_id FROM ext_events e JOIN calendars c ON c.id = e.calendar_id
     WHERE c.status = 'active' AND c.member_id IN (${opts.memberIds.map(() => '?').join(',')}) AND substr(e.start_at, 1, 10) <= ? AND substr(e.end_at, 1, 10) >= ?`,
  ).bind(...opts.memberIds, to, from).all<any>()).results : [];
  const lessons = (await env.DB.prepare(`SELECT name, weekday, (SELECT name FROM members WHERE id = member_id) AS who FROM lessons WHERE status = 'active' AND weekday IS NOT NULL`).all<any>()).results;
  const busy = new Map<string, string[]>();
  const mark = (d: string, why: string) => { const a = busy.get(d) ?? []; a.push(why); busy.set(d, a); };
  for (const e of fam) {
    const ids = idsOf(e.participant_ids);
    if (ids.length && !ids.some((i) => opts.memberIds.includes(i))) continue;
    for (let d = e.starts_at.slice(0, 10); d <= e.ends_at.slice(0, 10); d = addDays(d, 1)) mark(d, e.title);
  }
  for (const e of ext) {
    for (let d = e.start_at.slice(0, 10); d <= e.end_at.slice(0, 10); d = addDays(d, 1)) {
      if (e.all_day) { mark(d, '予定あり'); continue; }
      // 日中(9〜19時)にかかる予定だけを数える
      const s = d === e.start_at.slice(0, 10) ? e.start_at.slice(11, 16) : '00:00', t = d === e.end_at.slice(0, 10) ? e.end_at.slice(11, 16) : '24:00';
      if (s < '19:00' && t > '09:00') mark(d, '予定あり');
    }
  }
  const windows: any[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length >= opts.minDays) {
      const notes = run.flatMap((d) => lessons.filter((l) => l.weekday === dow(d)).map((l) => `${label(d)} ${l.who}の${l.name}`));
      windows.push({ start: run[0], end: run[run.length - 1], days: run.length, label: `${label(run[0])}〜${label(run[run.length - 1])} ${run.length}日`, holidays: run.map(holidayName).filter(Boolean), lesson_notes: notes });
    }
    run = [];
  };
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if ((opts.includeWeekdays || isOff(d)) && !busy.has(d)) run.push(d); else flush();
  }
  flush();
  return windows;
}

// ───────── 外のカレンダーの読み込み ─────────
export async function syncCalendars(env: Env, onlyId?: number) {
  const cals = (await env.DB.prepare(`SELECT * FROM calendars WHERE status = 'active' ${onlyId ? 'AND id = ?' : ''}`).bind(...(onlyId ? [onlyId] : [])).all<any>()).results;
  const today = todayJST();
  const fromUtc = Date.parse(`${addDays(today, -7)}T00:00:00+09:00`), toUtc = Date.parse(`${addDays(today, 120)}T23:59:59+09:00`);
  const results = [];
  for (const c of cals) {
    try {
      const res = await fetch(c.url, { headers: { accept: 'text/calendar' }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`読み込めませんでした(${res.status})`);
      const body = await readLimited(res, 8_000_000);
      if (!body) throw new Error('カレンダーが大きすぎます(8MB まで)');
      const text = new TextDecoder().decode(body);
      if (!text.includes('BEGIN:VCALENDAR')) throw new Error('iCal の形ではありません');
      const evs = parseIcs(text.slice(0, 8_000_000), fromUtc, toUtc).slice(0, 3000);
      // 取り込む行(予定名を出さない設定なら名前は空)。前回と同じ中身なら、消して入れ直さない(3時間ごとの書き込みを減らす)
      const rows = evs.map((e) => [e.start, e.end, e.allDay ? 1 : 0, c.title_scope === 'none' ? null : e.title || null]);
      const json = JSON.stringify(rows);
      const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json)))].map((b) => b.toString(16).padStart(2, '0')).join('');
      if (hash === c.events_hash) {
        await env.DB.prepare(`UPDATE calendars SET last_synced_at = ${sqlNow()}, last_error = NULL WHERE id = ?`).bind(c.id).run();
        results.push({ id: c.id, name: c.name, events: evs.length, unchanged: true });
        continue;
      }
      // 変わったときは、消す・入れる・記録するを1回のまとまりで行う(途中で失敗しても、予定が欠けたままにならない)
      await env.DB.batch([
        env.DB.prepare(`DELETE FROM ext_events WHERE calendar_id = ?`).bind(c.id),
        env.DB.prepare(`INSERT INTO ext_events (calendar_id, start_at, end_at, all_day, title)
          SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]') FROM json_each(?)`).bind(c.id, json),
        env.DB.prepare(`UPDATE calendars SET last_synced_at = ${sqlNow()}, last_error = NULL, event_count = ?, events_hash = ? WHERE id = ?`).bind(evs.length, hash, c.id),
      ]);
      results.push({ id: c.id, name: c.name, events: evs.length });
    } catch (e) {
      await env.DB.prepare(`UPDATE calendars SET last_error = ? WHERE id = ?`).bind(String((e as Error).message).slice(0, 300), c.id).run();
      results.push({ id: c.id, name: c.name, error: (e as Error).message });
    }
  }
  return results;
}

// ───────── 旅行 ─────────
async function syncTripEvent(ctx: Ctx, tripId: number) {
  const t = await getRow(ctx.env, 'trips', tripId);
  const wants = t.start_on && ['planned', 'booked', 'done'].includes(t.status);
  if (!wants) {
    if (t.event_id) {
      await ctx.env.DB.batch([ctx.env.DB.prepare(`UPDATE trips SET event_id = NULL WHERE id = ?`).bind(tripId), ctx.env.DB.prepare(`DELETE FROM events WHERE id = ?`).bind(t.event_id)]);
    }
    return;
  }
  const names = String(t.members ?? '').split(/[,、]/).map((s: string) => s.trim()).filter(Boolean);
  const all = await activeMembers(ctx.env);
  const ids = names.length ? all.filter((m) => names.includes(m.name)).map((m) => m.id) : all.map((m) => m.id);
  const title = `旅行: ${t.title}`;
  if (t.event_id && (await ctx.env.DB.prepare(`SELECT id FROM events WHERE id = ?`).bind(t.event_id).first())) {
    await ctx.env.DB.batch([
      ctx.env.DB.prepare(`UPDATE events SET title = ?, starts_at = ?, ends_at = ?, location = ? WHERE id = ?`).bind(title, t.start_on, t.end_on ?? t.start_on, t.destination, t.event_id),
      ...setParticipants(ctx.env, t.event_id, ids),
    ]);
  } else {
    const r = await ctx.env.DB.prepare(`INSERT INTO events (title, department_id, starts_at, ends_at, location, notes, created_by) VALUES (?, 'leisure', ?, ?, ?, ?, ?) RETURNING id`)
      .bind(title, t.start_on, t.end_on ?? t.start_on, t.destination, '旅行の計画から', ctx.me.id).first<{ id: number }>();
    await ctx.env.DB.batch([ctx.env.DB.prepare(`UPDATE trips SET event_id = ? WHERE id = ?`).bind(r!.id, tripId), ...setParticipants(ctx.env, r!.id, ids)]);
  }
}

const okDate = (v: unknown, what: string) => {
  if (v == null || v === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw new ToolError(`${what}は YYYY-MM-DD で入れてください`);
  return String(v);
};

export const leisureToolSpecs: ToolSpec[] = [
  {
    name: 'find_free_days',
    description: '土日祝のうち、家族の予定と外のカレンダー(仕事など)の予定が入っていない、まとまった休み(連休)を探す。旅行やおでかけの日を決めるときに使う。祝日・振替休日も考える。',
    parameters: S({
      from: str('探し始める日 YYYY-MM-DD(省略で今日)'), to: str('探し終わる日(省略で120日先)'),
      members: { type: 'array', items: { type: 'string' }, description: '一緒に行く家族の名前(省略で全員)' },
      min_days: int('何日以上続く休み(既定2)'), include_weekdays: { type: 'boolean', description: '平日も含めて探す(休みを取る前提)' },
    }),
  },
  {
    name: 'travel_context',
    description: '旅行の提案に使う材料をまとめて返す(親だけ): これからの連休、今年度の貯蓄の見込み、娯楽・旅行にかけてきた額、これまでの旅行、家族の年齢、余暇のコンテキスト。提案のルーティンの前に読む。',
    parameters: S({}),
  },
  {
    name: 'list_trips',
    description: '旅行(アイデア・計画・予約済み・行った)を一覧する。',
    parameters: S({ include_past: { type: 'boolean', description: '行った・やめたものも出す' } }),
  },
  {
    name: 'add_trip',
    description: '旅行を足す(親だけ)。status は idea(アイデア)・planned(計画)・booked(予約済み)・done(行った)。計画・予約済みで日付があれば、家族のカレンダーにも入る。',
    parameters: S({
      title: str('名前(例: 冬の軽井沢)'), destination: str('行き先'), start_on: str('出発日 YYYY-MM-DD'), end_on: str('帰る日'),
      status: { type: 'string', enum: ['idea', 'planned', 'booked', 'done'] }, budget: int('予算(円)'), members: str('行く人(カンマ区切り。省略で全員)'), notes: str('宿・交通・予約番号など'),
    }, ['title']),
  },
  {
    name: 'update_trip',
    description: '旅行を直す(親だけ)。予約したら status を booked、行ったら done にして cost(実際の費用)を入れる。create_album を true にすると、この旅行のアルバムを作って結び付ける。',
    parameters: S({
      id: int('旅行の id'), title: str('名前'), destination: str('行き先'), start_on: str('出発日'), end_on: str('帰る日'),
      status: { type: 'string', enum: ['idea', 'planned', 'booked', 'done', 'dropped'] }, budget: int('予算'), cost: int('実際の費用'), members: str('行く人'), notes: str('メモ'),
      create_album: { type: 'boolean' },
    }, ['id']),
  },
  {
    name: 'list_holidays',
    description: '日本の祝日(振替休日・国民の休日を含む)を返す。',
    parameters: S({ from: str('YYYY-MM-DD'), to: str('YYYY-MM-DD') }),
  },
  {
    name: 'list_busy',
    description: '外のカレンダー(仕事など)から読み込んだ予定を、誰の予定かと一緒に返す。予定名は、持ち主本人が画面で見たとき(または家族にも見せる設定のとき)だけ出る。LINE の家庭秘書には、いつも「予定あり」で返す。',
    parameters: S({ from: str('YYYY-MM-DD'), to: str('YYYY-MM-DD') }),
  },
  {
    name: 'manage_calendars',
    description: '外のカレンダー(Google カレンダーの「iCal 形式の非公開 URL」)を登録・一覧・止める・消す・今すぐ読み込む(管理者だけ)。URL は秘密の情報なので一覧には出さない。',
    parameters: S({
      add_url: str('登録する iCal の URL(https)'), member: str('誰のカレンダーか'), name: str('名前(仕事 など)'), titles: { type: 'string', enum: ['owner', 'family', 'none'], description: '予定名を誰に見せるか。owner: 持ち主だけ(既定。家族には「予定あり」)/ family: 家族にも / none: 取り込まない。どれも LINE の家庭秘書には出さない' },
      id: int('直すカレンダーの id'), status: { type: 'string', enum: ['active', 'paused'] }, delete: { type: 'boolean' }, sync: { type: 'boolean', description: '今すぐ読み込む' },
      send_invites: { type: 'boolean', description: '持ち主が担当の送り・お迎えを、このカレンダーに招待で送る(会社のカレンダーをふさぐ)' }, invite_email: str('招待の宛先(省略すると Google の iCal の URL から読み取る)'),
    }),
  },
];

// 予定名を誰に見せるか(titles か、前の形の show_titles)
const scopeOf = (a: any): 'none' | 'owner' | 'family' | null => {
  if (['none', 'owner', 'family'].includes(a.titles)) return a.titles;
  if (a.show_titles !== undefined) return a.show_titles ? 'family' : 'owner';
  return null;
};

export const leisureHandlers: Record<string, Handler> = {
  async find_free_days(ctx, a) {
    const from = okDate(a.from, '開始日') ?? todayJST(), to = okDate(a.to, '終了日') ?? addDays(from, 120);
    if (to < from || Date.parse(to) - Date.parse(from) > 400 * 86400e3) throw new ToolError('期間は400日までにしてください');
    const all = await activeMembers(ctx.env);
    const ids = Array.isArray(a.members) && a.members.length ? (await Promise.all(a.members.map((n: string) => resolveMember(ctx, n)))).filter(Boolean).map((m) => m!.id) : all.map((m) => m.id);
    const windows = await freeWindows(ctx.env, { from, to, memberIds: ids, minDays: Math.max(1, Number(a.min_days) || 2), includeWeekdays: !!a.include_weekdays });
    return { from, to, windows, note: '土日祝のうち、家族の予定と外のカレンダーの日中(9〜19時)の予定がない日をつなげています。' };
  },

  async travel_context(ctx) {
    requireParent(ctx, '旅行の材料を見ること');
    const today = todayJST();
    const windows = await freeWindows(ctx.env, { from: today, to: addDays(today, 150), memberIds: (await activeMembers(ctx.env)).map((m) => m.id), minDays: 2, includeWeekdays: false });
    const spend = (await ctx.env.DB.prepare(
      `SELECT substr(date, 1, 7) AS month, -sum(amount) AS spent FROM fin_transactions WHERE status = 'confirmed' AND category = '娯楽・旅行' AND amount < 0 AND date >= ? GROUP BY month ORDER BY month`,
    ).bind(`${addDays(today, -180).slice(0, 7)}-01`).all()).results;
    let savingsForecast: number | null = null;
    try {
      const { financeHandlers } = await import('./finance');
      const ov: any = await financeHandlers.finance_overview(ctx, {});
      savingsForecast = ov.totals.actual.savings + ov.totals.confirmed.savings + ov.totals.forecast.savings;
    } catch { /* 家計のデータがなくてもよい */ }
    const trips = (await ctx.env.DB.prepare(`SELECT title, destination, start_on, end_on, status, budget, cost FROM trips ORDER BY coalesce(start_on, created_at) DESC LIMIT 10`).all()).results;
    const notes = (await ctx.env.DB.prepare(`SELECT category, content FROM context_notes WHERE status = 'active' AND (pinned = 1 OR department_id = 'leisure' OR category IN ('好み', '住まい', '健康')) ORDER BY pinned DESC, id DESC LIMIT 60`).all()).results;
    return { today, family: await familyProfile(ctx.env), free_windows: windows.slice(0, 12), finance: { savings_forecast_this_fy: savingsForecast, leisure_spending_by_month: spend }, trips, context: notes };
  },

  async list_trips(ctx, a) {
    const rows = (await ctx.env.DB.prepare(
      `SELECT t.id, t.title, t.destination, t.start_on, t.end_on, t.status, t.budget, t.cost, t.members, t.notes, t.album_id,
         (SELECT count(*) FROM photos p WHERE p.album_id = t.album_id AND p.status = 'ready') AS photo_count
       FROM trips t ${a.include_past ? '' : `WHERE t.status IN ('idea', 'planned', 'booked')`}
       ORDER BY CASE t.status WHEN 'booked' THEN 0 WHEN 'planned' THEN 1 WHEN 'idea' THEN 2 ELSE 3 END, coalesce(t.start_on, '9999'), t.id DESC`,
    ).all<any>()).results;
    return ctx.me.role === 'parent' ? rows : rows.map(({ budget: _b, cost: _c, notes: _n, ...r }) => r);
  },

  async add_trip(ctx, a) {
    requireParent(ctx, '旅行の追加');
    const s = okDate(a.start_on, '出発日'), e = okDate(a.end_on, '帰る日') ?? s;
    if (s && e && e < s) throw new ToolError('帰る日が出発日より前です');
    const r = await ctx.env.DB.prepare(
      `INSERT INTO trips (title, destination, start_on, end_on, status, budget, members, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(String(a.title).slice(0, 100), a.destination ?? null, s, e, a.status ?? 'idea', a.budget ?? null, a.members ?? null, a.notes ? String(a.notes).slice(0, 2000) : null, ctx.me.id)
      .first<{ id: number }>();
    await syncTripEvent(ctx, r!.id);
    return { ok: true, id: r!.id };
  },

  async update_trip(ctx, a) {
    requireParent(ctx, '旅行の変更');
    const t = await getRow(ctx.env, 'trips', a.id);
    const f: Record<string, unknown> = {};
    for (const k of ['title', 'destination', 'status', 'budget', 'cost', 'members', 'notes']) if (a[k] !== undefined) f[k] = a[k];
    if (a.start_on !== undefined) f.start_on = okDate(a.start_on, '出発日');
    if (a.end_on !== undefined) f.end_on = okDate(a.end_on, '帰る日');
    let albumId = t.album_id;
    if (a.create_album && !albumId) {
      const al = await ctx.env.DB.prepare(`INSERT INTO albums (title, event_date, created_by) VALUES (?, ?, ?) RETURNING id`)
        .bind(String(f.title ?? t.title).slice(0, 100), (f.start_on ?? t.start_on) || null, ctx.me.id).first<{ id: number }>();
      f.album_id = albumId = al!.id;
    }
    if (Object.keys(f).length) await update(ctx.env, 'trips', a.id, f);
    await syncTripEvent(ctx, a.id);
    return { ok: true, album_id: albumId ?? undefined };
  },

  async list_holidays(_ctx, a) {
    const from = okDate(a.from, '開始日') ?? todayJST(), to = okDate(a.to, '終了日') ?? addDays(from, 365);
    const out: { date: string; name: string }[] = [];
    for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) for (const [date, name] of holidays(y)) if (date >= from && date <= to) out.push({ date, name });
    return out.sort((x, y) => (x.date < y.date ? -1 : 1));
  },

  async list_busy(ctx, a) {
    const from = okDate(a.from, '開始日') ?? todayJST(), to = okDate(a.to, '終了日') ?? addDays(from, 30);
    // 予定名を出すのは: 家族にも見せる設定のカレンダー、または持ち主本人。どちらも LINE の家庭秘書など代理の入口には出さない(LINE グループに流れないように)
    const canSee = ctx.via === 'web' || ctx.via === 'mcp';
    return (await ctx.env.DB.prepare(
      `SELECT e.start_at, e.end_at, e.all_day,
         CASE WHEN ? AND e.title IS NOT NULL AND (c.title_scope = 'family' OR (c.title_scope = 'owner' AND c.member_id = ?)) THEN e.title ELSE '予定あり' END AS title,
         (SELECT name FROM members WHERE id = c.member_id) AS who, c.name AS calendar
       FROM ext_events e JOIN calendars c ON c.id = e.calendar_id WHERE c.status = 'active' AND substr(e.start_at, 1, 10) <= ? AND substr(e.end_at, 1, 10) >= ? ORDER BY e.start_at LIMIT 1000`,
    ).bind(canSee ? 1 : 0, ctx.me.id, to, from).all()).results;
  },

  async manage_calendars(ctx, a) {
    requireAdmin(ctx, '外のカレンダーの管理');
    if (a.add_url) {
      const url = String(a.add_url).trim();
      if (!/^https:\/\/\S+$/.test(url)) throw new ToolError('https で始まる iCal の URL を入れてください');
      const m = await resolveMember(ctx, a.member ?? '自分');
      const r = await ctx.env.DB.prepare(`INSERT INTO calendars (member_id, name, url, title_scope) VALUES (?, ?, ?, ?) RETURNING id`)
        .bind(m!.id, String(a.name ?? 'カレンダー').slice(0, 40), url, scopeOf(a) ?? 'owner').first<{ id: number }>();
      const res = await syncCalendars(ctx.env, r!.id);
      return { ok: true, id: r!.id, sync: res[0] };
    }
    if (a.id) {
      await getRow(ctx.env, 'calendars', a.id);
      if (a.delete) await ctx.env.DB.batch([ctx.env.DB.prepare(`DELETE FROM ext_events WHERE calendar_id = ?`).bind(a.id), ctx.env.DB.prepare(`DELETE FROM calendars WHERE id = ?`).bind(a.id)]);
      else {
        const f: Record<string, unknown> = {};
        if (a.status) f.status = a.status;
        if (a.name) f.name = a.name;
        if (a.send_invites !== undefined) f.send_invites = a.send_invites ? 1 : 0;
        if (a.invite_email !== undefined) {
          const em = String(a.invite_email ?? '').trim().toLowerCase();
          if (em && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) throw new ToolError('招待の宛先はメールアドレスで入れてください');
          f.invite_email = em || null;
        }
        const scope = scopeOf(a);
        if (scope) f.title_scope = scope;
        if (Object.keys(f).length) await update(ctx.env, 'calendars', a.id, f);
        if (scope && scope !== 'none') await syncCalendars(ctx.env, a.id);   // 予定名を取り込み直す
        if (a.send_invites !== undefined || a.invite_email !== undefined) await syncRunInvites(ctx.env);   // 招待を送る・取り消す
      }
    }
    const sync = a.sync ? await syncCalendars(ctx.env) : undefined;
    const list = (await ctx.env.DB.prepare(
      `SELECT c.id, c.name, (SELECT name FROM members WHERE id = c.member_id) AS who, c.title_scope, c.status, c.last_synced_at, c.last_error, c.event_count, c.send_invites, c.invite_email, c.url FROM calendars c ORDER BY c.id`,
    ).all<any>()).results
      // URL は秘密の情報なので返さない。招待の宛先(読み取ったものを含む)だけ返す
      .map(({ url, invite_email, ...c }) => ({ ...c, send_invites: !!c.send_invites, invite_to: inviteAddress({ url, invite_email }) }));
    return { calendars: list, sync };
  },
};
