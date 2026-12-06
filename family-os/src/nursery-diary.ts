import type { ToolSpec } from './types';
import { ToolError, type Handler, requireParent, S, str, DATE, dateOrNull } from './toolkit';
import { todayJST } from './time';
import { formFields, openMemory, tempSaveHome, NurseryError } from './poppins';

// 保育園(ポピンズ)のメモリー(連絡帳)の「家庭より」の欄を、Grok などが MCP の道具で読んで書く。
//   get_nursery_diary  … その日の家庭の欄の今の中身と、書けるかどうか
//   fill_nursery_diary … 渡した項目だけ書き換えて「一時保存」する。「送信」は押さない(親が保育園のアプリで見てから送る)
// ログインは、メール › ポピンズで入れた ID とパスワード(src/poppins.ts)。

const unesc = (t: string) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const attr = (tag: string, name: string) => { const v = tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]; return v == null ? undefined : unesc(v); };

// ラジオボタンの選択肢(値と画面の文字)。保育園のアプリの画面から読むので、文字が変わってもそのまま合わせられる
function choices(form: string, name: string): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  for (const m of form.matchAll(/<input\b[^>]*>/g)) {
    if (attr(m[0], 'name') !== name || attr(m[0], 'type') !== 'radio') continue;
    const id = attr(m[0], 'id'), value = attr(m[0], 'value') ?? '';
    const label = id ? form.match(new RegExp(`<label\\b[^>]*for="${id}"[^>]*>([\\s\\S]*?)</label>`))?.[1] : undefined;
    out.push({ value, label: unesc((label ?? value).replace(/<[^>]+>/g, '')).trim() });
  }
  return out;
}

// 道具での名前 → 画面の欄
const RADIOS = [
  { key: 'mood', field: 'mood', what: '機嫌' },
  { key: 'nail', field: 'nail', what: '爪' },
  { key: 'medicine', field: 'medicine', what: '薬' },
  { key: 'bath', field: 'bath', what: '入浴' },
  { key: 'play_outdoor', field: 'playOutdoor', what: '戸外遊び' },
] as const;
const TEXTS = [
  { key: 'meal_last_night', field: 'mealLastNight', what: '昨夜の食事', max: 100 },
  { key: 'meal_this_morning', field: 'mealTodayMorning', what: '今朝の食事', max: 100 },
  { key: 'message', field: 'otherMessage', what: 'その他の連絡', max: 400 },
  { key: 'author', field: 'cleatorNm', what: '記入者', max: 50 },
] as const;
const STOOLS = [
  { key: 'stool_last_night', status: 'haibenStatusLastNight', count: 'haibenCountLastNight', what: '昨夜の排便' },
  { key: 'stool_this_morning', status: 'haibenStatusTodayMorning', count: 'haibenCountTodayMorning', what: '今朝の排便' },
] as const;

const hm = (h: string | null, m: string | null) => (h && m != null && /^\d{1,2}$/.test(h) ? `${h.padStart(2, '0')}:${(m || '00').padStart(2, '0')}` : null);

// 家庭の欄の今の中身(画面に出ている値)
export function readHome(form: string) {
  const v = formFields(form, { skipDisabled: true });
  const label = (name: string) => { const x = v.get(name); return x == null ? null : choices(form, name).find((c) => c.value === x)?.label ?? x; };
  const out: Record<string, unknown> = {};
  const t = hm(v.get('taionHour'), v.get('taionMinute')), tv = v.get('taion');
  out.temp = t || tv ? { time: t, value: tv ? Number(tv) : null } : null;
  for (const r of RADIOS) out[r.key] = label(r.field);
  for (const x of TEXTS) out[x.key] = v.get(x.field) || null;
  for (const s of STOOLS) {
    const st = label(s.status), n = v.get(s.count);
    out[s.key] = st || n ? { status: st, count: n ? Number(n) : null } : null;
  }
  const from = hm(v.get('sleepFromHour'), v.get('sleepFromMinute')), to = hm(v.get('sleepToHour'), v.get('sleepToMinute'));
  out.sleep = from || to ? { from, to } : null;
  return out;
}

