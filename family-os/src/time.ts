// 日本時間の日付まわり。Workers の時計は UTC なので +9 時間して扱う。
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

export function nowJST(): Date {
  return new Date(Date.now() + JST_OFFSET_MS);
}

export function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function todayJST(): string {
  return ymd(nowJST());
}

export function describeNow(): string {
  const d = nowJST();
  return `${ymd(d)}(${WEEKDAYS[d.getUTCDay()]}) ${d.toISOString().slice(11, 16)}`;
}

export function weekdayOf(date: string): string {
  return WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return ymd(d);
}

// ───── DB の時刻 ─────
// DB の時刻の列は、すべて日本時間の RFC 3339(2026-12-04T09:30:00+09:00)で持つ(決めごとは docs/db.md)。
// 形はどの列も CHECK でしばってあるので、ほかの形(世界標準時・秒なし)で書くと書き込みが止まる。
// 文字のまま大小を比べられる(どれも +09:00 で同じ長さ)。日付は頭の10文字、時:分は 11〜16 文字目。
// SQL の date()・datetime() は +09:00 を読んで世界標準時に戻すので、この列には使わない(substr と範囲で引く)

// その時刻(ミリ秒)の日本時間
export function atOf(ms: number = Date.now()): string {
  return new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 19) + '+09:00';
}

// 今の日本時間
export const nowAt = (): string => atOf();

// SQL の中で今の日本時間(列の既定の値と同じ式)。mod には '-7 days' などを足せる
export const sqlNow = (mod?: string): string => `strftime('%Y-%m-%dT%H:%M:%S+09:00', 'now', '+9 hours'${mod ? `, '${mod}'` : ''})`;

// 画面や AI から来た時刻を、DB の形にする。
//   'YYYY-MM-DDTHH:MM'・'YYYY-MM-DDTHH:MM:SS'・'YYYY-MM-DD HH:MM' … 日本時間として読む
//   'Z' や '+hh:mm' の付いたもの … その時差で読んで、日本時間に直す
// 読めないときは null
export function toAt(s: unknown): string | null {
  const v = String(s ?? '').trim().replace(' ', 'T');
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(v);
  if (!m) return null;
  const [, day, hh, mm, ss = '00', zone] = m;
  if (!zone) {
    const local = `${day}T${hh}:${mm}:${ss}`;
    return Number.isNaN(Date.parse(local + 'Z')) || atOf(Date.parse(local + '+09:00')) !== local + '+09:00' ? null : local + '+09:00';
  }
  const ms = Date.parse(`${day}T${hh}:${mm}:${ss}${zone.length === 5 ? zone.slice(0, 3) + ':' + zone.slice(3) : zone}`);
  return Number.isNaN(ms) ? null : atOf(ms);
}

// 日本時間の時刻を、分までの書き方('YYYY-MM-DDTHH:MM')にする(画面に返す・分で比べるとき)
export const minuteOf = (at: string): string => at.slice(0, 16);

// 分までの日本時間('YYYY-MM-DDTHH:MM'。育児の記録がコードの中で使う形)を、DB の形にする
export const atFromMinute = (m: string): string => m.slice(0, 16) + ':00+09:00';

// 時刻どうしの差(分)
export const minutesBetween = (a: string, b: string): number => Math.round((Date.parse(b) - Date.parse(a)) / 60000);

// 次の日。日付で引くときは substr(col, 1, 10) = ? ではなく「col >= その日 AND col < 次の日」にする(索引が効く)。
// starts_at('YYYY-MM-DD' か 'YYYY-MM-DDTHH:MM')・taken_at のように、日付で始まる列ならどれでも同じ当たり方になる
export function dayAfter(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new Error(`日付は YYYY-MM-DD で指定してください(${date})`);
  return addDays(date, 1);
}

// n か月後の同じ日。その月にない日(31日・2月29日など)はその月の末日にし、月末の日付は月末のまま進める
// (1/31 → 2/28 → 3/31。11/30 → 12/31)
function addMonthsKeepEnd(d: Date, n: number): Date {
  const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate();
  const t = new Date(Date.UTC(y, m + n, 1));
  const last = lastDay(t.getUTCFullYear(), t.getUTCMonth());
  t.setUTCDate(day === lastDay(y, m) ? last : Math.min(day, last));
  return t;
}

// 繰り返しのタスクの次の期限
export function nextDue(date: string, recurrence: string): string {
  let d = new Date(`${date}T00:00:00Z`);
  if (recurrence === 'daily') d.setUTCDate(d.getUTCDate() + 1);
  else if (recurrence === 'weekly') d.setUTCDate(d.getUTCDate() + 7);
  else if (recurrence === 'biweekly') d.setUTCDate(d.getUTCDate() + 14);
  else if (recurrence === 'monthly') d = addMonthsKeepEnd(d, 1);
  else if (recurrence === 'quarterly') d = addMonthsKeepEnd(d, 3);
  else if (recurrence === 'yearly') d = addMonthsKeepEnd(d, 12);
  return ymd(d);
}

// ルーティンの次に回す日。曜日(毎週・2週ごと)や日(毎月・3か月ごと。31 は月末)が決まっていれば、それに合わせる。
//   from     … この日より後で探す(書き戻した日、または「今日」)
//   inclusive … true なら from の日も候補にする(条件を直したとき、今日がその曜日・日ならまだ今日回せる)
export function nextRoutineRun(from: string, cadence: string, weekday: number | null | undefined, day: number | null | undefined, inclusive = false): string {
  const start = inclusive ? from : addDays(from, 1);
  const dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
  const has = (v: unknown) => v !== null && v !== undefined && v !== '';
  if (cadence === 'daily') return start;
  if (cadence === 'weekly' || cadence === 'biweekly') {
    if (!has(weekday)) return inclusive ? from : nextDue(from, cadence);
    // 2週ごとは、前回から8日以上あける(条件を直したときは、いちばん近いその曜日)
    let d = cadence === 'biweekly' && !inclusive ? addDays(from, 8) : start;
    while (dow(d) !== Number(weekday)) d = addDays(d, 1);
    return d;
  }
  if (cadence === 'monthly' || cadence === 'quarterly') {
    if (!has(day)) return inclusive ? from : nextDue(from, cadence);
    const step = cadence === 'quarterly' ? 3 : 1;
    const dayIn = (y: number, m: number) => { const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return ymd(new Date(Date.UTC(y, m, Math.min(Number(day), last)))); };
    const f = new Date(`${from}T00:00:00Z`);
    // まずこの月(条件を直したとき)か、step か月後の月のその日
    for (let k = inclusive ? 0 : step; k <= step + 12; k += inclusive ? 1 : step) {
      const c = dayIn(f.getUTCFullYear(), f.getUTCMonth() + k);
      if (c >= start) return c;
    }
  }
  return nextDue(from, cadence);
}
