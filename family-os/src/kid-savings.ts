// 子どもの貯金(家計の中の「子どもの貯金」タブ)。親だけ。
//   入れ物(kid_pots): 子ども名義の口座・学資保険・投資・お年玉の現金 など。目標(額・日付)と毎月の積立の予定を持てる
//   入出金(kid_savings): お祝い・お年玉・児童手当・親から・利息・運用益・引き出し
//   家の収支(finance_overview)とは別に数える。
import type { ToolSpec } from './types';
import { todayJST } from './time';
import { ToolError, type Ctx, type Handler, requireParent, resolveMember, update, getRow, activeMembers, col, S, str, int } from './toolkit';

export const KID_KINDS: Record<string, string> = {
  gift: 'お祝い', otoshidama: 'お年玉', allowance: '児童手当', parent: '親から', interest: '利息', gain: '運用益', withdrawal: '引き出し', other: 'その他',
};
const KIND_ALIAS: Record<string, string> = {
  お祝い: 'gift', 祝い: 'gift', 出産祝い: 'gift', お年玉: 'otoshidama', 児童手当: 'allowance', 手当: 'allowance', 親から: 'parent', 積立: 'parent', 積み立て: 'parent',
  利息: 'interest', 利子: 'interest', 運用益: 'gain', 運用: 'gain', 引き出し: 'withdrawal', 引出: 'withdrawal', 出金: 'withdrawal', その他: 'other',
};
export const POT_TYPES: Record<string, string> = { bank: '口座', insurance: '学資保険', investment: '投資', cash: '現金', other: 'その他' };

