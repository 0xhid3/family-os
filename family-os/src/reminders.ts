import type { Env, Member } from './types';
import { addDays, dayAfter, sqlNow, todayJST, weekdayOf } from './time';
import * as line from './line';
import { brandInfo } from './brand';
import { deptHandlers } from './dept-tools';
import { financeHandlers } from './finance';
import { hasPush } from './notify';
import { notifyLevels } from './prefs';
import { briefFlex, briefText, type Brief, type BriefEvent, type BriefNote, type BriefPerson, type BriefTask, type BriefDeptCard, type InsightCard } from './line-flex';
import { LISTED, PARTICIPANT_IDS } from './event-people';

// 毎朝7時の LINE のまとめ(Flex Message のカルーセル1通)。カードは src/line-flex.ts:
//   総合 … 今日の予定・タスク・期限切れの数と、気にかけること(承認待ちの申請・期限が近いもの・月曜は書類・買い物リスト)
//   部門別 … 今日までのタスク(期限切れを含む)を部門ごとに
//   一人ずつ … 今日の予定(家族の予定と、外のカレンダーの予定。外のカレンダーは予定名を出さず「予定あり」だけ)
//   新しい提案 … この1日に入ったもの(3件まで)
// 家族の LINE グループ(LINE_GROUP_ID、なければ記録したグループが1つだけのとき)があれば、毎朝グループに1通送る。
//   グループは親(夫婦)のものとして、家族全体・親の分まで載せる。グループへの push はグループの人数分の通数に数えられる。
// グループが分からなければ、LINE のユーザー ID がある人のうち、朝のまとめを「端末にも届ける」にしていて
//   Web Push の端末がない人に、その人の分だけを1人1通送る。
// dry: 送らずに、作った Flex を LINE の検証の API に通して返す(/admin/digest?dry=1)
export async function morningDigest(env: Env, opts: { dry?: boolean } = {}): Promise<{ sent: number; to: 'group' | 'users'; dry?: unknown[] }> {
  const today = todayJST();
  const groupId = await familyGroupId(env);
  const dry: unknown[] = [];
  const deliver = async (to: string, b: Brief) => {
    const flex = briefFlex(b, appUrl(env), (await brandInfo(env)).name);
    if (opts.dry) {
      let check: unknown;
      try { await line.validatePush(env, [flex]); check = 'ok'; } catch (e) { check = String(e); }
      dry.push({ to: to === groupId ? 'group' : 'user', validate: check, brief: b, flex });
      return 0;
    }
    return sendDigest(env, to, flex, briefText(b));
  };

  if (groupId) {
    const sent = await deliver(groupId, await buildBrief(env, today, null));
    return { sent, to: 'group', ...(opts.dry ? { dry } : {}) };
  }

  const members = (await env.DB.prepare(
    `SELECT * FROM members WHERE status = 'active' AND line_user_id IS NOT NULL`,
  ).all<Member>()).results;
  let sent = 0;
  const level = await notifyLevels(env, members.map((m) => m.id), 'digest');
  for (const m of members) {
    if (level.get(m.id) !== 'push' || await hasPush(env, m.id)) continue;
    sent += await deliver(m.line_user_id!, await buildBrief(env, today, m));
  }
  return { sent, to: 'users', ...(opts.dry ? { dry } : {}) };
}

