// 朝のまとめを LINE の Flex Message(カルーセル)にする。
// カードの並び: 総合 → 部門(載せるものがある部門だけ。家計は親だけ)→ 一人ずつの予定とタスク → 新しい提案(1件1枚)。カードは12枚まで
// 見た目は下の「見た目」を参照。文字だけの通知(altText)は、トークの一覧やスマホの通知に出る短い要約。

export type BriefEvent = { start: string; end: string | null; allDay: boolean; title: string; sub: string[]; muted?: boolean };
export type BriefTask = { title: string; who: string | null; due: string | null; overdueSince: string | null; doing: boolean };
export type BriefPerson = { name: string; events: BriefEvent[]; tomorrow: BriefEvent[]; tasks: BriefTask[] };
export type BriefNote = { label: string; text: string; alert?: boolean };
export type BriefDeptCard = { id: string; name: string; metrics: { label: string; value: string; alert?: boolean }[]; items: BriefNote[]; tasks: BriefTask[] };
export type InsightCard = { id: number; title: string; summary: string; department: string };
export type Brief = {
  date: string;                // YYYY-MM-DD
  weekday: string;             // 金 など
  eventCount: number;          // 今日の予定(外のカレンダーはまとめた数)
  tomorrowCount: number;
  taskCount: number;           // 今日までのタスク(期限切れを含む)
  overdueCount: number;
  weekCount: number;           // 明日〜6日後が期限のタスク
  family: BriefEvent[];        // 今日の家族の予定(外のカレンダーを除く。sub の先頭はだれの予定か)
  tomorrowFamily: BriefEvent[];
  notes: BriefNote[];          // 部門をまたいで確かめること(承認待ちの申請・担当が決まっていない送り・お迎え)
  depts: BriefDeptCard[];
  people: BriefPerson[];
  insights: InsightCard[];
};

// 見た目: 動向DB(別の画面)と同じテイスト。白いカードに、淡い灰色の地の小さなカード(左に色の帯)を並べる。
//   文字は #1d1d1f と #6e6e73、リンクは青。札(タグ)は丸い枠。色は帯と札だけに使う。
const TEXT = '#1D1D1F', TEXT2 = '#6E6E73', BODY = '#424245', LAYER = '#FFFFFF', LAYER2 = '#F5F5F7', BORDER = '#EDEDF0';
const BRAND = '#0071E3', BRAND_BG = '#E8F1FD', LINK = '#0066CC', LAW = '#0F766E', CON = '#C4314B', CON_BG = '#FDECEF';
const DEPT_COLOR: Record<string, string> = {
  management: '#8A5A9E', finance: '#0F766E', living: '#B06E10', learning: '#3F78AD', health: '#C4314B', relations: '#6B7580', leisure: '#1F4E8C',
};

const text = (t: string, o: Record<string, unknown> = {}) => ({ type: 'text', text: t || ' ', wrap: true, ...o });
const box = (layout: 'vertical' | 'horizontal' | 'baseline', contents: unknown[], o: Record<string, unknown> = {}) => ({ type: 'box', layout, contents, ...o });
const line = (margin = 'sm') => ({ type: 'separator', margin, color: BORDER });
const mmdd = (d: string) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
const hm = (t: string) => t.slice(11, 16).replace(/^0/, '');
const fill = () => box('vertical', [], { flex: 1 });
// 札(丸い枠)
const tag = (t: string, o: { color?: string; bg?: string } = {}) =>
  box('vertical', [text(t, { size: 'xxs', color: o.color ?? TEXT2, wrap: false })], {
    backgroundColor: o.bg ?? LAYER2, borderWidth: '1px', borderColor: o.bg ?? BORDER, cornerRadius: '100px',
    paddingStart: '7px', paddingEnd: '7px', paddingTop: '1px', paddingBottom: '1px', flex: 0,
  });
const tags = (list: unknown[], margin = 'xs') => box('horizontal', [...list, fill()], { spacing: 'xs', margin });
const label = (t: string, margin = 'lg') => text(t, { size: 'xxs', weight: 'bold', color: TEXT2, margin });

function heading(crumb: string, title: string, color = TEXT2) {
  return [text(crumb, { size: 'xxs', color, weight: 'bold' }), text(title, { size: 'xl', weight: 'bold', color: TEXT, margin: 'xs' })];
}

function bubble(body: unknown[], link: { label: string; uri: string }) {
  return {
    type: 'bubble', size: 'mega',
    body: box('vertical', body, { paddingAll: '18px', backgroundColor: LAYER }),
    footer: box('vertical', [text(`${link.label} ›`, { size: 'sm', color: LINK, action: { type: 'uri', label: link.label, uri: link.uri } })],
      { paddingStart: '18px', paddingEnd: '18px', paddingTop: '12px', paddingBottom: '14px' }),
    styles: { footer: { separator: true, separatorColor: BORDER } },
  };
}

