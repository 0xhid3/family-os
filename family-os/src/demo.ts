// デモモード: 管理者が画面で切り替えると、その端末だけダミーデータで動く。
//
//   本物のデータには触れない。デモ用の D1(DEMO_DB)を別に持ち、画面の API(/api/*)を丸ごとそちらへ向ける。
//   写真は同じ R2 の demo/ の下に置く(本物の写真のキーとぶつからない)。
//   LINE への通知やメールの転送は、デモでは送らない。
//
//   切り替えはクッキー(fos_demo)。ただし効くのは、ログインしている本人が本物の DB で管理者のときだけ。
//   デモの DB の表は、本物の DB の表の形(sqlite_master)を写して作る。表の形が変わったら、次に開いたときに作り直す。
//   日付は今日を基準に作るので、いつ見せても「最近の家族」に見える。

import type { Env, Member } from './types';
import { todayJST, addDays, atOf, toAt } from './time';

const COOKIE = 'fos_demo';
const DAYS = 30;
const PHOTO_PREFIX = 'demo/';

export const demoAvailable = (env: Env) => !!env.DEMO_DB;

export function demoRequested(req: Request): boolean {
  const raw = req.headers.get('cookie') ?? '';
  return raw.split(/;\s*/).includes(`${COOKIE}=1`);
}