// 「7:42」→ 時と分(分は画面の選択肢に合わせて5分きざみ。切り捨て)
function time(v: unknown, what: string): [string, string] {
  const m = String(v ?? '').trim().match(/^(\d{1,2}):(\d{2})$/);
  const h = m ? Number(m[1]) : NaN, mi = m ? Number(m[2]) : NaN;
  if (!(h >= 0 && h <= 23 && mi >= 0 && mi <= 59)) throw new ToolError(`${what}の時刻は HH:MM の形で入れてください(例: 07:30)`);
  return [String(h).padStart(2, '0'), String(Math.floor(mi / 5) * 5).padStart(2, '0')];
}
function setTime(body: URLSearchParams, hour: string, minute: string, hm: [string, string] | null) {
  for (const [name, val] of [[hour, hm?.[0] ?? ''], [minute, hm?.[1] ?? '']]) { body.set(name, val); body.set(`${name}Hidden`, val); }
}
// ラジオボタンの選択肢を、画面の文字(良・悪 など)か値で選ぶ。はい・いいえの欄は true/false でも選べる
function pick(form: string, field: string, what: string, v: unknown): string {
  const cs = choices(form, field);
  if (!cs.length) throw new ToolError(`保育園のアプリの画面に「${what}」の欄が見つかりません`);
  if (typeof v === 'boolean' && cs.some((c) => c.value === '1') && cs.some((c) => c.value === '0')) return v ? '1' : '0';
  const s = String(v ?? '').trim();
  const hit = cs.find((c) => c.label === s) ?? cs.find((c) => c.value === s);
  if (!hit) throw new ToolError(`${what}は ${cs.map((c) => `「${c.label}」`).join('・')} のどれかで入れてください`);
  return hit.value;
}

// 渡された項目だけを、今の値に上書きする。省いた項目は今のまま。null で空にする
function applyArgs(body: URLSearchParams, form: string, a: Record<string, any>): string[] {
  const changed: string[] = [];
  // 体温は、測った時刻だけ・体温の数だけでも直せる(渡さなかった方は今のまま)
  if (a.temp !== undefined) {
    if (a.temp === null) setTime(body, 'taionHour', 'taionMinute', null), body.set('taion', '');
    else {
      const t = a.temp?.time, v = a.temp?.value;
      if (t == null && v == null) throw new ToolError('体温は、測った時刻(time)か体温(value)を入れてください');
      if (v != null) {
        const value = Number(v);
        if (!(value >= 35 && value <= 40)) throw new ToolError('体温は 35.0〜40.0 の数で入れてください');
        body.set('taion', value.toFixed(1));
      }
      if (t != null) setTime(body, 'taionHour', 'taionMinute', time(t, '体温'));
    }
    changed.push('体温');
  }
  for (const r of RADIOS) {
    if (a[r.key] === undefined) continue;
    if (a[r.key] === null) body.delete(r.field); else body.set(r.field, pick(form, r.field, r.what, a[r.key]));
    changed.push(r.what);
  }
  for (const x of TEXTS) {
    if (a[x.key] === undefined) continue;
    const t = a[x.key] === null ? '' : String(a[x.key]).replace(/\r\n?/g, '\n').trim();
    if ([...t].length > x.max) throw new ToolError(`${x.what}は ${x.max} 文字までです(いま ${[...t].length} 文字)`);
    body.set(x.field, t);
    changed.push(x.what);
  }
  for (const s of STOOLS) {
    const v = a[s.key];
    if (v === undefined) continue;
    if (v === null) { body.delete(s.status); body.set(s.count, ''); }
    else {
      if (v.status != null) body.set(s.status, pick(form, s.status, s.what, v.status));
      if (v.count != null) {
        const n = Number(v.count);
        if (!Number.isInteger(n) || n < 0 || n > 20) throw new ToolError(`${s.what}の回数は 0〜20 の整数で入れてください`);
        body.set(s.count, String(n));
      }
    }
    changed.push(s.what);
  }
  // 睡眠は、寝た時刻だけ・起きた時刻だけでも直せる。ただし保育園のアプリは4つの欄(から・までの時と分)がそろうか全部空でないと受け付けない
  if (a.sleep !== undefined) {
    if (a.sleep === null) { setTime(body, 'sleepFromHour', 'sleepFromMinute', null); setTime(body, 'sleepToHour', 'sleepToMinute', null); }
    else {
      const f = a.sleep?.from, t = a.sleep?.to;
      if (f == null && t == null) throw new ToolError('睡眠は、寝た時刻(from)か起きた時刻(to)を入れてください');
      if (f != null) setTime(body, 'sleepFromHour', 'sleepFromMinute', time(f, '睡眠(から)'));
      if (t != null) setTime(body, 'sleepToHour', 'sleepToMinute', time(t, '睡眠(まで)'));
      if (!body.get('sleepFromHour') || !body.get('sleepToHour')) throw new ToolError('睡眠は、寝た時刻と起きた時刻の両方が要ります(いまは片方が空です)');
    }
    changed.push('睡眠');
  }
  return changed;
}

const dayOf = (v: unknown) => dateOrNull(v) ?? todayJST();
const wrap = async <T>(p: () => Promise<T>): Promise<T> => {
  try { return await p(); } catch (e) { throw e instanceof NurseryError ? new ToolError(e.message) : e; }
};