// 数の小さなカード(上に色の線)
function stat(value: string, name: string, color: string, alert = false) {
  return box('vertical', [
    box('vertical', [], { width: '16px', height: '3px', backgroundColor: color, cornerRadius: '2px' }),
    text(name, { size: 'xxs', color: TEXT2, margin: 'sm' }),
    text(value, { size: value.length >= 6 ? 'sm' : value.length >= 4 ? 'lg' : 'xl', weight: 'bold', color: alert ? CON : TEXT, wrap: false }),
  ], { backgroundColor: LAYER2, borderWidth: '1px', borderColor: BORDER, cornerRadius: '12px', paddingAll: '9px', flex: 1 });
}
const stats = (list: unknown[], margin = 'md') => box('horizontal', list, { spacing: 'xs', margin });

// 予定の1行(時刻 | 予定名・補足)
function eventRow(e: BriefEvent, first: boolean, compact = false) {
  const time = e.allDay ? '終日' : `${hm(e.start)}${e.end && !compact ? `–${hm(e.end)}` : ''}`;
  return [
    ...(first ? [] : [line()]),
    box('horizontal', [
      text(time, { size: 'xs', color: TEXT2, flex: 0, wrap: false }),
      box('vertical', [
        text(e.title, { size: 'sm', color: e.muted ? TEXT2 : TEXT, weight: e.muted ? 'regular' : 'bold' }),
        ...(e.sub.length ? [text(e.sub.join(' · '), { size: 'xxs', color: TEXT2 })] : []),
      ], { flex: 1, paddingStart: '10px' }),
    ], { margin: first ? 'sm' : 'sm' }),
  ];
}

// タスクの1行(○ 題 / 札: 担当・期限・遅れ・進行中)
function taskRow(t: BriefTask, today: string, first: boolean, showWho = true) {
  const meta: unknown[] = [];
  if (t.overdueSince) meta.push(tag(`${mmdd(t.overdueSince)}から遅れ`, { color: CON, bg: CON_BG }));
  else if (t.due === today) meta.push(tag('今日まで', { color: BRAND, bg: BRAND_BG }));
  else if (t.due) meta.push(tag(`${mmdd(t.due)}まで`));
  if (t.doing) meta.push(tag('進行中', { color: LAW, bg: '#E6F4F2' }));
  if (showWho && t.who) meta.push(tag(t.who));
  return [
    ...(first ? [] : [line()]),
    box('horizontal', [
      box('vertical', [], { width: '13px', height: '13px', cornerRadius: '7px', borderWidth: '1.5px', borderColor: t.overdueSince ? CON : '#C7C7CC', flex: 0, offsetTop: '3px' }),
      box('vertical', [text(t.title, { size: 'sm', color: TEXT }), ...(meta.length ? [tags(meta)] : [])], { flex: 1, paddingStart: '9px' }),
    ], { margin: 'sm' }),
  ];
}

// 見出し付きの一覧(項目: 小さな見出し + 本文)
function noteRows(list: BriefNote[]) {
  return list.flatMap((n, i) => [
    ...(i ? [line()] : []),
    box('vertical', [
      text(n.label, { size: 'xxs', color: n.alert ? CON : TEXT2, weight: n.alert ? 'bold' : 'regular' }),
      text(n.text, { size: 'sm', color: BODY }),
    ], { margin: 'sm' }),
  ]);
}

// 予定は、朝の送り(〜10時)とお迎え(16時〜)に関わるかを見るためのもの。
// 朝と夕方にかかる予定は省略せず全部出し、日中だけの予定は1行にまとめる。朝・夕方に何もなければ「予定なし」と出す
const MORNING_END = 10 * 60, EVENING_START = 16 * 60;
const mins = (t: string) => +t.slice(11, 13) * 60 + +t.slice(14, 16);
function dayBlock(list: BriefEvent[], opts: { first?: boolean } = {}): unknown[] {
  const allDay = list.filter((e) => e.allDay), timed = list.filter((e) => !e.allDay);
  const endOf = (e: BriefEvent) => (e.end ? mins(e.end) : mins(e.start) + 60);
  const morning = timed.filter((e) => mins(e.start) < MORNING_END);
  const evening = timed.filter((e) => mins(e.start) >= MORNING_END && endOf(e) > EVENING_START);
  const midday = timed.filter((e) => !morning.includes(e) && !evening.includes(e));
  const out: unknown[] = [];
  const part = (name: string, rows: BriefEvent[], emptyText: string) => {
    out.push(text(name, { size: 'xxs', color: TEXT2, margin: out.length || !opts.first ? 'md' : 'sm' }));
    if (!rows.length) out.push(text(emptyText, { size: 'xs', color: TEXT2, margin: 'xs' }));
    rows.forEach((e, i) => out.push(...eventRow(e, i === 0)));
  };
  if (allDay.length) { out.push(text('終日', { size: 'xxs', color: TEXT2, margin: opts.first ? 'sm' : 'md' })); allDay.forEach((e, i) => out.push(...eventRow(e, i === 0))); }
  part('朝 〜10:00(送り)', morning, '予定なし');
  if (midday.length) {
    const from = Math.min(...midday.map((e) => mins(e.start))), to = Math.max(...midday.map(endOf));
    const hhmm = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
    out.push(box('horizontal', [
      text(`${hhmm(from)}–${hhmm(Math.min(to, 24 * 60))}`, { size: 'xs', color: TEXT2, flex: 0, wrap: false }),
      text(`日中の予定 ${midday.length}件`, { size: 'xs', color: TEXT2, flex: 1, margin: 'md' }),
    ], { margin: 'md', backgroundColor: LAYER2, cornerRadius: '8px', paddingAll: '6px' }));
  }
  part('夕方 16:00〜(お迎え)', evening, '予定なし');
  return out;
}

