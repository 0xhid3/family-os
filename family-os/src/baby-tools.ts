// 育児記録の道具: 授乳・睡眠・排泄・体調・ケア・成長の記録、1日の流れ、週のまとめ、育児日記(離乳食の食材リストなどは weaning.ts)
import type { Member, ToolSpec } from './types';
import { addDays, atFromMinute, nowJST, sqlNow, todayJST } from './time';
import { ToolError, type Ctx, type Handler, requireParent, update, getRow, S, str, int } from './toolkit';
import { rhythmNow, rhythmOf, range, span, type Win } from './baby-rhythm';
import { babyMember, MEAL_KINDS, MOOD, mealItemsFrom, mealItemsOf, mealText, recordMeal, resolveMood } from './weaning';

export const BABY_KINDS: Record<string, { label: string; group: string; aliases?: string[] }> = {
  breast: { label: '母乳', group: '食事', aliases: ['授乳'] },
  formula: { label: 'ミルク', group: '食事' },
  pumped: { label: '搾母乳', group: '食事' },
  solids: { label: '離乳食', group: '食事' },
  snack: { label: 'おやつ', group: '食事' },
  meal: { label: 'ごはん', group: '食事', aliases: ['食事'] },
  drink: { label: 'のみもの', group: '食事', aliases: ['飲み物', '水分'] },
  sleep: { label: '寝る', group: '睡眠', aliases: ['寝た', 'ねる', '就寝', '昼寝'] },
  wake: { label: '起きる', group: '睡眠', aliases: ['起きた', 'おきる', '起床'] },
  pee: { label: 'おしっこ', group: '排泄' },
  poop: { label: 'うんち', group: '排泄', aliases: ['うんこ', '便'] },
  both: { label: '両方', group: '排泄', aliases: ['おしっことうんち'] },
  temp: { label: '体温', group: '体調', aliases: ['熱'] },
  cough: { label: 'せき', group: '体調', aliases: ['咳'] },
  vomit: { label: '吐く', group: '体調', aliases: ['吐いた', '嘔吐'] },
  rash: { label: '発疹', group: '体調' },
  injury: { label: 'けが', group: '体調', aliases: ['怪我'] },
  medicine: { label: 'くすり', group: '体調', aliases: ['薬'] },
  hospital: { label: '病院', group: '体調', aliases: ['受診'] },
  vaccine: { label: '予防接種', group: '体調' },
  bath: { label: 'お風呂', group: 'ケア', aliases: ['風呂', '沐浴'] },
  walk: { label: 'さんぽ', group: 'ケア', aliases: ['散歩'] },
  pump: { label: '搾乳', group: 'ケア' },
  milestone: { label: 'できた', group: 'ケア', aliases: ['できたこと'] },
  other: { label: 'その他', group: 'その他' },
  memo: { label: 'メモ', group: 'その他' },
};
const GROWTH_KINDS: Record<string, string> = { 身長: 'height_cm', 体重: 'weight_kg', 頭囲: 'head_cm', 胸囲: 'chest_cm', 足サイズ: 'foot_cm', 足: 'foot_cm' };
const FEED_KINDS = ['breast', 'formula', 'pumped', 'solids', 'snack', 'meal', 'drink'];

// 育児の記録は、コードの中では分までの日本時間('YYYY-MM-DDTHH:MM')で扱い、DB との出入りで形を変える
// (読むときは AT_MIN で頭の16文字、書く・比べるときは atFromMinute)
const nowAt = () => nowJST().toISOString().slice(0, 16);
const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
// 注意: `AS at` と別名を付けると、ORDER BY at は列ではなくこの式を指し、索引の順で読めなくなる。並べるときは `表.at` と書く
export const AT_MIN = (col: string) => `substr(${col}, 1, 16)`;
// 自分で作った種類は、DB では kind = 'custom' と custom_kind_id。画面と AI には 'custom:<id>' で見せる
export const KIND_OUT = (p = '') => `CASE WHEN ${p}kind = 'custom' THEN 'custom:' || ${p}custom_kind_id ELSE ${p}kind END`;
export function kindCols(kind: string): [string, number | null] {
  const m = /^custom:(\d+)$/.exec(kind);
  return m ? ['custom', Number(m[1])] : [kind, null];
}

