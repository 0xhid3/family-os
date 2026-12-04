// 育児記録から「いつもの流れ」を時間帯で出し、今どの時間帯か(お昼寝の時間帯・寝かしつけの時間帯・お腹すく頃)を返す。
//
// 忙しくて記録が抜ける日があっても惑わされないように:
//   - 寝た・起きたを組にしない。寝た時刻だけ、起きた時刻だけ、食べた時刻だけを、それぞれ1日の時刻として集める
//     (起きたの記録が抜けて、昼寝が4時間に見える、ということが起きない)
//   - 「1回目の昼寝」のように順番で数えない。いろいろな日の時刻を寄せて「時間帯」にする
//     (1回目の記録が抜けても、2回目が1回目に数えられない)
//   - その種類の記録がある日だけで割る(ミルクを1つも残していない日は、ミルクの割合を下げない)
//   - 時刻ではなく、多くの日が入る幅(真ん中の半分)で返す。外れた日に引っぱられにくい
//   - 今日の記録がなくても「過ぎています」とは言わない。今が何の時間帯かだけを言う
//   - 昼寝の長さは、寝た→起きたが4時間以内で組になったものだけで数える
//   - 寝たままの記録が長すぎる(起きたの記録が抜けた)ときは「寝ています」としない
//
//   rhythmOf()      … 直近6週のうち、今日と同じ種類の日(平日・休日)の記録から時間帯を出す(足りなければ全部の日で)。
//                     直近の記録に振られすぎないよう、直近14日の朝の時点での見立てを平均する(移動平均)
//   rhythmNow()     … 今の時刻と今日の記録から、今の時間帯と次の時間帯を返す
//   runBabyNudges() … 10分ごと: お昼寝・寝かしつけの時間帯に入るころ、親に1回だけ知らせる
//                     (保育園の予定の時間中と、丸1日記録がないときは知らせない)

import type { Env } from './types';
import { addDays, atFromMinute, nowJST, todayJST } from './time';
import { holidayName } from './leisure';
import { notify } from './notify';
import { JOINS } from './event-people';

const MILK = ['breast', 'formula', 'pumped'];
const FOOD = ['solids', 'meal'];
const SNACK = ['snack'];
const EAT = [...MILK, ...FOOD, ...SNACK];
const DAYS_BACK = 42;      // 6週。休日は日が少ないので、同じ種類の日の新しい14日を使う

type Ev = { kind: string; at: string };
export type DayType = 'weekday' | 'off';

const tod = (at: string) => Number(at.slice(11, 13)) * 60 + Number(at.slice(14, 16));
const diff = (a: string, b: string) => Math.round((Date.parse(b + ':00Z') - Date.parse(a + ':00Z')) / 60000);
const pct = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q, lo = Math.floor(i);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo);
};
const r5 = (m: number) => Math.round(m / 5) * 5;
export const clock = (m: number) => { const x = ((Math.round(m) % 1440) + 1440) % 1440; return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`; };
export const span = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ''}` : `${m}分`);
const about = (m: number) => (m >= 50 ? `${Math.round(m / 30) / 2}`.replace(/\.0$/, '') + '時間' : `${r5(m)}分`).replace('.5時間', '時間半');
const dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
export const dayTypeOf = (d: string): DayType => (dow(d) === 0 || dow(d) === 6 || holidayName(d) ? 'off' : 'weekday');
const DAY_TYPE_LABEL: Record<DayType, string> = { weekday: '平日', off: '休日' };

// 時間帯: from〜to は半分の日が入る幅(25〜75%)、lo〜hi はほとんどの日が入る幅(10〜90%)。15分単位に広げる。狭くても30分
export type Win = { from: number; to: number; lo: number; hi: number; mid: number; days: number; share: number; kinds: Record<string, number> };
export const range = (w: { from: number; to: number }) => `${clock(w.from)}〜${clock(w.to)}`;