const more = (n: number) => (n > 0 ? [text(`ほか${n}件`, { size: 'xxs', color: TEXT2, margin: 'sm' })] : []);

function overviewBubble(b: Brief, appUrl: string, name: string) {
  const body: unknown[] = [
    ...heading(`${name} · ${dateText(b.date, b.weekday)}`, '今日のまとめ'),
    stats([stat(`${b.eventCount}`, '今日の予定', BRAND), stat(`${b.taskCount}`, '今日まで', LAW), stat(`${b.overdueCount}`, '期限切れ', CON, b.overdueCount > 0)]),
    stats([stat(`${b.weekCount}`, '今週のタスク', '#8A5A9E'), stat(`${b.tomorrowCount}`, '明日の予定', '#1F4E8C'), stat(`${b.notes.length}`, '要確認', '#B06E10', b.notes.length > 0)], 'xs'),
    label('今日の家族の予定'),
  ];
  body.push(...dayBlock(b.family, { first: true }));
  if (b.notes.length) { body.push(label('要確認')); body.push(...noteRows(b.notes.slice(0, 4))); body.push(...more(b.notes.length - 4)); }
  body.push(label(`明日 ${mmdd(addDay(b.date))} の家族の予定`));
  body.push(...dayBlock(b.tomorrowFamily, { first: true }));
  return bubble(body, { label: `${name}を開く`.slice(0, 20), uri: `${appUrl}/#/` });
}

function deptBubble(d: BriefDeptCard, b: Brief, appUrl: string) {
  const color = DEPT_COLOR[d.id] ?? TEXT2;
  const late = d.tasks.filter((t) => t.overdueSince).length, due = d.tasks.filter((t) => t.due && t.due <= b.date).length;
  const body: unknown[] = [
    ...heading('部門', d.name, color),
    stats([stat(`${due}`, '今日までのタスク', color, late > 0), ...d.metrics.slice(0, 2).map((m) => stat(m.value, m.label, color, !!m.alert))]),
  ];
  if (d.items.length) { body.push(...noteRows(d.items.slice(0, 5)).map((x, i) => (i === 0 ? { ...x, margin: 'md' } : x))); body.push(...more(d.items.length - 5)); }
  body.push(label('タスク'));
  if (!d.tasks.length) body.push(text('今週までのタスクはありません', { size: 'sm', color: TEXT2, margin: 'sm' }));
  d.tasks.slice(0, 5).forEach((t, i) => body.push(...taskRow(t, b.date, i === 0)));
  body.push(...more(d.tasks.length - 5));
  return bubble(body, { label: `${d.name}を開く`, uri: `${appUrl}/#/dept/${d.id}` });
}

function personBubble(p: BriefPerson, b: Brief, appUrl: string) {
  const body: unknown[] = [
    ...heading(`${mmdd(b.date)}(${b.weekday})`, p.name),
    tags([tag(`予定 ${p.events.length}`), tag(`タスク ${p.tasks.length}`), ...(p.tasks.some((t) => t.overdueSince) ? [tag(`遅れ ${p.tasks.filter((t) => t.overdueSince).length}`, { color: CON, bg: CON_BG })] : [])], 'sm'),
    label('今日の予定', 'md'),
  ];
  body.push(...dayBlock(p.events, { first: true }));
  if (p.tasks.length) {
    body.push(label('タスク'));
    p.tasks.slice(0, 4).forEach((t, i) => body.push(...taskRow(t, b.date, i === 0, false)));
    body.push(...more(p.tasks.length - 4));
  }
  body.push(label(`明日 ${mmdd(addDay(b.date))} の予定`));
  body.push(...dayBlock(p.tomorrow, { first: true }));
  return bubble(body, { label: '予定を開く', uri: `${appUrl}/#/calendar` });
}

