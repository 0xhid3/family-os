// 離乳食の道具: 食材リスト(見本の一覧・食べた食材)、時期のガイド、カレンダー、月齢ごとのレポート、食べたもの記録の食材の登録、取り込み
import type { Env, Member, ToolSpec } from './types';
import { todayJST, addDays, atFromMinute } from './time';
import { ToolError, type Ctx, type Handler, requireParent, resolveMember, activeMembers, S, str, int } from './toolkit';
import { CATALOG, CATEGORIES, STAGES, ALLERGENS, findCatalog, normFood, stageIndexForMonths, splitFoods, type CatalogFood, type CategoryKey } from './weaning-data';

// 離乳食の記録の種類。SQL では kind IN ('solids', 'snack', 'meal') とこの並びのまま書く(部分索引 baby_logs_meals が使われる条件)
export const MEAL_KINDS = ['solids', 'snack', 'meal'];
const LIKING: Record<string, string> = { like: 'すき', normal: 'ふつう', dislike: 'にがて' };
const REACTION: Record<string, string> = { ok: '問題なし', caution: '様子見', allergy: 'アレルギーの疑い' };
export const MOOD: Record<string, string> = { good: 'いい感じ', soso: 'まあまあ', bad: 'ぜんぜんダメ' };
const MOOD_ALIASES: Record<string, string> = { いい感じ: 'good', よい: 'good', 完食: 'good', まあまあ: 'soso', ふつう: 'soso', ぜんぜんダメ: 'bad', ダメ: 'bad', だめ: 'bad', 食べない: 'bad' };
const LIKING_ALIASES: Record<string, string> = { すき: 'like', 好き: 'like', ふつう: 'normal', 普通: 'normal', にがて: 'dislike', 苦手: 'dislike', 嫌い: 'dislike' };
const REACTION_ALIASES: Record<string, string> = { 問題なし: 'ok', 様子見: 'caution', アレルギー: 'allergy', アレルギーの疑い: 'allergy' };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MARK_LABEL: Record<string, string> = { o: '○', t: '△', x: '×' };

export const RULES = [
  '新しい食材は1日1種類、小さじ1から。2〜3日続けて様子を見る',
  '何かあっても受診できるよう、新しい食材は平日の午前中に',
  'アレルギー表示の28品目は、はじめは単体で少量から(ほかの料理に混ぜない)',
  '口のまわりの赤み・じんましん・せき・吐き気などが出たら、食べたもの・量・時刻を控えて受診を',
];

// ───────── 子ども・月齢 ─────────

export async function babyMember(ctx: Ctx, name: unknown): Promise<Member> {
  if (name) {
    const m = await resolveMember(ctx, name);
    if (m) return m;
  }
  const kids = (await activeMembers(ctx.env)).filter((m) => m.role === 'child');
  if (kids.length === 1) return kids[0];
  throw new ToolError(`誰の記録か(子どもの名前)を入れてください: ${kids.map((k) => k.name).join('、')}`);
}

