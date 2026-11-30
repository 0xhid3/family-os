// iCal(.ics)の読み取り。Google カレンダーの「iCal 形式の非公開 URL」を想定。
//   - 終日・時刻つき、TZID つき・UTC(Z)の時刻
//   - 繰り返し(RRULE: DAILY・WEEKLY・MONTHLY・YEARLY、INTERVAL・COUNT・UNTIL・BYDAY・BYMONTHDAY)、EXDATE、個別に変えた回(RECURRENCE-ID)
//   - 取り消し(STATUS:CANCELLED)と「予定なし」(TRANSP:TRANSPARENT)は数えない
// 返す時刻は日本時間の YYYY-MM-DDTHH:MM(終日は YYYY-MM-DD)。

export interface IcsEvent { start: string; end: string; allDay: boolean; title: string }

type Prop = { name: string; params: Record<string, string>; value: string };
type Wall = { y: number; m: number; d: number; h: number; mi: number };

function unfold(text: string): string[] {
  return text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
}

function parseLine(line: string): Prop | null {
  const i = line.indexOf(':');
  if (i < 0) return null;
  const [name, ...ps] = line.slice(0, i).split(';');
  const params: Record<string, string> = {};
  for (const p of ps) { const [k, v] = p.split('='); if (k) params[k.toUpperCase()] = (v ?? '').replace(/^"|"$/g, ''); }
  return { name: name.toUpperCase(), params, value: line.slice(i + 1) };
}

// ある地域の壁時計の時刻 → UTC のミリ秒
function zonedToUtc(w: Wall, tz: string): number {
  const guess = Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi);
  if (!tz || tz === 'UTC') return guess;
  if (tz === 'Asia/Tokyo') return guess - 9 * 3600e3;
  try {
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    const offsetAt = (ms: number) => {
      const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
      return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) - ms;
    };
    let ms = guess - offsetAt(guess);
    ms = guess - offsetAt(ms);
    return ms;
  } catch {
    return guess - 9 * 3600e3;
  }
}

const jst = (ms: number) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 16);

function parseWhen(p: Prop): { wall: Wall; allDay: boolean; tz: string; utc?: boolean } | null {
  const v = p.value.trim();
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const allDay = p.params.VALUE === 'DATE' || !m[4];
  return { wall: { y: +m[1], m: +m[2], d: +m[3], h: m[4] ? +m[4] : 0, mi: m[5] ? +m[5] : 0 }, allDay, tz: m[7] ? 'UTC' : p.params.TZID ?? 'Asia/Tokyo', utc: !!m[7] };
}

function durationMs(v: string): number {
  const m = v.match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return 0;
  const ms = ((+(m[2] ?? 0) * 7 + +(m[3] ?? 0)) * 86400 + +(m[4] ?? 0) * 3600 + +(m[5] ?? 0) * 60 + +(m[6] ?? 0)) * 1000;
  return m[1] === '-' ? -ms : ms;
}

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const dowOf = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

// 繰り返しを展開して、各回の開始(壁時計)を返す
function expand(start: Wall, rrule: string, windowEndUtc: number, tz: string, allDay: boolean): Wall[] {
  const r: Record<string, string> = {};
  for (const part of rrule.split(';')) { const [k, v] = part.split('='); if (k) r[k.toUpperCase()] = v; }
  const freq = r.FREQ, interval = Math.max(1, +(r.INTERVAL ?? 1)), count = r.COUNT ? +r.COUNT : Infinity;
  let untilUtc = Infinity;
  if (r.UNTIL) { const u = parseWhen({ name: 'UNTIL', params: {}, value: r.UNTIL }); if (u) untilUtc = u.utc ? Date.UTC(u.wall.y, u.wall.m - 1, u.wall.d, u.wall.h, u.wall.mi) : zonedToUtc({ ...u.wall, h: u.allDay ? 23 : u.wall.h, mi: u.allDay ? 59 : u.wall.mi }, tz); }
  const byday = r.BYDAY ? r.BYDAY.split(',') : [];
  const bymd = r.BYMONTHDAY ? r.BYMONTHDAY.split(',').map(Number) : [];
  const out: Wall[] = [];
  const push = (w: Wall) => {
    const utc = allDay ? Date.UTC(w.y, w.m - 1, w.d) - 9 * 3600e3 : zonedToUtc(w, tz);
    if (utc < zonedToUtc(start, tz) - 1) return true;
    if (utc > untilUtc || utc > windowEndUtc || out.length >= count) return false;
    out.push(w);
    return true;
  };
  const base = { ...start };
  for (let i = 0; i < 2000 && out.length < count; i++) {
    if (freq === 'DAILY') {
      const dt = new Date(Date.UTC(base.y, base.m - 1, base.d + i * interval));
      if (!push({ ...base, y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() })) break;
    } else if (freq === 'WEEKLY') {
      const weekStart = new Date(Date.UTC(base.y, base.m - 1, base.d - dowOf(base.y, base.m, base.d) + i * 7 * interval));
      const days = byday.length ? byday.map((b) => DAYS.indexOf(b.slice(-2))).filter((x) => x >= 0).sort() : [dowOf(base.y, base.m, base.d)];
      let cont = true;
      for (const dw of days) {
        const dt = new Date(weekStart.getTime() + dw * 86400e3);
        cont = push({ ...base, y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() });
        if (!cont) break;
      }
      if (!cont) break;
    } else if (freq === 'MONTHLY' || freq === 'YEARLY') {
      const step = freq === 'MONTHLY' ? interval : 12 * interval;
      const mm = base.m - 1 + i * step, y = base.y + Math.floor(mm / 12), m = (mm % 12) + 1;
      const days: number[] = [];
      if (bymd.length) for (const md of bymd) days.push(md > 0 ? md : daysIn(y, m) + md + 1);
      else if (byday.length) {
        for (const b of byday) {
          const mt = b.match(/^([+-]?\d+)?([A-Z]{2})$/); if (!mt) continue;
          const dw = DAYS.indexOf(mt[2]); const n = mt[1] ? +mt[1] : 0;
          const all: number[] = [];
          for (let d = 1; d <= daysIn(y, m); d++) if (dowOf(y, m, d) === dw) all.push(d);
          if (n > 0 && all[n - 1]) days.push(all[n - 1]); else if (n < 0 && all[all.length + n]) days.push(all[all.length + n]); else if (!n) days.push(...all);
        }
      } else days.push(base.d);
      let cont = true;
      for (const d of days.filter((x) => x >= 1 && x <= daysIn(y, m)).sort((a, b) => a - b)) {
        cont = push({ ...base, y, m, d });
        if (!cont) break;
      }
      if (!cont) break;
    } else {
      push(base);
      break;
    }
  }
  return out;
}