function insightBubble(x: InsightCard, appUrl: string) {
  return bubble([
    tags([tag('新しい提案', { color: BRAND, bg: BRAND_BG }), tag(x.department)], 'none'),
    text(x.title, { size: 'lg', weight: 'bold', color: TEXT, margin: 'md', maxLines: 3 }),
    text(x.summary, { size: 'sm', color: BODY, margin: 'md', maxLines: 14 }),
  ], { label: '提案を開く', uri: `${appUrl}/#/insights/${x.id}` });
}

const addDay = (d: string) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); };

export function dateText(date: string, weekday: string) {
  return `${+date.slice(5, 7)}月${+date.slice(8, 10)}日 ${weekday}曜日`;
}

// カルーセル1通(カードは12枚まで、全体で 50KB まで)。
// 載せるもののない部門は出さない。多すぎるときは、提案 → 部門(後ろから)の順に外す。総合と一人ずつのカードは外さない
const MAX_BYTES = 48000;
export function briefFlex(b: Brief, appUrl: string, name = '家族OS') {
  type Card = { bubble: unknown; drop: number };   // drop が大きいものから外す(0 は外さない)
  const cards: Card[] = [
    { bubble: overviewBubble(b, appUrl, name), drop: 0 },
    ...b.people.map((p) => ({ bubble: personBubble(p, b, appUrl), drop: 0 })),
    // 載せるもの(その部門の中身・今週までのタスク)がない部門は出さない
    ...b.depts.filter((d) => d.items.length || d.tasks.length).map((d, i, all) => ({ bubble: deptBubble(d, b, appUrl), drop: 10 + (all.length - i) })),
    ...b.insights.map((x, i) => ({ bubble: insightBubble(x, appUrl), drop: 100 - i })),
  ];
  const size = (list: Card[]) => new TextEncoder().encode(JSON.stringify(list.map((c) => c.bubble))).length;
  let keep = [...cards];
  while (keep.length > 12 || (keep.length > 1 && size(keep) > MAX_BYTES)) {
    const worst = keep.reduce((w, c) => (c.drop > w.drop ? c : w));
    if (!worst.drop) break;
    keep = keep.filter((c) => c !== worst);
  }
  // 並び: 総合 → 部門 → 一人ずつ → 提案
  const order = (c: Card) => (c === cards[0] ? 0 : b.people.length && cards.slice(1, 1 + b.people.length).includes(c) ? 2 : c.drop >= 90 ? 3 : 1);
  const bubbles = keep.map((c, i) => ({ c, i })).sort((x, y) => order(x.c) - order(y.c) || cards.indexOf(x.c) - cards.indexOf(y.c)).map((x) => x.c.bubble);
  const alt = `${mmdd(b.date)}(${b.weekday}) 今日の予定${b.eventCount}件・タスク${b.taskCount}件${b.overdueCount ? `(期限切れ${b.overdueCount})` : ''}`
    + (b.insights.length ? ` / 新しい提案${b.insights.length}件` : '');
  return { type: 'flex', altText: alt.slice(0, 400), contents: { type: 'carousel', contents: bubbles } };
}

// Flex を受け付けてもらえなかったときの文字だけの版
export function briefText(b: Brief) {
  const ev = (e: BriefEvent) => `・${e.allDay ? '終日' : hm(e.start)} ${e.title}${e.sub.length ? `(${e.sub.join('・')})` : ''}`;
  const tk = (t: BriefTask) => `・${t.title}${t.who ? `(${t.who})` : ''}${t.overdueSince ? ` ${mmdd(t.overdueSince)}から遅れ` : t.due ? ` ${mmdd(t.due)}まで` : ''}`;
  const lines = [`おはようございます。${dateText(b.date, b.weekday)}`, `予定${b.eventCount}件・タスク${b.taskCount}件${b.overdueCount ? `(期限切れ${b.overdueCount})` : ''}・今週のタスク${b.weekCount}件`];
  if (b.family.length) lines.push('', '【今日の家族の予定】', ...b.family.map(ev));
  if (b.notes.length) lines.push('', '【要確認】', ...b.notes.map((n) => `・${n.label}: ${n.text}`));
  for (const d of b.depts) {
    if (!d.items.length && !d.tasks.length) continue;
    lines.push('', `【${d.name}】`, ...d.metrics.map((m) => `${m.label}: ${m.value}`), ...d.items.map((n) => `・${n.label}: ${n.text}`), ...d.tasks.map(tk));
  }
  for (const p of b.people) lines.push('', `【${p.name}の予定】`, ...(p.events.length ? p.events.map(ev) : ['・なし']));
  return lines.join('\n').slice(0, 4900);
}