// その日の満の月齢
export function monthsOn(birth: string, day: string): number {
  const [by, bm, bd] = birth.split('-').map(Number);
  const [y, m, d] = day.split('-').map(Number);
  return (y - by) * 12 + (m - bm) - (d < bd ? 1 : 0);
}
const ageLabelOf = (months: number) => (months < 12 ? `生後${months}か月` : `${Math.floor(months / 12)}歳${months % 12}か月`);
// 生まれた日から n か月後の日(月末をこえるときは月末)
function addMonths(birth: string, n: number): string {
  const [y, m, d] = birth.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

function stageOf(m: Member, day = todayJST()) {
  if (!m.birth_date) return { months: null as number | null, index: null as number | null };
  const months = monthsOn(m.birth_date, day);
  return { months, index: stageIndexForMonths(months) };
}

// ───────── 食材の名前と登録 ─────────

type FoodRow = { id: number; food: string; first_on: string; reaction: string; liking: string | null; note: string | null; category: string | null; source: string | null };

async function memberFoods(env: Env, memberId: number): Promise<FoodRow[]> {
  return (await env.DB.prepare(`SELECT id, food, first_on, reaction, liking, note, category, source FROM baby_foods WHERE member_id = ?`).bind(memberId).all<FoodRow>()).results;
}

// 見本の一覧にある名前にそろえる(「ご飯」→「白米」など)。同じ食材が2つあれば、早い日と、空でない好み・反応・メモを残して1つにまとめる
export async function tidyFoods(env: Env, memberId: number): Promise<number> {
  const rows = await memberFoods(env, memberId);
  const byName = new Map(rows.map((r) => [r.food, r]));
  let changed = 0;
  for (const r of rows) {
    const c = findCatalog(r.food);
    if (!c || c.name === r.food) continue;
    const keep = byName.get(c.name);
    if (keep) {
      const merged = {
        first_on: keep.first_on < r.first_on ? keep.first_on : r.first_on,
        reaction: keep.reaction !== 'ok' ? keep.reaction : r.reaction,
        liking: keep.liking ?? r.liking,
        note: [keep.note, r.note].filter(Boolean).join(' / ') || null,
      };
      await env.DB.batch([
        env.DB.prepare(`UPDATE baby_foods SET first_on = ?, reaction = ?, liking = ?, note = ? WHERE id = ?`).bind(merged.first_on, merged.reaction, merged.liking, merged.note, keep.id),
        env.DB.prepare(`DELETE FROM baby_foods WHERE id = ?`).bind(r.id),
      ]);
      Object.assign(keep, merged);
    } else {
      await env.DB.prepare(`UPDATE baby_foods SET food = ? WHERE id = ?`).bind(c.name, r.id).run();
      byName.delete(r.food);
      byName.set(c.name, { ...r, food: c.name });
    }
    changed++;
  }
  return changed;
}

// 言葉を食材の名前にする。見本の一覧か、その子の食材リストにあれば名前を返す。なければ null(食材かどうか分からない)
function resolveFoodName(word: string, own: FoodRow[]): string | null {
  const c = findCatalog(word);
  if (c) return c.name;
  const n = normFood(word);
  return own.find((r) => normFood(r.food) === n)?.food ?? null;
}

async function upsertFood(env: Env, memberId: number, food: string, firstOn: string, extra: { liking?: string | null; reaction?: string; note?: string | null; category?: string | null; source?: string | null } = {}) {
  const cur = await env.DB.prepare(`SELECT id, first_on, liking, reaction, note FROM baby_foods WHERE member_id = ? AND food = ?`).bind(memberId, food).first<FoodRow>();
  if (!cur) {
    const r = await env.DB.prepare(`INSERT INTO baby_foods (member_id, food, first_on, reaction, liking, note, category, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`)
      .bind(memberId, food, firstOn, extra.reaction ?? 'ok', extra.liking ?? null, extra.note ?? null, extra.category ?? null, extra.source ?? null).first<{ id: number }>();
    return { id: r!.id, created: true, earlier: false };
  }
  const earlier = firstOn < cur.first_on;
  const f: Record<string, unknown> = {};
  if (earlier) f.first_on = firstOn;
  if (extra.liking !== undefined && extra.liking !== null) f.liking = extra.liking;
  if (extra.reaction !== undefined) f.reaction = extra.reaction;
  if (extra.note) f.note = extra.note;
  if (extra.category) f.category = extra.category;
  const keys = Object.keys(f);
  if (keys.length) await env.DB.prepare(`UPDATE baby_foods SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).bind(...keys.map((k) => f[k]), cur.id).run();
  return { id: cur.id, created: false, earlier };
}

export type MealItem = { food: string; amount: string | null };

// 食べたもの記録の中身(文か、食材と量の組)を、食材と量の組にする
export function mealItemsFrom(items: unknown, text: unknown): MealItem[] {
  if (Array.isArray(items)) {
    return items.slice(0, 30).map((x: any) => (typeof x === 'string' ? splitFoods(x)[0] ?? null : { food: String(x?.food ?? '').trim(), amount: x?.amount ? String(x.amount).trim().slice(0, 30) : null }))
      .filter((x): x is MealItem => !!x && !!x.food).map((x) => ({ food: x.food.slice(0, 60), amount: x.amount }));
  }
  return text ? splitFoods(String(text)).slice(0, 30) : [];
}
export const mealText = (items: MealItem[]) => items.map((i) => (i.amount ? `${i.food} ${i.amount}` : i.food)).join('、');

// 食べたもの記録の食材を保存し、食材リストに足す。食材かどうか分からない言葉は足さずに返す(確かめてから add_baby_food で足す)
export async function recordMeal(env: Env, memberId: number, logId: number, items: MealItem[], day: string) {
  await tidyFoods(env, memberId);
  const own = await memberFoods(env, memberId);
  const newFoods: string[] = [], unknown: string[] = [];
  const stmts: D1PreparedStatement[] = [env.DB.prepare(`DELETE FROM baby_meal_items WHERE log_id = ?`).bind(logId)];
  const seen = new Set<string>();
  for (const [i, it] of items.entries()) {
    const name = resolveFoodName(it.food, own);
    stmts.push(env.DB.prepare(`INSERT INTO baby_meal_items (log_id, food, amount, sort) VALUES (?, ?, ?, ?)`).bind(logId, name ?? it.food, it.amount, i));
    if (!name) { if (!unknown.includes(it.food)) unknown.push(it.food); continue; }
    if (seen.has(name)) continue;
    seen.add(name);
    const r = await upsertFood(env, memberId, name, day);
    if (r.created) newFoods.push(name);
  }
  await env.DB.batch(stmts);
  return { new_foods: newFoods, unknown_foods: unknown };
}

export async function mealItemsOf(env: Env, logIds: number[]): Promise<Map<number, MealItem[]>> {
  const out = new Map<number, MealItem[]>();
  for (let i = 0; i < logIds.length; i += 90) {
    const ids = logIds.slice(i, i + 90);
    if (!ids.length) break;
    const rows = (await env.DB.prepare(`SELECT log_id, food, amount FROM baby_meal_items WHERE log_id IN (${ids.map(() => '?').join(',')}) ORDER BY log_id, sort, id`).bind(...ids).all<{ log_id: number; food: string; amount: string | null }>()).results;
    for (const r of rows) { if (!out.has(r.log_id)) out.set(r.log_id, []); out.get(r.log_id)!.push({ food: r.food, amount: r.amount }); }
  }
  return out;
}

async function debutOn(env: Env, memberId: number): Promise<string | null> {
  const r = await env.DB.prepare(
    `SELECT min(d) AS d FROM (SELECT min(first_on) AS d FROM baby_foods WHERE member_id = ?1 UNION ALL SELECT * FROM (SELECT substr(at, 1, 10) FROM baby_logs WHERE member_id = ?1 AND kind IN ('solids', 'snack', 'meal') ORDER BY baby_logs.at LIMIT 1))`,
  ).bind(memberId).first<{ d: string | null }>();
  return r?.d ?? null;
}

// ───────── 見え方 ─────────

const catLabel = (k: string | null | undefined) => CATEGORIES.find((c) => c.key === k)?.label ?? null;
function resolveCategory(v: unknown): CategoryKey | null {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  const hit = CATEGORIES.find((c) => c.key === s || c.label === s || c.label.startsWith(s) || s.startsWith(c.label.slice(0, 4)));
  if (!hit) throw new ToolError(`分類は ${CATEGORIES.map((c) => c.label).join('・')} のどれかです`);
  return hit.key;
}
const pickEnum = (v: unknown, map: Record<string, string>, aliases: Record<string, string>, what: string) => {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  if (map[s]) return s;
  if (aliases[s]) return aliases[s];
  throw new ToolError(`${what}は ${Object.values(map).join('・')} のどれかです`);
};

function foodView(c: CatalogFood | null, row: FoodRow | undefined, stage: number | null) {
  return {
    id: row?.id ?? null,
    food: c?.name ?? row!.food,
    category: c?.category ?? row?.category ?? null,
    category_label: catLabel(c?.category ?? row?.category),
    allergens: c?.allergens ?? [],
    marks: c ? [...c.marks].map((m) => MARK_LABEL[m]) : null,
    mark: c && stage != null ? MARK_LABEL[c.marks[stage]] : null,
    tip: c?.note ?? null,
    eaten: !!row,
    first_on: row?.first_on ?? null,
    liking: row?.liking ?? null,
    liking_label: row?.liking ? LIKING[row.liking] : null,
    reaction: row?.reaction ?? null,
    reaction_label: row ? REACTION[row.reaction] : null,
    note: row?.note ?? null,
    in_catalog: !!c,
  };
}

// ───────── 道具 ─────────

export const weaningToolSpecs: ToolSpec[] = [
  {
    name: 'list_baby_foods',
    description: '離乳食の食材リスト。status=eaten(既定)は食べた食材(初めて食べた日・好み・反応)、untried はまだ食べていない食材、all は見本の一覧(約190品目)すべて。各食材に分類・アレルギー表示の28品目の印・時期ごとの目安(○=食べやすくすれば適量でよい、△=様子を見ながらごく少量、×=まだ向かない)と、いまの時期の目安(mark)が付く。',
    parameters: S({
      member: str('子どもの名前'), status: { type: 'string', enum: ['eaten', 'untried', 'all'] },
      category: str('分類(エネルギー源・たんぱく質源・ビタミン・ミネラル源・その他)'), q: str('名前で探す'),
      allergen: { type: 'string', enum: ['only', 'exclude'], description: 'only=アレルギー表示の食材だけ / exclude=除く' },
      mark: { type: 'string', enum: ['○', '△', '×'], description: 'いまの時期の目安で絞る' },
      liking: { type: 'string', enum: ['すき', 'ふつう', 'にがて'] },
    }),
  },
  {
    name: 'get_weaning',
    description: '離乳食のいまの様子: 月齢と時期(ゴックン・モグモグ・カミカミ・パクパク・幼児期)、その時期の回数・かたさ・量の目安、離乳食を始めた日と何日目か、食べた品目の数(分類ごと)、最近はじめて食べた食材、次に試すとよい食材の提案、最近の食べたもの記録。「次は何を試す？」「いまの時期は？」に使う。',
    parameters: S({ member: str('子どもの名前') }),
  },
  {
    name: 'weaning_calendar',
    description: '離乳食のカレンダー。ある月の日ごとに、離乳食の何日目か・食べた回数・はじめて食べた食材・食べたもの記録(食材と量・ごきげん)を返す。',
    parameters: S({ member: str('子どもの名前'), month: str('月 YYYY-MM(省略で今月)') }),
  },
  {
    name: 'weaning_report',
    description: '月齢ごとに、はじめて食べた食材をまとめたレポート(生後5か月・生後6か月…)。',
    parameters: S({ member: str('子どもの名前') }),
  },
  {
    name: 'add_baby_food',
    description: '食材リストに食材を足す(親だけ)。食べたもの記録で「食材リストにない言葉」と返った言葉が食材だと確かめられたとき、または過去に食べた食材を入れるときに使う。見本の一覧の名前にそろえる。すでにあれば、初めての日が早いほうを残す。',
    parameters: S({
      member: str('子どもの名前'), food: str('食材の名前'), first_on: str('初めて食べた日 YYYY-MM-DD(省略で今日)'),
      category: str('見本の一覧にない食材の分類(エネルギー源・たんぱく質源・ビタミン・ミネラル源・その他)'),
      liking: { type: 'string', enum: ['すき', 'ふつう', 'にがて'] }, reaction: { type: 'string', enum: ['問題なし', '様子見', 'アレルギーの疑い'] }, note: str('メモ'),
    }, ['food']),
  },
  {
    name: 'update_baby_food',
    description: '食材リストの食材を直す・消す(親だけ)。id か(member と food)で指定する。好み(すき・ふつう・にがて)と反応(問題なし・様子見・アレルギーの疑い)は別。rename で名前を直す(同じ食材があれば1つにまとめる)。delete で消す(食材ではない言葉が入ったときなど)。',
    parameters: S({
      id: int('食材の id'), member: str('子どもの名前'), food: str('食材の名前'),
      reaction: { type: 'string', enum: ['ok', 'caution', 'allergy', '問題なし', '様子見', 'アレルギーの疑い'] },
      liking: { type: 'string', enum: ['like', 'normal', 'dislike', 'すき', 'ふつう', 'にがて', ''], description: '空で好みを消す' },
      note: str('メモ'), first_on: str('初めて食べた日 YYYY-MM-DD'), rename: str('新しい名前'), category: str('分類'), delete: { type: 'boolean' },
    }),
  },
];

async function findFoodRow(ctx: Ctx, a: any): Promise<{ row: FoodRow & { member_id: number } }> {
  if (a.id) {
    const row = await ctx.env.DB.prepare(`SELECT * FROM baby_foods WHERE id = ?`).bind(a.id).first<FoodRow & { member_id: number }>();
    if (!row) throw new ToolError(`食材の id ${a.id} は見つかりません`);
    return { row };
  }
  if (!a.food) throw new ToolError('id か food(食材の名前)を入れてください');
  const m = await babyMember(ctx, a.member);
  const own = await memberFoods(ctx.env, m.id);
  const name = resolveFoodName(String(a.food), own) ?? String(a.food).trim();
  const row = await ctx.env.DB.prepare(`SELECT * FROM baby_foods WHERE member_id = ? AND food = ?`).bind(m.id, name).first<FoodRow & { member_id: number }>();
  if (!row) throw new ToolError(`食材リストに「${a.food}」はありません`);
  return { row };
}

export const weaningHandlers: Record<string, Handler> = {
  async list_baby_foods(ctx, a) {
    const m = await babyMember(ctx, a.member);
    const { index: stage } = stageOf(m);
    const rows = await memberFoods(ctx.env, m.id);
    // 見本の一覧の名前で引けるようにする(古い記録の「ご飯」なども「白米」として数える)
    const byCat = new Map<string, FoodRow>(), custom: FoodRow[] = [];
    for (const r of rows) {
      const c = findCatalog(r.food);
      if (c) { const prev = byCat.get(c.name); if (!prev || r.first_on < prev.first_on) byCat.set(c.name, r); } else custom.push(r);
    }
    const status = ['eaten', 'untried', 'all'].includes(a.status) ? a.status : 'eaten';
    let list = [
      ...CATALOG.map((c) => foodView(c, byCat.get(c.name), stage)),
      ...custom.map((r) => foodView(null, r, stage)),
    ];
    if (status === 'eaten') list = list.filter((f) => f.eaten).sort((x, y) => (y.first_on! > x.first_on! ? 1 : y.first_on! < x.first_on! ? -1 : (y.id ?? 0) - (x.id ?? 0)));
    if (status === 'untried') list = list.filter((f) => !f.eaten);
    const cat = resolveCategory(a.category);
    if (cat) list = list.filter((f) => f.category === cat);
    if (a.q) { const q = normFood(a.q); list = list.filter((f) => normFood(f.food).includes(q) || (findCatalog(f.food)?.aliases ?? []).some((al) => normFood(al).includes(q))); }
    if (a.allergen === 'only') list = list.filter((f) => f.allergens.length);
    if (a.allergen === 'exclude') list = list.filter((f) => !f.allergens.length);
    if (a.mark) list = list.filter((f) => f.mark === a.mark);
    if (a.liking) { const l = pickEnum(a.liking, LIKING, LIKING_ALIASES, '好み'); list = list.filter((f) => f.liking === l); }
    return {
      member: m.name, stage: stage != null ? { key: STAGES[stage].key, label: STAGES[stage].label } : null,
      eaten_count: byCat.size + custom.length, count: list.length, foods: list,
    };
  },

  async get_weaning(ctx, a) {
    const m = await babyMember(ctx, a.member);
    const today = todayJST();
    const { months, index } = stageOf(m, today);
    const rows = await memberFoods(ctx.env, m.id);
    const eatenCat = new Set<string>();
    for (const r of rows) { const c = findCatalog(r.food); if (c) eatenCat.add(c.name); }
    const eatenCount = eatenCat.size + rows.filter((r) => !findCatalog(r.food)).length;
    const debut = await debutOn(ctx.env, m.id);
    const byCategory = CATEGORIES.map((c) => ({
      key: c.key, label: c.label,
      eaten: [...new Set(rows.filter((r) => (findCatalog(r.food)?.category ?? r.category) === c.key).map((r) => findCatalog(r.food)?.name ?? r.food))].length,
      catalog: CATALOG.filter((f) => f.category === c.key).length,
    }));
    // 次に試す食材: いまの時期に ○ のまだ食べていない食材を、食べた数の少ない分類から順に、分類をまぜて並べる
    const suggestions: ReturnType<typeof foodView>[] = [];
    if (index != null) {
      const pools = byCategory.slice().sort((x, y) => x.eaten / x.catalog - y.eaten / y.catalog)
        .map((c) => CATALOG.filter((f) => f.category === c.key && f.marks[index] === 'o' && !eatenCat.has(f.name)));
      for (let i = 0; suggestions.length < 8 && pools.some((p) => p.length > i); i++) {
        for (const p of pools) if (p[i] && suggestions.length < 8) suggestions.push(foodView(p[i], undefined, index));
      }
    }
    const recent = (await ctx.env.DB.prepare(
      `SELECT id, kind, substr(at, 1, 16) AS at, text, mood, note FROM baby_logs WHERE member_id = ? AND kind IN ('solids', 'snack', 'meal') ORDER BY baby_logs.at DESC, id DESC LIMIT 5`,
    ).bind(m.id).all<any>()).results;
    const items = await mealItemsOf(ctx.env, recent.map((r) => r.id));
    const st = index != null ? STAGES[index] : null;
    return {
      member: m.name, birth_date: m.birth_date ?? null, months, age: months != null ? ageLabelOf(months) : null,
      stage: st ? { ...st, index } : null,
      next_stage: index != null && index < STAGES.length - 1 ? { label: STAGES[index + 1].label, range: STAGES[index + 1].range } : index == null && months != null ? { label: STAGES[0].label, range: STAGES[0].range } : null,
      debut_on: debut, day_no: debut && debut <= today ? daysBetween(debut, today) + 1 : null,
      eaten_count: eatenCount, by_category: byCategory,
      allergens_tried: ALLERGENS.filter((al) => rows.some((r) => findCatalog(r.food)?.allergens.includes(al))),
      recent_new: rows.slice().sort((x, y) => (y.first_on > x.first_on ? 1 : y.first_on < x.first_on ? -1 : y.id - x.id)).slice(0, 5).map((r) => ({ food: r.food, first_on: r.first_on })),
      suggestions, rules: RULES,
      recent_meals: recent.map((r) => ({ ...r, kind_label: { solids: '離乳食', snack: 'おやつ', meal: 'ごはん' }[r.kind as string], mood_label: r.mood ? MOOD[r.mood] : null, items: items.get(r.id) ?? [] })),
      stages: STAGES.map((s, i) => ({ ...s, index: i })),
    };
  },

  async weaning_calendar(ctx, a) {
    const m = await babyMember(ctx, a.member);
    const month = a.month ? String(a.month).slice(0, 7) : todayJST().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) throw new ToolError('月は YYYY-MM で入れてください');
    const from = `${month}-01`, to = addDays(addMonths(from, 1), -1);
    const debut = await debutOn(ctx.env, m.id);
    const meals = (await ctx.env.DB.prepare(
      `SELECT id, kind, substr(at, 1, 16) AS at, text, mood, note FROM baby_logs WHERE member_id = ? AND kind IN ('solids', 'snack', 'meal') AND at >= ? AND at < ? ORDER BY baby_logs.at, id`,
    ).bind(m.id, atFromMinute(`${from}T00:00`), atFromMinute(`${addDays(to, 1)}T00:00`)).all<any>()).results;
    const items = await mealItemsOf(ctx.env, meals.map((r) => r.id));
    const firsts = (await ctx.env.DB.prepare(`SELECT food, first_on FROM baby_foods WHERE member_id = ? AND first_on BETWEEN ? AND ? ORDER BY first_on, id`).bind(m.id, from, to).all<{ food: string; first_on: string }>()).results;
    const days = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const dm = meals.filter((x) => x.at.slice(0, 10) === d), nf = firsts.filter((f) => f.first_on === d).map((f) => f.food);
      if (!dm.length && !nf.length) continue;
      days.push({ date: d, day_no: debut && d >= debut ? daysBetween(debut, d) + 1 : null, meals: dm.length, new_foods: nf, moods: dm.map((x) => x.mood).filter(Boolean) });
    }
    return {
      member: m.name, month, debut_on: debut, days,
      meals: meals.map((r) => ({ ...r, kind_label: { solids: '離乳食', snack: 'おやつ', meal: 'ごはん' }[r.kind as string], mood_label: r.mood ? MOOD[r.mood] : null, items: items.get(r.id) ?? [] })),
    };
  },

  async weaning_report(ctx, a) {
    const m = await babyMember(ctx, a.member);
    const rows = (await memberFoods(ctx.env, m.id)).sort((x, y) => (x.first_on < y.first_on ? -1 : x.first_on > y.first_on ? 1 : x.id - y.id));
    const groups: { label: string; from: string; to: string; foods: any[] }[] = [];
    for (const r of rows) {
      let label: string, from: string, to: string;
      if (m.birth_date && r.first_on >= m.birth_date) {
        const mo = monthsOn(m.birth_date, r.first_on);
        label = ageLabelOf(mo); from = addMonths(m.birth_date, mo); to = addDays(addMonths(m.birth_date, mo + 1), -1);
      } else {
        label = `${r.first_on.slice(0, 4)}年${+r.first_on.slice(5, 7)}月`; from = `${r.first_on.slice(0, 7)}-01`; to = addDays(addMonths(from, 1), -1);
      }
      let g = groups.at(-1);
      if (!g || g.label !== label) groups.push(g = { label, from, to, foods: [] });
      const c = findCatalog(r.food);
      g.foods.push({ food: r.food, first_on: r.first_on, liking: r.liking, liking_label: r.liking ? LIKING[r.liking] : null, reaction: r.reaction, reaction_label: REACTION[r.reaction], allergens: c?.allergens ?? [], category_label: catLabel(c?.category ?? r.category) });
    }
    return { member: m.name, birth_date: m.birth_date ?? null, debut_on: await debutOn(ctx.env, m.id), eaten_count: rows.length, groups };
  },

  async add_baby_food(ctx, a) {
    requireParent(ctx, '食材の記録');
    const m = await babyMember(ctx, a.member);
    const raw = String(a.food ?? '').trim().slice(0, 60);
    if (!raw) throw new ToolError('食材の名前を入れてください');
    const firstOn = a.first_on ? String(a.first_on).slice(0, 10) : todayJST();
    if (!DAY.test(firstOn)) throw new ToolError('日付は YYYY-MM-DD で入れてください');
    await tidyFoods(ctx.env, m.id);
    const own = await memberFoods(ctx.env, m.id);
    const c = findCatalog(raw);
    const name = c?.name ?? resolveFoodName(raw, own) ?? raw;
    const r = await upsertFood(ctx.env, m.id, name, firstOn, {
      liking: pickEnum(a.liking, LIKING, LIKING_ALIASES, '好み'),
      reaction: pickEnum(a.reaction, REACTION, REACTION_ALIASES, '反応') ?? undefined,
      note: a.note ? String(a.note).slice(0, 500) : null,
      category: c ? null : resolveCategory(a.category),
    });
    return { ok: true, id: r.id, member: m.name, food: name, created: r.created, in_catalog: !!c };
  },

  async update_baby_food(ctx, a) {
    requireParent(ctx, '食材の記録');
    const { row } = await findFoodRow(ctx, a);
    if (a.delete) {
      await ctx.env.DB.prepare(`DELETE FROM baby_foods WHERE id = ?`).bind(row.id).run();
      return { ok: true, deleted: true, food: row.food };
    }
    const f: Record<string, unknown> = {};
    if (a.reaction) f.reaction = pickEnum(a.reaction, REACTION, REACTION_ALIASES, '反応');
    if (a.liking !== undefined) f.liking = a.liking === '' || a.liking === null ? null : pickEnum(a.liking, LIKING, LIKING_ALIASES, '好み');
    if (a.note !== undefined) f.note = a.note ? String(a.note).slice(0, 500) : null;
    if (a.first_on) { const d = String(a.first_on).slice(0, 10); if (!DAY.test(d)) throw new ToolError('日付は YYYY-MM-DD で入れてください'); f.first_on = d; }
    if (a.category !== undefined) f.category = resolveCategory(a.category);
    if (a.rename) {
      const raw = String(a.rename).trim().slice(0, 60);
      if (!raw) throw new ToolError('新しい名前を入れてください');
      const name = findCatalog(raw)?.name ?? raw;
      const other = await ctx.env.DB.prepare(`SELECT * FROM baby_foods WHERE member_id = ? AND food = ? AND id != ?`).bind(row.member_id, name, row.id).first<FoodRow>();
      if (other) {
        // 同じ食材があれば、そちらに1つにまとめる
        const merged: Record<string, unknown> = {
          first_on: [other.first_on, (f.first_on as string) ?? row.first_on].sort()[0],
          reaction: (f.reaction as string) ?? (other.reaction !== 'ok' ? other.reaction : row.reaction),
          liking: f.liking !== undefined ? f.liking : other.liking ?? row.liking,
          note: f.note !== undefined ? f.note : [other.note, row.note].filter(Boolean).join(' / ') || null,
        };
        await ctx.env.DB.batch([
          ctx.env.DB.prepare(`UPDATE baby_foods SET first_on = ?, reaction = ?, liking = ?, note = ? WHERE id = ?`).bind(merged.first_on, merged.reaction, merged.liking, merged.note, other.id),
          ctx.env.DB.prepare(`DELETE FROM baby_foods WHERE id = ?`).bind(row.id),
        ]);
        return { ok: true, merged_into: other.id, food: name };
      }
      f.food = name;
    }
    const keys = Object.keys(f);
    if (!keys.length) throw new ToolError('変更する項目がありません');
    await ctx.env.DB.prepare(`UPDATE baby_foods SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).bind(...keys.map((k) => f[k] ?? null), row.id).run();
    return { ok: true, id: row.id, food: (f.food as string) ?? row.food };
  },
};

