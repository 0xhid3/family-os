// 第2段階の道具: 健康・つきあい・学び・家族経営の記録と、期限が近いもの(リマインド)
import type { ToolSpec } from './types';
import { addDays, todayJST } from './time';
import { likeContains } from './like';
import {
  ToolError, type Ctx, type Handler, resolveDept, isParent, requireParent, ageLabel, resolveMember, activeMembers,
  pick, update, getRow, col, S, str, int, DEPT, DATE,
} from './toolkit';
import { SCHEDULE_CODES, isGirlRelation, scheduleFor } from './schedule';
import { HOME_KINDS } from './living';

const num = (d: string) => ({ type: 'number', description: d });
const bool = (d: string) => ({ type: 'boolean', description: d });
const arr = (d: string, items: Record<string, unknown> = { type: 'string' }) => ({ type: 'array', items, description: d });
const ymd = (v: unknown, what: string, required = false): string | null => {
  if (v == null || v === '') { if (required) throw new ToolError(`${what}を入れてください`); return null; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw new ToolError(`${what}は YYYY-MM-DD で入れてください`);
  return String(v);
};
const text = (v: unknown, max = 500) => (v == null || v === '' ? null : String(v).trim().slice(0, max));

async function memberRequired(ctx: Ctx, name: unknown) {
  const m = await resolveMember(ctx, name);
  if (!m) throw new ToolError('誰のことか(家族の名前)を入れてください');
  return m;
}

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
function weekdayOf(v: unknown): number | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number' || /^\d$/.test(String(v))) { const n = Number(v); if (n >= 0 && n <= 6) return n; }
  const i = WEEKDAYS.indexOf(String(v).trim().charAt(0));
  if (i < 0) throw new ToolError('曜日は 日〜土 か 0〜6 で入れてください');
  return i;
}

// お返しの期限の目安(もらった日から)
const RETURN_DAYS: [RegExp, number][] = [[/出産/, 30], [/結婚/, 30], [/入学|入園|就職|卒業/, 30], [/香典|弔/, 49], [/見舞/, 30]];
const NEEDS_RETURN = /(祝|香典|見舞)/;