// ───────── 家庭秘書の返事のカード(send_line の cards) ─────────
// おすすめ・比べる・調べた結果を、横にすべらせるカードで返す。家庭秘書は中身(題・画像・値段・札・要点・リンク)だけを渡し、
// 見た目はここで決める(朝のまとめと同じテイスト)。カードは10枚まで
export type ReplyCard = {
  title: string; subtitle?: string; image_url?: string; price?: string; tags?: string[];
  points?: string[]; note?: string; url?: string; url_label?: string;
};
const httpsUrl = (u: unknown) => (typeof u === 'string' && /^https:\/\/[^\s]+$/.test(u) && u.length <= 1000 ? u : null);
const clip = (s: unknown, n: number) => String(s ?? '').trim().slice(0, n);

export function cleanCards(v: unknown): ReplyCard[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 10).map((c: any) => ({
    title: clip(c?.title, 80),
    subtitle: clip(c?.subtitle, 60) || undefined,
    image_url: httpsUrl(c?.image_url) ?? undefined,
    price: clip(c?.price, 40) || undefined,
    tags: (Array.isArray(c?.tags) ? c.tags : []).map((t: unknown) => clip(t, 16)).filter(Boolean).slice(0, 3),
    points: (Array.isArray(c?.points) ? c.points : []).map((t: unknown) => clip(t, 80)).filter(Boolean).slice(0, 5),
    note: clip(c?.note, 200) || undefined,
    url: httpsUrl(c?.url) ?? undefined,
    url_label: clip(c?.url_label, 20) || undefined,
  })).filter((c) => c.title);
}

function replyCardBubble(c: ReplyCard, i: number, total: number) {
  const body: unknown[] = [];
  const head = [...(total > 1 ? [tag(`${i + 1}/${total}`)] : []), ...(c.tags ?? []).map((t, k) => (k === 0 ? tag(t, { color: BRAND, bg: BRAND_BG }) : tag(t)))];
  if (head.length) body.push(tags(head, 'none'));
  if (c.subtitle) body.push(text(c.subtitle, { size: 'xxs', color: TEXT2, weight: 'bold', margin: head.length ? 'md' : 'none' }));
  body.push(text(c.title, { size: 'lg', weight: 'bold', color: TEXT, margin: c.subtitle ? 'xs' : head.length ? 'md' : 'none', maxLines: 3 }));
  if (c.price) body.push(text(c.price, { size: 'md', weight: 'bold', color: TEXT, margin: 'sm' }));
  if (c.points?.length) {
    body.push(box('vertical', c.points.map((p, k) => box('baseline', [
      text('・', { size: 'sm', color: TEXT2, flex: 0 }), text(p, { size: 'sm', color: BODY, flex: 1 }),
    ], { margin: k ? 'xs' : 'none' })), { margin: 'md' }));
  }
  if (c.note) body.push(text(c.note, { size: 'xs', color: TEXT2, margin: 'md' }));
  const action = c.url ? { type: 'uri', label: (c.url_label ?? '詳しく見る').slice(0, 20), uri: c.url } : null;
  return {
    type: 'bubble', size: 'kilo',
    ...(c.image_url ? { hero: { type: 'image', url: c.image_url, size: 'full', aspectRatio: '20:13', aspectMode: 'cover', ...(action ? { action } : {}) } } : {}),
    body: box('vertical', body, { paddingAll: '16px', backgroundColor: LAYER }),
    ...(action ? {
      footer: box('vertical', [text(`${action.label} ›`, { size: 'sm', color: LINK, action })], { paddingStart: '16px', paddingEnd: '16px', paddingTop: '10px', paddingBottom: '12px' }),
      styles: { footer: { separator: true, separatorColor: BORDER } },
    } : {}),
  };
}

export function cardsFlex(cards: ReplyCard[], alt: string) {
  const bubbles = cards.map((c, i) => replyCardBubble(c, i, cards.length));
  const contents = bubbles.length === 1 ? bubbles[0] : { type: 'carousel', contents: bubbles };
  return { type: 'flex', altText: (alt || cards.map((c) => c.title).join('・')).slice(0, 400), contents };
}

// Flex を受け付けてもらえなかったときの文字だけの版
export function cardsText(cards: ReplyCard[]) {
  return cards.map((c, i) => [
    `${cards.length > 1 ? `${i + 1}. ` : ''}${c.subtitle ? `${c.subtitle} ` : ''}${c.title}${c.price ? `(${c.price})` : ''}`,
    ...(c.points ?? []).map((p) => `・${p}`),
    ...(c.note ? [c.note] : []),
    ...(c.url ? [c.url] : []),
  ].join('\n')).join('\n\n').slice(0, 4900);
}