// 食べたもの記録の「ごきげん」を受け取る
export const resolveMood = (v: unknown) => pickEnum(v, MOOD, MOOD_ALIASES, 'ごきげん');

// ───────── 取り込み(ステップ離乳食などの「食べた食材の履歴」) ─────────
//   POST /admin/import-foods  { member, source, foods: [{ food, first_on, liking?, reaction? }] }
//   - 見本の一覧の名前にそろえ、すでにある食材は初めての日の早いほうを残す。好み・反応は空のときだけ入れる
export async function importFoods(env: Env, body: any) {
  const member = await env.DB.prepare(`SELECT id, name FROM members WHERE name = ? AND status = 'active'`).bind(String(body.member ?? '')).first<{ id: number; name: string }>();
  if (!member) throw new ToolError('member(子どもの名前)が見つかりません');
  const source = String(body.source ?? 'import').slice(0, 30);
  const foods = Array.isArray(body.foods) ? body.foods.slice(0, 2000) : [];
  const tidied = await tidyFoods(env, member.id);
  const out = { member: member.name, tidied, created: [] as string[], earlier: [] as string[], unchanged: 0, not_in_catalog: [] as string[], skipped: 0 };
  for (const f of foods) {
    const raw = String(f?.food ?? '').trim().slice(0, 60), day = String(f?.first_on ?? '');
    if (!raw || !DAY.test(day)) { out.skipped++; continue; }
    const c = findCatalog(raw);
    const name = c?.name ?? raw;
    if (!c) out.not_in_catalog.push(raw);
    const cur = await env.DB.prepare(`SELECT liking, reaction FROM baby_foods WHERE member_id = ? AND food = ?`).bind(member.id, name).first<{ liking: string | null; reaction: string }>();
    const liking = f.liking && LIKING[f.liking] && !cur?.liking ? f.liking : undefined;
    const reaction = f.reaction && REACTION[f.reaction] && (!cur || cur.reaction === 'ok') ? f.reaction : undefined;
    const r = await upsertFood(env, member.id, name, day, { liking, reaction, source: cur ? undefined : source });
    if (r.created) out.created.push(name); else if (r.earlier) out.earlier.push(name); else out.unchanged++;
  }
  return out;
}