export const deptToolSpecs: ToolSpec[] = [
  // ───────── 健康 ─────────
  {
    name: 'log_visit',
    description: '通院の記録を残す(親だけ)。「〇〇が今日△△クリニックで風邪と言われた」などを記録する。次の受診日があれば next_visit に入れる。',
    parameters: S({
      member: str('誰が(家族の名前)'), visited_on: DATE('受診した日'), reason: str('症状・目的'), facility: str('病院・クリニック'),
      diagnosis: str('診断'), treatment: str('処方・処置'), next_visit: DATE('次の受診日'), cost: int('支払った額(円)'), notes: str('メモ'),
    }, ['member', 'visited_on', 'reason']),
  },
  {
    name: 'get_immunization_schedule',
    description: '子どもの予防接種・乳幼児健診の時期の目安と、済んだかどうかを返す(生年月日から計算)。code を log_immunization に渡すと済みになる。実際の時期は自治体とかかりつけ医に合わせる。',
    parameters: S({ member: str('子どもの名前(省略で子ども全員)') }),
  },
  {
    name: 'log_immunization',
    description: '予防接種・健診が済んだことを記録する(親だけ)。スケジュールの項目なら code を、それ以外(インフルエンザなど)は name を入れる。',
    parameters: S({ member: str('誰が'), code: str('スケジュールの code(例: hepb-1)'), name: str('スケジュール外のときの名前'), done_on: DATE('受けた日'), facility: str('病院'), notes: str('メモ') }, ['member', 'done_on']),
  },
  {
    name: 'mark_past_immunizations_done',
    description: 'スケジュールのうち、目安の時期を過ぎたものをまとめて「済み」にする(親だけ)。使い始める前に受けた分を片づけるとき。',
    parameters: S({ member: str('子どもの名前'), before: DATE('この日より前に時期が終わったものを済みにする(省略で今日)') }, ['member']),
  },
  {
    name: 'log_growth',
    description: '身長・体重・頭囲を記録する(親だけ)。',
    parameters: S({ member: str('誰の'), measured_on: DATE('測った日'), height_cm: num('身長(cm)'), weight_kg: num('体重(kg)'), head_cm: num('頭囲(cm)'), notes: str('メモ') }, ['member', 'measured_on']),
  },
  {
    name: 'list_health',
    description: '健康の記録(通院・予防接種・成長)を一覧する。',
    parameters: S({ member: str('誰の(省略で全員)'), kind: { type: 'string', enum: ['visits', 'immunizations', 'growth', 'all'] }, limit: int('件数(既定50)') }),
  },
  {
    name: 'delete_health_record',
    description: '健康の記録を1件消す(親だけ)。',
    parameters: S({ kind: { type: 'string', enum: ['visits', 'immunizations', 'growth'] }, id: int('記録の id') }, ['kind', 'id']),
  },
  // ───────── つきあい ─────────
  {
    name: 'list_contacts',
    description: '親族・知人の名簿を引く(親だけ)。query で名前・続柄・世帯を探す。',
    parameters: S({ query: str('探す言葉'), side: { type: 'string', enum: ['husband', 'wife', 'both', 'friend', 'other'] } }),
  },
  {
    name: 'add_contact',
    description: '名簿に親族・知人を足す(親だけ)。side は 夫側=husband・妻側=wife・両方=both・友人=friend。誕生日は年が分からなければ --MM-DD。',
    parameters: S({
      name: str('名前'), kana: str('よみ'), relation: str('続柄(夫の父・妻の姉・友人 など)'), side: { type: 'string', enum: ['husband', 'wife', 'both', 'friend', 'other'] },
      household: str('世帯(〇〇家)'), birthday: str('誕生日 YYYY-MM-DD か --MM-DD'), phone: str('電話'), address: str('住所'), notes: str('好み・アレルギー・気をつけること'),
    }, ['name']),
  },
  {
    name: 'update_contact',
    description: '名簿の人の情報を直す・しまう(親だけ)。',
    parameters: S({
      id: int('名簿の id'), name: str('名前'), kana: str('よみ'), relation: str('続柄'), side: { type: 'string', enum: ['husband', 'wife', 'both', 'friend', 'other'] },
      household: str('世帯'), birthday: str('誕生日'), phone: str('電話'), address: str('住所'), notes: str('メモ'), status: { type: 'string', enum: ['active', 'archived'] },
    }, ['id']),
  },
  {
    name: 'log_gift',
    description: 'もらった・贈ったものを記録する(親だけ)。もらったお祝いはお返しが要るものとして期限(出産祝いなら1か月)を自動で付ける。お返し不要なら needs_return を false に。',
    parameters: S({
      direction: { type: 'string', enum: ['received', 'given'] }, contact: str('相手(名簿の名前)'), person: str('名簿にない相手の名前'),
      occasion: str('出産祝い・誕生日・お歳暮・お中元・手土産 など'), item: str('品物'), amount: int('だいたいの金額(円)'), gift_on: DATE('もらった日・贈った日'),
      needs_return: bool('お返しが要るか'), return_due: DATE('お返しの期限'), notes: str('メモ'),
    }, ['direction', 'item', 'gift_on']),
  },
  {
    name: 'update_gift',
    description: '贈り物の記録を直す。お返しをしたら return_status を done にし、return_item と return_on を入れる(親だけ)。',
    parameters: S({
      id: int('記録の id'), return_status: { type: 'string', enum: ['none', 'pending', 'done'] }, return_item: str('お返しの品'), return_on: DATE('お返しした日'),
      return_due: DATE('お返しの期限'), item: str('品物'), notes: str('メモ'),
    }, ['id']),
  },
  {
    name: 'list_gifts',
    description: 'もらった・贈ったものを一覧する(親だけ)。pending_only でお返し待ちだけ。',
    parameters: S({ direction: { type: 'string', enum: ['received', 'given'] }, pending_only: bool('お返し待ちだけ'), contact: str('相手の名前') }),
  },
  // ───────── 学び ─────────
  {
    name: 'list_lessons',
    description: '習い事を一覧する。',
    parameters: S({ member: str('誰の(省略で全員)'), include_ended: bool('やめたものも出す') }),
  },
  {
    name: 'add_lesson',
    description: '習い事を登録する(親だけ)。毎週の曜日と時間を入れると、カレンダーに毎週の予定として出る。',
    parameters: S({
      member: str('誰の'), name: str('習い事(スイミング など)'), provider: str('教室・場所'), weekday: str('曜日(日〜土)'),
      start_time: str('始まり HH:MM'), end_time: str('終わり HH:MM'), fee_monthly: int('月謝(円)'), started_on: DATE('始めた日'), contact: str('連絡先・アプリ'), notes: str('メモ'),
    }, ['member', 'name']),
  },
  {
    name: 'update_lesson',
    description: '習い事の情報を直す・休む・やめる(親だけ)。やめたら status を ended に。',
    parameters: S({
      id: int('習い事の id'), name: str('名前'), provider: str('教室'), weekday: str('曜日'), start_time: str('始まり'), end_time: str('終わり'),
      fee_monthly: int('月謝'), status: { type: 'string', enum: ['active', 'paused', 'ended'] }, ended_on: DATE('やめた日'), contact: str('連絡先'), notes: str('メモ'),
    }, ['id']),
  },
  // ───────── 家族経営 ─────────
  {
    name: 'add_minutes',
    description: '家族会議の議事録を残す(親だけ)。本文から決めたこと(decisions)・次に話すこと(topics)・やること(tasks)を洗い出して一緒に渡すと、家族会議の記録とタスクに登録する。',
    parameters: S({
      held_on: DATE('話した日'), title: str('題(12月の家族会議 など)'), attendees: str('出た人(カンマ区切り)'), body: str('議事録の本文'), transcript: str('録音の文字起こしの全文(あれば)'),
      decisions: arr('決めたこと'), topics: arr('次に話すこと'),
      tasks: arr('やること', { type: 'object', properties: { title: { type: 'string' }, department: { type: 'string' }, assignee: { type: 'string' }, due_date: { type: 'string' } }, required: ['title'] }),
    }, ['held_on', 'title']),
  },
  {
    name: 'update_minutes',
    description: '家族会議の議事録を直す・消す(親だけ)。渡した項目だけ変わる。decisions・topics は直したあとの全部を渡すと、なくなったものは消え、増えたものが足される。add_tasks でやることを足せる(できたタスクの変更はタスクの道具で)。delete: true で議事録を消す(決めたこと・次に話すことも消える。タスクは残る)。',
    parameters: S({
      id: int('議事録の id'), held_on: DATE('話した日'), title: str('題'), attendees: str('出た人(カンマ区切り)'), body: str('議事録の本文'), transcript: str('文字起こしの全文'),
      decisions: arr('決めたこと(直したあとの全部)'), topics: arr('次に話すこと(直したあとの全部)'),
      add_tasks: arr('足すやること', { type: 'object', properties: { title: { type: 'string' }, department: { type: 'string' }, assignee: { type: 'string' }, due_date: { type: 'string' } }, required: ['title'] }),
      delete: bool('議事録を消す'),
    }, ['id']),
  },
  {
    name: 'list_minutes',
    description: '議事録を新しい順に一覧する。id を渡すとその議事録の本文と、決めたこと・タスクを返す。',
    parameters: S({ id: int('議事録の id'), limit: int('件数(既定20)') }),
  },
  {
    name: 'list_goals',
    description: '家族の方針と目標を一覧する。既定では今月・今の半期・今年の、まだ終わっていないもの。',
    parameters: S({ period_type: { type: 'string', enum: ['month', 'half', 'year'] }, period: str('2026-12 / 2026H2 / 2026'), include_closed: bool('終わったものも出す') }),
  },
  {
    name: 'add_goal',
    description: '方針(policy)か目標(goal)を決める(親だけ)。period_type は month・half(半期。H1=1〜6月、H2=7〜12月)・year。period を省略すると今の期間。',
    parameters: S({
      period_type: { type: 'string', enum: ['month', 'half', 'year'] }, period: str('2026-12 / 2026H2 / 2026'), kind: { type: 'string', enum: ['policy', 'goal'] },
      title: str('方針・目標'), target: str('何をもって達成か'), department: DEPT, owner: str('担当(家族の名前)'),
    }, ['period_type', 'title']),
  },
  {
    name: 'update_goal',
    description: '方針・目標を直す、振り返る(親だけ)。達成したら status を achieved、届かなかったら missed にして review に振り返りを書く。',
    parameters: S({ id: int('目標の id'), title: str('方針・目標'), target: str('達成の基準'), status: { type: 'string', enum: ['active', 'achieved', 'missed', 'dropped'] }, review: str('振り返り') }, ['id']),
  },
  // ───────── リマインド ─────────
  {
    name: 'get_reminders',
    description: '期限が近いものをまとめて返す(親だけ): 予防接種・健診、次の受診、お返しの期限、名簿の人の誕生日、月末の目標の振り返り、住まいの期限(防災の備え・交換や点検・保証・契約の更新)。朝の知らせや「何か忘れてない？」に使う。',
    parameters: S({ days: int('何日先まで(既定14)') }),
  },
];