export function demoCookie(on: boolean): string {
  return on
    ? `${COOKIE}=1; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${DAYS * 86400}`
    : `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

// デモの中で「誰として見るか」(権限ごとの見え方を確かめる)。デモの家族の id を持つ
const AS_COOKIE = 'fos_demo_as';
export function demoAs(req: Request): number | null {
  const m = (req.headers.get('cookie') ?? '').match(new RegExp(`(?:^|;\\s*)${AS_COOKIE}=(\\d+)`));
  return m ? Number(m[1]) : null;
}
export function demoAsCookie(id: number | null): string {
  return id
    ? `${AS_COOKIE}=${id}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${DAYS * 86400}`
    : `${AS_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
// 切り替えの候補(デモの家族)
export async function demoFamily(env: Env) {
  return (await env.DEMO_DB!.prepare(`SELECT id, name, role, is_admin FROM members WHERE status = 'active' ORDER BY role = 'child', id`).all<{ id: number; name: string; role: string; is_admin: number }>()).results
    .map((m) => ({ id: m.id, name: m.name, level: m.role === 'child' ? 'child' : m.is_admin ? 'admin' : 'parent' }));
}

// デモのときの env: DB をデモ用に、写真を demo/ の下に。外へ送るものは止める
export function demoEnv(env: Env): Env {
  return {
    ...env,
    DB: env.DEMO_DB!,
    PHOTOS: prefixed(env.PHOTOS, PHOTO_PREFIX),
    LINE_CHANNEL_ACCESS_TOKEN: '',
    MAIL_FORWARD_TO: undefined,
    GROK_WEBHOOK_URL: undefined,   // 頼み先(家庭秘書)にも送らない(デモの DB に頼み先を入れたときだけ送る)
  };
}

function prefixed(b: R2Bucket, p: string): R2Bucket {
  const k = (key: string) => p + key;
  const w: any = {
    get: (key: string, o?: any) => b.get(k(key), o),
    head: (key: string) => b.head(k(key)),
    put: (key: string, v: any, o?: any) => b.put(k(key), v, o),
    delete: (keys: string | string[]) => b.delete(Array.isArray(keys) ? keys.map(k) : k(keys)),
    list: (o?: R2ListOptions) => b.list({ ...o, prefix: p + (o?.prefix ?? '') }),
    createMultipartUpload: (key: string, o?: any) => b.createMultipartUpload(k(key), o),
    resumeMultipartUpload: (key: string, id: string) => b.resumeMultipartUpload(k(key), id),
  };
  return w as R2Bucket;
}

let resetting: Promise<unknown> | null = null;
// デモの「自分」= デモの家族の管理者。表の形が本物と違えば先に作り直す
export async function demoMember(env: Env, asId: number | null = null): Promise<Member> {
  const print = await schemaPrint(env);
  const cur = await env.DEMO_DB!.prepare(`SELECT value FROM settings WHERE key = 'demo_schema'`).first<{ value: string }>().catch(() => null);
  if (cur?.value !== print) {
    // 画面は API を同時にいくつも呼ぶので、作り直しは1回だけにする(同じ Worker の中で、終わるまで待たせる)
    resetting ??= resetDemo(env, print).finally(() => { resetting = null; });
    await resetting;
  }
  if (asId) {
    const who = await env.DEMO_DB!.prepare(`SELECT * FROM members WHERE id = ? AND status = 'active'`).bind(asId).first<Member>();
    if (who) return who;
  }
  const me = await env.DEMO_DB!.prepare(
    `SELECT * FROM members WHERE status = 'active' AND role = 'parent' AND is_admin = 1 ORDER BY id LIMIT 1`,
  ).first<Member>();
  if (!me) throw new Error('デモのデータに管理者がいません');
  return me;
}

// ───────── 作り直す ─────────

const SKIP = `name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'`;

async function realSchema(env: Env) {
  return (await env.DB.prepare(
    `SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND type IN ('table', 'index', 'trigger') AND ${SKIP}
     ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 ELSE 2 END, name`,
  ).all<{ type: string; name: string; sql: string }>()).results;
}

async function schemaPrint(env: Env): Promise<string> {
  const text = (await realSchema(env)).map((r) => r.sql).join('\n') + `\n#seed:${SEED_VERSION}`;
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

// D1 の exec は1行1文で受けるので、SQL を1行にする(-- のコメントは文字列の外だけ消す)
function oneLine(sql: string): string {
  let out = '', q = false;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (c === "'") q = !q;
    if (!q && c === '-' && sql[i + 1] === '-') { while (i < sql.length && sql[i] !== '\n') i++; out += ' '; continue; }
    out += c === '\n' || c === '\r' || c === '\t' ? ' ' : c;
  }
  return out.replace(/\s+/g, ' ').trim();
}

export async function resetDemo(env: Env, print?: string): Promise<{ ok: true; tables: number }> {
  const demo = env.DEMO_DB;
  if (!demo) throw new Error('デモ用の DB(DEMO_DB)がありません');
  print ??= await schemaPrint(env);

  // 1. デモの表をすべて消す(参照されている表は、参照している表を消してから)
  const old = (await demo.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL AND ${SKIP}`)
    .all<{ name: string; sql: string }>()).results;
  const refs = new Map(old.map((t) => [t.name, new Set([...t.sql.matchAll(/REFERENCES\s+"?(\w+)"?/gi)].map((m) => m[1]).filter((n) => n !== t.name))]));
  const left = new Set(old.map((t) => t.name));
  const drops: string[] = [];
  while (left.size) {
    const free = [...left].filter((n) => ![...left].some((o) => o !== n && refs.get(o)?.has(n)));
    for (const n of free.length ? free : [...left]) { drops.push(`DROP TABLE IF EXISTS "${n}";`); left.delete(n); }
  }
  if (drops.length) await demo.exec(drops.join('\n'));

  // 2. 本物と同じ形の表を作る
  const schema = await realSchema(env);
  await demo.exec(schema.map((r) => oneLine(r.sql) + ';').join('\n'));

  // 3. ダミーデータを入れる。部門は家族のデータではなく仕組みの一部なので、本物からそのまま写す
  const photos = await demoPhotoFiles();
  const depts: string[] = [];
  ins(depts, 'departments', (await env.DB.prepare(`SELECT * FROM departments`).all<Record<string, V>>()).results);
  await demo.exec([...depts, ...seedSql(photos.map((p) => p.meta))].join('\n'));
  await demo.prepare(`INSERT INTO settings (key, value) VALUES ('demo_schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(print).run();

  // 4. 写真(demo/ の下)を置き直す
  const bucket = prefixed(env.PHOTOS, PHOTO_PREFIX);
  for (let cursor: string | undefined, more = true; more;) {
    const l = await bucket.list({ cursor });
    const keys = l.objects.map((o) => o.key.slice(PHOTO_PREFIX.length));
    if (keys.length) await bucket.delete(keys);
    more = l.truncated; cursor = l.truncated ? l.cursor : undefined;
  }
  for (const p of photos) await bucket.put(p.meta.key, p.png, { httpMetadata: { contentType: 'image/png' } });

  return { ok: true, tables: schema.filter((r) => r.type === 'table').length };
}

// ───────── ダミーデータ ─────────
// データの中身を変えたら SEED_VERSION を上げる(次に開いたときに作り直される)
const SEED_VERSION = 8;

type V = string | number | boolean | null | undefined;
function lit(v: V): string {
  if (v == null) return 'NULL';
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  return `'${v.replace(/'/g, "''").replace(/\r?\n/g, "' || char(10) || '")}'`;
}
// 時刻の値を DB の形(日本時間の RFC 3339。docs/db.md)に。'YYYY-MM-DDTHH:MM' のような時差のないものは日本時間として読む
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;
const dbValue = (v: V): V => (typeof v === 'string' && TIME.test(v) ? toAt(v) : v);
// 中間の表の行のうち、参照先(写真など)をあとで入れるもの。seedSql の最後に足す
const LATER: string[] = [];
function ins(out: string[], table: string, rows: Record<string, V>[]) {
  for (const row of rows) {
    const r: Record<string, V> = {};
    for (const [c, v] of Object.entries(row)) r[c] = dbValue(v);
    // 予定の参加者・提案の写真は、それぞれの中間の表に入れる(どちらも JSON の配列で書いておく)
    const people = table === 'events' ? JSON.parse(String(r.participant_ids ?? '[]')) as number[] : null;
    const photos = table === 'insights' && r.photo_ids ? JSON.parse(String(r.photo_ids)) as number[] : null;
    if (people) { delete r.participant_ids; r.for_all = people.length ? 0 : 1; }
    if (photos) delete r.photo_ids;
    const cols = Object.keys(r);
    out.push(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c) => lit(r[c])).join(', ')});`);
    const last = (t: string) => (r.id != null ? lit(r.id) : `(SELECT max(id) FROM ${t})`);
    for (const m of people ?? []) out.push(`INSERT INTO event_participants (event_id, member_id) VALUES (${last('events')}, ${m});`);
    // 写真は提案よりあとに入れるので、提案は題で引く
    const insight = r.id != null ? lit(r.id) : `(SELECT max(id) FROM insights WHERE title = ${lit(r.title)})`;
    (photos ?? []).forEach((p, i) => LATER.push(`INSERT INTO insight_photos (insight_id, photo_id, position) VALUES (${insight}, ${p}, ${i});`));
  }
}

// 毎回同じ並びになる乱数(見せるたびに数字が変わらないように)
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

interface PhotoMeta { id: number; album_id: number; key: string; caption: string; taken_at: string; size: number; by: number }

// 1年前の同じ日(2/29 は 2/28)。「1年前の今日」と思い出に出す
function lastYearDay(T: string): string {
  const md = T.slice(5) === '02-29' ? '02-28' : T.slice(5);
  return `${Number(T.slice(0, 4)) - 1}-${md}`;
}

// デモの写真は PNG で作る(写真の配信は、SVG などの写真でない形式をダウンロードにするため。src/album.ts)。
// 斜めのグラデーションに、白い丸を2つ重ねただけの絵
async function demoPhotoFiles(): Promise<{ meta: PhotoMeta; png: Uint8Array }[]> {
  const T = todayJST();
  const albums: { id: number; date: string; by: number; shots: [string, string, string][] }[] = [
    { id: 1, date: addDays(T, -12), by: 2, shots: [['公園のどんぐり', '#f4a259', '#bc4b51'], ['ブランコ', '#8cb369', '#5b8e7d'], ['お弁当', '#f4e285', '#f4a259'], ['帰り道の夕焼け', '#f28482', '#84a59d']] },
    { id: 2, date: addDays(T, -40), by: 1, shots: [['海が見えた', '#48cae4', '#0077b6'], ['砂のお城', '#ffd6a5', '#e9c46a'], ['旅館のごはん', '#e76f51', '#f4a261'], ['みんなで記念写真', '#90e0ef', '#00b4d8']] },
    { id: 3, date: addDays(T, -75), by: 2, shots: [['はじめてのつかまり立ち', '#cdb4db', '#a2d2ff'], ['離乳食デビュー', '#ffc8dd', '#bde0fe'], ['お姉ちゃんと', '#ffafcc', '#cdb4db']] },
    { id: 4, date: lastYearDay(T), by: 2, shots: [['はじめての雪', '#bde0fe', '#a2d2ff'], ['陽菜と雪だるま', '#caf0f8', '#90e0ef'], ['あったかいココア', '#ddb892', '#b08968']] },
  ];
  const out: { meta: PhotoMeta; png: Uint8Array }[] = [];
  let id = 1;
  for (const a of albums) {
    for (const [i, [caption, c1, c2]] of a.shots.entries()) {
      const png = await gradientPng(PHOTO_W, PHOTO_H, c1, c2, [
        [150 + i * 85, 150 + (i % 2) * 60, 75 + i * 10, 0.18],
        [450 - i * 45, 310, 110, 0.12],
      ]);
      out.push({ meta: { id, album_id: a.id, key: `albums/${a.id}/${id}/original.png`, caption, taken_at: `${a.date}T${String(10 + i).padStart(2, '0')}:30:00`, size: png.length, by: a.by }, png });
      id++;
    }
  }
  return out;
}

const PHOTO_W = 600, PHOTO_H = 450;
// 小さな PNG の書き出し(色は RGB、圧縮は CompressionStream の deflate = zlib 形式)
async function gradientPng(w: number, h: number, c1: string, c2: string, circles: [number, number, number, number][]): Promise<Uint8Array> {
  const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const [a, b] = [rgb(c1), rgb(c2)];
  const raw = new Uint8Array((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    for (let x = 0; x < w; x++) {
      const t = (x / w + y / h) / 2;
      let px = [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * t);
      for (const [cx, cy, r, op] of circles) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) px = px.map((v) => v + (255 - v) * op);
      raw.set(px.map(Math.round), row + 1 + x * 3);
    }
  }
  const idat = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, w); new DataView(ihdr.buffer).setUint32(4, h);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const c = new Uint8Array(12 + data.length);
  const v = new DataView(c.buffer);
  v.setUint32(0, data.length);
  c.set([...type].map((ch) => ch.charCodeAt(0)), 4);
  c.set(data, 8);
  v.setUint32(8 + data.length, crc32(c.subarray(4, 8 + data.length)));
  return c;
}
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) c = CRC_TABLE[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function seedSql(photos: PhotoMeta[]): string[] {
  const T = todayJST();
  const d = (n: number) => addDays(T, n);
  const at = (n: number, hm: string) => `${d(n)}T${hm}`;
  // 作った日時(日本時間の n 日後の hm)
  const ts = (n: number, hm = '09:00') => `${d(n)}T${hm}:00+09:00`;
  const yearsAgo = (y: number, m = 0, dd = 0) => { const x = new Date(`${T}T00:00:00Z`); x.setUTCFullYear(x.getUTCFullYear() - y); x.setUTCMonth(x.getUTCMonth() - m); x.setUTCDate(x.getUTCDate() - dd); return x.toISOString().slice(0, 10); };
  const month = (back: number) => { const x = new Date(`${T.slice(0, 7)}-01T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() - back); return x.toISOString().slice(0, 7); };
  const r = rng(20261125);
  const out: string[] = [];

  const jpDate = (x: string) => `${Number(x.slice(5, 7))}月${Number(x.slice(8, 10))}日`;
  // 家族: 1 健太(管理者) 2 美咲(親) 3 陽菜(小2) 4 湊(赤ちゃん)
  const KENTA = 1, MISAKI = 2, HINA = 3, MINATO = 4;
  const minatoBirth = yearsAgo(0, 10, 3);
  ins(out, 'members', [
    { id: KENTA, name: '佐藤 健太', role: 'parent', status: 'active', relation: '夫', birth_date: '1988-06-12', is_admin: 1 },
    { id: MISAKI, name: '佐藤 美咲', role: 'parent', status: 'active', relation: '妻', birth_date: '1990-03-03', is_admin: 0 },
    { id: HINA, name: '佐藤 陽菜', role: 'child', status: 'active', relation: '長女', birth_date: yearsAgo(8, 1, 7), is_admin: 0 },
    { id: MINATO, name: '佐藤 湊', role: 'child', status: 'active', relation: '長男', birth_date: minatoBirth, is_admin: 0 },
  ]);
  // 給与の明細: 健太の手取り 410,000 円を、家計では額面 520,000 円 − 控除 に分けて数える(set_payroll)
  const payroll = {
    gross: 520_000, match: 'みらい',
    deductions: [
      { label: '健康保険', category: '社会保険', amount: 26_000 },
      { label: '厚生年金', category: '社会保険', amount: 47_000 },
      { label: '雇用保険', category: '社会保険', amount: 3_000 },
      { label: '所得税', category: '税金', amount: 14_000 },
      { label: '住民税', category: '税金', amount: 20_000 },
    ],
  };
  ins(out, 'settings', [{ key: 'fy_start_month', value: '4' }, { key: 'payroll', value: JSON.stringify(payroll) }]);

  // 家族会議の議事録(タスク・決めたことが参照する)
  ins(out, 'minutes', [
    { id: 1, held_on: d(-6), title: '11月の家族会議', attendees: '佐藤 健太,佐藤 美咲', body: '## 話したこと\n- 年末年始の帰省の日程\n- 陽菜の冬休みの過ごし方\n- 湊の保育園の申し込み\n\n## 次回\n12月の第2日曜', created_by: MISAKI, created_at: ts(-6, '21:00') },
  ]);

  // タスク
  const tasks: Record<string, V>[] = [
    { title: '保育園の入園申込書を出す', department_id: 'learning', assignee_id: MISAKI, due_date: d(3), progress: 'doing', notes: '区役所の窓口か郵送。就労証明書を添付', minutes_id: 1 },
    { title: '年末の帰省の新幹線を予約', department_id: 'relations', assignee_id: KENTA, due_date: d(5), progress: 'todo', minutes_id: 1 },
    { title: 'ふるさと納税の残りを決める', department_id: 'finance', assignee_id: KENTA, due_date: d(10), progress: 'todo', notes: '上限まであと約3万円' },
    { title: '火災保険の更新の書類を確認', department_id: 'finance', assignee_id: KENTA, due_date: d(-1), progress: 'todo' },
    { title: '湊の予防接種の予約(MR)', department_id: 'health', assignee_id: MISAKI, due_date: d(14), progress: 'todo' },
    { title: '陽菜の音読カードにサイン', department_id: 'learning', assignee_id: MISAKI, due_date: d(0), recurrence: 'daily', progress: 'todo' },
    { title: 'お風呂の排水口の掃除', department_id: 'living', assignee_id: KENTA, due_date: d(2), recurrence: 'weekly', progress: 'todo' },
    { title: '防災リュックの中身を入れ替える', department_id: 'living', assignee_id: KENTA, due_date: d(20), progress: 'someday' },
    { title: 'お歳暮のリストを作る', department_id: 'relations', assignee_id: MISAKI, due_date: d(8), progress: 'doing' },
    { title: '冬休みの宿題の計画を立てる', department_id: 'learning', assignee_id: HINA, due_date: d(25), progress: 'someday' },
    { title: '週末のキャンプ場を探す', department_id: 'leisure', assignee_id: KENTA, due_date: null, progress: 'someday' },
    { title: '年賀状の写真を選ぶ', department_id: 'leisure', assignee_id: MISAKI, due_date: d(12), progress: 'todo' },
    { title: '健康診断の結果を記録する', department_id: 'health', assignee_id: KENTA, due_date: d(-3), status: 'done', completed_at: ts(-3, '20:00') },
    { title: '陽菜の上履きを買う', department_id: 'living', assignee_id: MISAKI, due_date: d(-4), status: 'done', completed_at: ts(-4, '18:00') },
    { title: '家計簿の10月分を締める', department_id: 'finance', assignee_id: KENTA, due_date: d(-8), status: 'done', completed_at: ts(-7, '22:00') },
    { title: 'ピアノの発表会の衣装を決める', department_id: 'learning', assignee_id: HINA, due_date: d(-2), status: 'done', completed_at: ts(-2, '19:00') },
  ];
  // 買い物(暮らしの kind = 'shopping')
  const shop: [string, string | null][] = [['牛乳', null], ['食パン', null], ['おむつ(Mサイズ)', 'テープ'], ['バナナ', null], ['洗濯洗剤', '詰め替え']];
  const taskRows = [
    ...tasks.map((t, i) => ({ status: 'open', created_by: i % 3 === 0 ? MISAKI : KENTA, created_at: ts(-10 + (i % 8), '08:30'), ...t })),
    ...shop.map(([title, notes], i) => ({ title, notes, department_id: 'living', kind: 'shopping', status: 'open', created_by: i % 2 ? KENTA : MISAKI, created_at: ts(-1, `1${i}:00`) })),
  ].map((t, i) => ({ id: i + 1, ...t }));
  ins(out, 'tasks', taskRows);
  ins(out, 'task_comments', [
    { task_id: 1, member_id: MISAKI, body: '就労証明書、会社に依頼済み。来週届く予定', created_at: ts(-2, '12:10') },
    { task_id: 1, member_id: KENTA, body: '届いたら僕が区役所に持っていくよ', created_at: ts(-2, '12:40') },
    { task_id: 2, member_id: KENTA, body: '12/29 の朝の便が空いてそう', created_at: ts(-1, '22:05') },
  ]);

  // 予定
  const P = (...ids: number[]) => JSON.stringify(ids);
  const events: Record<string, V>[] = [
    { title: '陽菜 ピアノ教室', department_id: 'learning', starts_at: at(1, '16:30'), ends_at: at(1, '17:15'), location: 'みどり音楽教室', participant_ids: P(HINA), driver_id: MISAKI },
    { title: '湊 9〜10か月健診', department_id: 'health', starts_at: at(2, '10:00'), ends_at: at(2, '11:00'), location: 'こども医療センター', participant_ids: P(MINATO, MISAKI) },
    { title: '陽菜 スイミング', department_id: 'learning', starts_at: at(4, '10:00'), ends_at: at(4, '11:00'), location: '市民プール', participant_ids: P(HINA), driver_id: KENTA },
    { title: '家族会議', department_id: 'management', starts_at: at(5, '20:30'), ends_at: at(5, '21:15'), location: 'リビング', participant_ids: P(KENTA, MISAKI) },
    { title: '小学校 個人面談', department_id: 'learning', starts_at: at(7, '15:00'), ends_at: at(7, '15:15'), location: '2年1組', participant_ids: P(MISAKI) },
    { title: 'おばあちゃんの誕生日', department_id: 'relations', starts_at: d(9), participant_ids: P(KENTA, MISAKI, HINA, MINATO) },
    { title: '陽菜 ピアノ発表会', department_id: 'learning', starts_at: at(13, '13:00'), ends_at: at(13, '16:00'), location: '市民ホール 小ホール', participant_ids: P(KENTA, MISAKI, HINA, MINATO), driver_id: KENTA },
    { title: '健太 歯医者', department_id: 'health', starts_at: at(3, '19:00'), ends_at: at(3, '19:30'), location: 'さくら歯科', participant_ids: P(KENTA) },
    { title: '年末の帰省', department_id: 'relations', starts_at: d(34), ends_at: d(37), location: '静岡の実家', participant_ids: P(KENTA, MISAKI, HINA, MINATO) },
    { title: '公園でピクニック', department_id: 'leisure', starts_at: at(-12, '10:00'), ends_at: at(-12, '15:00'), location: '中央公園', participant_ids: P(KENTA, MISAKI, HINA, MINATO) },
    { title: '燃えないごみの日', department_id: 'living', starts_at: d(6) },
    { title: '陽菜 ピアノ教室', department_id: 'learning', starts_at: at(-6, '16:30'), ends_at: at(-6, '17:15'), location: 'みどり音楽教室', participant_ids: P(HINA), driver_id: MISAKI },
  ];
  ins(out, 'events', events.map((e, i) => ({ id: i + 1, created_by: i % 2 ? KENTA : MISAKI, created_at: ts(-14 + i, '21:00'), ...e })));

  // 家族会議の 決めたこと / 次に話すこと
  ins(out, 'meeting_items', [
    { kind: 'decision', content: '年末は12/29から1/1まで静岡の実家に帰省する', department_id: 'relations', held_on: d(-6), minutes_id: 1, created_by: MISAKI, created_at: ts(-6, '21:30') },
    { kind: 'decision', content: '陽菜のおこづかいは月500円にする(お手伝いで+100円)', department_id: 'finance', held_on: d(-6), minutes_id: 1, created_by: KENTA, created_at: ts(-6, '21:35') },
    { kind: 'decision', content: '平日の夕食の後片付けは健太が担当', department_id: 'management', held_on: d(-20), created_by: KENTA, created_at: ts(-20, '21:10') },
    { kind: 'topic', content: '来年のゴールデンウィークの旅行先', department_id: 'leisure', status: 'open', created_by: HINA, created_at: ts(-3, '19:00') },
    { kind: 'topic', content: '湊の保育園が決まったら送り迎えの分担', department_id: 'management', status: 'open', created_by: MISAKI, created_at: ts(-2, '22:00') },
    { kind: 'topic', content: '車の買い替えをするか', department_id: 'finance', status: 'open', created_by: KENTA, created_at: ts(-1, '21:00') },
  ]);

  // 目標・方針
  const fyYear = Number(T.slice(5, 7)) >= 4 ? Number(T.slice(0, 4)) : Number(T.slice(0, 4)) - 1;
  const half = `${T.slice(0, 4)}H${Number(T.slice(5, 7)) <= 6 ? 1 : 2}`;
  ins(out, 'goals', [
    { period_type: 'year', period: String(T.slice(0, 4)), kind: 'policy', title: '家族の時間を週に1回はしっかり取る', department_id: 'management', owner_id: KENTA, created_by: KENTA, created_at: ts(-200) },
    { period_type: 'half', period: half, kind: 'goal', title: '貯蓄を毎月8万円', target: '半期で48万円', department_id: 'finance', owner_id: KENTA, created_by: KENTA, created_at: ts(-120) },
    { period_type: 'month', period: T.slice(0, 7), kind: 'goal', title: '湊の保育園の申し込みを終える', department_id: 'learning', owner_id: MISAKI, created_by: MISAKI, created_at: ts(-20) },
    { period_type: 'month', period: T.slice(0, 7), kind: 'goal', title: '週末は1回は外で遊ぶ', department_id: 'leisure', owner_id: KENTA, status: 'achieved', review: '公園とプールに行けた', created_by: KENTA, created_at: ts(-22) },
  ]);

  // 家のルール
  ins(out, 'rules', [
    { kind: 'rule', title: 'ゲームは1日30分まで', body: '- 宿題が終わってから\n- 平日は30分、休日は1時間\n- 夜8時以降はしない', department_id: 'learning', created_by: MISAKI, created_at: ts(-90) },
    { kind: 'rule', title: '1万円を超える買い物は相談する', body: '家族のお金で1万円を超えるものを買うときは、アプリで申請するか、夫婦で相談してから。', department_id: 'finance', created_by: KENTA, created_at: ts(-120) },
    { kind: 'procedure', title: '地震が起きたとき', body: '## すぐにやること\n1. 頭を守って、揺れがおさまるまで待つ\n2. 火を消し、玄関のドアを開けておく\n3. 家族の無事を LINE で連絡する\n\n## 集まる場所\n| 状況 | 場所 |\n|---|---|\n| 家にいられる | 自宅 |\n| 家が危ない | 第二小学校の体育館 |\n\n- [ ] 防災リュックを持つ\n- [ ] 湊のミルクとおむつを持つ', department_id: 'living', created_by: KENTA, created_at: ts(-60) },
    { kind: 'procedure', title: '子どもが熱を出したとき', body: '1. 体温を測って育児記録に入れる\n2. 38.5℃以上なら小児科(さくらこどもクリニック)に電話\n3. 夜間は #8000 に相談\n4. 保育園・学校に休みの連絡', department_id: 'health', created_by: MISAKI, created_at: ts(-45) },
  ]);

  // 家族のメモ(コンテキスト)
  ins(out, 'context_notes', [
    { category: '好み', content: '陽菜はトマトが苦手。ミニトマトなら食べられる', member_id: HINA, department_id: 'living', pinned: 1, created_by: MISAKI },
    { category: '健康', content: '湊は卵黄は大丈夫、卵白はまだ試していない', member_id: MINATO, department_id: 'health', pinned: 1, created_by: MISAKI },
    { category: '仕事', content: '健太は毎週水曜は在宅勤務', member_id: KENTA, department_id: 'management', pinned: 0, created_by: KENTA },
    { category: '学校', content: '陽菜は第二小学校 2年1組。担任は山本先生', member_id: HINA, department_id: 'learning', pinned: 0, created_by: MISAKI },
  ]);

  // ルーティンと家庭秘書の便り
  ins(out, 'routines', [
    { id: 1, department_id: 'finance', title: '月末の家計の振り返り', instructions: '今月の支出を分類ごとにまとめ、予算との差と来月の注意点を3つ挙げる', cadence: 'monthly', next_run_on: d(6), audience: 'parents', created_by: KENTA },
    { id: 2, department_id: 'leisure', title: '週末のおでかけ候補', instructions: '近くの子ども向けイベントと天気を調べ、週末のおでかけ候補を3つ出す', cadence: 'weekly', next_run_on: d(2), audience: 'all', created_by: KENTA },
    { id: 4, department_id: 'leisure', title: '思い出', instructions: '半年前・1年前…の同じ日の写真・育児日記・予定を get_memories で集め、写真を付けて短い思い出にする。なければ見送る', cadence: 'daily', next_run_on: d(1), audience: 'all', created_by: KENTA, created_at: ts(-2) },
    { id: 5, department_id: 'management', title: 'LINE からの提案', instructions: '1週間の家族の LINE の会話と写真を読み返し、やりかけの話・買い忘れ・決まっていない予定から提案を1〜3つ出す', cadence: 'weekly', next_run_on: d(4), audience: 'parents', created_by: KENTA, created_at: ts(-2) },
    { id: 3, department_id: 'health', title: '花粉と感染症の流行', instructions: '住まいの地域の花粉・感染症の流行を調べ、家族に関係するものがあれば知らせる。いつもと変わらなければ見送る', cadence: 'daily', next_run_on: d(0), audience: 'all', created_by: KENTA, created_at: ts(-45) },
  ]);
  ins(out, 'insights', [
    { department_id: 'leisure', routine_id: 2, kind: 'proposal', title: '今週末のおでかけ候補', summary: '土曜は晴れ。中央公園の紅葉まつり、科学館のプラネタリウム、市民プールの3つ', body: '## 候補\n1. **中央公園 紅葉まつり**(土・日 10時〜)屋台あり\n2. **科学館 プラネタリウム** 子ども向けの回は11時と14時\n3. **市民プール** 温水。陽菜の練習にも', audience: 'all', created_at: ts(-1, '07:00') },
    { department_id: 'finance', routine_id: 1, kind: 'report', title: '先月の家計の振り返り', summary: '食費が予算より1.2万円多め。外食が3回増えたのが主な理由', body: '- 食費: 9.2万円(予算 8万円)\n- 日用品: 1.4万円(予算どおり)\n- 来月はふるさと納税の残りに注意', audience: 'parents', created_at: ts(-24, '07:00') },
    { department_id: 'leisure', routine_id: 4, kind: 'report', title: '1年前の今日は、はじめての雪', summary: '陽菜と雪だるまを作った日。湊はまだ生まれる前でした', body: '去年の今日は、この冬はじめての雪。陽菜は7歳で、手袋のまま雪だるまを作っていました。帰ってからのココアの写真も残っています。', photo_ids: '[13,12,14]', audience: 'all', created_at: ts(0, '07:00') },
    { department_id: 'health', kind: 'reminder', title: '湊の予防接種、MR が近づいています', summary: '1歳になったらすぐ受けられます。小児科の予約は2週間前が目安', audience: 'all', created_at: ts(-3, '07:00') },
  ]);
  // ルーティンの実行ログ(稼働レポートに出る)。頼んだ時刻は日本時間の n 日後の hm
  const iso = (n: number, hm: string) => `${d(n)}T${hm}:00+09:00`;
  const later = (n: number, hm: string, min: number) => atOf(Date.parse(iso(n, hm)) + min * 60000);
  const runs: Record<string, V>[] = [
    { routine_id: 1, routine_title: '月末の家計の振り返り', department_id: 'finance', run_on: d(-24), trigger: 'schedule', status: 'posted', requested_at: iso(-24, '07:00'), completed_at: later(-24, '07:00', 6), insight_id: 2 },
    ...[-29, -22, -15, -8, -1].map((n, i): Record<string, V> => ({
      routine_id: 2, routine_title: '週末のおでかけ候補', department_id: 'leisure', run_on: d(n), trigger: 'schedule', requested_at: iso(n, '07:00'),
      ...(i === 1 ? { status: 'skipped', completed_at: later(n, '07:00', 4), reason: '週末は雨の予報で、近くの屋外のイベントもなかったため見送り' }
        : i === 2 ? { status: 'posted', attempts: 2, completed_at: later(n, '07:10', 9) }
        : i === 4 ? { status: 'posted', completed_at: later(n, '07:00', 7), insight_id: 1 }
        : { status: 'posted', completed_at: later(n, '07:00', 5 + i) }),
    })),
  ];
  // 毎日のルーティン: ほとんどは「いつもと同じ」で見送り。ときどき投稿、1回だけ返事なし
  for (let n = -29; n <= 0; n++) {
    const base = { routine_id: 3, routine_title: '花粉と感染症の流行', department_id: 'health', run_on: d(n), trigger: 'schedule', requested_at: iso(n, '07:00') };
    if (n === 0) runs.push({ ...base, status: 'requested' });
    else if (n === -9) runs.push({ ...base, status: 'missed', completed_at: iso(n + 1, '07:00') });
    else if (n === -3) runs.push({ ...base, status: 'failed', completed_at: iso(n, '07:00'), reason: 'Grok の Webhook が 503 を返しました(その日は頼み直しても通りませんでした)', attempts: 6 });
    else if (n % 6 === 0) runs.push({ ...base, status: 'posted', completed_at: later(n, '07:00', 3 + (n % 4 + 4)) });
    else runs.push({ ...base, status: 'skipped', completed_at: later(n, '07:00', 2 + (-n % 3)), reason: '花粉・感染症とも前日から大きな変化なし' });
  }
  ins(out, 'routine_runs', runs);
  ins(out, 'insight_comments', [
    { insight_id: 1, member_id: MISAKI, body: '紅葉まつり、土曜の午前に行きたい!', created_at: ts(-1, '08:15') },
    { insight_id: 1, member_id: KENTA, body: 'いいね。雨ならプラネタリウムにしよう', created_at: ts(-1, '08:40') },
    { insight_id: 3, member_id: MISAKI, body: 'また雪が降ったら、@陽菜 と同じ場所で撮りたいね', created_at: ts(0, '07:20') },
  ]);

  // 書類
  ins(out, 'documents', [
    { title: 'パスポート(健太)', department_id: 'living', owner_id: KENTA, expires_on: d(160), location: '書斎の金庫', created_by: KENTA },
    { title: '火災保険の証券', department_id: 'finance', owner_id: KENTA, expires_on: d(20), location: '書類ファイル「保険」', notes: '更新の案内が届いている', created_by: KENTA },
    { title: '母子手帳(湊)', department_id: 'health', owner_id: MINATO, location: 'リビングの引き出し', created_by: MISAKI },
    { title: '賃貸借契約書', department_id: 'living', expires_on: d(300), location: '書類ファイル「住まい」', created_by: KENTA },
    { title: '運転免許証(美咲)', department_id: 'living', owner_id: MISAKI, expires_on: d(420), created_by: MISAKI },
  ]);

  // 申請
  ins(out, 'requests', [
    { title: '図鑑「昆虫のふしぎ」がほしい', department_id: 'learning', amount: 2400, requester_id: HINA, status: 'pending', note: '自由研究に使いたい', created_at: ts(-1, '18:30') },
    { title: '友だちの誕生日プレゼント', department_id: 'relations', amount: 1500, requester_id: HINA, status: 'approved', decided_by: MISAKI, decided_at: ts(-5, '20:00'), created_at: ts(-6, '17:00') },
    { title: 'ロボット掃除機を買う', department_id: 'living', amount: 39800, requester_id: MISAKI, status: 'pending', note: 'リビングと寝室で使う', created_at: ts(-2, '21:15') },
  ]);

  // メール(家族メールに届いたもの)
  ins(out, 'mails', [
    { id: 1, message_id: 'demo-1@example.com', from_address: 'info@hoikuen.example.jp', from_name: 'ひまわり保育園', to_address: 'family@example.com', subject: '【入園説明会】12月の日程のご案内', body_text: '入園説明会を12月に開催します。参加をご希望の方はお申し込みください。', snippet: '入園説明会を12月に開催します。参加をご希望の方は…', department_id: 'learning', service: '保育園', needs_action: 1, due_hint: d(7), status: 'new', received_at: ts(-1, '10:12') },
    { id: 2, message_id: 'demo-2@example.com', from_address: 'no-reply@card.example.jp', from_name: 'さくらカード', to_address: 'family@example.com', subject: 'ご利用代金確定のお知らせ', body_text: '今月のご利用代金が確定しました。お支払い金額 86,420円', snippet: '今月のご利用代金が確定しました。お支払い金額 86,420円', department_id: 'finance', service: 'さくらカード', needs_action: 0, status: 'new', received_at: ts(-2, '08:01') },
    { id: 3, message_id: 'demo-3@example.com', from_address: 'school@daini-sho.example.jp', from_name: '第二小学校', to_address: 'family@example.com', subject: '学級だより 12月号', body_text: '12月の行事予定をお知らせします。個人面談の日程にご注意ください。', snippet: '12月の行事予定をお知らせします。個人面談の日程に…', department_id: 'learning', service: '小学校', needs_action: 1, due_hint: d(7), task_id: null, status: 'new', received_at: ts(-3, '16:40') },
    { id: 4, message_id: 'demo-4@example.com', from_address: 'info@denki.example.jp', from_name: 'あおぞら電力', to_address: 'family@example.com', subject: '電気ご使用量のお知らせ', body_text: '今月のご使用量 312kWh、請求予定額 9,870円', snippet: '今月のご使用量 312kWh、請求予定額 9,870円', department_id: 'finance', service: 'あおぞら電力', needs_action: 0, status: 'done', received_at: ts(-8, '09:00') },
    { id: 5, message_id: 'demo-5@example.com', from_address: 'booking@travel.example.jp', from_name: 'たびの窓口', to_address: 'family@example.com', subject: 'ご予約確認: 伊豆 海辺の宿 2泊', body_text: 'ご予約ありがとうございます。チェックイン 15:00〜', snippet: 'ご予約ありがとうございます。チェックイン 15:00〜', department_id: 'leisure', service: 'たびの窓口', needs_action: 0, status: 'archived', received_at: ts(-50, '13:20') },
  ]);
  ins(out, 'mails', [
    { id: 6, message_id: 'demo-6@example.com', from_address: 'info@suido.example.jp', from_name: 'みどり市 水道局', to_address: 'family@example.com', subject: '12月分 水道料金のお知らせ', body_text: '佐藤 健太 様\n\n12月分の水道料金は 4,320円 です。\nお支払い期限は ' + jpDate(d(22)) + ' です。\n\nみどり市 水道局', snippet: '12月分の水道料金は 4,320円 です。お支払い期限は…', department_id: 'finance', service: '水道局', needs_action: 1, due_hint: d(22), status: 'new', received_at: ts(0, '09:30') },
  ]);
  ins(out, 'feed_comments', [
    { item_type: 'mail_received', item_id: 6, member_id: KENTA, body: '今月は口座振替じゃなくて振込で払う。給料日のあとにする', created_at: ts(0, '12:05') },
    { item_type: 'mail_received', item_id: 6, member_id: KENTA, author: '家庭秘書', body: '承知しました。期限は **' + d(22).slice(5).replace('-', '/') + '** なので、その前の週にリマインドを入れておきましょうか?\n- 金額はメールのとおり 4,320円です', created_at: ts(0, '12:06') },
  ]);
  ins(out, 'mail_rules', [
    { match: 'hoikuen.example.jp', department_id: 'learning', service: '保育園' },
    { match: 'card.example.jp', department_id: 'finance', service: 'さくらカード' },
  ]);

  // 取引の内容(支払先)から分類を決めるルール。明細を取り込むと、これで分類が付く
  ins(out, 'fin_payee_rules', [
    ['みらい', 'in', '給与'], ['あさひ商事', 'in', '給与'],
    ['まるやすスーパー', 'any', '食費'], ['グリーンマート', 'any', '食費'], ['パン工房', 'any', '食費'],
    ['ドラッグストア', 'any', '日用品'], ['ホームセンター', 'any', '日用品'],
    ['ICカード', 'any', '交通'], ['あおぞら電力', 'any', '水道光熱'], ['まちのガス', 'any', '水道光熱'],
    ['つながるモバイル', 'any', '通信'], ['あんしん生命', 'any', '保険'], ['こども服', 'any', '子ども'],
  ].map(([pattern, direction, category]) => ({ pattern, direction, category, note: 'デモ', created_by: KENTA })));

  // 時刻を決めたリマインド(その時刻にベルと Web Push で知らせる)
  ins(out, 'reminders', [
    { member_id: KENTA, text: '自動車税の納付書を確認する', remind_at: `${d(2)}T20:00`, created_by: KENTA },
    { member_id: MISAKI, text: '陽菜の音読カードにサイン', remind_at: `${d(1)}T07:30`, created_by: MISAKI },
  ]);

  // 家計: 口座・残高・定期の収支・取引・計画
  ins(out, 'fin_accounts', [
    { id: 1, name: 'ひかり銀行 普通', type: 'bank', institution: 'ひかり銀行', owner_id: KENTA },
    { id: 2, name: 'さくらカード', type: 'card', institution: 'さくらカード', owner_id: KENTA, payment_day: 27 },
    { id: 3, name: 'あおば証券 NISA', type: 'securities', institution: 'あおば証券', owner_id: MISAKI },
    { id: 4, name: '財布', type: 'cash', owner_id: MISAKI },
  ]);
  const bal: Record<string, V>[] = [];
  for (let i = 5; i >= 0; i--) {
    const day = `${month(i)}-01`;
    bal.push({ account_id: 1, date: day, balance: 1_850_000 + (5 - i) * 62_000 + Math.round(r() * 30_000) });
    bal.push({ account_id: 3, date: day, balance: 2_400_000 + (5 - i) * 55_000 + Math.round(r() * 80_000) });
  }
  ins(out, 'fin_balances', bal);
  ins(out, 'fin_recurring', [
    { name: '給与(健太・みらい)', category: '給与', amount: 410_000, day: 25, account_id: 1, created_by: KENTA },
    { name: '給与(美咲)', category: '給与', amount: 120_000, day: 25, account_id: 1, created_by: KENTA },
    { name: '家賃', category: '住居', amount: -128_000, day: 27, account_id: 1, created_by: KENTA },
    { name: 'スマホ・ネット', category: '通信', amount: -9_800, day: 10, account_id: 2, created_by: KENTA },
    { name: '生命保険', category: '保険', amount: -15_200, day: 27, account_id: 1, created_by: KENTA },
    { name: 'ピアノ・スイミング', category: '教育・保育', amount: -16_500, day: 5, account_id: 1, created_by: MISAKI },
    { name: '動画配信', category: 'サブスク', amount: -1_490, day: 15, account_id: 2, created_by: KENTA },
    { name: '自動車税', category: '車', amount: -36_000, day: 31, cadence: 'yearly', month: 5, account_id: 1, created_by: KENTA },
  ]);
  const tx: Record<string, V>[] = [];
  const VAR: [string, string[], number, number, number][] = [
    // 分類, 支払先, 1か月の回数, 最小, 最大
    ['食費', ['まるやすスーパー', 'グリーンマート', 'パン工房こむぎ', 'ファミリーレストラン'], 12, 1_800, 9_500],
    ['日用品', ['ドラッグストアひまわり', 'ホームセンターもり'], 4, 900, 5_200],
    ['交通', ['ICカードチャージ', 'ガソリンスタンド'], 3, 2_000, 6_000],
    ['子ども', ['こども服のくまさん', '本屋さん'], 2, 1_200, 6_800],
    ['娯楽・旅行', ['映画館', '科学館'], 1, 1_500, 7_000],
    ['水道光熱', ['あおぞら電力', 'まちのガス'], 2, 4_500, 9_900],
    ['医療', ['さくらこどもクリニック', '薬局'], 1, 600, 3_000],
  ];
  const sinceFy = (Number(T.slice(5, 7)) - 4 + 12) % 12; // 年度(4月はじまり)の最初の月から
  for (let back = sinceFy; back >= 0; back--) {
    const ym = month(back);
    const last = back === 0 ? Number(T.slice(8, 10)) : 28;
    const day = (n: number) => `${ym}-${String(Math.min(n, last)).padStart(2, '0')}`;
    if (back > 0 || last >= 25) {
      tx.push({ date: day(25), amount: 410_000, category: '給与', payee: '株式会社みらい', account_id: 1 });
      tx.push({ date: day(25), amount: 120_000, category: '給与', payee: 'あさひ商事', account_id: 1 });
      tx.push({ date: day(25), amount: -80_000, category: '振替・貯蓄', payee: 'あおば証券 NISA', account_id: 1 });
    }
    if (back > 0 || last >= 27) { tx.push({ date: day(27), amount: -128_000, category: '住居', payee: '家賃', account_id: 1 }); tx.push({ date: day(27), amount: -15_200, category: '保険', payee: 'あんしん生命', account_id: 1 }); }
    if (back > 0 || last >= 10) tx.push({ date: day(10), amount: -9_800, category: '通信', payee: 'つながるモバイル', account_id: 2 });
    if (back > 0 || last >= 5) tx.push({ date: day(5), amount: -16_500, category: '教育・保育', payee: 'みどり音楽教室・市民プール', account_id: 1 });
    if (back > 0 || last >= 15) tx.push({ date: day(15), amount: -1_490, category: 'サブスク', payee: '動画配信', account_id: 2 });
    for (const [category, payees, times, min, max] of VAR) {
      const n = Math.max(1, Math.round(times * (last / 28)));
      for (let k = 0; k < n; k++) {
        const amt = Math.round((min + r() * (max - min)) / 10) * 10;
        tx.push({ date: day(1 + Math.floor(r() * last)), amount: -amt, category, payee: payees[Math.floor(r() * payees.length)], account_id: category === '食費' && r() < 0.3 ? 4 : 2 });
      }
    }
  }
  tx.push({ date: d(-1), amount: -3_280, category: '食費', payee: 'まるやすスーパー', account_id: 2, status: 'unconfirmed', memo: 'カードの明細から(確認待ち)' });
  ins(out, 'fin_transactions', tx.map((t) => ({ status: 'confirmed', source: 'manual', created_by: KENTA, ...t })));
  const plans: Record<string, V>[] = [];
  for (let m = 0; m < 12; m++) {
    const x = new Date(Date.UTC(fyYear, 3 + m, 1)).toISOString().slice(0, 7);
    plans.push({ month: x, metric: 'income', amount: 530_000 }, { month: x, metric: 'disposable', amount: 418_000 }, { month: x, metric: 'cost', amount: 330_000 }, { month: x, metric: 'savings', amount: 88_000 });
  }
  ins(out, 'fin_plans', plans);

  // 子どもの貯金
  ins(out, 'kid_pots', [
    { id: 1, member_id: HINA, name: '陽菜の口座', type: 'bank', institution: 'ひかり銀行', goal_amount: 1_000_000, goal_label: '中学入学', goal_date: yearsAgo(-4), monthly_plan: 5_000, created_by: KENTA },
    { id: 2, member_id: MINATO, name: '湊の学資保険', type: 'insurance', institution: 'あんしん生命', goal_amount: 2_000_000, goal_label: '大学入学', goal_date: yearsAgo(-18), monthly_plan: 10_000, created_by: KENTA },
    { id: 3, member_id: HINA, name: '陽菜のおこづかい', type: 'cash', monthly_plan: 500, created_by: MISAKI },
  ]);
  const ks: Record<string, V>[] = [];
  for (let i = 8; i >= 1; i--) {
    ks.push({ pot_id: 1, date: `${month(i)}-25`, amount: 5_000, kind: 'parent' });
    ks.push({ pot_id: 2, date: `${month(i)}-27`, amount: 10_000, kind: 'parent' });
    ks.push({ pot_id: 3, date: `${month(i)}-01`, amount: 500, kind: 'allowance' });
  }
  ks.push({ pot_id: 1, date: `${T.slice(0, 4)}-01-03`, amount: 30_000, kind: 'otoshidama', from_who: '静岡のおじいちゃん・おばあちゃん' });
  ks.push({ pot_id: 2, date: minatoBirth, amount: 50_000, kind: 'gift', from_who: '出産祝い' });
  ks.push({ pot_id: 3, date: d(-9), amount: -800, kind: 'withdrawal', memo: 'シール帳' });
  ins(out, 'kid_savings', ks.map((k) => ({ created_by: KENTA, ...k })));

  // 学び: 習い事
  ins(out, 'lessons', [
    { member_id: HINA, name: 'ピアノ', provider: 'みどり音楽教室', weekday: 3, start_time: '16:30', end_time: '17:15', fee_monthly: 8_500, started_on: yearsAgo(2), contact: '090-0000-0000', created_by: MISAKI },
    { member_id: HINA, name: 'スイミング', provider: '市民プール スイミングスクール', weekday: 6, start_time: '10:00', end_time: '11:00', fee_monthly: 8_000, started_on: yearsAgo(1), notes: '今は12級(背泳ぎ)', created_by: MISAKI },
    { member_id: KENTA, name: '英会話(オンライン)', provider: 'ことばラボ', weekday: 2, start_time: '21:30', end_time: '22:00', fee_monthly: 6_000, status: 'paused', created_by: KENTA },
  ]);

  // 健康: 通院・成長・予防接種
  ins(out, 'medical_visits', [
    { member_id: MINATO, visited_on: d(-18), facility: 'さくらこどもクリニック', reason: '発熱(38.6℃)', diagnosis: '突発性発疹', treatment: '解熱剤', cost: 0, created_by: MISAKI },
    { member_id: HINA, visited_on: d(-30), facility: 'さくら歯科', reason: '歯科検診', diagnosis: '虫歯なし', next_visit: d(150), cost: 0, created_by: MISAKI },
    { member_id: KENTA, visited_on: d(-10), facility: '駅前クリニック', reason: '健康診断', diagnosis: '異常なし(LDL やや高め)', cost: 0, created_by: KENTA },
  ]);
  const growth: Record<string, V>[] = [];
  const mh = [[0, 49.5, 3.1, 33.5], [1, 54.0, 4.3, 36.8], [3, 61.2, 6.4, 40.1], [6, 67.0, 7.8, 43.2], [9, 71.1, 8.8, 45.0]];
  for (const [m, h, w, hc] of mh) {
    const x = new Date(`${minatoBirth}T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() + m);
    growth.push({ member_id: MINATO, measured_on: x.toISOString().slice(0, 10), height_cm: h, weight_kg: w, head_cm: hc, created_by: MISAKI });
  }
  growth.push({ member_id: HINA, measured_on: d(-60), height_cm: 124.8, weight_kg: 23.6, notes: '学校の身体測定', created_by: MISAKI });
  ins(out, 'growth_records', growth);
  const shot = (code: string, name: string, m: number) => { const x = new Date(`${minatoBirth}T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() + m); x.setUTCDate(x.getUTCDate() + 3); return { member_id: MINATO, code, name, done_on: x.toISOString().slice(0, 10), facility: 'さくらこどもクリニック', created_by: MISAKI }; };
  ins(out, 'immunizations', [
    shot('checkup-1m', '1か月健診', 1), shot('hepb-1', 'B型肝炎 1回目', 2), shot('rota-1', 'ロタウイルス 1回目', 2), shot('pcv-1', '小児用肺炎球菌 1回目', 2), shot('dtpipvhib-1', '5種混合 1回目', 2),
    shot('hepb-2', 'B型肝炎 2回目', 3), shot('rota-2', 'ロタウイルス 2回目', 3), shot('pcv-2', '小児用肺炎球菌 2回目', 3), shot('dtpipvhib-2', '5種混合 2回目', 3), shot('checkup-3m', '3〜4か月健診', 3),
    shot('pcv-3', '小児用肺炎球菌 3回目', 4), shot('dtpipvhib-3', '5種混合 3回目', 4), shot('bcg', 'BCG', 5), shot('checkup-6m', '6〜7か月健診', 6), shot('hepb-3', 'B型肝炎 3回目', 7),
  ]);

  // 育児記録(湊の直近8日)
  const logs: Record<string, V>[] = [];
  const hm = (h: number, m: number) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  for (let n = -7; n <= 0; n++) {
    const day = (h: number, m: number) => at(n, hm(h, m));
    const jitter = () => Math.floor(r() * 20);
    const rows: Record<string, V>[] = [
      { kind: 'wake', at: day(6, jitter()) },
      { kind: 'formula', at: day(6, 30 + jitter()), amount_ml: 180 + Math.round(r() * 3) * 10 },
      { kind: 'pee', at: day(7, jitter()) },
      { kind: 'solids', at: day(8, 30 + jitter()), text: ['おかゆ・にんじん', 'おかゆ・かぼちゃ', 'パンがゆ・りんご', 'うどん・ほうれん草'][Math.floor(r() * 4)] },
      { kind: 'sleep', at: day(9, 30 + jitter()) },
      { kind: 'wake', at: day(10, 40 + jitter()) },
      { kind: 'formula', at: day(11, jitter()), amount_ml: 160 + Math.round(r() * 4) * 10 },
      { kind: 'poop', at: day(11, 30 + jitter()) },
      { kind: 'solids', at: day(12, 30 + jitter()), text: ['しらすがゆ', 'とうふ・だいこん', 'さつまいも'][Math.floor(r() * 3)] },
      { kind: 'sleep', at: day(13, 30 + jitter()) },
      { kind: 'wake', at: day(15, jitter()) },
      { kind: 'formula', at: day(15, 30 + jitter()), amount_ml: 180 },
      { kind: 'walk', at: day(16, jitter()), note: '近所の公園' },
      { kind: 'solids', at: day(18, jitter()), text: '軟飯・鶏ささみ・ブロッコリー' },
      { kind: 'bath', at: day(19, jitter()) },
      { kind: 'formula', at: day(19, 40 + jitter()), amount_ml: 200 },
      { kind: 'sleep', at: day(20, 10 + jitter()) },
    ];
    for (const x of rows) if (n < 0 || String(x.at).slice(11) <= '20:30') logs.push({ member_id: MINATO, created_by: (r() < 0.6 ? MISAKI : KENTA), ...x });
  }
  logs.push({ member_id: MINATO, kind: 'milestone', at: at(-9, '17:20'), text: 'つかまり立ちから手を離して3秒立てた', created_by: MISAKI });
  logs.push({ member_id: MINATO, kind: 'milestone', at: at(-25, '10:05'), text: '「まんま」と言った', created_by: KENTA });
  logs.push({ member_id: MINATO, kind: 'temp', at: at(-18, '07:30'), value: 38.6, created_by: MISAKI });
  ins(out, 'baby_logs', logs);
  ins(out, 'baby_foods', [
    ['おかゆ', -150], ['にんじん', -140], ['かぼちゃ', -135], ['さつまいも', -128], ['りんご', -120], ['しらす', -100], ['とうふ', -95], ['卵黄', -70, 'caution', '少し口のまわりが赤くなった'], ['鶏ささみ', -50], ['うどん', -40], ['ブロッコリー', -30], ['パン', -20],
  ].map(([food, n, reaction, note]) => ({ member_id: MINATO, food: food as string, first_on: d(n as number), reaction: (reaction as string) ?? 'ok', note: note as string | undefined })));

  // つきあい: 名簿・贈り物
  ins(out, 'contacts', [
    { id: 1, name: '佐藤 正男', kana: 'さとう まさお', relation: '健太の父', side: 'husband', household: '静岡の実家', birthday: '1958-02-14', address: '静岡県○○市', created_by: KENTA },
    { id: 2, name: '佐藤 和子', kana: 'さとう かずこ', relation: '健太の母', side: 'husband', household: '静岡の実家', birthday: `1960-${d(9).slice(5)}`, created_by: KENTA },
    { id: 3, name: '高橋 誠', kana: 'たかはし まこと', relation: '美咲の父', side: 'wife', household: '横浜の実家', birthday: '1959-09-20', created_by: MISAKI },
    { id: 4, name: '高橋 恵子', kana: 'たかはし けいこ', relation: '美咲の母', side: 'wife', household: '横浜の実家', birthday: '1962-05-08', created_by: MISAKI },
    { id: 5, name: '田中 さくら', relation: '陽菜の友だちのママ', side: 'friend', notes: '同じマンションの3階', created_by: MISAKI },
    { id: 6, name: '鈴木 大輔', relation: '健太の大学の友人', side: 'friend', notes: '春に第一子が誕生', created_by: KENTA },
  ]);
  ins(out, 'gifts', [
    { direction: 'received', contact_id: 3, occasion: '湊の初節句', item: '五月人形', amount: 50_000, gift_on: d(-200), return_status: 'done', return_item: 'カタログギフト', return_on: d(-185), created_by: MISAKI },
    { direction: 'received', contact_id: 6, occasion: '湊の出産祝い', item: 'ベビー服セット', amount: 10_000, gift_on: d(-290), return_status: 'done', return_item: 'お菓子の詰め合わせ', return_on: d(-280), created_by: KENTA },
    { direction: 'given', contact_id: 6, occasion: '出産祝い', item: 'スタイとおもちゃ', amount: 8_000, gift_on: d(-150), created_by: KENTA },
    { direction: 'received', contact_id: 5, occasion: 'おすそ分け', item: '手作りのりんごジャム', gift_on: d(-5), return_status: 'pending', return_due: d(10), created_by: MISAKI },
  ]);

  // 暮らし: 住まい・家のもの・献立
  ins(out, 'residences', [{ label: '自宅', postal_code: '000-0000', address: '東京都○○区△△ 1-2-3', building: 'サンプルマンション 502', moved_in_on: yearsAgo(4), manager: 'まちの不動産', manager_contact: '03-0000-0000', updated_by: KENTA }]);
  ins(out, 'home_items', [
    { kind: 'stock', name: 'おむつ(Mサイズ)', place: '寝室のクローゼット', note: '残り1パック', created_by: MISAKI },
    { kind: 'stock', name: '非常食・水', place: '玄関の収納', due_on: d(45), note: '賞味期限が近い', created_by: KENTA },
    { kind: 'maintenance', name: 'エアコンのフィルター掃除', place: 'リビング', cycle_months: 3, last_done_on: d(-80), due_on: d(10), created_by: KENTA },
    { kind: 'maintenance', name: '火災報知器の電池', place: '各部屋', cycle_months: 12, last_done_on: d(-300), due_on: d(65), created_by: KENTA },
    { kind: 'warranty', name: '洗濯乾燥機', place: '洗面所', due_on: d(200), note: '5年保証', created_by: KENTA },
    { kind: 'contract', name: 'インターネット回線', due_on: d(120), note: '2年契約の更新月', created_by: KENTA },
  ]);
  const dinners = ['ハンバーグとポテトサラダ', '鮭の塩焼きと豚汁', 'カレーライス', '鶏の照り焼き', '肉じゃが', 'お好み焼き', '手巻き寿司'];
  ins(out, 'meals', dinners.map((menu, i) => ({ date: d(i - 2), slot: 'dinner', menu, updated_by: MISAKI })));
  ins(out, 'shopping_items', [
    { name: '牛乳', status: 'open', created_by: MISAKI }, { name: 'たまご', status: 'open', created_by: KENTA },
    { name: '歯ブラシ', store: 'ドラッグストア', status: 'bought', bought_at: ts(-2, '18:00'), bought_by: KENTA, created_by: MISAKI },
  ]);

  // 余暇: アルバム・写真・旅行
  ins(out, 'albums', [
    { id: 1, title: '中央公園でピクニック', description: 'どんぐりをたくさん拾った', event_date: d(-12), created_by: MISAKI, created_at: ts(-12, '20:00'), updated_at: ts(-12, '20:00') },
    { id: 2, title: '伊豆旅行', description: '家族4人ではじめての旅行', event_date: d(-40), created_by: KENTA, created_at: ts(-38, '21:00'), updated_at: ts(-38, '21:00') },
    { id: 3, title: '湊の成長', event_date: d(-75), created_by: MISAKI, created_at: ts(-75, '19:00'), updated_at: ts(-75, '19:00') },
    { id: 4, title: '去年のはじめての雪', event_date: lastYearDay(T), created_by: MISAKI, created_at: ts(-365, '20:00'), updated_at: ts(-365, '20:00') },
  ]);
  ins(out, 'photos', photos.map((p) => ({
    id: p.id, album_id: p.album_id, r2_key: p.key, thumb_key: p.key, kind: 'image', content_type: 'image/png', size: p.size, width: PHOTO_W, height: PHOTO_H,
    file_name: `demo-${p.id}.png`, caption: p.caption, taken_at: p.taken_at, status: 'ready', uploaded_by: p.by, created_at: ts(p.album_id === 4 ? -365 : -12 - (p.album_id - 1) * 30, '20:00'),
  })));
  ins(out, 'photo_likes', [
    { photo_id: 1, member_id: KENTA, created_at: ts(-11, '07:30') }, { photo_id: 1, member_id: HINA, created_at: ts(-11, '18:00') },
    { photo_id: 5, member_id: MISAKI, created_at: ts(-37, '08:00') }, { photo_id: 13, member_id: KENTA, created_at: ts(-364, '08:00') }, { photo_id: 8, member_id: MISAKI, created_at: ts(-37, '08:01') },
  ]);
  ins(out, 'photo_comments', [
    { photo_id: 1, member_id: HINA, body: 'いちばん大きいどんぐり!', created_at: ts(-11, '18:02') },
    { photo_id: 8, member_id: KENTA, body: 'また行きたいね', created_at: ts(-37, '21:00') },
  ]);
  ins(out, 'baby_diary', [
    { member_id: MINATO, day: d(-9), body: 'はじめて手を離して立った!みんなで拍手。', photo_id: 9, updated_by: MISAKI, updated_at: ts(-9, '21:00') },
    { member_id: MINATO, day: d(-1), body: 'お姉ちゃんの絵本を一緒にめくっていた。', updated_by: KENTA, updated_at: ts(-1, '21:30') },
  ]);
  ins(out, 'trips', [
    { title: '伊豆 海辺の宿', destination: '静岡県 伊豆', start_on: d(-41), end_on: d(-39), status: 'done', budget: 120_000, cost: 108_400, members: '家族4人', album_id: 2, created_by: KENTA },
    { title: '冬のスキー旅行', destination: '長野県', start_on: d(60), end_on: d(62), status: 'planned', budget: 150_000, members: '家族4人', notes: '湊はキッズルームのある宿で', created_by: KENTA },
    { title: '沖縄', destination: '沖縄県', status: 'idea', notes: 'ゴールデンウィークの候補', created_by: HINA },
  ]);

  // 家族の LINE グループの会話(家族OSに残したもの)。写真はアルバムに入れた写真と同じものを指す
  const L = (n: number, hm: string) => `${d(n)}T${hm}:00`;
  const lineRows: Record<string, V>[] = [
    { member_id: MISAKI, type: 'text', text: '週末、雨みたいだね。陽菜とどこ行こう', sent_at: L(-1, '19:02') },
    { member_id: KENTA, type: 'text', text: '科学館のプラネタリウムは?湊もお昼寝できそう', sent_at: L(-1, '19:05') },
    { member_id: MISAKI, type: 'sticker', text: 'OK', meta: '{"keywords":["OK"]}', sent_at: L(-1, '19:06') },
    { sender_name: 'おばあちゃん', type: 'text', text: 'お歳暮、今年も同じみかんでいいかしら', sent_at: L(-1, '20:30') },
    { member_id: MISAKI, type: 'image', file_name: 'line-1.png', content_type: 'image/png', size: 2000, r2_key: 'albums/1/1/original.png', media_status: 'ready', photo_id: 1, sent_at: L(0, '07:40') },
    { member_id: MISAKI, type: 'text', text: 'どんぐりの写真、アルバムに入れといた', sent_at: L(0, '07:41') },
    { member_id: MISAKI, type: 'text', text: '陽菜の部屋に置く絵本棚、どれがいい?', sent_at: L(0, '12:30') },
    { member_id: KENTA, type: 'text', text: '低いほうがいいかな。陽菜が自分で出し入れできるし', quoted: 7, sent_at: L(0, '12:42') },
    { member_id: KENTA, type: 'text', text: '帰りに牛乳と食パン買っていくね', sent_at: L(0, '17:50') },
  ];
  ins(out, 'line_messages', lineRows.map(({ quoted, ...m }, i) => ({
    id: i + 1, line_message_id: `demo-line-${i + 1}`, chat_id: 'Cdemo', ...(quoted ? { quoted_id: `demo-line-${quoted}` } : {}), ...m,
  })));

  // 改善リクエスト
  ins(out, 'feature_requests', [
    { title: '買い物リストをお店ごとに分けたい', detail: 'スーパーとドラッグストアで分かれていると便利', area: '暮らし', status: 'accepted', response: '次の更新で対応します', requested_by: MISAKI, via: 'web' },
    { title: 'ピアノの練習時間を記録したい', area: '学び', status: 'new', requested_by: HINA, via: 'line' },
  ]);

  out.push(...LATER.splice(0));
  return out;
}