// 生まれてからの年齢(その日の時点。例: 1歳2か月27日)
export function ageOnDay(birth: string, day: string): string {
  if (day < birth) return `生まれる${Math.round((Date.parse(birth) - Date.parse(day)) / 86400000)}日前`;
  const [by, bm, bd] = birth.split('-').map(Number);
  const [y, m, d] = day.split('-').map(Number);
  let months = (y - by) * 12 + (m - bm);
  let days = d - bd;
  if (days < 0) { months -= 1; days += new Date(Date.UTC(y, m - 1, 0)).getUTCDate(); }
  const yy = Math.floor(months / 12), mm = months % 12;
  return `${yy ? `${yy}歳` : ''}${mm}か月${days}日`;
}

async function resolveKind(ctx: Ctx, v: unknown): Promise<{ kind: string; label: string; growth?: string }> {
  const s = String(v ?? '').trim();
  if (!s) throw new ToolError('記録の種類(kind)を入れてください');
  if (BABY_KINDS[s]) return { kind: s, label: BABY_KINDS[s].label };
  for (const [k, def] of Object.entries(BABY_KINDS)) if (def.label === s || def.aliases?.includes(s)) return { kind: k, label: def.label };
  if (GROWTH_KINDS[s]) return { kind: 'growth', label: s, growth: GROWTH_KINDS[s] };
  const custom = await ctx.env.DB.prepare(`SELECT id, label FROM baby_kinds WHERE status = 'active' AND (label = ? OR 'custom:' || id = ?)`).bind(s, s).first<{ id: number; label: string }>();
  if (custom) return { kind: `custom:${custom.id}`, label: custom.label };
  throw new ToolError(`記録の種類「${s}」が分かりません。使える種類: ${Object.values(BABY_KINDS).map((d) => d.label).join('・')}・身長・体重・頭囲・胸囲・足サイズ(自分で作った種類も使えます)`);
}

const numOrNull = (v: unknown, lo: number, hi: number, what: string) => {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < lo || n > hi) throw new ToolError(`${what}の値がおかしいようです`);
  return n;
};

// 寝る→起きる の組から、眠っていた区間を作る(日をまたいでもよい)
type Interval = { start: string; end: string; ongoing?: boolean };
function sleepIntervals(events: { kind: string; at: string }[], now: string): Interval[] {
  const out: Interval[] = [];
  let start: string | null = null;
  for (const e of events) {
    // 昼間(6〜18時)に寝て「起きる」がないまま、4時間以上あとにまた「寝る」があれば、起きたの書き忘れとみて前の分は捨てる
    // (昼寝から翌朝まで寝ていたことにならないように)
    if (e.kind === 'sleep' && start && minOf(start) >= 6 * 60 && minOf(start) < 18 * 60 && diffMin(start, e.at) > 240) start = null;
    if (e.kind === 'sleep') start = start ?? e.at;
    else if (e.kind === 'wake' && start) { out.push({ start, end: e.at }); start = null; }
  }
  if (start && start <= now) out.push({ start, end: now, ongoing: true });
  return out;
}
const minOf = (at: string) => Number(at.slice(11, 13)) * 60 + Number(at.slice(14, 16));
const diffMin = (a: string, b: string) => Math.round((Date.parse(b + ':00Z') - Date.parse(a + ':00Z')) / 60000);
// ある日の中に入る分だけを [開始分, 終了分] で返す
function clipToDay(iv: Interval[], day: string): [number, number][] {
  const s0 = `${day}T00:00`, e0 = `${addDays(day, 1)}T00:00`;
  return iv.filter((i) => i.end > s0 && i.start < e0)
    .map((i) => [i.start < s0 ? 0 : minOf(i.start), i.end >= e0 ? 1440 : minOf(i.end)] as [number, number])
    .filter(([a, b]) => b > a);
}