// ───────── 中身 ─────────

function currentPeriod(type: string, today = todayJST()): string {
  if (type === 'month') return today.slice(0, 7);
  if (type === 'half') return `${today.slice(0, 4)}H${Number(today.slice(5, 7)) <= 6 ? 1 : 2}`;
  return today.slice(0, 4);
}

async function immunizationStatus(ctx: Ctx, memberName?: unknown) {
  const today = todayJST();
  const kids = (await activeMembers(ctx.env)).filter((m) => m.role === 'child' && m.birth_date);
  const target = memberName ? kids.filter((k) => k.name === String(memberName).trim()) : kids;
  if (memberName && !target.length) throw new ToolError('その子の生年月日が登録されていません(家族のページで登録してください)');
  const out = [];
  for (const k of target) {
    const done = (await ctx.env.DB.prepare(`SELECT id, code, name, done_on, facility FROM immunizations WHERE member_id = ? ORDER BY done_on`).bind(k.id).all<any>()).results;
    const doneBy = new Map(done.filter((d) => d.code !== 'other').map((d) => [d.code, d]));
    const items = scheduleFor(k.birth_date!, isGirlRelation(k.relation)).map((it) => {
      const rec = doneBy.get(it.code);
      const status = rec ? 'done' : today > it.to ? 'overdue' : today >= it.from ? 'due' : it.from <= addDays(today, 45) ? 'soon' : 'later';
      return { ...it, status, done_on: rec?.done_on ?? null, record_id: rec?.id ?? null };
    });
    out.push({ member: k.name, birth_date: k.birth_date, age: ageLabel(k.birth_date), items, others: done.filter((d) => d.code === 'other') });
  }
  return { note: '時期は標準的な目安です。実際の時期・対象・ワクチンの種類は自治体の案内とかかりつけ医に合わせてください。', children: out };
}