// いろいろな日の時刻から時間帯を見つける。
// 「その時刻の前後40分に記録がある日の数」を5分ごとに数え、山になっているところを時間帯にする
// (並んだ時刻を順につなぐやり方だと、記録が抜けると1つの時間帯が2つに割れたり消えたりするため)。
// 各日からは、その山にいちばん近い1件だけを数える。ここでは丸めない(丸めは移動平均のあと)
function windowsOf(perDay: { t: number; kind: string }[][], denom: number, minShare = 0.3): Win[] {
  const STEP = 5, REACH = 40, SEP = 75;
  const bins = Math.ceil(1800 / STEP);
  const cov = new Array<number>(bins).fill(0);
  for (const ts of perDay) {
    if (!ts.length) continue;
    for (let b = 0; b < bins; b++) if (ts.some((x) => Math.abs(x.t - b * STEP) <= REACH)) cov[b]++;
  }
  const thr = Math.max(2, Math.ceil(denom * minShare));
  // 1日中まんべんなくある(赤ちゃんの授乳など)ときに、細かい山を拾わないよう、昼間の平均よりはっきり高い山だけ
  const day = cov.slice(6 * 60 / STEP, 22 * 60 / STEP);
  const mean = day.reduce((s, x) => s + x, 0) / day.length;
  const peaks: number[] = [];
  for (const b of [...cov.keys()].sort((x, y) => cov[y] - cov[x] || x - y)) {
    if (cov[b] < thr || cov[b] < mean * 1.4) break;
    if (peaks.some((p) => Math.abs(p - b) * STEP < SEP)) continue;
    // 同じ高さが続く(平ら)なら、その真ん中を山にする
    let e = b; while (e + 1 < bins && cov[e + 1] === cov[b]) e++;
    peaks.push(Math.round((b + e) / 2));
  }
  peaks.sort((x, y) => x - y);
  const out: Win[] = [];
  for (const p of peaks) {
    const c = p * STEP;
    const near: { t: number; kind: string }[] = [];
    for (const ts of perDay) {
      // その日の記録のうち、この山にいちばん近く、ほかの山よりこの山に近いもの
      const mine = ts.filter((x) => Math.abs(x.t - c) <= SEP && peaks.every((q) => Math.abs(x.t - c) <= Math.abs(x.t - q * STEP)));
      if (mine.length) near.push(mine.reduce((m, x) => (Math.abs(x.t - c) < Math.abs(m.t - c) ? x : m)));
    }
    if (near.length < thr) continue;
    const ts = near.map((x) => x.t);
    const kinds: Record<string, number> = {};
    for (const x of near) kinds[x.kind] = (kinds[x.kind] ?? 0) + 1;
    out.push({ ...band(ts, [0.25, 0.75], [0.1, 0.9]), days: near.length, share: near.length / denom, kinds });
  }
  return out;
}

// 1日1回のもの(朝起きる・寝かしつけ)は、山を選ばず、全部の日の真ん中あたり(30〜70%)をそのまま時間帯にする
function oneWindow(perDay: { t: number; kind: string }[][], denom: number): Win | null {
  const ts = perDay.map((x) => x[0]?.t).filter((t): t is number => t != null);
  if (ts.length < 3) return null;
  return { ...band(ts, [0.3, 0.7], [0.1, 0.9]), days: ts.length, share: ts.length / denom, kinds: {} };
}

const band = (ts: number[], inner: [number, number], outer: [number, number]) =>
  ({ from: pct(ts, inner[0]), to: pct(ts, inner[1]), lo: pct(ts, outer[0]), hi: pct(ts, outer[1]), mid: pct(ts, 0.5) });

// 移動平均のあとで、15分単位に広げる。狭くても30分
function rounded<T extends Win>(w: T): T {
  let from = Math.floor(w.from / 15) * 15, to = Math.ceil(w.to / 15) * 15;
  if (to - from < 30) { const m = Math.round((from + to) / 2 / 15) * 15; from = m - 15; to = m + 15; }
  const lo = Math.min(from, Math.floor(w.lo / 15) * 15), hi = Math.max(to, Math.ceil(w.hi / 15) * 15);
  return { ...w, from, to, lo, hi, mid: r5(w.mid) };
}