// ── 比較(compare): 1枚に同じ項目を並べ、最後に「どれを選ぶか」をひとこと ──
export type CompareCard = { title: string; tags?: string[]; columns: string[]; items: { image_url?: string; url?: string }[]; rows: { label: string; values: string[] }[]; verdict?: string; links?: { label: string; url: string }[] };
export function cleanCompare(v: any): CompareCard | null {
  if (!v || typeof v !== 'object') return null;
  const columns = (Array.isArray(v.columns) ? v.columns : []).map((c: unknown) => clip(c, 16)).filter(Boolean).slice(0, 3);
  if (columns.length < 2) return null;
  const rows = (Array.isArray(v.rows) ? v.rows : []).slice(0, 8).map((r: any) => ({
    label: clip(r?.label, 10), values: columns.map((_: string, i: number) => clip(Array.isArray(r?.values) ? r.values[i] : '', 40) || '—'),
  })).filter((r: { label: string }) => r.label);
  if (!rows.length) return null;
  return {
    title: clip(v.title, 60) || columns.join(' と '), columns, rows,
    // 比べるものごとの写真と、そのページ(columns と同じ順)
    items: columns.map((_: string, i: number) => ({
      image_url: httpsUrl(Array.isArray(v.images) ? v.images[i] : null) ?? undefined, url: httpsUrl(Array.isArray(v.urls) ? v.urls[i] : null) ?? undefined,
    })),
    tags: (Array.isArray(v.tags) ? v.tags : []).map((t: unknown) => clip(t, 16)).filter(Boolean).slice(0, 3),
    verdict: clip(v.verdict, 200) || undefined,
    links: (Array.isArray(v.links) ? v.links : []).map((l: any) => ({ label: clip(l?.label, 20) || '詳しく見る', url: httpsUrl(l?.url) ?? '' })).filter((l: { url: string }) => l.url).slice(0, 3),
  };
}
const footerLinks = (links: { label: string; url: string }[]) => links.length ? {
  footer: box('vertical', links.map((l, i) => text(`${l.label} ›`, { size: 'sm', color: LINK, margin: i ? 'sm' : 'none', action: { type: 'uri', label: l.label.slice(0, 20), uri: l.url } })),
    { paddingStart: '16px', paddingEnd: '16px', paddingTop: '10px', paddingBottom: '12px' }),
  styles: { footer: { separator: true, separatorColor: BORDER } },
} : {};
function compareBubble(c: CompareCard) {
  const cell = (t: string, o: Record<string, unknown> = {}) => text(t, { size: 'xs', color: BODY, flex: 3, ...o });
  const body: unknown[] = [tags([tag('比較', { color: BRAND, bg: BRAND_BG }), ...(c.tags ?? []).map((t) => tag(t))], 'none'),
    text(c.title, { size: 'lg', weight: 'bold', color: TEXT, margin: 'md', maxLines: 2 }),
    ...(c.items.some((x) => x.image_url) ? [box('horizontal', [text(' ', { size: 'xs', flex: 2 }), ...c.items.map((x, i) => box('vertical', x.image_url
      ? [{ type: 'image', url: x.image_url, size: 'full', aspectMode: 'cover', aspectRatio: '1:1' }] : [text(' ', { size: 'xs' })],
    { flex: 3, cornerRadius: '8px', backgroundColor: LAYER2, ...(x.url ? { action: { type: 'uri', label: c.columns[i].slice(0, 20), uri: x.url } } : {}) }))], { margin: 'lg', spacing: 'sm' })] : []),
    box('horizontal', [text(' ', { size: 'xs', flex: 2 }), ...c.columns.map((h, i) => cell(h, { weight: 'bold', color: c.items[i]?.url ? LINK : TEXT,
      ...(c.items[i]?.url ? { action: { type: 'uri', label: h.slice(0, 20), uri: c.items[i].url! } } : {}) }))], { margin: c.items.some((x) => x.image_url) ? 'sm' : 'lg', spacing: 'sm' })];
  for (const r of c.rows) body.push(line(), box('horizontal', [text(r.label, { size: 'xs', color: TEXT2, flex: 2 }), ...r.values.map((v) => cell(v))], { margin: 'sm', spacing: 'sm' }));
  if (c.verdict) body.push(box('vertical', [text(c.verdict, { size: 'sm', color: TEXT })], { backgroundColor: LAYER2, cornerRadius: '10px', paddingAll: '10px', margin: 'lg' }));
  return { type: 'bubble', size: 'mega', body: box('vertical', body, { paddingAll: '16px', backgroundColor: LAYER }), ...footerLinks(c.links ?? []) };
}

