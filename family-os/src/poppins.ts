import { parseMemory } from './nursery-import';
import { runRoutineNow } from './routine-runs';
import type { Env, Member } from './types';
import { notifySafe } from './notify';
import { seal, unseal, boxReady, type Sealed } from './secret-box';
import { sqlNow } from './time';

// 保育園(ポピンズ)の「ポピンズメモリー」を読みに行く。
//   1. 「ポピンズメモリーが送信されました」のメールが届いたら、読みに行く日誌として nursery_memories に入れる(queuePoppins)
//   2. 家族OSがマイページにログインして、メールにあったページを読み、R2 にしまう(processPoppins。届いたときと10分ごと)
//   3. (次の段階)しまったページから、育児記録と育児日記に入れる
//   4. 頼まれたら、家庭の欄を書いて一時保存する(tempSaveHome。道具は src/nursery-diary.ts)。送信は親が保育園のアプリで押す
// ログインの ID とパスワードは、親が画面(メール › ポピンズ)で入れる。パスワードは暗号にして settings にしまう(src/secret-box.ts)。
// ログインできなかったときは、パスワードが変わったかもしれないので、入れ直すまで二度と試さない(アカウントがロックされないように)。

const HOST = 'https://ps.poppins.co.jp';
// テストのときだけ、似せた画面に向ける(POPPINS_BASE。通常は未設定)
const base = (env: Env) => env.POPPINS_BASE || HOST;
const FROM = 'nursery@poppins.co.jp';
const LABEL = 'poppins';
const UA = 'Mozilla/5.0 (compatible; family-os)';
const MAX_TRIES = 5;

type Setting = {
  user_id: string; pw: Sealed; updated_at: string; updated_by: number;
  last_ok_at?: string | null; login_error?: string | null; login_error_at?: string | null;
};

class LoginError extends Error {}