const eatLabel = (w: Win) => {
  const n = (ks: string[]) => ks.reduce((s, k) => s + (w.kinds[k] ?? 0), 0);
  const milk = n(MILK), food = n(FOOD), snack = n(SNACK);
  if (food >= milk && food >= snack) return 'ごはん';
  if (snack >= milk) return 'おやつ';
  return (w.kinds.breast ?? 0) > milk / 2 ? '授乳' : 'ミルク';
};

export type Rhythm = {
  day_type: DayType; day_type_label: string; days: number; from: string; to: string;
  smooth: number;          // 何日ぶんの見立てを平均したか
  wake: Win | null; bed: Win | null;
  naps: (Win & { len: number | null; label: string })[];
  eats: (Win & { label: string })[];
  eat_every: number | null;
};

async function loadEvents(env: Env, kidId: number, from: string, to: string): Promise<Ev[]> {
  return (await env.DB.prepare(`SELECT kind, substr(at, 1, 16) AS at FROM baby_logs WHERE member_id = ? AND at >= ? AND at < ? ORDER BY baby_logs.at, id`)
    .bind(kidId, atFromMinute(from), atFromMinute(to)).all<Ev>()).results;
}

// 直近の記録に振られすぎないよう、「その日の時点で出した見立て」を直近14日ぶん平均する(移動平均)。
// 1日ぶん記録がいつもと違っても、見立てへの効きは14分の1ずつになり、ずれが続けばだんだん寄っていく
const SMOOTH = 14;
export const LOOKBACK = DAYS_BACK + SMOOTH + 1;   // 移動平均に要る記録の日数(時間帯を出すか決めるのに、もう1日前の見立ても使う)

type Snap = {
  days: string[]; wake: Win | null; bed: Win | null;
  naps: (Win & { len: number | null })[]; eats: Win[]; eat_every: number | null;
};