// ── 結論とほかの候補(pick): いちばんのおすすめを大きく、ほかを小さく並べる ──
export type PickCard = ReplyCard & { label?: string; summary?: string; others?: { title: string; sub?: string; image_url?: string; url?: string }[] };
export function cleanPick(v: any): PickCard | null {
  const [main] = cleanCards([v]);
  if (!main) return null;
  return {
    ...main, label: clip(v.label, 16) || 'いちばんのおすすめ', summary: clip(v.summary, 200) || undefined,
    others: (Array.isArray(v.others) ? v.others : []).slice(0, 3).map((o: any) => ({
      title: clip(o?.title, 40), sub: clip(o?.sub, 40) || undefined, image_url: httpsUrl(o?.image_url) ?? undefined, url: httpsUrl(o?.url) ?? undefined,
    })).filter((o: { title: string }) => o.title),
  };
}
function pickBubble(p: PickCard) {
  const body: unknown[] = [tags([tag(p.label!, { color: BRAND, bg: BRAND_BG }), ...(p.tags ?? []).map((t) => tag(t))], 'none')];
  if (p.subtitle) body.push(text(p.subtitle, { size: 'xxs', color: TEXT2, weight: 'bold', margin: 'md' }));
  body.push(text(p.title, { size: 'lg', weight: 'bold', color: TEXT, margin: p.subtitle ? 'xs' : 'md', maxLines: 3 }));
  if (p.price) body.push(text(p.price, { size: 'md', weight: 'bold', color: TEXT, margin: 'sm' }));
  if (p.summary) body.push(text(p.summary, { size: 'sm', color: BODY, margin: 'sm' }));
  if (p.points?.length) body.push(box('vertical', p.points.map((x) => text(`・${x}`, { size: 'sm', color: BODY })), { margin: 'sm' }));
  if (p.others?.length) {
    body.push(label('ほかの候補', 'lg'));
    p.others.forEach((o, i) => body.push(...(i ? [line()] : []), box('horizontal', [
      ...(o.image_url ? [{ type: 'image', url: o.image_url, size: '44px', aspectMode: 'cover', aspectRatio: '1:1', flex: 0 }] : []),
      box('vertical', [text(o.title, { size: 'sm', color: TEXT, maxLines: 2 }), ...(o.sub ? [text(o.sub, { size: 'xxs', color: TEXT2 })] : [])], { flex: 1, justifyContent: 'center' }),
      ...(o.url ? [text('›', { size: 'md', color: LINK, flex: 0, gravity: 'center' })] : []),
    ], { spacing: 'md', margin: 'sm', ...(o.url ? { action: { type: 'uri', label: o.title.slice(0, 20), uri: o.url } } : {}) })));
  }
  const action = p.url ? { type: 'uri', label: (p.url_label ?? '詳しく見る').slice(0, 20), uri: p.url } : null;
  return {
    type: 'bubble', size: 'mega',
    ...(p.image_url ? { hero: { type: 'image', url: p.image_url, size: 'full', aspectRatio: '20:13', aspectMode: 'cover', ...(action ? { action } : {}) } } : {}),
    body: box('vertical', body, { paddingAll: '16px', backgroundColor: LAYER }),
    ...footerLinks(action ? [{ label: action.label, url: action.uri }] : []),
  };
}

// ── 受け付けの確認(done): 家族OSに入れたもの(リマインド・タスク・予定)を見せる ──
export type DoneCard = { label: string; title: string; items: { when?: string; text: string }[]; url?: string; url_label?: string };
export function cleanDone(v: any, appUrl?: string): DoneCard | null {
  if (!v || typeof v !== 'object') return null;
  const items = (Array.isArray(v.items) ? v.items : []).slice(0, 8).map((x: any) => ({ when: clip(x?.when, 12) || undefined, text: clip(x?.text, 80) })).filter((x: { text: string }) => x.text);
  const title = clip(v.title, 80);
  if (!title && !items.length) return null;
  // 家族OSの画面へのリンク(#/... で渡されたら、家族OSの URL を前に付ける)
  const app = appUrl?.replace(/\/$/, '');
  const url = typeof v.url === 'string' && v.url.startsWith('#/') && app ? `${app}/${v.url}` : httpsUrl(v.url) ?? (app ? `${app}/` : undefined);
  return { label: clip(v.label, 16) || '家族OSに入れました', title: title || items[0].text, items, url, url_label: clip(v.url_label, 20) || '家族OSで開く' };
}
function doneBubble(d: DoneCard) {
  const body: unknown[] = [tags([tag(d.label, { color: BRAND, bg: BRAND_BG })], 'none'), text(d.title, { size: 'md', weight: 'bold', color: TEXT, margin: 'md', maxLines: 3 })];
  d.items.forEach((x) => body.push(line('md'), box('baseline', [
    ...(x.when ? [text(x.when, { size: 'sm', weight: 'bold', color: TEXT, flex: 0, wrap: false })] : []),
    text(x.text, { size: 'sm', color: BODY, flex: 1, margin: x.when ? 'md' : 'none' }),
  ], { margin: 'sm' })));
  return { type: 'bubble', size: 'kilo', body: box('vertical', body, { paddingAll: '16px', backgroundColor: LAYER }), ...footerLinks(d.url ? [{ label: d.url_label!, url: d.url }] : []) };
}