async function eventsBetween(ctx: Ctx, memberId: number, from: string, to: string) {
  return (await ctx.env.DB.prepare(
    `SELECT b.id, ${KIND_OUT('b.')} AS kind, ${AT_MIN('b.at')} AS at, b.amount_ml, b.left_min, b.right_min, b.value, b.text, b.note, b.mood, (SELECT name FROM members WHERE id = b.created_by) AS by,
       (SELECT label FROM baby_kinds WHERE id = b.custom_kind_id) AS custom_label
     FROM baby_logs b WHERE b.member_id = ? AND b.at >= ? AND b.at < ? ORDER BY b.at, b.id`,
  ).bind(memberId, atFromMinute(from), atFromMinute(to)).all<any>()).results;
}

function daySummary(day: string, events: any[], intervals: Interval[]) {
  const inDay = events.filter((e) => e.at.slice(0, 10) === day);
  const feeds: Record<string, { count: number; ml: number }> = {};
  for (const k of FEED_KINDS) feeds[k] = { count: 0, ml: 0 };
  let left = 0, right = 0, pee = 0, poop = 0;
  const temps: { at: string; value: number }[] = [];
  for (const e of inDay) {
    if (feeds[e.kind]) { feeds[e.kind].count++; feeds[e.kind].ml += e.amount_ml ?? 0; }
    if (e.kind === 'breast') { left += e.left_min ?? 0; right += e.right_min ?? 0; }
    if (e.kind === 'pee' || e.kind === 'both') pee++;
    if (e.kind === 'poop' || e.kind === 'both') poop++;
    if (e.kind === 'temp' && e.value != null) temps.push({ at: e.at, value: e.value });
  }
  const sleep = clipToDay(intervals, day);
  return { date: day, feeds, breast_left_min: left, breast_right_min: right, sleep_min: sleep.reduce((s, [a, b]) => s + b - a, 0), sleep, pee, poop, temps };
}