// ある日(d)の朝の時点での見立て(丸める前)。type は今日の種類の日(平日・休日)
function snapshot(byDay: Map<string, Ev[]>, d: string, type: DayType): Snap | null {
  const from = addDays(d, -DAYS_BACK);
  const inRange = [...byDay.keys()].filter((x) => x >= from && x < d).sort();
  const has = (x: string, kinds: string[]) => (byDay.get(x) ?? []).some((e) => kinds.includes(e.kind));
  const pick = (ds: string[]) => { const same = ds.filter((x) => dayTypeOf(x) === type); return (same.length >= 3 ? same : ds).slice(-14); };
  const days = pick(inRange.filter((x) => has(x, ['sleep', 'wake'])));
  const eatDays = pick(inRange.filter((x) => has(x, EAT)));
  if (days.length < 3 && eatDays.length < 3) return null;

  // 夜: その日の18時〜翌3時に最初に寝た時刻(夜中に起きて寝直しても、最初の1回)
  const evsOn = (x: string, kinds: string[], lo: number, hi: number) => {
    const next = addDays(x, 1);
    return [...(byDay.get(x) ?? []), ...(hi > 1440 ? byDay.get(next) ?? [] : [])].filter((e) => kinds.includes(e.kind) && (
      (e.at.slice(0, 10) === x && tod(e.at) >= lo && tod(e.at) < Math.min(hi, 1440)) ||
      (hi > 1440 && e.at.slice(0, 10) === next && tod(e.at) < hi - 1440)))
      .map((e) => ({ t: tod(e.at) + (e.at.slice(0, 10) === next ? 1440 : 0), kind: e.kind, at: e.at }));
  };
  const beds = days.map((x) => evsOn(x, ['sleep'], 18 * 60, 27 * 60).slice(0, 1));
  // 朝: 4時〜10時半の最後の「起きる」(夜中に起きたのではなく、朝起きた)
  // (6時より後に寝てからの「起きる」は、朝の昼寝から起きたものなので数えない)
  const wakes = days.map((x) => {
    const napSleeps = evsOn(x, ['sleep'], 6 * 60, 10.5 * 60);
    return evsOn(x, ['wake'], 4 * 60, 10.5 * 60).filter((w) => !napSleeps.some((y) => y.t < w.t)).slice(-1);
  });
  // 昼寝: 7時〜18時に寝た時刻
  const napStarts = days.map((x) => evsOn(x, ['sleep'], 7 * 60, 18 * 60));
  const napWins = windowsOf(napStarts, days.length).slice(0, 4);

  // 昼寝の長さ: 寝た→起きたが10分〜4時間で組になったもの(間にほかの「寝る」がない)だけ
  const lens = napWins.map(() => [] as number[]);
  for (const x of days) {
    const es = (byDay.get(x) ?? []).filter((e) => e.kind === 'sleep' || e.kind === 'wake');
    for (let i = 0; i + 1 < es.length; i++) {
      if (es[i].kind !== 'sleep' || es[i + 1].kind !== 'wake') continue;
      const t = tod(es[i].at), len = diff(es[i].at, es[i + 1].at);
      if (t < 7 * 60 || t >= 18 * 60 || len < 10 || len > 240) continue;
      const k = napWins.findIndex((w) => t >= w.from - 45 && t <= w.to + 45);
      if (k >= 0) lens[k].push(len);
    }
  }

  // お腹すく頃: ミルク・授乳・ごはん・おやつを食べた時刻。その種類の記録がある日だけで割る
  const eatTimes = eatDays.map((x) => (byDay.get(x) ?? []).filter((e) => EAT.includes(e.kind)).map((e) => ({ t: tod(e.at), kind: e.kind })));
  // 時間帯にならない(赤ちゃんで1日中ばらばら)ときは、間隔で見る。間が8時間より空いたら、記録が抜けたとみて数えない
  const gaps: number[] = [];
  for (const x of eatDays) {
    const ts = (byDay.get(x) ?? []).filter((e) => MILK.includes(e.kind)).map((e) => e.at);
    for (let i = 1; i < ts.length; i++) { const g = diff(ts[i - 1], ts[i]); if (g >= 30 && g <= 8 * 60) gaps.push(g); }
  }
  return {
    days: [...new Set([...days, ...eatDays])].sort(),
    wake: oneWindow(wakes, days.length), bed: oneWindow(beds, days.length),
    naps: napWins.map((w, i) => ({ ...w, len: lens[i].length >= 2 ? pct(lens[i], 0.5) : null })),
    eats: windowsOf(eatTimes, eatDays.length),
    eat_every: gaps.length >= 5 ? pct(gaps, 0.5) : null,
  };
}