const time$ = (d: string) => str(`${d}。HH:MM(分は5分きざみに切り捨て)`);
export const nurseryDiaryToolSpecs: ToolSpec[] = [
  {
    name: 'get_nursery_diary',
    description: '保育園のアプリのメモリー(連絡帳)の「家庭より」の欄の、今の中身を読む(親だけ)。editable は、その日の家庭の欄をいま書けるか(保育園が書き終えた日・過ぎた日は書けない)。書く前に読んで、すでに入っているものを確かめる。',
    parameters: S({ date: DATE('その日(省くと今日)') }),
  },
  {
    name: 'fill_nursery_diary',
    description: '保育園のアプリのメモリー(連絡帳)の「家庭より」の欄を書いて、一時保存する(親だけ)。渡した項目だけ書き換え、省いた項目は今のまま(null で空にする)。「送信」はしないので、書いたあとは「保育園のアプリで中身を見て送信してね」と伝える。わからない項目は推測で埋めず、省くか聞き返す。家族OSの育児記録(get_baby_day)から下書きしてよい。',
    parameters: S({
      date: DATE('その日(省くと今日)'),
      temp: { type: 'object', description: '体温。測った時刻だけ・体温の数だけでも直せる(渡さなかった方は今のまま)', properties: { time: time$('測った時刻'), value: { type: 'number', description: '35.0〜40.0' } } },
      mood: str('機嫌。「良」か「悪」'),
      nail: str('爪。「切りました」か「長くないです」'),
      medicine: { type: 'boolean', description: '薬を持たせるか。true(持参)か false(無)' },
      meal_last_night: str('昨夜の食事(100文字まで)'),
      meal_this_morning: str('今朝の食事(100文字まで)'),
      stool_last_night: { type: 'object', description: '昨夜の排便', properties: { status: str('「固」「普」「軟」「なし」'), count: { type: 'integer', description: '回数' } } },
      stool_this_morning: { type: 'object', description: '今朝の排便', properties: { status: str('「固」「普」「軟」「なし」'), count: { type: 'integer', description: '回数' } } },
      sleep: { type: 'object', description: '睡眠(昨夜寝た時刻から今朝起きた時刻まで)。片方だけでも直せる(もう片方は今の値を使う)', properties: { from: time$('寝た時刻'), to: time$('起きた時刻') } },
      bath: { type: 'boolean', description: '昨夜の入浴。true(あり)か false(なし)' },
      play_outdoor: { type: 'boolean', description: '戸外遊びをしてよいか。true(○)か false(×)' },
      message: str('その他の連絡(400文字まで)'),
      author: str('記入者の名前(50文字まで)'),
    }),
  },
];

export const nurseryDiaryHandlers: Record<string, Handler> = {
  async get_nursery_diary(ctx, a) {
    requireParent(ctx, '保育園の連絡帳');
    const day = dayOf(a.date);
    const { form, editable } = await wrap(() => openMemory(ctx.env, day));
    return { date: day, editable, home: readHome(form) };
  },
  async fill_nursery_diary(ctx, a) {
    requireParent(ctx, '保育園の連絡帳');
    const day = dayOf(a.date);
    const keys = ['temp', 'sleep', ...RADIOS.map((r) => r.key), ...TEXTS.map((x) => x.key), ...STOOLS.map((x) => x.key)];
    if (!keys.some((k) => a[k] !== undefined)) throw new ToolError('書く項目がありません');
    let changed: string[] = [];
    const after = await wrap(() => tempSaveHome(ctx.env, day, (body, form) => { changed = applyArgs(body, form, a); }));
    const home = readHome(after);
    // 頼まれた時刻が、保存したあとの画面でそのとおりになっているか
    const want: [string, unknown, unknown][] = [
      ['体温の測った時刻', a.temp?.time, (home.temp as any)?.time],
      ['寝た時刻', a.sleep?.from, (home.sleep as any)?.from],
      ['起きた時刻', a.sleep?.to, (home.sleep as any)?.to],
    ];
    const differs = want.filter(([, w, got]) => w != null && time(w, '')[0] + ':' + time(w, '')[1] !== got).map(([what, , got]) => `${what}(画面では ${got ?? '空'})`);
    return {
      ok: !differs.length, date: day, saved: '一時保存(まだ保育園には送っていません)', changed, home,
      ...(differs.length ? { warning: `一時保存はしましたが、${differs.join('・')}が頼んだ値になっていません。保育園のアプリで直してください` } : {}),
      note: '保育園のアプリで中身を見て「送信」を押すと、保育園に届きます',
    };
  },
};