export const deptHandlers: Record<string, Handler> = {
  // ───────── 健康 ─────────
  async log_visit(ctx, a) {
    requireParent(ctx, '通院の記録');
    const m = await memberRequired(ctx, a.member);
    const r = await ctx.env.DB.prepare(
      `INSERT INTO medical_visits (member_id, visited_on, facility, reason, diagnosis, treatment, next_visit, cost, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(m.id, ymd(a.visited_on, '受診した日', true), text(a.facility, 100), text(a.reason, 300), text(a.diagnosis, 300), text(a.treatment, 500),
      ymd(a.next_visit, '次の受診日'), a.cost != null ? Math.round(Number(a.cost)) : null, text(a.notes, 1000), ctx.me.id).first<{ id: number }>();
    return { ok: true, id: r!.id };
  },

  async get_immunization_schedule(ctx, a) {
    return immunizationStatus(ctx, a.member);
  },

  async log_immunization(ctx, a) {
    requireParent(ctx, '予防接種・健診の記録');
    const m = await memberRequired(ctx, a.member);
    let code = 'other', name = text(a.name, 100);
    if (a.code && a.code !== 'other') {
      if (!SCHEDULE_CODES.has(a.code)) throw new ToolError(`スケジュールにない code です: ${a.code}`);
      code = a.code;
      const item = m.birth_date ? scheduleFor(m.birth_date, isGirlRelation(m.relation)).find((x) => x.code === code) : null;
      name = item?.name ?? name ?? code;
      const dup = await ctx.env.DB.prepare(`SELECT id FROM immunizations WHERE member_id = ? AND code = ?`).bind(m.id, code).first();
      if (dup) throw new ToolError('この項目はもう済みになっています');
    }
    if (!name) throw new ToolError('スケジュール外のときは name を入れてください');
    const r = await ctx.env.DB.prepare(
      `INSERT INTO immunizations (member_id, code, name, done_on, facility, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(m.id, code, name, ymd(a.done_on, '受けた日', true), text(a.facility, 100), text(a.notes, 500), ctx.me.id).first<{ id: number }>();
    return { ok: true, id: r!.id };
  },

  async mark_past_immunizations_done(ctx, a) {
    requireParent(ctx, '予防接種・健診の記録');
    const m = await memberRequired(ctx, a.member);
    if (!m.birth_date) throw new ToolError('生年月日が登録されていません');
    const before = ymd(a.before, '日付') ?? todayJST();
    const done = new Set((await ctx.env.DB.prepare(`SELECT code FROM immunizations WHERE member_id = ?`).bind(m.id).all<{ code: string }>()).results.map((r) => r.code));
    const items = scheduleFor(m.birth_date, isGirlRelation(m.relation)).filter((it) => it.to < before && !done.has(it.code));
    if (items.length) {
      await ctx.env.DB.batch(items.map((it) => ctx.env.DB.prepare(
        `INSERT INTO immunizations (member_id, code, name, done_on, notes, created_by) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(m.id, it.code, it.name, it.to, '使い始める前の分をまとめて済みにした', ctx.me.id)));
    }
    return { ok: true, marked: items.length };
  },

  async log_growth(ctx, a) {
    requireParent(ctx, '成長の記録');
    const m = await memberRequired(ctx, a.member);
    const n = (v: unknown, lo: number, hi: number, what: string) => {
      if (v == null || v === '') return null;
      const x = Number(v);
      if (!Number.isFinite(x) || x < lo || x > hi) throw new ToolError(`${what}の値がおかしいようです`);
      return Math.round(x * 10) / 10;
    };
    const h = n(a.height_cm, 30, 220, '身長'), w = n(a.weight_kg, 1, 200, '体重'), hd = n(a.head_cm, 20, 70, '頭囲');
    if (h == null && w == null && hd == null) throw new ToolError('身長・体重・頭囲のどれかを入れてください');
    const r = await ctx.env.DB.prepare(
      `INSERT INTO growth_records (member_id, measured_on, height_cm, weight_kg, head_cm, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(m.id, ymd(a.measured_on, '測った日', true), h, w, hd, text(a.notes, 300), ctx.me.id).first<{ id: number }>();
    return { ok: true, id: r!.id };
  },

  // 医療費の額はお金の話なので、子には出さない(習い事の月謝・旅行の予算と同じ)
  async list_health(ctx, a) {
    const m = a.member ? await memberRequired(ctx, a.member) : null;
    const kind = a.kind ?? 'all';
    const limit = Math.min(Math.max(Number(a.limit) || 50, 1), 200);
    const by = m ? 'WHERE x.member_id = ?' : '';
    const binds = m ? [m.id] : [];
    const out: Record<string, unknown> = {};
    if (kind === 'all' || kind === 'visits') {
      out.visits = (await ctx.env.DB.prepare(
        `SELECT x.id, ${col('x.member_id', 'member')}, x.visited_on, x.facility, x.reason, x.diagnosis, x.treatment, x.next_visit, ${isParent(ctx) ? 'x.cost' : 'NULL AS cost'}, x.notes
         FROM medical_visits x ${by} ORDER BY x.visited_on DESC, x.id DESC LIMIT ${limit}`,
      ).bind(...binds).all()).results;
    }
    if (kind === 'all' || kind === 'immunizations') {
      out.immunizations = (await ctx.env.DB.prepare(
        `SELECT x.id, ${col('x.member_id', 'member')}, x.code, x.name, x.done_on, x.facility, x.notes FROM immunizations x ${by} ORDER BY x.done_on DESC LIMIT ${limit}`,
      ).bind(...binds).all()).results;
    }
    if (kind === 'all' || kind === 'growth') {
      out.growth = (await ctx.env.DB.prepare(
        `SELECT x.id, ${col('x.member_id', 'member')}, x.measured_on, x.height_cm, x.weight_kg, x.head_cm, x.chest_cm, x.foot_cm, x.notes FROM growth_records x ${by} ORDER BY x.measured_on, x.id LIMIT ${limit * 4}`,
      ).bind(...binds).all()).results;
    }
    return out;
  },

  async delete_health_record(ctx, a) {
    requireParent(ctx, '健康の記録の削除');
    const table = ({ visits: 'medical_visits', immunizations: 'immunizations', growth: 'growth_records' } as Record<string, string>)[a.kind];
    if (!table) throw new ToolError('kind が不正です');
    await getRow(ctx.env, table, a.id);
    await ctx.env.DB.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(a.id).run();
    return { ok: true, deleted: true };
  },

  // ───────── つきあい ─────────
  async list_contacts(ctx, a) {
    requireParent(ctx, '名簿を見ること');
    const where = [`status = 'active'`];
    const binds: unknown[] = [];
    if (a.side) { where.push('side = ?'); binds.push(a.side); }
    if (a.query) { where.push('(name LIKE ? OR kana LIKE ? OR relation LIKE ? OR household LIKE ?)'); const q = likeContains(String(a.query)); binds.push(q, q, q, q); }
    return (await ctx.env.DB.prepare(
      `SELECT id, name, kana, relation, side, household, birthday, phone, address, notes FROM contacts WHERE ${where.join(' AND ')} ORDER BY household, kana, name LIMIT 300`,
    ).bind(...binds).all()).results;
  },

  async add_contact(ctx, a) {
    requireParent(ctx, '名簿への追加');
    const name = text(a.name, 60);
    if (!name) throw new ToolError('名前を入れてください');
    if (a.birthday && !/^(\d{4}|-)-\d{2}-\d{2}$/.test(a.birthday)) throw new ToolError('誕生日は YYYY-MM-DD か --MM-DD で入れてください');
    const r = await ctx.env.DB.prepare(
      `INSERT INTO contacts (name, kana, relation, side, household, birthday, phone, address, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(name, text(a.kana, 60), text(a.relation, 40), a.side ?? null, text(a.household, 60), a.birthday || null, text(a.phone, 40), text(a.address, 200), text(a.notes, 1000), ctx.me.id)
      .first<{ id: number }>();
    return { ok: true, id: r!.id };
  },

  async update_contact(ctx, a) {
    requireParent(ctx, '名簿の変更');
    await getRow(ctx.env, 'contacts', a.id);
    if (a.birthday && !/^(\d{4}|-)-\d{2}-\d{2}$/.test(a.birthday)) throw new ToolError('誕生日は YYYY-MM-DD か --MM-DD で入れてください');
    await update(ctx.env, 'contacts', a.id, pick(a, ['name', 'kana', 'relation', 'side', 'household', 'birthday', 'phone', 'address', 'notes', 'status']));
    return { ok: true };
  },

  async log_gift(ctx, a) {
    requireParent(ctx, '贈り物の記録');
    let contactId: number | null = null, person = text(a.person, 60);
    if (a.contact) {
      const c = await ctx.env.DB.prepare(`SELECT id, name FROM contacts WHERE status = 'active' AND (name = ? OR name LIKE ?) LIMIT 1`).bind(a.contact, likeContains(String(a.contact))).first<{ id: number; name: string }>();
      if (c) contactId = c.id; else person = person ?? text(a.contact, 60);
    }
    if (!contactId && !person) throw new ToolError('相手(contact か person)を入れてください');
    const giftOn = ymd(a.gift_on, '日付', true)!;
    const occasion = text(a.occasion, 40) ?? '';
    let status = 'none', due: string | null = null;
    const needs = a.needs_return ?? (a.direction === 'received' && NEEDS_RETURN.test(occasion));
    if (a.direction === 'received' && needs) {
      status = 'pending';
      due = ymd(a.return_due, 'お返しの期限') ?? addDays(giftOn, RETURN_DAYS.find(([re]) => re.test(occasion))?.[1] ?? 14);
    }
    const r = await ctx.env.DB.prepare(
      `INSERT INTO gifts (direction, contact_id, person, occasion, item, amount, gift_on, return_status, return_due, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(a.direction, contactId, person, occasion || null, text(a.item, 200), a.amount != null ? Math.round(Number(a.amount)) : null, giftOn, status, due, text(a.notes, 1000), ctx.me.id)
      .first<{ id: number }>();
    return { ok: true, id: r!.id, return_status: status, return_due: due };
  },

  async update_gift(ctx, a) {
    requireParent(ctx, '贈り物の記録の変更');
    await getRow(ctx.env, 'gifts', a.id);
    const f: Record<string, unknown> = pick(a, ['return_status', 'return_item', 'return_on', 'return_due', 'item', 'notes']);
    if (a.return_status === 'done' && !a.return_on) f.return_on = todayJST();
    await update(ctx.env, 'gifts', a.id, f);
    return { ok: true };
  },

  async list_gifts(ctx, a) {
    requireParent(ctx, '贈り物の記録を見ること');
    const where: string[] = [];
    const binds: unknown[] = [];
    if (a.direction) { where.push('g.direction = ?'); binds.push(a.direction); }
    if (a.pending_only) where.push(`g.return_status = 'pending'`);
    if (a.contact) { where.push('(c.name LIKE ? OR g.person LIKE ?)'); const q = likeContains(String(a.contact)); binds.push(q, q); }
    return (await ctx.env.DB.prepare(
      `SELECT g.id, g.direction, coalesce(c.name, g.person) AS who, c.relation, g.occasion, g.item, g.amount, g.gift_on, g.return_status, g.return_due, g.return_item, g.return_on, g.notes
       FROM gifts g LEFT JOIN contacts c ON c.id = g.contact_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY CASE g.return_status WHEN 'pending' THEN 0 ELSE 1 END, coalesce(g.return_due, g.gift_on) ${a.pending_only ? 'ASC' : 'DESC'} LIMIT 200`,
    ).bind(...binds).all()).results;
  },

  // ───────── 学び ─────────
  async list_lessons(ctx, a) {
    const m = a.member ? await memberRequired(ctx, a.member) : null;
    const where = a.include_ended ? [] : [`l.status <> 'ended'`];
    const binds: unknown[] = [];
    if (m) { where.push('l.member_id = ?'); binds.push(m.id); }
    const rows = (await ctx.env.DB.prepare(
      `SELECT l.id, ${col('l.member_id', 'member')}, l.name, l.provider, l.weekday, l.start_time, l.end_time, l.fee_monthly, l.started_on, l.ended_on, l.status, l.contact, l.notes
       FROM lessons l ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY l.status, l.weekday, l.start_time`,
    ).bind(...binds).all<any>()).results;
    return rows.map((r) => ({ ...r, weekday_label: r.weekday != null ? `${WEEKDAYS[r.weekday]}曜` : null, fee_monthly: isParent(ctx) ? r.fee_monthly : undefined }));
  },

  async add_lesson(ctx, a) {
    requireParent(ctx, '習い事の登録');
    const m = await memberRequired(ctx, a.member);
    const time = (v: unknown) => { if (!v) return null; if (!/^\d{1,2}:\d{2}$/.test(String(v))) throw new ToolError('時間は HH:MM で入れてください'); return String(v).padStart(5, '0'); };
    const r = await ctx.env.DB.prepare(
      `INSERT INTO lessons (member_id, name, provider, weekday, start_time, end_time, fee_monthly, started_on, contact, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(m.id, text(a.name, 60), text(a.provider, 100), weekdayOf(a.weekday), time(a.start_time), time(a.end_time),
      a.fee_monthly != null ? Math.round(Number(a.fee_monthly)) : null, ymd(a.started_on, '始めた日'), text(a.contact, 200), text(a.notes, 1000), ctx.me.id)
      .first<{ id: number }>();
    return { ok: true, id: r!.id };
  },

  async update_lesson(ctx, a) {
    requireParent(ctx, '習い事の変更');
    await getRow(ctx.env, 'lessons', a.id);
    const f: Record<string, unknown> = pick(a, ['name', 'provider', 'start_time', 'end_time', 'fee_monthly', 'status', 'ended_on', 'contact', 'notes']);
    if (a.weekday !== undefined) f.weekday = weekdayOf(a.weekday);
    if (a.status === 'ended' && !a.ended_on) f.ended_on = todayJST();
    await update(ctx.env, 'lessons', a.id, f);
    return { ok: true };
  },

  // ───────── 家族経営 ─────────
  async add_minutes(ctx, a) {
    requireParent(ctx, '議事録の記録');
    const heldOn = ymd(a.held_on, '話した日', true)!;
    const title = text(a.title, 100);
    if (!title) throw new ToolError('題を入れてください');
    const r = await ctx.env.DB.prepare(
      `INSERT INTO minutes (held_on, title, attendees, body, transcript, created_by) VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(heldOn, title, text(a.attendees, 200), text(a.body, 20000), text(a.transcript, 100000), ctx.me.id).first<{ id: number }>();
    const mid = r!.id;
    const stmts: D1PreparedStatement[] = [];
    for (const d of (Array.isArray(a.decisions) ? a.decisions : []).slice(0, 30)) {
      const c = text(d, 300); if (!c) continue;
      stmts.push(ctx.env.DB.prepare(`INSERT INTO meeting_items (kind, content, held_on, minutes_id, created_by) VALUES ('decision', ?, ?, ?, ?)`).bind(c, heldOn, mid, ctx.me.id));
    }
    for (const t of (Array.isArray(a.topics) ? a.topics : []).slice(0, 30)) {
      const c = text(t, 300); if (!c) continue;
      stmts.push(ctx.env.DB.prepare(`INSERT INTO meeting_items (kind, content, minutes_id, created_by) VALUES ('topic', ?, ?, ?)`).bind(c, mid, ctx.me.id));
    }
    let tasks = 0;
    for (const t of (Array.isArray(a.tasks) ? a.tasks : []).slice(0, 50)) {
      const title2 = text(t?.title, 200); if (!title2) continue;
      const dept = resolveDept(t.department, false) ?? 'management';
      const who = t.assignee ? await resolveMember(ctx, t.assignee) : null;
      stmts.push(ctx.env.DB.prepare(
        `INSERT INTO tasks (title, department_id, assignee_id, due_date, notes, minutes_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(title2, dept, who?.id ?? null, ymd(t.due_date, 'タスクの期限'), `議事録: ${title}`, mid, ctx.me.id));
      tasks++;
    }
    if (stmts.length) await ctx.env.DB.batch(stmts);
    return { ok: true, id: mid, decisions: (a.decisions ?? []).length, topics: (a.topics ?? []).length, tasks };
  },

  async update_minutes(ctx, a) {
    requireParent(ctx, '議事録の修正');
    const db = ctx.env.DB;
    const m = await db.prepare(`SELECT * FROM minutes WHERE id = ?`).bind(a.id).first<any>();
    if (!m) throw new ToolError('議事録が見つかりません');
    if (a.delete === true) {
      await db.batch([
        db.prepare(`DELETE FROM meeting_items WHERE minutes_id = ?`).bind(m.id),
        db.prepare(`UPDATE tasks SET minutes_id = NULL WHERE minutes_id = ?`).bind(m.id),
        db.prepare(`DELETE FROM minutes WHERE id = ?`).bind(m.id),
      ]);
      return { ok: true, deleted: true };
    }
    const heldOn = a.held_on !== undefined ? ymd(a.held_on, '話した日', true)! : m.held_on;
    const title = a.title !== undefined ? text(a.title, 100) : m.title;
    if (!title) throw new ToolError('題を入れてください');
    const stmts: D1PreparedStatement[] = [db.prepare(
      `UPDATE minutes SET held_on = ?, title = ?, attendees = ?, body = ?, transcript = ? WHERE id = ?`,
    ).bind(heldOn, title, a.attendees !== undefined ? text(a.attendees, 200) : m.attendees, a.body !== undefined ? text(a.body, 20000) : m.body,
      a.transcript !== undefined ? text(a.transcript, 100000) : m.transcript, m.id)];
    // 決めたこと・次に話すこと: 同じ内容のものは残し(話し終えたかどうかも残る)、なくなったものは消し、増えたものを足す
    const changed = { added: 0, removed: 0 };
    for (const kind of ['decision', 'topic'] as const) {
      const list = kind === 'decision' ? a.decisions : a.topics;
      if (!Array.isArray(list)) continue;
      const want = [...new Set(list.map((x: unknown) => text(x, 300)).filter(Boolean) as string[])].slice(0, 30);
      const cur = (await db.prepare(`SELECT id, content FROM meeting_items WHERE minutes_id = ? AND kind = ?`).bind(m.id, kind).all<{ id: number; content: string }>()).results;
      for (const c of cur) if (!want.includes(c.content)) { stmts.push(db.prepare(`DELETE FROM meeting_items WHERE id = ?`).bind(c.id)); changed.removed++; }
      for (const w of want) if (!cur.some((c) => c.content === w)) {
        stmts.push(kind === 'decision'
          ? db.prepare(`INSERT INTO meeting_items (kind, content, held_on, minutes_id, created_by) VALUES ('decision', ?, ?, ?, ?)`).bind(w, heldOn, m.id, ctx.me.id)
          : db.prepare(`INSERT INTO meeting_items (kind, content, minutes_id, created_by) VALUES ('topic', ?, ?, ?)`).bind(w, m.id, ctx.me.id));
        changed.added++;
      }
    }
    if (heldOn !== m.held_on) stmts.push(db.prepare(`UPDATE meeting_items SET held_on = ? WHERE minutes_id = ? AND kind = 'decision'`).bind(heldOn, m.id));
    let tasks = 0;
    for (const t of (Array.isArray(a.add_tasks) ? a.add_tasks : []).slice(0, 50)) {
      const t2 = text(t?.title, 200); if (!t2) continue;
      const who = t.assignee ? await resolveMember(ctx, t.assignee) : null;
      stmts.push(db.prepare(`INSERT INTO tasks (title, department_id, assignee_id, due_date, notes, minutes_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .bind(t2, resolveDept(t.department, false) ?? 'management', who?.id ?? null, ymd(t.due_date, 'タスクの期限'), `議事録: ${title}`, m.id, ctx.me.id));
      tasks++;
    }
    await db.batch(stmts);
    return { ok: true, id: m.id, ...changed, tasks_added: tasks };
  },

  async list_minutes(ctx, a) {
    if (a.id) {
      const m = await ctx.env.DB.prepare(`SELECT x.*, ${col('x.created_by', 'by')} FROM minutes x WHERE x.id = ?`).bind(a.id).first<any>();
      if (!m) throw new ToolError('議事録が見つかりません');
      // 子には家計の部門の議題・タスクを出さない(ほかの道具と同じ)
      const noFinance = isParent(ctx) ? '' : ` AND (department_id IS NULL OR department_id <> 'finance')`;
      const items = (await ctx.env.DB.prepare(`SELECT id, kind, content, status FROM meeting_items WHERE minutes_id = ?${noFinance} ORDER BY id`).bind(a.id).all()).results;
      const tasks = (await ctx.env.DB.prepare(`SELECT t.id, t.title, t.status, t.due_date, ${col('t.assignee_id', 'assignee')} FROM tasks t WHERE t.minutes_id = ?${noFinance.replace(/department_id/g, 't.department_id')} ORDER BY t.id`).bind(a.id).all()).results;
      return { ...m, items, tasks };
    }
    const limit = Math.min(Math.max(Number(a.limit) || 20, 1), 100);
    return (await ctx.env.DB.prepare(
      `SELECT x.id, x.held_on, x.title, x.attendees, substr(x.body, 1, 200) AS excerpt,
         (SELECT count(*) FROM meeting_items WHERE minutes_id = x.id AND kind = 'decision') AS decisions,
         (SELECT count(*) FROM tasks WHERE minutes_id = x.id) AS tasks
       FROM minutes x ORDER BY x.held_on DESC, x.id DESC LIMIT ${limit}`,
    ).all()).results;
  },

  async list_goals(ctx, a) {
    const where: string[] = [];
    const binds: unknown[] = [];
    if (a.period_type) {
      where.push('g.period_type = ?', 'g.period = ?');
      binds.push(a.period_type, a.period ?? currentPeriod(a.period_type));
    } else {
      where.push(`((g.period_type = 'month' AND g.period = ?) OR (g.period_type = 'half' AND g.period = ?) OR (g.period_type = 'year' AND g.period = ?))`);
      binds.push(currentPeriod('month'), currentPeriod('half'), currentPeriod('year'));
    }
    if (!a.include_closed) where.push(`g.status = 'active'`);
    if (!isParent(ctx)) where.push(`(g.department_id IS NULL OR g.department_id <> 'finance')`);
    return (await ctx.env.DB.prepare(
      `SELECT g.id, g.period_type, g.period, g.kind, g.title, g.target, d.name AS department, ${col('g.owner_id', 'owner')}, g.status, g.review
       FROM goals g LEFT JOIN departments d ON d.id = g.department_id WHERE ${where.join(' AND ')}
       ORDER BY CASE g.period_type WHEN 'year' THEN 0 WHEN 'half' THEN 1 ELSE 2 END, g.kind DESC, g.id`,
    ).bind(...binds).all()).results;
  },

  async add_goal(ctx, a) {
    requireParent(ctx, '方針・目標の追加');
    const period = text(a.period, 10) ?? currentPeriod(a.period_type);
    const ok = { month: /^\d{4}-\d{2}$/, half: /^\d{4}H[12]$/, year: /^\d{4}$/ }[a.period_type as 'month' | 'half' | 'year'];
    if (!ok || !ok.test(period)) throw new ToolError('期間の形が違います(月: 2026-12、半期: 2026H2、年: 2026)');
    const owner = a.owner ? await resolveMember(ctx, a.owner) : null;
    const r = await ctx.env.DB.prepare(
      `INSERT INTO goals (period_type, period, department_id, kind, title, target, owner_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(a.period_type, period, resolveDept(a.department, false), a.kind ?? 'goal', text(a.title, 200), text(a.target, 500), owner?.id ?? null, ctx.me.id)
      .first<{ id: number }>();
    return { ok: true, id: r!.id, period };
  },

  async update_goal(ctx, a) {
    requireParent(ctx, '方針・目標の変更');
    await getRow(ctx.env, 'goals', a.id);
    await update(ctx.env, 'goals', a.id, pick(a, ['title', 'target', 'status', 'review']));
    return { ok: true };
  },

  // ───────── リマインド ─────────
  async get_reminders(ctx, a) {
    if (!isParent(ctx)) return { items: [] };
    const today = todayJST();
    const days = Math.min(Math.max(Number(a.days) || 14, 1), 90);
    const until = addDays(today, days);
    // now: いまが時期(期限は date まで) / overdue: 過ぎた
    const items: { kind: string; department: string; title: string; date: string; detail?: string; overdue?: boolean; now?: boolean }[] = [];

    // 予防接種・健診: 時期に入ったもの・もうすぐのもの・最近過ぎたもの(90日以内)
    for (const c of (await immunizationStatus(ctx)).children) {
      for (const it of c.items) {
        if (it.status === 'done') continue;
        if (it.status === 'due' || (it.status === 'soon' && it.from <= until) || (it.status === 'overdue' && it.to >= addDays(today, -90))) {
          items.push({ kind: 'immunization', department: '健康', title: `${c.member}: ${it.name}`, date: it.status === 'soon' ? it.from : it.to,
            detail: `目安 ${it.from}〜${it.to}${it.note ? `(${it.note})` : ''}`, overdue: it.status === 'overdue', now: it.status === 'due' });
        }
      }
    }
    // 次の受診
    for (const v of (await ctx.env.DB.prepare(
      `SELECT ${col('member_id', 'member')}, facility, reason, next_visit FROM medical_visits WHERE next_visit BETWEEN ? AND ?`,
    ).bind(today, until).all<any>()).results) {
      items.push({ kind: 'visit', department: '健康', title: `${v.member}: ${v.facility ?? ''} の受診`, date: v.next_visit, detail: v.reason });
    }
    // お返し
    for (const g of (await ctx.env.DB.prepare(
      `SELECT g.id, coalesce(c.name, g.person) AS who, g.occasion, g.item, g.return_due FROM gifts g LEFT JOIN contacts c ON c.id = g.contact_id
       WHERE g.return_status = 'pending' AND (g.return_due IS NULL OR g.return_due <= ?)`,
    ).bind(until).all<any>()).results) {
      items.push({ kind: 'gift_return', department: 'つきあい', title: `${g.who}さんへのお返し(${g.occasion ?? g.item})`, date: g.return_due ?? today,
        detail: `もらったもの: ${g.item}`, overdue: !!g.return_due && g.return_due < today });
    }
    // 名簿の人の誕生日
    for (const c of (await ctx.env.DB.prepare(`SELECT name, relation, birthday FROM contacts WHERE status = 'active' AND birthday IS NOT NULL`).all<any>()).results) {
      const md = c.birthday.slice(-5);
      let next = `${today.slice(0, 4)}-${md}`;
      if (next < today) next = `${Number(today.slice(0, 4)) + 1}-${md}`;
      if (next <= until) items.push({ kind: 'birthday', department: 'つきあい', title: `${c.name}さんの誕生日`, date: next, detail: c.relation ?? undefined });
    }
    // 家族の誕生日
    for (const m of await activeMembers(ctx.env)) {
      if (!m.birth_date || m.birth_date > today) continue;
      const md = m.birth_date.slice(5);
      let next = `${today.slice(0, 4)}-${md}`;
      if (next < today) next = `${Number(today.slice(0, 4)) + 1}-${md}`;
      if (next <= until) items.push({ kind: 'birthday', department: '家族経営', title: `${m.name}の誕生日`, date: next });
    }
    // 住まいの期限(防災の備え・交換や点検・保証・契約の更新)。過ぎたものは90日前まで
    for (const h of (await ctx.env.DB.prepare(
      `SELECT kind, name, place, due_on FROM home_items WHERE status = 'active' AND due_on BETWEEN ? AND ?`,
    ).bind(addDays(today, -90), until).all<any>()).results) {
      items.push({ kind: 'home', department: '暮らし', title: `${HOME_KINDS[h.kind]}: ${h.name}`, date: h.due_on, detail: h.place ?? undefined, overdue: h.due_on < today });
    }
    // 月末の目標の振り返り
    const monthEnd = addDays(`${today.slice(0, 7)}-01`, 40).slice(0, 7) + '-01';
    const lastDay = addDays(monthEnd, -1);
    if (lastDay <= addDays(today, 5)) {
      const n = await ctx.env.DB.prepare(`SELECT count(*) AS n FROM goals WHERE period_type = 'month' AND period = ? AND status = 'active'`).bind(today.slice(0, 7)).first<{ n: number }>();
      if (n?.n) items.push({ kind: 'goal_review', department: '家族経営', title: `今月の目標の振り返り(${n.n}件)`, date: lastDay });
    }
    // 過ぎたもの → 日付の近いもの(いまが時期のものは期限ではなく今日として並べる)
    const key = (x: typeof items[number]) => `${x.overdue ? 0 : 1}${x.now ? today : x.date}`;
    items.sort((x, y) => (key(x) < key(y) ? -1 : key(x) > key(y) ? 1 : 0));
    return { today, until, items };
  },
};