const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
// 何日ぶんかの時間帯を平均する(種類の数は足し合わせる)
function meanWin(ws: Win[]): Win {
  const kinds: Record<string, number> = {};
  for (const w of ws) for (const [k, n] of Object.entries(w.kinds)) kinds[k] = (kinds[k] ?? 0) + n;
  const f = (k: 'from' | 'to' | 'lo' | 'hi' | 'mid' | 'days' | 'share') => avg(ws.map((w) => w[k]));
  return { from: f('from'), to: f('to'), lo: f('lo'), hi: f('hi'), mid: f('mid'), days: Math.round(f('days')), share: f('share'), kinds };
}
// 日ごとに見つかった時間帯(お昼寝・お腹すく頃)を、真ん中の時刻が1時間以内のもの同士でまとめる。
// lists[k] は k 日前の朝の見立て(なければ null)。今日の見立ては 0〜SMOOTH-1、昨日の見立ては 1〜SMOOTH の日で数える。
// 出たり消えたりしないよう、残すかどうかに幅を持たせる(ヒステリシス):
//   今日の割合が6割以上なら残す。3.5割より少なければ出さない。そのあいだは、昨日も出ていた(5割以上)ときだけ残す
const KEEP = 0.6, DROP = 0.35, SHOWN = 0.5;
function groupWins<T extends Win>(lists: (T[] | null)[]): T[][] {
  const gs: { mid: number; items: { k: number; w: T }[] }[] = [];
  lists.forEach((ws, k) => (ws ?? []).forEach((w) => {
    const g = gs.filter((x) => !x.items.some((y) => y.k === k) && Math.abs(x.mid - w.mid) <= 60).sort((x, y) => Math.abs(x.mid - w.mid) - Math.abs(y.mid - w.mid))[0];
    if (g) { g.items.push({ k, w }); g.mid = avg(g.items.map((x) => x.w.mid)); }
    else gs.push({ mid: w.mid, items: [{ k, w }] });
  }));
  const days = (from: number, to: number) => lists.slice(from, to).filter(Boolean).length || 1;
  const nToday = days(0, SMOOTH), nYesterday = days(1, SMOOTH + 1);
  return gs.filter((g) => {
    const today = g.items.filter((x) => x.k < SMOOTH).length / nToday;
    const yesterday = g.items.filter((x) => x.k >= 1).length / nYesterday;
    return today >= KEEP || (today >= DROP && yesterday >= SHOWN);
  }).map((g) => g.items.filter((x) => x.k < SMOOTH).map((x) => x.w)).filter((ws) => ws.length).sort((x, y) => avg(x.map((w) => w.mid)) - avg(y.map((w) => w.mid)));
}

function mergeTouching(ws: Win[]): Win[] {
  const out: Win[] = [];
  for (const w of [...ws].sort((x, y) => x.from - y.from)) {
    const p = out[out.length - 1];
    if (p && w.from <= p.to + 15) {
      const kinds: Record<string, number> = { ...p.kinds };
      for (const [k, n] of Object.entries(w.kinds)) kinds[k] = (kinds[k] ?? 0) + n;
      const days = p.days + w.days;
      out[out.length - 1] = { from: p.from, to: Math.max(p.to, w.to), lo: Math.min(p.lo, w.lo), hi: Math.max(p.hi, w.hi),
        mid: r5((p.mid * p.days + w.mid * w.days) / days), days: Math.max(p.days, w.days), share: Math.max(p.share, w.share), kinds };
    } else out.push(w);
  }
  return out;
}

export async function rhythmOf(env: Env, kidId: number, today = todayJST(), events?: Ev[]): Promise<Rhythm | null> {
  const evs = events ?? await loadEvents(env, kidId, `${addDays(today, -LOOKBACK)}T00:00`, `${today}T04:00`);
  const byDay = new Map<string, Ev[]>();
  for (const e of evs) { const d = e.at.slice(0, 10); (byDay.get(d) ?? byDay.set(d, []).get(d)!).push(e); }
  const type = dayTypeOf(today);
  // 今日と、その前の13日の朝の時点での見立て(時間帯を出すか決めるのに、もう1日前の見立ても使う)
  const all15 = Array.from({ length: SMOOTH + 1 }, (_, k) => snapshot(byDay, addDays(today, -k), type));
  const snaps = all15.slice(0, SMOOTH).filter((s): s is Snap => !!s);
  if (!snaps.length) return null;
  const need = Math.ceil(snaps.length / 2);
  const one = (ws: (Win | null)[]) => { const xs = ws.filter((w): w is Win => !!w); return xs.length >= need ? rounded(meanWin(xs)) : null; };
  const nums = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x != null); return v.length >= need ? r5(avg(v)) : null; };

  const napWins = groupWins(all15.map((s) => s?.naps ?? null)).slice(0, 4)
    .map((g) => ({ ...rounded(meanWin(g)), len: nums(g.map((w) => w.len)) }));
  const halves = new Set(napWins.map((w) => (w.mid < 12 * 60 ? 'am' : 'pm')));
  const naps = napWins.map((w, i) => ({
    ...w,
    label: napWins.length === 1 ? 'お昼寝' : halves.size === napWins.length ? `${w.mid < 12 * 60 ? '午前' : '午後'}のお昼寝` : `${i + 1}回目のお昼寝`,
  }));
  // 重なる・15分以内に続く時間帯は1つにまとめる(同じ食事が 12:15〜12:45 と 12:45〜13:30 のように割れて出ないように)
  const eats = mergeTouching(groupWins(all15.map((s) => s?.eats ?? null)).map((g) => rounded(meanWin(g)))).map((w) => ({ ...w, label: eatLabel(w) }));

  const all = [...new Set(snaps.flatMap((s) => s.days))].sort();
  return {
    day_type: type, day_type_label: all.every((d) => dayTypeOf(d) === type) ? DAY_TYPE_LABEL[type] : '全部の日',
    days: all.length, from: all[0], to: all[all.length - 1], smooth: snaps.length,
    wake: one(snaps.map((s) => s.wake)), bed: one(snaps.map((s) => s.bed)), naps, eats,
    eat_every: nums(snaps.map((s) => s.eat_every)),
  };
}