const kindOf = (v: unknown) => {
  const s = String(v ?? 'parent').trim();
  const k = KID_KINDS[s] ? s : KIND_ALIAS[s];
  if (!k) throw new ToolError(`kind は ${Object.entries(KID_KINDS).map(([k, l]) => `${k}(${l})`).join('・')} のどれかです`);
  return k;
};
const ymd = (v: unknown, what: string) => {
  if (v == null || v === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw new ToolError(`${what}は YYYY-MM-DD で入れてください`);
  return String(v);
};
const monthsBetween = (from: string, to: string) => {
  const [y1, m1] = from.split('-').map(Number), [y2, m2] = to.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
};

async function kidOf(ctx: Ctx, name: unknown) {
  const m = await resolveMember(ctx, name);
  if (m) { if (m.role !== 'child') throw new ToolError(`${m.name}さんは子どもではありません`); return m; }
  const kids = (await activeMembers(ctx.env)).filter((x) => x.role === 'child');
  if (!kids.length) throw new ToolError('子どもが登録されていません');
  if (kids.length > 1) {
    const born = kids.filter((k) => k.birth_date && k.birth_date <= todayJST());
    if (born.length === 1) return born[0];
    throw new ToolError(`どの子か member で指定してください: ${kids.map((k) => k.name).join('、')}`);
  }
  return kids[0];
}

async function potOf(ctx: Ctx, kid: { id: number; name: string }, pot: unknown) {
  const pots = (await ctx.env.DB.prepare(`SELECT id, name FROM kid_pots WHERE member_id = ? AND status = 'active' ORDER BY id`).bind(kid.id).all<{ id: number; name: string }>()).results;
  if (pot != null && pot !== '') {
    const p = String(pot).trim();
    const hit = pots.find((x) => String(x.id) === p || x.name === p) ?? pots.find((x) => x.name.includes(p) || p.includes(x.name));
    if (!hit) throw new ToolError(`${kid.name}さんの貯金に「${p}」が見つかりません: ${pots.map((x) => x.name).join('、') || 'まだありません'}`);
    return hit.id;
  }
  if (pots.length === 1) return pots[0].id;
  if (pots.length > 1) throw new ToolError(`どこに入れるか pot で指定してください: ${pots.map((x) => x.name).join('、')}`);
  // はじめての記録なら、入れ物を1つ作る
  const r = await ctx.env.DB.prepare(`INSERT INTO kid_pots (member_id, name, type, created_by) VALUES (?, ?, 'bank', ?) RETURNING id`)
    .bind(kid.id, `${kid.name}の貯金`, ctx.me.id).first<{ id: number }>();
  return r!.id;
}

export const kidSavingsToolSpecs: ToolSpec[] = [
  {
    name: 'kid_savings',
    description: '子どもの貯金を見る(親だけ)。入れ物(口座・学資保険・投資・現金)ごとの残高・目標までの進み・今のペースで届くか、今年入ったお金の内訳、月末の残高の推移、最近の入出金を返す。家の収支とは別。',
    parameters: S({ member: str('子どもの名前(1人なら省略可)') }),
  },
  {
    name: 'log_kid_saving',
    description: '子どもの貯金に入れた・出したお金を記録する(親だけ)。「陽菜の口座におばあちゃんから1万円」なら amount=10000, kind=gift, from_who=おばあちゃん。amount は正の数で、引き出しは kind=withdrawal。入れ物が1つなら pot は省略可(まだなければ「〇〇の貯金」を作る)。',
    parameters: S({
      member: str('子どもの名前(1人なら省略可)'), amount: int('金額(円・正の数)'),
      kind: { type: 'string', enum: Object.keys(KID_KINDS), description: Object.entries(KID_KINDS).map(([k, l]) => `${k}=${l}`).join(' / ') },
      pot: str('入れ物の名前か id(口座・学資保険 など)'), date: str('日付 YYYY-MM-DD(省略で今日)'), from_who: str('誰から(おばあちゃん など)'), memo: str('メモ'),
    }, ['amount']),
  },
  {
    name: 'update_kid_saving',
    description: '子どもの貯金の記録を直す・消す(親だけ)。',
    parameters: S({ id: int('記録の id'), amount: int('金額(円・正の数)'), kind: { type: 'string', enum: Object.keys(KID_KINDS) }, date: str('日付'), from_who: str('誰から'), memo: str('メモ'), delete: { type: 'boolean' } }, ['id']),
  },
  {
    name: 'manage_kid_pots',
    description: '子どもの貯金の入れ物(子ども名義の口座・学資保険・投資・お年玉の現金 など)を一覧・追加・直す(親だけ)。目標の額・日付(大学入学 など)と毎月の積立の予定を入れると、今のペースで届くかが分かる。',
    parameters: S({
      member: str('子どもの名前'), add: str('追加する入れ物の名前'), id: int('直す入れ物の id'), name: str('名前'),
      type: { type: 'string', enum: Object.keys(POT_TYPES), description: Object.entries(POT_TYPES).map(([k, l]) => `${k}=${l}`).join(' / ') },
      institution: str('金融機関・保険会社'), goal_amount: int('目標の額(円)'), goal_date: str('いつまでに YYYY-MM-DD'), goal_label: str('目標の名前(大学入学 など)'),
      monthly_plan: int('毎月の積立の予定(円)'), status: { type: 'string', enum: ['active', 'closed'] },
    }),
  },
];

export const kidSavingsHandlers: Record<string, Handler> = {
  async kid_savings(ctx, a) {
    requireParent(ctx, '子どもの貯金');
    const kid = await kidOf(ctx, a.member);
    const today = todayJST(), year = today.slice(0, 4);
    const pots = (await ctx.env.DB.prepare(
      `SELECT p.*, coalesce((SELECT sum(amount) FROM kid_savings s WHERE s.pot_id = p.id), 0) AS balance,
         (SELECT max(date) FROM kid_savings s WHERE s.pot_id = p.id) AS last_date
       FROM kid_pots p WHERE p.member_id = ? ORDER BY p.status, p.id`,
    ).bind(kid.id).all<any>()).results;
    const active = pots.filter((p) => p.status === 'active');
    const ids = pots.map((p) => p.id);
    const entries = ids.length ? (await ctx.env.DB.prepare(
      `SELECT s.id, s.pot_id, p.name AS pot, s.date, s.amount, s.kind, s.from_who, s.memo, ${col('s.created_by', 'by')}
       FROM kid_savings s JOIN kid_pots p ON p.id = s.pot_id WHERE p.member_id = ? ORDER BY s.date, s.id`,
    ).bind(kid.id).all<any>()).results : [];

    // 目標までの進み(今のペースで届くか)
    const potOut = pots.map((p) => {
      const out: any = { id: p.id, name: p.name, type: p.type, type_label: POT_TYPES[p.type], institution: p.institution, status: p.status, balance: p.balance, monthly_plan: p.monthly_plan, last_date: p.last_date };
      if (p.goal_amount) {
        const months = p.goal_date ? Math.max(0, monthsBetween(today, p.goal_date)) : null;
        const projected = months != null ? p.balance + (p.monthly_plan ?? 0) * months : null;
        out.goal = {
          amount: p.goal_amount, date: p.goal_date, label: p.goal_label, months_left: months,
          progress: Math.min(1, Math.max(0, p.balance / p.goal_amount)), remaining: Math.max(0, p.goal_amount - p.balance),
          projected, on_track: projected != null ? projected >= p.goal_amount : null,
          monthly_needed: months ? Math.max(0, Math.ceil((p.goal_amount - p.balance) / months)) : null,
        };
      }
      return out;
    });

    // 月末の残高の推移(はじめての記録の月から今月まで)
    const series: { month: string; balance: number }[] = [];
    if (entries.length) {
      let m = entries[0].date.slice(0, 7), run = 0, i = 0;
      const end = today.slice(0, 7);
      while (m <= end) {
        while (i < entries.length && entries[i].date.slice(0, 7) <= m) run += entries[i++].amount;
        series.push({ month: m, balance: run });
        const [y, mm] = m.split('-').map(Number);
        m = mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, '0')}`;
      }
    }
    const thisYear = entries.filter((e) => e.date.startsWith(year));
    const byKind: Record<string, number> = {};
    for (const e of thisYear) byKind[e.kind] = (byKind[e.kind] ?? 0) + e.amount;
    const goals = potOut.filter((p) => p.goal && p.status === 'active');
    return {
      member: kid.name, birth_date: kid.birth_date, today,
      total: active.reduce((s, p) => s + p.balance, 0),
      monthly_plan: active.reduce((s, p) => s + (p.monthly_plan ?? 0), 0),
      this_year: { in: thisYear.filter((e) => e.amount > 0).reduce((s, e) => s + e.amount, 0), out: -thisYear.filter((e) => e.amount < 0).reduce((s, e) => s + e.amount, 0), by_kind: Object.entries(byKind).map(([k, v]) => ({ kind: k, label: KID_KINDS[k], amount: v })) },
      goal: goals.length ? { amount: goals.reduce((s, p) => s + p.goal.amount, 0), date: goals.map((p) => p.goal.date).filter(Boolean).sort().at(-1) ?? null, label: goals.length === 1 ? goals[0].goal.label : null } : null,
      pots: potOut, series,
      entries: entries.slice(-100).reverse().map((e) => ({ ...e, kind_label: KID_KINDS[e.kind] })),
      kinds: KID_KINDS, pot_types: POT_TYPES,
    };
  },

  async log_kid_saving(ctx, a) {
    requireParent(ctx, '子どもの貯金');
    const kid = await kidOf(ctx, a.member);
    const amount = Math.round(Math.abs(Number(a.amount)));
    if (!Number.isFinite(amount) || amount <= 0) throw new ToolError('金額を正の数で入れてください');
    const kind = kindOf(a.kind);
    const potId = await potOf(ctx, kid, a.pot);
    const r = await ctx.env.DB.prepare(
      `INSERT INTO kid_savings (pot_id, date, amount, kind, from_who, memo, created_by) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(potId, ymd(a.date, '日付') ?? todayJST(), kind === 'withdrawal' ? -amount : amount, kind,
      a.from_who ? String(a.from_who).slice(0, 40) : null, a.memo ? String(a.memo).slice(0, 200) : null, ctx.me.id).first<{ id: number }>();
    const bal = await ctx.env.DB.prepare(`SELECT coalesce(sum(s.amount), 0) AS b FROM kid_savings s JOIN kid_pots p ON p.id = s.pot_id WHERE p.member_id = ? AND p.status = 'active'`).bind(kid.id).first<{ b: number }>();
    return { ok: true, id: r!.id, member: kid.name, total: bal?.b ?? 0 };
  },

  async update_kid_saving(ctx, a) {
    requireParent(ctx, '子どもの貯金');
    const row = await getRow(ctx.env, 'kid_savings', Number(a.id));
    if (a.delete) { await ctx.env.DB.prepare(`DELETE FROM kid_savings WHERE id = ?`).bind(row.id).run(); return { ok: true, deleted: row.id }; }
    const f: Record<string, unknown> = {};
    const kind = a.kind != null ? kindOf(a.kind) : row.kind;
    if (a.kind != null) f.kind = kind;
    if (a.amount != null || a.kind != null) { const amt = Math.abs(Number(a.amount ?? row.amount)); f.amount = kind === 'withdrawal' ? -amt : amt; }
    if (a.date != null) f.date = ymd(a.date, '日付');
    if (a.from_who !== undefined) f.from_who = a.from_who || null;
    if (a.memo !== undefined) f.memo = a.memo || null;
    await update(ctx.env, 'kid_savings', row.id, f);
    return { ok: true, id: row.id };
  },

  async manage_kid_pots(ctx, a) {
    requireParent(ctx, '子どもの貯金');
    const fields = (): Record<string, unknown> => {
      const f: Record<string, unknown> = {};
      if (a.name) f.name = String(a.name).slice(0, 60);
      if (a.type) { if (!POT_TYPES[a.type]) throw new ToolError('type が違います'); f.type = a.type; }
      for (const k of ['institution', 'goal_label']) if (a[k] !== undefined) f[k] = a[k] ? String(a[k]).slice(0, 60) : null;
      for (const k of ['goal_amount', 'monthly_plan']) if (a[k] !== undefined) f[k] = a[k] === null || a[k] === '' ? null : Math.max(0, Math.round(Number(a[k])));
      if (a.goal_date !== undefined) f.goal_date = ymd(a.goal_date, 'goal_date');
      if (a.status) f.status = a.status;
      return f;
    };
    if (a.id) { await getRow(ctx.env, 'kid_pots', Number(a.id)); await update(ctx.env, 'kid_pots', Number(a.id), fields()); return { ok: true, id: Number(a.id) }; }
    const kid = await kidOf(ctx, a.member);
    if (a.add) {
      const f: Record<string, unknown> = { ...fields(), name: String(a.add).slice(0, 60) };
      const keys = Object.keys(f);
      const r = await ctx.env.DB.prepare(`INSERT INTO kid_pots (member_id, created_by, ${keys.join(', ')}) VALUES (?, ?, ${keys.map(() => '?').join(', ')}) RETURNING id`)
        .bind(kid.id, ctx.me.id, ...keys.map((k) => f[k] ?? null)).first<{ id: number }>();
      return { ok: true, id: r!.id };
    }
    return (await ctx.env.DB.prepare(`SELECT * FROM kid_pots WHERE member_id = ? ORDER BY status, id`).bind(kid.id).all()).results;
  },
};