// まとめの中身を集める。viewer が null なら家族のグループ向け(家族全体・親の見え方)、人なら その人の分だけ(子なら家計を除く)
//   タスク … 期限切れ・今日まで・この先6日(今週)と、進行中のもの
//   予定 … 今日と明日(外のカレンダーは「予定あり」に、重なり・続きをまとめる)
export async function buildBrief(env: Env, today: string, viewer: Member | null): Promise<Brief> {
  const members = (await env.DB.prepare(`SELECT * FROM members WHERE status = 'active' ORDER BY role = 'child', id`).all<Member>()).results;
  const nameOf = new Map(members.map((m) => [m.id, m.name]));
  const parentView = !viewer || viewer.role === 'parent';
  const financeFilter = parentView ? '' : `AND department_id <> 'finance'`;
  const tomorrow = addDays(today, 1), weekEnd = addDays(today, 6);
  // 親の見え方で道具を呼ぶときの人(グループ向けは管理者の親)
  const asParent = viewer?.role === 'parent' ? viewer
    : !viewer ? members.find((m) => m.role === 'parent' && m.is_admin) ?? members.find((m) => m.role === 'parent') ?? null : null;

  // タスク(買い物は総合に数だけ出す)
  const rows = (await env.DB.prepare(
    `SELECT t.title, t.due_date, t.progress, t.assignee_id, t.department_id, d.name AS dept FROM tasks t JOIN departments d ON d.id = t.department_id
     WHERE t.status = 'open' AND (t.due_date <= ? OR t.progress = 'doing') AND COALESCE(t.kind, '') <> 'shopping' ${financeFilter.replace('department_id', 't.department_id')}
       ${viewer ? 'AND t.assignee_id = ?' : ''}
     ORDER BY d.sort, t.due_date IS NULL, t.due_date, t.id LIMIT 80`,
  ).bind(...(viewer ? [weekEnd, viewer.id] : [weekEnd])).all<{ title: string; due_date: string | null; progress: string | null; assignee_id: number | null; department_id: string; dept: string }>()).results;
  const toTask = (t: typeof rows[number]): BriefTask => ({
    title: t.title, who: !viewer && t.assignee_id ? nameOf.get(t.assignee_id) ?? null : null, due: t.due_date,
    overdueSince: t.due_date && t.due_date < today ? t.due_date : null, doing: t.progress === 'doing',
  });
  const depts: { id: string; name: string; tasks: BriefTask[] }[] = [];
  for (const t of rows) {
    let d = depts.find((x) => x.id === t.department_id);
    if (!d) depts.push(d = { id: t.department_id, name: t.dept, tasks: [] });
    d.tasks.push(toTask(t));
  }
  const dueBy = (t: { due_date: string | null }, day: string) => !!t.due_date && t.due_date <= day;

  // 予定(今日と明日にかかるもの)。参加者のいない予定は家族みんなの予定として全員に出す
  const events = (await env.DB.prepare(
    `SELECT id, title, starts_at, ends_at, location, ${PARTICIPANT_IDS('events')}, driver_id FROM events
     WHERE substr(starts_at, 1, 10) <= ? AND substr(COALESCE(ends_at, starts_at), 1, 10) >= ? ${financeFilter}
     ORDER BY starts_at`,
  ).bind(tomorrow, today).all<{ id: number; title: string; starts_at: string; ends_at: string | null; location: string | null; participant_ids: string | null; driver_id: number | null }>()).results;
  const ext = (await env.DB.prepare(
    `SELECT c.member_id, e.start_at, e.end_at, e.all_day FROM ext_events e JOIN calendars c ON c.id = e.calendar_id
     WHERE c.status = 'active' AND substr(e.start_at, 1, 10) <= ? AND substr(e.end_at, 1, 10) >= ? ORDER BY e.start_at`,
  ).bind(tomorrow, today).all<{ member_id: number; start_at: string; end_at: string; all_day: number }>()).results;

  const on = (day: string, s: string, e: string | null) => s.slice(0, 10) <= day && (e ?? s).slice(0, 10) >= day;
  const timed = (day: string, s: string, e: string | null, allDay: boolean) => {
    const whole = allDay || s.length <= 10 || s.slice(0, 10) < day;
    return { start: s, end: !whole && e && e.length > 10 && e.slice(0, 10) === day ? e : null, allDay: whole };
  };
  const ids = (j: string | null): number[] => { try { const a = JSON.parse(j ?? '[]'); return Array.isArray(a) ? a.map(Number) : []; } catch { return []; } };
  const joins = (e: typeof events[number], m: Member) => { const p = ids(e.participant_ids); return p.length === 0 || p.includes(m.id) || e.driver_id === m.id; };
  // 外のカレンダーは中身を出さないので、重なる・15分以内に続く予定を1つの「予定あり」にまとめる
  const minutes = (t: string) => +t.slice(11, 13) * 60 + +t.slice(14, 16);
  const busyOf = (memberId: number, day: string): BriefEvent[] => {
    const out: BriefEvent[] = [];
    for (const x of ext.filter((x) => x.member_id === memberId && on(day, x.start_at, x.end_at)).map((x) => timed(day, x.start_at, x.end_at, !!x.all_day))) {
      const last = out[out.length - 1];
      if (x.allDay) { if (!out.some((o) => o.allDay)) out.unshift({ ...x, title: '予定あり', sub: [], muted: true }); continue; }
      if (last && !last.allDay && last.end && minutes(x.start) <= minutes(last.end) + 15) {
        if (!x.end || x.end > last.end) last.end = x.end ?? last.end;
        continue;
      }
      out.push({ ...x, title: '予定あり', sub: [], muted: true });
    }
    return out;
  };
  const sortEv = (list: BriefEvent[]) => list.sort((a, b) => (a.allDay !== b.allDay ? (a.allDay ? -1 : 1) : a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  const dayOf = (m: Member, day: string): BriefEvent[] => {
    const list: BriefEvent[] = [];
    for (const e of events) {
      if (!on(day, e.starts_at, e.ends_at) || !joins(e, m)) continue;
      const p = ids(e.participant_ids);
      const sub = [e.location, e.driver_id === m.id ? '送迎' : null, p.length === 0 ? '家族' : null].filter((x): x is string => !!x);
      list.push({ ...timed(day, e.starts_at, e.ends_at, false), title: e.title, sub });
    }
    return sortEv([...list, ...busyOf(m.id, day)]);
  };
  // 家族の予定(外のカレンダーを除く)。だれの予定かを添える
  const familyOn = (day: string): BriefEvent[] => sortEv(events.filter((e) => on(day, e.starts_at, e.ends_at) && (!viewer || joins(e, viewer))).map((e) => {
    const p = ids(e.participant_ids);
    const who = p.length ? p.map((id) => nameOf.get(id)).filter(Boolean).join('・') : '家族';
    const sub = [who, e.location, e.driver_id ? `送迎 ${nameOf.get(e.driver_id) ?? ''}`.trim() : null].filter((x): x is string => !!x);
    return { ...timed(day, e.starts_at, e.ends_at, false), title: e.title, sub };
  }));

  const peopleOf = viewer ? [viewer] : members.filter((m) => m.role === 'parent' || events.some((e) => on(today, e.starts_at, e.ends_at) && ids(e.participant_ids).includes(m.id)));
  const people: BriefPerson[] = peopleOf.map((m) => ({
    name: m.name,
    events: dayOf(m, today),
    tomorrow: dayOf(m, tomorrow),
    tasks: rows.filter((t) => t.assignee_id === m.id).map(toTask).sort((a, b) => (a.due ?? '9') < (b.due ?? '9') ? -1 : 1),
  }));
  const who = viewer ? [viewer] : members;
  const eventCount = familyOn(today).length + who.reduce((n, m) => n + busyOf(m.id, today).length, 0);
  const tomorrowEvents = familyOn(tomorrow);
  const tomorrowCount = tomorrowEvents.length + who.reduce((n, m) => n + busyOf(m.id, tomorrow).length, 0);

  // 気にかけること(部門をまたぐもの: 承認待ちの申請)
  const notes: BriefNote[] = [];
  const ymd = (d: string) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}(${weekdayOf(d)})`;
  const yen = (n: number) => `${Math.round(n).toLocaleString('ja-JP')}円`;
  if (asParent) {
    const requests = (await env.DB.prepare(
      `SELECT r.title, r.amount, x.name FROM requests r JOIN members x ON x.id = r.requester_id WHERE r.status = 'pending' ${viewer ? 'AND r.requester_id <> ?' : ''} ORDER BY r.id`,
    ).bind(...(viewer ? [viewer.id] : [])).all<{ title: string; amount: number | null; name: string }>()).results;
    // 家族のグループ(viewer なし)には金額を出さない(グループには子や親族がいることもあるため)
    for (const r of requests) notes.push({ label: `承認待ちの申請 · ${r.name}`, text: r.title + (r.amount && viewer ? `(${yen(r.amount)})` : '') });
    // 担当が決まっていない送り・お迎え(この先1週間)
    const runs = (await env.DB.prepare(
      `SELECT title, starts_at FROM events WHERE kind IN ('dropoff', 'pickup') AND driver_id IS NULL AND starts_at >= ? AND starts_at < ? ORDER BY starts_at LIMIT 10`,
    ).bind(today, dayAfter(weekEnd)).all<{ title: string; starts_at: string }>()).results;
    for (const r of runs) notes.push({ label: `担当が決まっていません · ${ymd(r.starts_at.slice(0, 10))} ${r.starts_at.slice(11, 16).replace(/^0/, '')}`, text: r.title, alert: true });
  }

  // 部門ごとのカード(7部門。家計は親だけ)
  const deptRows = (await env.DB.prepare(`SELECT id, name FROM departments ORDER BY sort`).all<{ id: string; name: string }>()).results
    .filter((d) => parentView || d.id !== 'finance');
  const cards = new Map<string, BriefDeptCard>(deptRows.map((d) => [d.id, { id: d.id, name: d.name, metrics: [], items: [], tasks: depts.find((x) => x.id === d.id)?.tasks ?? [] }]));
  const card = (id: string) => cards.get(id);
  const idByName = new Map(deptRows.map((d) => [d.name, d.id]));
  // 期限の知らせ(予防接種・受診・お返し・誕生日・点検や交換・目標の振り返り)を、それぞれの部門へ
  const remind = asParent ? (await deptHandlers.get_reminders({ env, me: asParent }, { days: 14 }) as { items: { department: string; title: string; date: string; overdue?: boolean; now?: boolean; detail?: string }[] }).items : [];
  for (const x of remind) {
    const c = card(idByName.get(x.department) ?? '');
    if (c) c.items.push({ label: x.overdue ? `${ymd(x.date)}から過ぎています` : x.now ? 'いまが時期' : ymd(x.date), text: x.title + (x.detail ? ` · ${x.detail}` : ''), alert: !!x.overdue });
  }
  const count = (id: string, pred: (x: typeof remind[number]) => boolean) => remind.filter((x) => idByName.get(x.department) === id && pred(x)).length;

  // 家族経営: 今月の目標・家族会議の議題
  if (card('management')) {
    const goals = (await env.DB.prepare(`SELECT title FROM goals WHERE status = 'active' AND ((period_type = 'month' AND period = ?) OR (period_type = 'year' AND period = ?)) ORDER BY period_type = 'year', id LIMIT 10`)
      .bind(today.slice(0, 7), today.slice(0, 4)).all<{ title: string }>()).results;
    const topics = (await env.DB.prepare(`SELECT content FROM meeting_items WHERE kind = 'topic' AND status = 'open' ${financeFilter} ORDER BY id LIMIT 10`).all<{ content: string }>()).results;
    const c = card('management')!;
    c.metrics.push({ label: '今月・今年の目標', value: `${goals.length}` }, { label: '会議の議題', value: `${topics.length}` });
    c.items.unshift(...goals.slice(0, 3).map((g) => ({ label: '目標', text: g.title })), ...topics.slice(0, 3).map((t) => ({ label: '次に話すこと', text: t.content })));
  }
  // 家計: 今月の支出(3か月平均との差)・確認待ち
  if (card('finance') && asParent) {
    const c = card('finance')!;
    try {
      const costs = await financeHandlers.finance_costs({ env, me: asParent }, {}) as { total: number; breakdown: { category: string; spent: number; avg3: number; diff: number }[] } | undefined;
      const unconfirmed = (await env.DB.prepare(`SELECT count(*) AS n FROM fin_transactions WHERE status = 'unconfirmed'`).first<{ n: number }>())?.n ?? 0;
      if (costs && !viewer) {
        // 家族のグループには、金額を出さず、確認待ちの数だけ(グループには子や親族がいることもあるため)
        c.metrics.push({ label: '確認待ち', value: `${unconfirmed}件`, alert: unconfirmed > 0 });
      } else if (costs) {
        // 月の途中なので、3か月平均とは比べない(月末まで足りない分だけ少なく見える)
        c.metrics.push({ label: '今月の支出', value: costs.total >= 10000 ? `${(costs.total / 10000).toFixed(1)}万円` : yen(costs.total) }, { label: '確認待ち', value: `${unconfirmed}件`, alert: unconfirmed > 0 });
        c.items.push(...costs.breakdown.filter((x) => x.spent > 0).slice(0, 4).map((x) => ({ label: `${x.category}(今月)`, text: yen(x.spent) })));
      }
    } catch (e) { console.error('brief finance', e); }
  }
  // 暮らし: 買い物リスト・点検や交換
  if (card('living')) {
    const shopping = (await env.DB.prepare(`SELECT title FROM tasks WHERE kind = 'shopping' AND status = 'open' ORDER BY id LIMIT 30`).all<{ title: string }>()).results;
    const c = card('living')!;
    c.metrics.push({ label: '買い物', value: `${shopping.length}件` }, { label: '点検・交換', value: `${count('living', () => true)}件`, alert: count('living', (x) => !!x.overdue) > 0 });
    if (shopping.length) c.items.unshift({ label: '買い物リスト', text: shopping.slice(0, 8).map((x) => x.title).join('、') + (shopping.length > 8 ? ' ほか' : '') });
  }
  // 学び: 今日の習い事
  if (card('learning')) {
    const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
    const lessons = (await env.DB.prepare(`SELECT l.name, l.provider, l.start_time, m.name AS who FROM lessons l JOIN members m ON m.id = l.member_id WHERE l.status = 'active' AND l.weekday = ? ${viewer ? 'AND l.member_id = ?' : ''} ORDER BY l.start_time`)
      .bind(...(viewer ? [dow, viewer.id] : [dow])).all<{ name: string; provider: string | null; start_time: string | null; who: string }>()).results;
    const c = card('learning')!;
    c.metrics.push({ label: '今日の習い事', value: `${lessons.length}件` });
    c.items.unshift(...lessons.map((l) => ({ label: `${l.start_time ? l.start_time.replace(/^0/, '') + ' ' : ''}${l.who}`, text: `${l.name}${l.provider ? ` · ${l.provider}` : ''}` })));
  }
  // 健康・つきあい: 2週間以内の知らせの数
  if (card('health')) card('health')!.metrics.push({ label: '予防接種・受診(2週間)', value: `${count('health', () => true)}件`, alert: count('health', (x) => !!x.overdue) > 0 });
  if (card('relations')) card('relations')!.metrics.push({ label: 'お返し・誕生日(2週間)', value: `${count('relations', () => true)}件`, alert: count('relations', (x) => !!x.overdue) > 0 });
  // 余暇: 次の旅行・おでかけ
  if (card('leisure')) {
    const trips = (await env.DB.prepare(`SELECT title, destination, start_on, end_on, status FROM trips WHERE status IN ('planned', 'booked') AND COALESCE(end_on, start_on) >= ? ORDER BY start_on LIMIT 3`).bind(today).all<{ title: string; destination: string | null; start_on: string | null; end_on: string | null; status: string }>()).results;
    const ideas = (await env.DB.prepare(`SELECT count(*) AS n FROM trips WHERE status = 'idea'`).first<{ n: number }>())?.n ?? 0;
    const c = card('leisure')!;
    const next = trips[0]?.start_on;
    const days = next ? Math.round((Date.parse(next) - Date.parse(today)) / 86400000) : null;
    c.metrics.push({ label: '次の旅行まで', value: days === null ? '—' : days <= 0 ? '旅行中' : `${days}日` }, { label: '行きたい案', value: `${ideas}件` });
    c.items.unshift(...trips.map((t) => ({ label: `${t.start_on ? ymd(t.start_on) : '日付未定'}${t.end_on && t.end_on !== t.start_on ? `〜${ymd(t.end_on)}` : ''} · ${t.status === 'booked' ? '予約済み' : '計画中'}`, text: `${t.title}${t.destination ? `(${t.destination})` : ''}` })));
  }
  const deptCards = [...cards.values()];

  return {
    date: today, weekday: weekdayOf(today),
    eventCount, tomorrowCount,
    taskCount: rows.filter((t) => dueBy(t, today)).length,
    overdueCount: rows.filter((t) => t.due_date && t.due_date < today).length,
    weekCount: rows.filter((t) => t.due_date && t.due_date > today).length,
    family: familyOn(today), tomorrowFamily: tomorrowEvents,
    notes, depts: deptCards, people, insights: await newInsights(env, parentView),
  };
}

// Flex Message で送る。受け付けられなければ(形の誤りなど)文字だけで送り直す
async function sendDigest(env: Env, to: string, flex: unknown, plain: string): Promise<number> {
  try {
    await line.pushMessages(env, to, [flex]);
    return 1;
  } catch (e) {
    console.error('flex push failed, fallback to text', e);
    try { await line.push(env, to, plain); return 1; } catch (e2) { console.error('push failed', e2); return 0; }
  }
}

// この1日に入った提案(新しい順に3件まで)。親向けの提案は、親が読むときだけ
async function newInsights(env: Env, forParents: boolean): Promise<InsightCard[]> {
  return (await env.DB.prepare(
    `SELECT i.id, i.title, i.summary, d.name AS department FROM insights i JOIN departments d ON d.id = i.department_id
     WHERE i.status = 'active' AND i.created_at >= ${sqlNow('-1 day')} ${forParents ? '' : "AND i.audience = 'all'"}
     ORDER BY i.id DESC LIMIT 3`,
  ).all<InsightCard>()).results;
}

const appUrl = (env: Env) => (env.APP_URL || '').replace(/\/$/, '');

// 家族の LINE グループ: 設定(LINE_GROUP_ID)か、webhook で記録したグループが1つだけならそれ
export async function familyGroupId(env: Env): Promise<string | null> {
  if (env.LINE_GROUP_ID) return env.LINE_GROUP_ID;
  const groups = (await env.DB.prepare(`SELECT id FROM chats WHERE kind = 'group' LIMIT 2`).all<{ id: string }>()).results;
  return groups.length === 1 ? groups[0].id : null;
}

export async function digestFor(env: Env, m: Member, today: string): Promise<string | null> {
  const parts = await digestParts(env, m, today);
  if (!parts.length) return null;
  return `おはようございます、${m.name}さん。\n\n${parts.join('\n\n')}`;
}

export async function digestParts(env: Env, m: Member, today: string): Promise<string[]> {
  const parts: string[] = [];
  const financeFilter = m.role === 'parent' ? '' : `AND department_id <> 'finance'`;

  const tasks = (await env.DB.prepare(
    `SELECT title, due_date FROM tasks WHERE status = 'open' AND assignee_id = ? AND due_date <= ? ${financeFilter} ORDER BY due_date LIMIT 20`,
  ).bind(m.id, today).all<{ title: string; due_date: string }>()).results;
  if (tasks.length) {
    parts.push('【今日までのタスク】\n' + tasks.map((t) => `・${t.title}${t.due_date < today ? `(${t.due_date.slice(5)}から遅れ)` : ''}`).join('\n'));
  }

  const events = (await env.DB.prepare(
    `SELECT title, starts_at, location, driver_id FROM events
     WHERE starts_at >= ? AND starts_at < ? ${financeFilter}
       AND (driver_id = ? OR ${LISTED('events')})
     ORDER BY starts_at`,
  ).bind(today, dayAfter(today), m.id, m.id).all<{ title: string; starts_at: string; location: string | null; driver_id: number | null }>()).results;
  if (events.length) {
    parts.push('【今日の予定】\n' + events.map((e) => {
      const time = e.starts_at.length > 10 ? e.starts_at.slice(11, 16) + ' ' : '';
      return `・${time}${e.title}${e.location ? `(${e.location})` : ''}${e.driver_id === m.id ? ' ※送迎担当' : ''}`;
    }).join('\n'));
  }

  if (m.role === 'parent') {
    const requests = (await env.DB.prepare(
      `SELECT r.id, r.title, x.name FROM requests r JOIN members x ON x.id = r.requester_id WHERE r.status = 'pending' AND r.requester_id <> ?`,
    ).bind(m.id).all<{ id: number; title: string; name: string }>()).results;
    if (requests.length) parts.push('【承認待ちの申請】\n' + requests.map((r) => `・${r.name}: ${r.title}(id ${r.id})`).join('\n'));

    // 期限を過ぎた・3日以内のもの(get_reminders と同じ中身。以前は Grok の朝のタスクが LINE に送っていた)
    const soon = await deptHandlers.get_reminders({ env, me: m }, { days: 3 }) as { items: { title: string; date: string; overdue?: boolean; now?: boolean }[] };
    if (soon.items.length) {
      parts.push('【期限が近いもの】\n' + soon.items.slice(0, 15).map((x) =>
        `・${x.title}(${x.overdue ? `${x.date.slice(5)}から過ぎています` : x.now ? 'いまが時期' : x.date.slice(5)})`).join('\n'));
    }

    if (weekdayOf(today) === '月') {
      const docs = (await env.DB.prepare(
        `SELECT title, expires_on FROM documents WHERE expires_on IS NOT NULL AND expires_on <= ? ORDER BY expires_on`,
      ).bind(addDays(today, 30)).all<{ title: string; expires_on: string }>()).results;
      if (docs.length) parts.push('【期限が近い書類】\n' + docs.map((d) => `・${d.title}(${d.expires_on})`).join('\n'));
    }
  }

  return parts;
}