export type Nudge = {
  what: 'nap' | 'bed' | 'wake' | 'eat';
  label: string;          // 「午前のお昼寝」「寝かしつけ」「お腹すく頃」
  window: string;         // 「10:00〜10:30」
  status: 'now' | 'soon' | 'later' | 'sleeping';
  message: string;
  short: string;          // 画面の上の1行用の短い文
  title: string;          // 画面の「次は」リスト用: 名前(「午前のお昼寝」「お昼寝中」)
  sub: string;            //   補足(「いつも1時間ほど」「ミルク」)
  when: string;           //   右に出す時刻(「9:30〜10:00」「17:30ごろ起きそう」)
  minutes: number;        // 時間帯が始まるまであと何分(始まっていれば0以下)
};

// 今どの時間帯か、次は何か
export async function rhythmNow(env: Env, kidId: number, nowAt = nowJST().toISOString().slice(0, 16)) {
  const today = nowAt.slice(0, 10);
  const evs = (await loadEvents(env, kidId, `${addDays(today, -LOOKBACK)}T00:00`, `${addDays(today, 1)}T00:00`)).filter((e) => e.at <= nowAt);
  const r = await rhythmOf(env, kidId, today, evs);
  if (!r) return { rhythm: null, nudges: [] as Nudge[], usual: [] as { at: string; label: string }[] };
  const now = tod(nowAt);
  const todays = evs.filter((e) => e.at.slice(0, 10) === today);
  const nudges: Nudge[] = [];

  // 寝ているか: 最後の睡眠の記録が「寝る」で、いつもの長さから見ておかしくないときだけ(「起きる」の書き忘れに惑わされない)
  const lastSW = evs.filter((e) => e.kind === 'sleep' || e.kind === 'wake').pop();
  let sleepingNap = false;
  if (lastSW?.kind === 'sleep') {
    const t0 = tod(lastSW.at), slept = diff(lastSW.at, nowAt);
    const night = t0 >= 18 * 60 || t0 < 4 * 60;
    const nap = r.naps.find((w) => t0 >= w.from - 45 && t0 <= w.to + 45);
    const len = nap?.len ?? 90;
    if (night && slept <= 13 * 60 && now < 12 * 60) {
      nudges.push({ what: 'wake', label: '朝起きる', window: r.wake ? range(r.wake) : '', status: 'sleeping', minutes: 0, short: `${clock(t0)}から寝ています`,
        title: 'ねんね中', sub: `${clock(t0)}から`, when: r.wake ? `${range(r.wake)}ごろ起きる` : '', message: `${clock(t0)}から寝ています${r.wake ? `。いつもは${range(r.wake)}ごろ起きます` : ''}` });
    } else if (!night && slept <= Math.max(len * 1.5, len + 60)) {
      sleepingNap = true;
      const end = r5(t0 + len);
      nudges.push({ what: 'wake', label: '昼寝から起きる', window: clock(end), status: 'sleeping', minutes: end - now,
        short: end > now ? `${clock(t0)}から寝ています · ${clock(end)}ごろ起きそう` : `${clock(t0)}から寝ています(いつもより長め)`,
        title: 'お昼寝中', sub: `${clock(t0)}から · いつも${about(len)}ほど`, when: end > now ? `${clock(end)}ごろ起きそう` : 'いつもより長め',
        message: end > now ? `${clock(t0)}から寝ています。いつも${about(len)}ほどなので、${clock(end)}ごろ起きそう` : `${clock(t0)}から寝ています(いつもの${about(len)}より長め)` });
    }
  }
  const statusOf = (w: Win): Nudge['status'] => (now >= w.from - 10 ? 'now' : w.from - now <= 45 ? 'soon' : 'later');

  // 眠り: まだ今日寝た記録がなく、終わっていない時間帯の最初のもの
  if (!nudges.length) {
    const sleptIn = (w: Win, slack = 60) => todays.some((e) => e.kind === 'sleep' && tod(e.at) >= w.from - slack && tod(e.at) <= w.to + slack);
    const cands: { what: 'nap' | 'bed'; w: Win; label: string; len: number | null }[] = [
      ...r.naps.map((w) => ({ what: 'nap' as const, w, label: w.label, len: w.len })),
      ...(r.bed ? [{ what: 'bed' as const, w: r.bed, label: '寝かしつけ', len: null }] : []),
    ].filter((c) => now <= c.w.to && !sleptIn(c.w));
    const c = cands[0];
    if (c) {
      const st = statusOf(c.w), win = range(c.w);
      const usual = c.what === 'nap' ? `いつも${win}ごろ寝て${c.len ? `、${about(c.len)}ほど` : ''}` : `いつも${win}ごろ寝ます`;
      const name = c.what === 'nap' ? `${c.label}の時間帯` : '寝かしつけの時間帯';
      const message = st === 'now' ? `今は${name}です(${usual})` : st === 'soon' ? `そろそろ${name}です(${usual})` : `次は${name} ${win}ごろ${c.len ? `(${about(c.len)}ほど)` : ''}`;
      const short = st === 'now' ? `今は${name}` : st === 'soon' ? `そろそろ${name}` : `次は${name} ${clock(c.w.from)}〜`;
      nudges.push({ what: c.what, label: c.label, window: win, status: st, minutes: c.w.from - now, message, short,
        title: c.label, sub: c.len ? `いつも${about(c.len)}ほど` : '', when: win });
    }
  }

  // お腹すく頃: 今日まだ食べた記録がなく、終わっていない時間帯の、次のもの
  if (!sleepingNap) {
    const ateIn = (w: Win) => todays.some((e) => EAT.includes(e.kind) && tod(e.at) >= w.from - 45 && tod(e.at) <= w.to + 30);
    const e = r.eats.find((w) => now <= w.to && !ateIn(w));
    if (e) {
      const st = statusOf(e);
      nudges.push({ what: 'eat', label: 'お腹すく頃', window: range(e), status: st, minutes: e.from - now,
        title: 'お腹すく頃', sub: e.label, when: range(e),
        short: st === 'now' ? `お腹すく頃(${e.label})` : st === 'soon' ? `そろそろお腹すく頃(${e.label})` : `次にお腹すくのは${clock(e.from)}〜(${e.label})`,
        message: st === 'now' ? `お腹すく頃です(いつも${range(e)}ごろに${e.label})` : `${st === 'soon' ? 'そろそろお腹すく頃' : '次にお腹すくのは'} ${range(e)}ごろ(${e.label})` });
    } else if (!r.eats.length && r.eat_every) {
      const last = todays.filter((x) => MILK.includes(x.kind)).pop();
      const since = last ? diff(last.at, nowAt) : null;
      if (since != null && since <= r.eat_every * 1.5) {
        const m = r.eat_every - since;
        nudges.push({ what: 'eat', label: 'お腹すく頃', window: clock(r5(tod(last!.at) + r.eat_every)), status: m <= 15 ? 'now' : m <= 45 ? 'soon' : 'later', minutes: m,
          title: 'お腹すく頃', sub: `前のミルクから${span(since)} · いつも${about(r.eat_every)}おき`, when: `${clock(r5(tod(last!.at) + r.eat_every))}ごろ`,
          short: m <= 15 ? 'お腹すく頃' : `次にお腹すくのは${clock(r5(tod(last!.at) + r.eat_every))}ごろ`,
          message: `${m <= 15 ? 'お腹すく頃です' : `次にお腹すくのは${clock(r5(tod(last!.at) + r.eat_every))}ごろ`}(前のミルクから${span(since)}・いつも${about(r.eat_every)}おき)` });
      }
    }
  }

  // いつもの1日(時間帯の順)
  const usual: { m: number; at: string; label: string }[] = [];
  if (r.wake) usual.push({ m: r.wake.from, at: range(r.wake), label: '起きる' });
  for (const w of r.naps) usual.push({ m: w.from, at: range(w), label: `${w.label}${w.len ? ` ${about(w.len)}ほど` : ''}` });
  for (const w of r.eats) usual.push({ m: w.from, at: range(w), label: `お腹すく頃(${w.label})` });
  if (r.bed) usual.push({ m: r.bed.from, at: range(r.bed), label: '寝かしつけ' });
  usual.sort((a, b) => a.m - b.m);
  return { rhythm: r, nudges, usual: usual.map(({ at, label }) => ({ at, label })) };
}