export const babyToolSpecs: ToolSpec[] = [
  {
    name: 'log_baby',
    description: '育児記録を残す(親だけ)。離乳食・おやつ・ごはんの食材は、見本の一覧かその子の食材リストにある名前だけ食材リストに入り、初めてのものは new_foods で返る。食材かどうか分からない言葉は unknown_foods で返るので、食材なら本人に確かめてから add_baby_food で足す。kind は 母乳・ミルク・搾母乳・離乳食・おやつ・ごはん・のみもの・寝る・起きる・おしっこ・うんち・両方・体温・せき・吐く・発疹・けが・くすり・病院・予防接種・お風呂・さんぽ・搾乳・できた・その他・メモ、成長は 身長・体重・頭囲・胸囲・足サイズ、自分で作った種類も可。at を省略すると今。「ミルク140」なら kind=ミルク, amount_ml=140。子どもが1人なら member は省略できる。',
    parameters: S({
      member: str('子どもの名前'), kind: str('記録の種類'), at: str('日時 YYYY-MM-DDTHH:MM(日本時間。省略で今)'),
      amount_ml: int('量(ml)'), left_min: int('母乳 左(分)'), right_min: int('母乳 右(分)'),
      value: { type: 'number', description: '体温(℃)・身長(cm)・体重(kg)・頭囲・胸囲・足サイズ(cm)' },
      text: str('離乳食の食材(読点区切り。「かぼちゃ 1さじ、おかゆ30g」のように量も書ける)・できたこと・くすりの名前 など'), note: str('メモ'),
      items: { type: 'array', description: '離乳食・おやつ・ごはんの食材と量(text の代わりに)', items: { type: 'object', properties: { food: { type: 'string' }, amount: { type: 'string', description: '1さじ・30g・少し など' } }, required: ['food'] } },
      mood: { type: 'string', enum: ['いい感じ', 'まあまあ', 'ぜんぜんダメ'], description: '離乳食・おやつ・ごはんのときのごきげん' },
    }, ['kind']),
  },
  {
    name: 'get_baby_day',
    description: '育児記録の1日の流れ(時刻順の記録、眠った時間、授乳の回数と量、おしっこ・うんちの回数、育児日記、前回の授乳からの時間)を返す。',
    parameters: S({ member: str('子どもの名前'), date: str('日付 YYYY-MM-DD(省略で今日)') }),
  },
  {
    name: 'baby_summary',
    description: '育児記録を日ごとにまとめる(授乳の回数と量・母乳の分・睡眠の合計と区間・おしっこ・うんち・体温)。既定は今日までの7日。',
    parameters: S({ member: str('子どもの名前'), from: str('開始日 YYYY-MM-DD'), to: str('終了日 YYYY-MM-DD') }),
  },
  {
    name: 'baby_rhythm',
    description: '育児記録から、その子のいつもの1日の流れを時間帯で返す(起きる・お昼寝の時間帯と長さ・お腹すく頃(ミルク・ごはん・おやつ)・寝かしつけの時間帯)。now は今の時刻と今日の記録から「今はお昼寝の時間帯です」「そろそろお腹すく頃」「〇時ごろ起きそう」など。記録の抜けに惑わされないよう、寝た・起きた・食べた時刻を別々に集め、多くの日が入る幅で出す(直近6週のうち今日と同じ平日・休日の新しい14日)。記録が足りないときは rhythm が null。',
    parameters: S({ member: str('子どもの名前'), date: str('日付 YYYY-MM-DD(省略で今日。前の日はその日の時点での「いつも」だけ)') }),
  },
  {
    name: 'update_baby_log',
    description: '育児記録を1件直す・消す(親だけ)。',
    parameters: S({
      id: int('記録の id'), at: str('日時 YYYY-MM-DDTHH:MM'), amount_ml: int('量(ml)'), left_min: int('左(分)'), right_min: int('右(分)'),
      value: { type: 'number' }, text: str('内容'), note: str('メモ'), delete: { type: 'boolean' },
      items: { type: 'array', items: { type: 'object', properties: { food: { type: 'string' }, amount: { type: 'string' } }, required: ['food'] } },
      mood: { type: 'string', enum: ['いい感じ', 'まあまあ', 'ぜんぜんダメ', ''] },
    }, ['id']),
  },
  {
    name: 'set_baby_diary',
    description: '育児日記(その日のひとこと)を書く・直す(親だけ)。写真はアルバムの写真の id を photo_id に渡す。',
    parameters: S({ member: str('子どもの名前'), date: str('日付 YYYY-MM-DD(省略で今日)'), body: str('日記'), photo_id: int('アルバムの写真の id') }),
  },
  {
    name: 'manage_baby_kinds',
    description: '自分で作る育児記録の種類(臍の緒消毒・爪切り など)を一覧・追加・しまう(追加としまうは親だけ)。',
    parameters: S({ add: str('追加する種類の名前'), color: str('色 #RRGGBB'), archive_id: int('しまう種類の id') }),
  },
];