async function getSetting(env: Env): Promise<Setting | null> {
  const v = (await env.DB.prepare(`SELECT value FROM settings WHERE key = 'poppins'`).first<{ value: string }>())?.value;
  return v ? (JSON.parse(v) as Setting) : null;
}
async function putSetting(env: Env, s: Setting | null) {
  if (!s) { await env.DB.prepare(`DELETE FROM settings WHERE key = 'poppins'`).run(); return; }
  await env.DB.prepare(`INSERT INTO settings (key, value) VALUES ('poppins', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(JSON.stringify(s)).run();
}

// ───────── 1. メールから ─────────
export async function queuePoppins(env: Env, m: { mailId: number; from: string; auth: string; subject: string; text: string; sentAt: string | null }): Promise<void> {
  if (m.from !== FROM || m.auth === 'fail' || !m.subject.includes('ポピンズメモリー')) return;
  const url = m.text.match(/https:\/\/ps\.poppins\.co\.jp\/[^\s"'<>]+/)?.[0];
  if (!url) return;
  // 「〇〇 様の12月1日のポピンズメモリー」から、だれの何日のものか
  const hit = m.text.replace(/\s+/g, ' ').match(/より ?(.+?) ?様の(\d{1,2})月(\d{1,2})日のポピンズメモリー/);
  let day: string | null = null, memberId: number | null = null;
  if (hit) {
    const base = new Date(new Date(m.sentAt ?? Date.now()).getTime() + 9 * 3600e3);
    const mo = Number(hit[2]), d = Number(hit[3]);
    const y = mo > base.getUTCMonth() + 2 ? base.getUTCFullYear() - 1 : base.getUTCFullYear();   // 1月に届いた12月の日誌は前の年
    day = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const kids = (await env.DB.prepare(`SELECT id, name FROM members WHERE role = 'child' AND status = 'active'`).all<{ id: number; name: string }>()).results;
    const name = hit[1].replace(/\s/g, '');
    memberId = kids.find((k) => name.includes(k.name.replace(/\s/g, '')))?.id ?? (kids.length === 1 ? kids[0].id : null);
  }
  await env.DB.prepare(`INSERT OR IGNORE INTO nursery_memories (mail_id, member_id, day, url) VALUES (?, ?, ?, ?)`).bind(m.mailId, memberId, day, url).run();
}

// ───────── 2. ログインして読む ─────────
type Jar = Map<string, string>;
async function go(jar: Jar, url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('user-agent', UA);
  if (jar.size) headers.set('cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
  const res = await fetch(url, { ...init, headers, redirect: 'manual', signal: AbortSignal.timeout(15000) });
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';');
    const i = pair.indexOf('=');
    if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
  }
  return res;
}
// リダイレクトをたどる(ポピンズの外へは行かない)
async function follow(host: string, jar: Jar, url: string, init?: RequestInit): Promise<{ html: string; url: string; status: number }> {
  let res = await go(jar, url, init);
  for (let i = 0; i < 6 && res.status >= 300 && res.status < 400; i++) {
    const next = new URL(res.headers.get('location') ?? '/', url);
    if (next.origin !== host) throw new Error(`ポピンズの外へ移ろうとしました(${next.origin})`);
    url = next.href;
    res = await go(jar, url);
  }
  return { html: await res.text(), url, status: res.status };
}
const isLoginPage = (html: string) => html.includes('id="login-form"');

async function login(host: string, userId: string, password: string): Promise<Jar> {
  const jar: Jar = new Map();
  const page = await follow(host, jar, `${host}/nursery/login/index`);
  const form = page.html.match(/<form[^>]*id="login-form"[^>]*>/)?.[0];
  const action = form?.match(/action="([^"]+)"/)?.[1]?.replace(/&amp;/g, '&');
  if (!action) throw new Error('ログインの画面の形が変わったようです');
  const body = new URLSearchParams({ userId, password, redirect: '/nursery/mypage' });
  const after = await follow(host, jar, new URL(action, host).href, { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  if (after.status >= 500) throw new Error(`ポピンズの画面がエラーを返しました(${after.status})`);
  if (isLoginPage(after.html)) throw new LoginError('ID かパスワードが違うようです');
  return jar;
}

// メモリーの画面で、日付を変えて「表示」を押すのと同じことをする。
// 画面の「表示」「前登園日」は、フォーム(submit-form)を今の値のまま、日付だけ変えて updateFlag=0・tempSaveFlag=0 で送る(保存も送信もしない)。
// 家庭の欄の書きかけもそのまま送り返すので、消えたり変わったりしない
const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]?.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'");
const unesc = (t: string) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const shownDay = (html: string) => attr(html.match(/<input[^>]*id="hiddenDate"[^>]*>/)?.[0] ?? '', 'value');
// skipDisabled: 画面と同じに、使えない(disabled)欄は送らない(家庭の欄を保存するとき。「ナーサリーより」の欄は送らない)
export function formFields(form: string, o: { skipDisabled?: boolean } = {}): URLSearchParams {
  const out = new URLSearchParams();
  const off = (attrs: string) => !!o.skipDisabled && /\sdisabled\b/.test(attrs);
  for (const m of form.matchAll(/<input\b[^>]*>/g)) {
    const tag = m[0], name = attr(tag, 'name'), type = (attr(tag, 'type') ?? 'text').toLowerCase();
    if (!name || off(tag) || ['button', 'submit', 'reset', 'file', 'image'].includes(type)) continue;
    if ((type === 'radio' || type === 'checkbox') && !/\schecked\b/.test(tag)) continue;
    out.append(name, attr(tag, 'value') ?? (type === 'checkbox' || type === 'radio' ? 'on' : ''));
  }
  for (const m of form.matchAll(/<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/g)) {
    const name = attr(m[1], 'name');
    if (name && !off(m[1])) out.append(name, unesc(m[2]).replace(/^\r?\n/, ''));
  }
  for (const m of form.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/g)) {
    const name = attr(m[1], 'name');
    if (!name || off(m[1])) continue;
    const opts = [...m[2].matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/g)];
    const sel = opts.find((o) => /\sselected\b/.test(o[1])) ?? opts[0];
    if (sel) out.append(name, attr(sel[1], 'value') ?? unesc(sel[2]).trim());
  }
  // 記入者は、画面を開いたときに JS が「cleatorNmHidden」(前回の記入者)を入れる。それに合わせる。
  // 時刻の選択肢の「<名前>Hidden」は前回の値の控えで、選択肢が空のまま触ったときだけ JS が入れる。今の値は選択肢の selected の方なので、ここでは使わない
  const selects = new Set([...form.matchAll(/<select\b([^>]*)>/g)].map((m) => attr(m[1], 'name')));
  for (const name of new Set(out.keys())) {
    const h = out.get(`${name}Hidden`);
    if (h && !selects.has(name) && out.getAll(name).length === 1) out.set(name, h);
  }
  return out;
}
async function openDay(host: string, jar: Jar, page: { html: string; url: string }, day: string): Promise<{ html: string; url: string }> {
  if (shownDay(page.html) === day) return page;
  const form = page.html.match(/<form\b[^>]*id="submit-form"[^>]*>[\s\S]*?<\/form>/)?.[0];
  const action = form && attr(form.match(/<form\b[^>]*>/)![0], 'action');
  if (!form || !action) throw new Error('メモリーの画面の形が変わったようです(日付を変えられません)');
  const body = formFields(form);
  body.set('date', day); body.set('updateFlag', '0'); body.set('tempSaveFlag', '0');
  const res = await follow(host, jar, new URL(action, page.url).href, { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  if (isLoginPage(res.html)) throw new Error('読む途中でログインが切れました');
  if (shownDay(res.html) !== day) throw new Error(`${day} のメモリーを開けませんでした`);
  return res;
}

// まだ読んでいない日誌を読む。ログインは1回だけ
export async function processPoppins(env: Env, loggedIn?: Jar): Promise<{ saved: number; skipped?: string }> {
  const rows = (await env.DB.prepare(`SELECT * FROM nursery_memories WHERE status = 'pending' ORDER BY id LIMIT 5`).all<{ id: number; url: string; tries: number; day: string | null }>()).results;
  if (!rows.length) return { saved: 0 };
  const s = await getSetting(env);
  if (!s || !boxReady(env)) {
    await notifyParents(env, { title: 'ポピンズのメモリーが届きました', body: '家族OSで読み取るには、メールの画面の「ポピンズ」で ID とパスワードを入れてください', key: 'nursery_setup' });
    return { saved: 0, skipped: 'no_credentials' };
  }
  if (s.login_error) return { saved: 0, skipped: 'login_error' };   // 入れ直すまで試さない
  const host = base(env);
  let jar: Jar;
  try {
    jar = loggedIn ?? await login(host, s.user_id, await unseal(env, LABEL, s.pw));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (e instanceof LoginError) {
      await putSetting(env, { ...s, login_error: msg, login_error_at: new Date().toISOString() });
      await notifyParents(env, { title: 'ポピンズにログインできませんでした', body: 'パスワードを変えたときは、メールの画面の「ポピンズ」で入れ直してください。入れ直すと、届いていたメモリーを読み直します', key: `nursery_login:${s.updated_at}` });
    } else {
      for (const r of rows) await bump(env, r, msg);
    }
    return { saved: 0, skipped: msg };
  }
  if (s.last_ok_at?.slice(0, 10) !== new Date().toISOString().slice(0, 10)) await putSetting(env, { ...s, last_ok_at: new Date().toISOString() });
  let saved = 0;
  for (const r of rows) {
    try {
      const page = await follow(host, jar, r.url.replace(HOST, host));
      if (!page.url.startsWith(host)) throw new Error('ポピンズの外のページです');
      if (isLoginPage(page.html)) throw new Error('読む途中でログインが切れました');
      // メールの URL は、その日ではなく今日のメモリーを開く。その日のものは、画面の「表示」と同じに日付を変えて開き直す
      const memo = r.day ? await openDay(host, jar, page, r.day) : page;
      const prefix = `nursery/poppins/${r.id}/`;
      await env.PHOTOS.put(`${prefix}index.html`, memo.html, { httpMetadata: { contentType: 'text/html; charset=utf-8' }, customMetadata: { url: memo.url, day: r.day ?? '' } });
      await env.DB.prepare(`UPDATE nursery_memories SET status = 'saved', raw_key = ?, error = NULL, tries = tries + 1, fetched_at = ${sqlNow()} WHERE id = ?`).bind(prefix, r.id).run();
      saved++;
      await queueImport(env, r, memo.html).catch((e) => console.error('nursery parse', e));
    } catch (e) {
      await bump(env, r, e instanceof Error ? e.message : String(e));
    }
  }
  return { saved };
}

// 読んだページの「ナーサリーより」を読み取ってしまい、育児記録に入れるルーティン(手順に get_nursery_memories があるもの)を今すぐ回す。
// 入れ方はルーティンの手順に書く(家族が画面で直せるように)。src/nursery-import.ts
async function queueImport(env: Env, r: { id: number; day: string | null }, html: string) {
  const m = r.day ? parseMemory(html, r.day) : null;
  if (!m) return;   // 園の欄がまだ空・日付が分からない(ページはしまってある)
  await env.DB.prepare(`UPDATE nursery_memories SET data = ? WHERE id = ?`).bind(JSON.stringify(m), r.id).run();
  const ids = (await env.DB.prepare(`SELECT id FROM routines WHERE enabled = 1 AND instructions LIKE '%get_nursery_memories%'`).all<{ id: number }>()).results;
  for (const x of ids) await runRoutineNow(env, x.id);
}

async function bump(env: Env, r: { id: number; tries: number }, error: string) {
  const failed = r.tries + 1 >= MAX_TRIES;
  await env.DB.prepare(`UPDATE nursery_memories SET tries = tries + 1, error = ?, status = ? WHERE id = ?`).bind(error.slice(0, 300), failed ? 'failed' : 'pending', r.id).run();
}

async function notifyParents(env: Env, n: { title: string; body: string; key: string }) {
  const parents = (await env.DB.prepare(`SELECT id FROM members WHERE role = 'parent' AND status = 'active'`).all<{ id: number }>()).results;
  await notifySafe(env, parents.map((p) => p.id), { kind: 'nursery', title: n.title, body: n.body, url: '#/mail/poppins', key: n.key });
}

// ───────── 3. 家庭の欄を書く(Grok などが MCP の道具から。src/nursery-diary.ts) ─────────
// メモリーの画面で、家庭の欄を書いて「一時保存」を押すのと同じことをする。「送信」は押さない(親が保育園のアプリで見てから送る)。
// 画面の「一時保存」は、フォームを今の値のまま updateFlag=0・tempSaveFlag=1 で送る(「送信」は updateFlag=1・tempSaveFlag=0)。
export class NurseryError extends Error {}

async function loginNow(env: Env): Promise<{ host: string; jar: Jar }> {
  const s = await getSetting(env);
  if (!s || !boxReady(env)) throw new NurseryError('保育園のアプリの ID とパスワードがまだ入っていません。家族OSのメール › ポピンズで入れてください');
  if (s.login_error) throw new NurseryError('前にログインできなかったので止めています。家族OSのメール › ポピンズでパスワードを入れ直してください');
  const host = base(env);
  try {
    return { host, jar: await login(host, s.user_id, await unseal(env, LABEL, s.pw)) };
  } catch (e) {
    if (!(e instanceof LoginError)) throw e;
    await putSetting(env, { ...s, login_error: e.message, login_error_at: new Date().toISOString() });
    await notifyParents(env, { title: 'ポピンズにログインできませんでした', body: 'パスワードを変えたときは、メールの画面の「ポピンズ」で入れ直してください', key: `nursery_login:${s.updated_at}` });
    throw new NurseryError(`保育園のアプリにログインできませんでした(${e.message})`);
  }
}

const memoryForm = (html: string) => html.match(/<form\b[^>]*id="submit-form"[^>]*>[\s\S]*?<\/form>/)?.[0] ?? null;
// 家庭の欄を書けるか(保育園が書き終えた日・過ぎた日などは、画面でも書けない)
const canEdit = (html: string) => attr(html.match(/<input[^>]*id="isEditEnabled"[^>]*>/)?.[0] ?? '', 'value') === 'true';
// 画面は err-message の欄に入れた文を、開いたときに知らせとして出す。保存できなかった理由のほか、「一時保存しました」のような済んだ知らせもここに入る
const DONE_MSG = /(保存|送信|登録|更新)(しました|されました|が完了)/;
const pageErrors = (html: string) => [...html.matchAll(/<input\b[^>]*class="[^"]*\berr-message\b[^"]*"[^>]*>/g)]
  .map((m) => (attr(m[0], 'value') ?? '').trim()).filter((s) => s && !DONE_MSG.test(s));

// その日のメモリーを開く(読むだけ。保存も送信もしない)。返すのはフォーム(submit-form)と、家庭の欄を書けるか
export async function openMemory(env: Env, day: string): Promise<{ form: string; editable: boolean }> {
  const { host, jar } = await loginNow(env);
  return openIn(host, jar, day).then(({ page, form }) => ({ form, editable: canEdit(page.html) }));
}
async function openIn(host: string, jar: Jar, day: string) {
  const top = await follow(host, jar, `${host}/nursery/mypage/poppinsMemory`);
  if (!top.url.startsWith(host) || isLoginPage(top.html)) throw new NurseryError('メモリーの画面を開けませんでした');
  const page = await openDay(host, jar, top, day).catch((e) => { throw new NurseryError(`${day} のメモリーを開けませんでした(登園日でないかもしれません): ${e instanceof Error ? e.message : e}`); });
  const form = memoryForm(page.html);
  if (!form) throw new NurseryError('メモリーの画面の形が変わったようです');
  return { page, form };
}

// その日の家庭の欄を書いて一時保存する。fill は、今の値(画面と同じに送る値)を受け取って書き換える。返すのは保存したあとのフォーム
export async function tempSaveHome(env: Env, day: string, fill: (body: URLSearchParams, form: string) => void): Promise<string> {
  const { host, jar } = await loginNow(env);
  const { page, form } = await openIn(host, jar, day);
  if (!canEdit(page.html)) throw new NurseryError(`${day} の家庭の欄は、いまは書けません(保育園が書き終えた日・過ぎた日などは、アプリでも書けません)`);
  const action = attr(form.match(/<form\b[^>]*>/)![0], 'action');
  if (!action) throw new NurseryError('メモリーの画面の形が変わったようです(保存先がありません)');
  const body = formFields(form, { skipDisabled: true });
  fill(body, form);
  body.set('date', day); body.set('updateFlag', '0'); body.set('tempSaveFlag', '1');
  const res = await follow(host, jar, new URL(action, page.url).href, { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  if (res.status >= 400) throw new NurseryError(`保育園のアプリがエラーを返しました(${res.status})`);
  if (isLoginPage(res.html)) throw new NurseryError('保存の途中でログインが切れました');
  const errors = pageErrors(res.html);
  if (errors.length) throw new NurseryError(`保育園のアプリが保存しませんでした: ${errors.join(' / ')}`);
  // 保存のあと、ほかの日(今日など)の画面に戻ったときは、その日を開き直して保存した中身を読む
  const back = shownDay(res.html) === day ? res : await openDay(host, jar, { html: res.html, url: res.url }, day).catch(() => null);
  const after = back && memoryForm(back.html);
  if (!after) throw new NurseryError('一時保存のあと、その日の画面を開けませんでした。保育園のアプリで確かめてください');
  return after;
}

// ───────── 画面(メール › ポピンズ。親だけ) ─────────
export async function handlePoppinsApi(req: Request, env: Env, me: Member, path: string): Promise<Response | null> {
  if (me.role !== 'parent') return Response.json({ error: '親だけが使えます' }, { status: 403 });
  const bad = (msg: string) => Response.json({ error: msg }, { status: 400 });
  if (req.method === 'GET' && path === '/api/poppins') {
    const s = await getSetting(env);
    const memories = (await env.DB.prepare(
      `SELECT n.id, n.day, n.status, n.error, n.fetched_at, n.created_at, m.name AS child FROM nursery_memories n LEFT JOIN members m ON m.id = n.member_id ORDER BY n.id DESC LIMIT 10`,
    ).all()).results;
    const by = s ? (await env.DB.prepare(`SELECT name FROM members WHERE id = ?`).bind(s.updated_by).first<{ name: string }>())?.name ?? null : null;
    return Response.json({
      key_ready: boxReady(env),
      account: s ? { user_id: s.user_id, updated_at: s.updated_at, updated_by: by, last_ok_at: s.last_ok_at ?? null, login_error: s.login_error ?? null } : null,
      memories,
    });
  }
  if (req.method !== 'POST') return null;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (path === '/api/poppins') {
    if (b.clear) { await putSetting(env, null); return Response.json({ ok: true }); }
    if (!boxReady(env)) return bad('暗号の鍵(CREDENTIALS_KEY)がまだありません。管理者が Cloudflare に入れると使えます');
    const userId = String(b.user_id ?? '').trim();
    if (!/^[\x21-\x7e]{1,20}$/.test(userId)) return bad('ID を入れてください');
    const cur = await getSetting(env);
    const password = String(b.password ?? '') || (cur && cur.user_id === userId ? await unseal(env, LABEL, cur.pw) : '');
    if (!password) return bad('パスワードを入れてください');
    // 保存する前に、本当にログインできるか試す
    let jar: Jar;
    try { jar = await login(base(env), userId, password); } catch (e) { return bad(`ログインできませんでした: ${e instanceof Error ? e.message : String(e)}`); }
    const now = new Date().toISOString();
    await putSetting(env, { user_id: userId, pw: await seal(env, LABEL, password), updated_at: now, updated_by: me.id, last_ok_at: now, login_error: null, login_error_at: null });
    const r = await processPoppins(env, jar).catch((e) => ({ saved: 0, skipped: String(e) }));
    return Response.json({ ok: true, saved: r.saved });
  }
  if (path === '/api/poppins/retry') {
    await env.DB.prepare(`UPDATE nursery_memories SET status = 'pending', tries = 0 WHERE status = 'failed'`).run();
    return Response.json({ ok: true, ...(await processPoppins(env)) });
  }
  return null;
}