// ───────── 10分ごと: お昼寝・寝かしつけの時間帯に入るころ、親に知らせる ─────────
export async function runBabyNudges(env: Env): Promise<{ sent: number }> {
  const nowAt = nowJST().toISOString().slice(0, 16), today = nowAt.slice(0, 10);
  const h = Number(nowAt.slice(11, 13));
  if (h < 7 || h >= 22) return { sent: 0 };
  // 丸1日記録がない子(記録をつけていない・お出かけ)には出さない
  const since = new Date(Date.parse(nowAt + ':00Z') - 24 * 3600 * 1000).toISOString().slice(0, 16);
  const kids = (await env.DB.prepare(
    `SELECT m.id, m.name FROM members m WHERE m.status = 'active' AND m.role = 'child'
       AND EXISTS (SELECT 1 FROM baby_logs b WHERE b.member_id = m.id AND b.at >= ? AND b.at <= ?)`,
  ).bind(atFromMinute(since), atFromMinute(nowAt)).all<{ id: number; name: string }>()).results;
  if (!kids.length) return { sent: 0 };
  const parents = (await env.DB.prepare(`SELECT id FROM members WHERE status = 'active' AND role = 'parent'`).all<{ id: number }>()).results.map((p) => p.id);
  let sent = 0;
  for (const kid of kids) {
    try {
      // 保育園にいる時間は知らせない
      const nursery = await env.DB.prepare(
        `SELECT 1 FROM events WHERE kind = 'nursery' AND starts_at <= ? AND coalesce(ends_at, starts_at) > ? AND ${JOINS('events')} LIMIT 1`,
      ).bind(atFromMinute(nowAt), atFromMinute(nowAt), kid.id).first();
      if (nursery) continue;
      const { nudges } = await rhythmNow(env, kid.id, nowAt);
      // 時間帯が始まる15分前〜始まって15分まで
      const n = nudges.find((x) => (x.what === 'nap' || x.what === 'bed') && x.minutes <= 15 && x.minutes >= -15);
      if (!n) continue;
      sent += await notify(env, parents, {
        kind: 'baby_rhythm', title: `${kid.name}: ${n.what === 'nap' ? `そろそろ${n.label}の時間帯` : 'そろそろ寝かしつけの時間帯'}`,
        body: n.message.replace(/^(今は|そろそろ)/, ''), url: '#/baby', key: `rhythm:${kid.id}:${today}:${n.what}:${n.window}`,
      });
    } catch (e) {
      console.error('baby nudge failed', kid.id, e);
    }
  }
  return { sent };
}