// ── 家庭秘書が自分で組んだ Flex(flex): 形は自由。危ないものだけ外す ──
// アクションは uri(https・tel・mailto)・message・clipboard だけ通し、postback などは外す。画像・動画の URL は https だけ。
// 大きさは LINE の上限(1通 50KB)まで。形が正しいかは送るときに LINE が確かめる(断られたら文で送り直す)
const SAFE_URI = /^(https:\/\/|tel:|mailto:)[^\s]*$/;
function sanitizeFlex(node: unknown, depth = 0): unknown {
  if (depth > 30) return undefined;
  if (Array.isArray(node)) return node.map((n) => sanitizeFlex(n, depth + 1)).filter((n) => n !== undefined);
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (k === 'action' || k === 'defaultAction') {
      const a = v as Record<string, unknown> | null;
      const ok = a && ((a.type === 'uri' && typeof a.uri === 'string' && SAFE_URI.test(a.uri))
        || (a.type === 'message' && typeof a.text === 'string' && a.text.length <= 300)
        || (a.type === 'clipboard' && typeof a.clipboardText === 'string'));
      if (ok) out[k] = a;
      continue;
    }
    if ((k === 'url' || k === 'previewUrl') && (typeof v !== 'string' || !/^https:\/\//.test(v))) return undefined;   // 画像・動画は https でなければ、その部品ごと外す
    out[k] = sanitizeFlex(v, depth + 1);
  }
  if (out.type === 'button' && !out.action) return undefined;   // ボタンはアクションがないと送れないので、外したらボタンごと外す
  return out;
}
export function cleanFlex(v: unknown): unknown | null {
  const contents = typeof v === 'string' ? (() => { try { return JSON.parse(v); } catch { return null; } })() : v;
  const c = contents as { type?: string; contents?: unknown } | null;
  if (!c || (c.type !== 'bubble' && c.type !== 'carousel')) return null;
  const safe = sanitizeFlex(c);
  if (!safe || new TextEncoder().encode(JSON.stringify(safe)).length > 48000) return null;
  return safe;
}

// 返事のカードを Flex のメッセージにする(どれか1つずつ。あるものを順に)
export function replyFlexMessages(r: { cards: ReplyCard[]; compare: CompareCard | null; pick: PickCard | null; done: DoneCard | null; flex: unknown | null }, alt: string) {
  const m: unknown[] = [];
  const msg = (contents: unknown, a: string) => ({ type: 'flex', altText: (alt || a).slice(0, 400), contents });
  if (r.done) m.push(msg(doneBubble(r.done), `${r.done.label}: ${r.done.title}`));
  if (r.pick) m.push(msg(pickBubble(r.pick), `おすすめ: ${r.pick.title}`));
  if (r.compare) m.push(msg(compareBubble(r.compare), r.compare.title));
  if (r.cards.length) m.push(cardsFlex(r.cards, alt));
  if (r.flex) m.push(msg(r.flex, 'カード'));
  return m.slice(0, 4);
}
export function replyPlainText(r: { cards: ReplyCard[]; compare: CompareCard | null; pick: PickCard | null; done: DoneCard | null }) {
  const parts: string[] = [];
  if (r.done) parts.push([`【${r.done.label}】${r.done.title}`, ...r.done.items.map((x) => `・${x.when ? `${x.when} ` : ''}${x.text}`)].join('\n'));
  if (r.pick) parts.push([`【${r.pick.label}】${r.pick.title}${r.pick.price ? `(${r.pick.price})` : ''}`, ...(r.pick.summary ? [r.pick.summary] : []), ...(r.pick.url ? [r.pick.url] : []),
    ...(r.pick.others ?? []).map((o) => `・ほか: ${o.title}${o.sub ? `(${o.sub})` : ''}${o.url ? ` ${o.url}` : ''}`)].join('\n'));
  if (r.compare) parts.push([`【比較】${r.compare.title}`, ...r.compare.rows.map((x) => `・${x.label}: ${r.compare!.columns.map((c, i) => `${c} ${x.values[i]}`).join(' / ')}`),
    ...(r.compare.verdict ? [r.compare.verdict] : [])].join('\n'));
  if (r.cards.length) parts.push(cardsText(r.cards));
  return parts.join('\n\n');
}