export const babyHandlers: Record<string, Handler> = {
  async log_baby(ctx, a) {
    requireParent(ctx, '育児記録');
    const m = await babyMember(ctx, a.member);
    const k = await resolveKind(ctx, a.kind);
    const at = a.at ? String(a.at).slice(0, 16) : nowAt();
    if (!AT.test(at)) throw new ToolError('日時は YYYY-MM-DDTHH:MM で入れてください');
    if (k.growth) {
      const v = numOrNull(a.value ?? a.amount_ml, 1, 220, k.label);
      if (v == null) throw new ToolError(`${k.label}の値を value に入れてください`);
      await ctx.env.DB.prepare(`INSERT INTO growth_records (member_id, measured_on, ${k.growth}, notes, created_by) VALUES (?, ?, ?, ?, ?)`)
        .bind(m.id, at.slice(0, 10), Math.round(v * 10) / 10, a.note ?? null, ctx.me.id).run();
      return { ok: true, growth: k.label, value: v };
    }
    // 量と分は整数の列(小数は四捨五入)
    const int0 = (n: number | null) => (n == null ? null : Math.round(n));
    const amount = int0(numOrNull(a.amount_ml, 1, 2000, '量'));
    const left = int0(numOrNull(a.left_min, 0, 180, '左の分')), right = int0(numOrNull(a.right_min, 0, 180, '右の分'));
    const value = k.kind === 'temp' ? numOrNull(a.value, 33, 43, '体温') : numOrNull(a.value, -1e6, 1e6, '値');
    const isMeal = MEAL_KINDS.includes(k.kind);
    const items = isMeal ? mealItemsFrom(a.items, a.text) : [];
    const text = a.text ? String(a.text).trim().slice(0, 300) : items.length ? mealText(items).slice(0, 300) : null;
    const mood = isMeal ? resolveMood(a.mood) : null;
    const r = await ctx.env.DB.prepare(
      `INSERT INTO baby_logs (member_id, kind, custom_kind_id, at, amount_ml, left_min, right_min, value, text, note, mood, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(m.id, ...kindCols(k.kind), atFromMinute(at), amount, left, right, value, text, a.note ? String(a.note).slice(0, 500) : null, mood, ctx.me.id).first<{ id: number }>();
    // 食べたものの食材を食材リストに足す(見本の一覧かその子の食材リストにあるものだけ。分からない言葉は返して確かめる)
    const meal = items.length ? await recordMeal(ctx.env, m.id, r!.id, items, at.slice(0, 10)) : null;
    return {
      ok: true, id: r!.id, member: m.name, kind: k.label, at,
      new_foods: meal?.new_foods.length ? meal.new_foods : undefined,
      unknown_foods: meal?.unknown_foods.length ? meal.unknown_foods : undefined,
      hint: meal?.unknown_foods.length ? '食材リストにない言葉です。食材なら確かめてから add_baby_food で足してください' : undefined,
    };
  },

  async get_baby_day(ctx, a) {
    const m = await babyMember(ctx, a.member);
    const day = a.date ? String(a.date).slice(0, 10) : todayJST();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new ToolError('日付は YYYY-MM-DD で入れてください');
    const now = nowAt();
    const events = await eventsBetween(ctx, m.id, `${addDays(day, -1)}T00:00`, `${addDays(day, 1)}T23:59`);
    const intervals = sleepIntervals(events, now);
    const inDay = events.filter((e) => e.at.slice(0, 10) === day).map((e) => {
      const out: any = { ...e, label: e.custom_label ?? BABY_KINDS[e.kind]?.label ?? e.kind };
      delete out.custom_label;
      if (e.mood) out.mood_label = MOOD[e.mood];
      if (e.kind === 'wake') {
        const iv = intervals.find((i) => i.end === e.at);
        if (iv) out.slept_min = diffMin(iv.start, iv.end);
      }
      return out;
    });
    const items = await mealItemsOf(ctx.env, inDay.filter((e) => MEAL_KINDS.includes(e.kind)).map((e) => e.id));
    for (const e of inDay) if (items.has(e.id)) e.items = items.get(e.id);
    const diary = await ctx.env.DB.prepare(`SELECT body, photo_id, (SELECT name FROM members WHERE id = updated_by) AS by FROM baby_diary WHERE member_id = ? AND day = ?`).bind(m.id, day).first();
    const lastFeed = await ctx.env.DB.prepare(
      `SELECT kind, ${AT_MIN('at')} AS at FROM baby_logs WHERE member_id = ? AND kind IN (${FEED_KINDS.map(() => '?').join(',')}) AND at <= ? ORDER BY baby_logs.at DESC LIMIT 1`,
    ).bind(m.id, ...FEED_KINDS, atFromMinute(now)).first<{ kind: string; at: string }>();
    const ongoing = intervals.find((i) => i.ongoing);
    return {
      member: m.name, date: day, age: m.birth_date ? ageOnDay(m.birth_date, day) : null,
      events: inDay, summary: daySummary(day, events, intervals), diary: diary ?? null,
      last_feed: lastFeed ? { label: BABY_KINDS[lastFeed.kind].label, at: lastFeed.at, minutes_ago: diffMin(lastFeed.at, now) } : null,
      sleeping_since: ongoing?.start ?? null,
    };
  },

  async baby_summary(ctx, a) {
    const m = await babyMember(ctx, a.member);
    const to = a.to ? String(a.to).slice(0, 10) : todayJST();
    const from = a.from ? String(a.from).slice(0, 10) : addDays(to, -6);
    if (from > to || Date.parse(to) - Date.parse(from) > 62 * 86400000) throw new ToolError('期間は62日までにしてください');
    const events = await eventsBetween(ctx, m.id, `${addDays(from, -1)}T00:00`, `${addDays(to, 1)}T00:00`);
    const intervals = sleepIntervals(events, nowAt());
    const diaries = new Set((await ctx.env.DB.prepare(`SELECT day FROM baby_diary WHERE member_id = ? AND day BETWEEN ? AND ?`).bind(m.id, from, to).all<{ day: string }>()).results.map((d) => d.day));
    const days = [];
    for (let d = from; d <= to; d = addDays(d, 1)) days.push({ ...daySummary(d, events, intervals), diary: diaries.has(d) });
    return { member: m.name, from, to, days };
  },

  async baby_rhythm(ctx, a) {
    const m = await babyMember(ctx, a.member);
    const today = todayJST();
    const day = a.date ? String(a.date).slice(0, 10) : today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today) throw new ToolError('日付は今日までの YYYY-MM-DD で入れてください');
    // 今日は今の様子と比べた目安も。前の日は、その日の時点での「いつも」だけ
    const r = day === today ? await rhythmNow(ctx.env, m.id) : { rhythm: await rhythmOf(ctx.env, m.id, day), nudges: [], usual: [] };
    if (!r.rhythm) return { member: m.name, date: day, rhythm: null, note: '寝る・起きる・食べるの記録が3日分たまると、いつもの流れを出せます' };
    const x = r.rhythm;
    const w = (v: Win, extra: Record<string, unknown>) => ({ from: v.from, to: v.to, lo: v.lo, hi: v.hi, mid: v.mid, window: range(v), ...extra });
    return {
      member: m.name, date: day, now: r.nudges, usual_day: r.usual,
      basis: `${x.day_type_label}の${x.days}日分(${+x.from.slice(5, 7)}/${+x.from.slice(8)}〜${+x.to.slice(5, 7)}/${+x.to.slice(8)})の記録から${x.smooth > 1 ? `、直近${x.smooth}日の見立てを平均` : ''}`,
      eat_every: x.eat_every ? span(x.eat_every) : null,
      // 画面の時間軸に塗る、いつもの時間帯(分。from〜to は半分の日、lo〜hi はほとんどの日)
      windows: {
        sleep: [
          ...(x.wake ? [w(x.wake, { kind: 'wake', label: '起きる' })] : []),
          ...x.naps.map((n) => w(n, { kind: 'nap', label: n.label, len: n.len })),
          ...(x.bed ? [w(x.bed, { kind: 'bed', label: '寝かしつけ' })] : []),
        ],
        eat: x.eats.map((e) => w(e, { kind: 'eat', label: e.label })),
      },
    };
  },

  async update_baby_log(ctx, a) {
    requireParent(ctx, '育児記録の変更');
    const cur = await getRow<{ id: number; member_id: number; kind: string; at: string }>(ctx.env, 'baby_logs', a.id);
    if (a.delete) {
      await ctx.env.DB.batch([
        ctx.env.DB.prepare(`DELETE FROM baby_meal_items WHERE log_id = ?`).bind(a.id),
        ctx.env.DB.prepare(`DELETE FROM baby_logs WHERE id = ?`).bind(a.id),
      ]);
      return { ok: true, deleted: true };
    }
    const f: Record<string, unknown> = {};
    if (a.at !== undefined) { const at = String(a.at).slice(0, 16); if (!AT.test(at)) throw new ToolError('日時は YYYY-MM-DDTHH:MM で'); f.at = atFromMinute(at); }
    for (const k of ['amount_ml', 'left_min', 'right_min']) if (a[k] !== undefined) f[k] = a[k] === '' || a[k] == null ? null : Math.round(numOrNull(a[k], 0, 2000, k)!);
    for (const k of ['value', 'text', 'note']) if (a[k] !== undefined) f[k] = a[k] === '' ? null : a[k];
    const isMeal = MEAL_KINDS.includes(cur.kind);
    if (isMeal && a.mood !== undefined) f.mood = a.mood === '' ? null : resolveMood(a.mood);
    const items = isMeal && (a.items !== undefined || a.text !== undefined) ? mealItemsFrom(a.items, a.text) : null;
    if (items && a.items !== undefined && a.text === undefined) f.text = items.length ? mealText(items).slice(0, 300) : null;
    if (Object.keys(f).length) await update(ctx.env, 'baby_logs', a.id, f);
    else if (!items) throw new ToolError('変更する項目がありません');
    const meal = items ? await recordMeal(ctx.env, cur.member_id, cur.id, items, String(f.at ?? cur.at).slice(0, 10)) : null;
    return { ok: true, new_foods: meal?.new_foods.length ? meal.new_foods : undefined, unknown_foods: meal?.unknown_foods.length ? meal.unknown_foods : undefined };
  },

  async set_baby_diary(ctx, a) {
    requireParent(ctx, '育児日記');
    const m = await babyMember(ctx, a.member);
    const day = a.date ? String(a.date).slice(0, 10) : todayJST();
    if (a.photo_id) {
      const p = await ctx.env.DB.prepare(`SELECT id FROM photos WHERE id = ? AND status = 'ready'`).bind(a.photo_id).first();
      if (!p) throw new ToolError('写真が見つかりません');
    }
    const cur = await ctx.env.DB.prepare(`SELECT body, photo_id FROM baby_diary WHERE member_id = ? AND day = ?`).bind(m.id, day).first<any>();
    const body = a.body !== undefined ? (String(a.body).trim().slice(0, 5000) || null) : cur?.body ?? null;
    const photo = a.photo_id !== undefined ? a.photo_id || null : cur?.photo_id ?? null;
    await ctx.env.DB.prepare(
      `INSERT INTO baby_diary (member_id, day, body, photo_id, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ${sqlNow()})
       ON CONFLICT(member_id, day) DO UPDATE SET body = excluded.body, photo_id = excluded.photo_id, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    ).bind(m.id, day, body, photo, ctx.me.id).run();
    return { ok: true, date: day };
  },

  async manage_baby_kinds(ctx, a) {
    if (a.add) {
      requireParent(ctx, '記録の種類の追加');
      const label = String(a.add).trim().slice(0, 20);
      if (!label) throw new ToolError('名前を入れてください');
      if (Object.values(BABY_KINDS).some((d) => d.label === label) || GROWTH_KINDS[label]) throw new ToolError('同じ名前の種類がすでにあります');
      const color = /^#[0-9a-fA-F]{6}$/.test(a.color ?? '') ? a.color : '#8e8e93';
      await ctx.env.DB.prepare(`INSERT INTO baby_kinds (label, color) VALUES (?, ?) ON CONFLICT(label) DO UPDATE SET status = 'active', color = excluded.color`).bind(label, color).run();
    } else if (a.archive_id) {
      requireParent(ctx, '記録の種類の変更');
      await ctx.env.DB.prepare(`UPDATE baby_kinds SET status = 'archived' WHERE id = ?`).bind(a.archive_id).run();
    }
    return (await ctx.env.DB.prepare(`SELECT id, label, color FROM baby_kinds WHERE status = 'active' ORDER BY sort, id`).all()).results;
  },
};