export function parseIcs(text: string, fromUtc: number, toUtc: number): IcsEvent[] {
  const lines = unfold(text);
  const events: Prop[][] = [];
  let cur: Prop[] | null = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') cur = [];
    else if (line === 'END:VEVENT') { if (cur) events.push(cur); cur = null; }
    else if (cur) { const p = parseLine(line); if (p) cur.push(p); }
  }
  // 個別に変えた回(RECURRENCE-ID)は、元の繰り返しからその回を外す
  const overridden = new Map<string, Set<number>>();
  for (const ev of events) {
    const rid = ev.find((p) => p.name === 'RECURRENCE-ID'), uid = ev.find((p) => p.name === 'UID')?.value;
    if (rid && uid) { const w = parseWhen(rid); if (w) { const s = overridden.get(uid) ?? new Set(); s.add(w.allDay ? Date.UTC(w.wall.y, w.wall.m - 1, w.wall.d) - 9 * 3600e3 : w.utc ? Date.UTC(w.wall.y, w.wall.m - 1, w.wall.d, w.wall.h, w.wall.mi) : zonedToUtc(w.wall, w.tz)); overridden.set(uid, s); } }
  }
  const out: IcsEvent[] = [];
  for (const ev of events) {
    const get = (n: string) => ev.find((p) => p.name === n);
    if (get('STATUS')?.value === 'CANCELLED' || get('TRANSP')?.value === 'TRANSPARENT') continue;
    const ds = get('DTSTART'); if (!ds) continue;
    const s = parseWhen(ds); if (!s) continue;
    const toUtcMs = (w: Wall, allDay: boolean, utc?: boolean) => allDay ? Date.UTC(w.y, w.m - 1, w.d) - 9 * 3600e3 : utc ? Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi) : zonedToUtc(w, s.tz);
    const startUtc = toUtcMs(s.wall, s.allDay, s.utc);
    const de = get('DTEND'), du = get('DURATION');
    let len = s.allDay ? 86400e3 : 3600e3;
    if (de) { const e = parseWhen(de); if (e) len = toUtcMs(e.wall, e.allDay, e.utc) - startUtc; }
    else if (du) len = durationMs(du.value);
    const title = (get('SUMMARY')?.value ?? '').replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\n/gi, ' ').slice(0, 200);
    const uid = get('UID')?.value ?? '';
    const ex = new Set<number>(overridden.get(uid) && !get('RECURRENCE-ID') ? overridden.get(uid) : []);
    for (const p of ev.filter((x) => x.name === 'EXDATE')) for (const v of p.value.split(',')) { const w = parseWhen({ ...p, value: v }); if (w) ex.add(toUtcMs(w.wall, w.allDay, w.utc)); }
    const rrule = get('RRULE')?.value;
    const starts = rrule ? expand(s.wall, rrule, toUtc, s.utc ? 'UTC' : s.tz, s.allDay).map((w) => toUtcMs(w, s.allDay, s.utc)) : [startUtc];
    for (const st of starts) {
      if (ex.has(st) || st + len < fromUtc || st > toUtc) continue;
      if (s.allDay) {
        const d0 = jst(st).slice(0, 10), d1 = jst(st + Math.max(len, 86400e3) - 86400e3).slice(0, 10);
        out.push({ start: d0, end: d1, allDay: true, title });
      } else {
        out.push({ start: jst(st), end: jst(st + Math.max(len, 0)), allDay: false, title });
      }
    }
  }
  return out.sort((a, b) => (a.start < b.start ? -1 : 1));
}
