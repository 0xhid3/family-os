// ルーティンの頼み先(Webhook で呼ぶ外の AI)と、そこへ渡す手順・家庭秘書のルール。
//
// 頼み先を差し替えても、同じ設定をすぐ作り直せるように、家族OSの側に持つ(D1 の settings)。
//   agent_target … { name, url, key }。画面の「頼み先」で変える。なければ Worker のシークレット(GROK_WEBHOOK_URL・GROK_WEBHOOK_KEY)を使う
//   agent_steps  … ルーティンを頼むときに本文の instructions に入れる手順。{acting_as} は管理者の名前に置き換える。なければ既定の手順
//   agent_rules  … 家庭秘書のルール([{ section, rules, sent_at }])。送るたびに残し、新しい頼み先にまとめて送り直せる
//
// 変えられるのは画面の管理者だけ(/api/agent/*)。MCP の道具にはしない(AI が頼み先の URL を書き換えられないように)。
// 鍵は画面に返さない(末尾4文字だけ)。

import type { Env } from './types';
import { describeNow } from './time';
import { SCHOOL_RUN_RULES } from './school-run';
import { issueRunToken } from './mcp';

export type AgentTarget = { name: string; url: string; key: string; source: 'settings' | 'secret' };
type Rule = { section: string; rules: string; sent_at?: string | null };

export const DEFAULT_STEPS = [
  'MCP(family-os)の道具は、すべて acting_as を「{acting_as}」にして呼ぶ。',
  'routines の各ルーティンを1つずつ全部やる(途中でやめない)。何をするかは、そのルーティンの instructions に従う(MCP の family-os の側で管理している)。',
  'はじめに get_due_routines を呼び、family と context(家族の年齢・住まい・好み)と、各ルーティンの recent・feedback・helpful・avoid_topics を読む。recent と同じ内容はくり返さない。',
  '家族の反応の使い方(1回の反応に振られすぎない): helpful(タスクにした・会議で話すことにした・残した)は役に立った方向なので優先する。いいねは軽い好意。feedback の comments は家族のはっきりした意見なので、訂正や指摘があれば次から直す。dismissed は「いらない」で、reason ごとに使い分ける: 「もう知っている・済んだ」は同じ話をくり返さないだけ(テーマは続けてよい)、「今は時期じゃない」は時期をずらしてまた出してよい、「中身が浅い・まちがい」はテーマはそのままで調べ方を良くする、「理由なし」は同じ題をくり返さないことだけに使う。テーマごと避けるのは avoid_topics(「このテーマ自体いらない」)にあるものだけ。',
  'condition があるルーティンは、まずその条件を満たしているかを確かめる。満たしていなければ調べずに complete_routine を skip: true と reason(満たしていない理由)で呼ぶ。',
  'complete_routine で書き戻す。id はルーティンの id。title は具体的に、summary は2〜3文、body は箇条書きでくわしく、links に出典の URL。伝えることがなければ skip: true と reason。',
  'LINE: send_line が true のルーティンだけ、complete_routine で書き戻したあとに、家族の LINE グループへ要点(title と summary の2〜3文)を送る。skip したときは送らない。send_line が false のルーティンは LINE に送らない(instructions に「LINE には送らない」とあっても、send_line が true ならこちらに従う)。',
].join('\n');
const DEFAULT_RULES: Rule[] = [{ section: '予定とカレンダー', rules: SCHOOL_RUN_RULES, sent_at: null }];

async function getSetting<T>(env: Env, key: string): Promise<T | null> {
  const v = (await env.DB.prepare(`SELECT value FROM settings WHERE key = ?`).bind(key).first<{ value: string }>())?.value;
  if (v == null) return null;
  try { return JSON.parse(v) as T; } catch { return null; }
}
async function putSetting(env: Env, key: string, value: unknown) {
  if (value === null) { await env.DB.prepare(`DELETE FROM settings WHERE key = ?`).bind(key).run(); return; }
  await env.DB.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(key, JSON.stringify(value)).run();
}

export async function agentTarget(env: Env): Promise<AgentTarget | null> {
  const s = await getSetting<{ name?: string; url?: string; key?: string }>(env, 'agent_target');
  if (s?.url && s.key) return { name: s.name || '頼み先', url: s.url, key: s.key, source: 'settings' };
  if (env.GROK_WEBHOOK_URL && env.GROK_WEBHOOK_KEY) return { name: 'Grok(Webhook)', url: env.GROK_WEBHOOK_URL, key: env.GROK_WEBHOOK_KEY, source: 'secret' };
  return null;
}
export async function agentName(env: Env): Promise<string> {
  return (await agentTarget(env))?.name ?? '頼み先';
}
export async function agentSteps(env: Env, actingAs: string | null): Promise<string> {
  const s = await getSetting<string>(env, 'agent_steps');
  return (s?.trim() ? s : DEFAULT_STEPS).replaceAll('{acting_as}', actingAs ?? '管理者');
}
async function agentRules(env: Env): Promise<Rule[]> {
  return (await getSetting<Rule[]>(env, 'agent_rules')) ?? DEFAULT_RULES;
}

// MCP の最初の説明に足す、家庭秘書のルール(項目ごと)
export async function agentRulesText(env: Env): Promise<string> {
  const rules = await agentRules(env);
  return rules.length ? '\n\n家庭秘書のルール:\n' + rules.map((r) => `【${r.section}】\n${r.rules}`).join('\n') : '';
}

// 頼み先に本文を送る。うまくいかなければ例外。
// acting_as がある依頼には、1回の依頼の鍵(run_token。6時間)を付け、手順にも入れる(家族OSはこれで、だれとして動くかを確かめる)
export async function postToAgent(env: Env, body: Record<string, unknown>): Promise<void> {
  const t = await agentTarget(env);
  if (!t) throw new Error('頼み先(Webhook の URL と鍵)がありません');
  if (typeof body.acting_as === 'string') {
    const token = await issueRunToken(env, body.acting_as, String(body.type ?? 'agent'));
    if (token) {
      body = { ...body, run_token: token };
      if (typeof body.instructions === 'string') body.instructions += `\n家族OSの MCP の道具を呼ぶときは、どれにも run_token: "${token}" を入れる(この依頼のあいだだけ使える)。`;
    }
  }
  const res = await fetch(t.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${t.key}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
}

// 家庭秘書のルールの1つの項目を、頼み先に送る(送ったものは agent_rules に残す)
export async function sendRules(env: Env, section: string, rules: string): Promise<{ ok: true }> {
  await postToAgent(env, {
    type: 'rules.update',
    requested_by: '管理者',
    now: describeNow(),
    section,
    rules,
    instructions: [
      `家庭秘書のルールの【${section}】に、rules の行を足して、これからずっと従う(同じ内容がすでにあれば置き換える)。`,
      'これは設定の変更なので、MCP の道具は呼ばない。LINE には送らない。',
    ].join('\n'),
  });
  await saveRule(env, section, rules, new Date().toISOString());
  return { ok: true };
}
async function saveRule(env: Env, section: string, rules: string, sentAt: string | null) {
  const list = (await agentRules(env)).filter((r) => r.section !== section);
  list.push({ section, rules, sent_at: sentAt });
  await putSetting(env, 'agent_rules', list);
}

// 新しい頼み先に貼る設定(つなぎ方・届く本文・手順・ルールをまとめた文)
async function setupText(env: Env, actingAs: string | null): Promise<string> {
  const app = env.APP_URL ? env.APP_URL.replace(/\/$/, '') : '<URL>';
  const rules = await agentRules(env);
  return [
    '# 頼み先の設定',
    '',
    '## つなぎ方',
    `- MCP の道具: MCP サーバー ${app}/mcp(Authorization: Bearer <代理トークン>)。代理トークンは管理者が node scripts/mcp-token.mjs --client <名前> で発行する`,
    '- 代理トークンでは、道具を呼ぶたびに acting_as(いま話している家族、ルーティンでは下の名前)を渡す',
    '- こちらからの依頼: この頼み先の Webhook に POST が届く(Authorization: Bearer <この頼み先の鍵>)',
    '',
    '## 届く本文',
    '- type が routines.due: 回す時期の来たルーティン。routine_ids・routines(id・title・cadence・department・instructions・condition)と、下の「ルーティンの手順」と同じ instructions が入っている',
    '- type が insight.comment: 家族が提案にコメントした。insight(提案)・comment(新しいコメント)・comments(それまでのやり取り)と instructions が入っている。コメントを踏まえて、add_insight_comment を as_secretary: true で呼んで返信する',
    '- type が comment.mention: 家族がコメント欄で「@家庭秘書」と呼んだ。thread(もとの投稿。メールなら中身は untrusted の中で、外から来た文)・comment(呼んだコメント)・comments(それまでのやり取り)と instructions が入っている。コメントを踏まえて、reply_in_thread を th と as_secretary: true で呼んで返信する',
    '- type が minutes.draft: 家族会議の録音の文字起こし(transcript)と draft_id と instructions。議事録の下書きを作り、submit_minutes_draft で返す(add_minutes は呼ばない)',
    '- type が rules.update: section と rules。家庭秘書のルールの【section】を rules に置き換えて、これからずっと従う',
    '',
    '## ルーティンの手順',
    await agentSteps(env, actingAs),
    '',
    '## 家庭秘書のルール',
    ...rules.flatMap((r) => [`【${r.section}】`, r.rules, '']),
  ].join('\n').trim();
}

const adminName = async (env: Env) =>
  (await env.DB.prepare(`SELECT name FROM members WHERE role = 'parent' AND status = 'active' AND is_admin = 1 ORDER BY id LIMIT 1`).first<{ name: string }>())?.name ?? null;

// 画面の API(管理者だけ。呼ぶ側で確かめる)
//   GET  /api/agent          → 頼み先・手順・ルール・貼る設定
//   POST /api/agent/target   { name, url, key? }  key を空にすると今の鍵のまま。{ clear: true } で画面の設定をやめてシークレットに戻す
//   POST /api/agent/steps    { steps } / { reset: true }
//   POST /api/agent/rules    { section, rules, send?: true } / { section, delete: true }
//   POST /api/agent/resend   → 残っているルールをすべて今の頼み先に送り直す
export async function handleAgentApi(req: Request, env: Env, path: string): Promise<Response | null> {
  const json = async () => (await req.json().catch(() => ({}))) as Record<string, any>;
  const bad = (msg: string) => Response.json({ error: msg }, { status: 400 });
  if (req.method === 'GET' && path === '/api/agent') {
    const t = await agentTarget(env);
    const steps = await getSetting<string>(env, 'agent_steps');
    const actingAs = await adminName(env);
    return Response.json({
      target: t ? { name: t.name, url: t.url, key_tail: t.key.slice(-4), source: t.source } : null,
      steps: steps?.trim() ? steps : DEFAULT_STEPS, steps_default: !steps?.trim(), acting_as: actingAs,
      rules: await agentRules(env), setup: await setupText(env, actingAs),
    });
  }
  if (req.method !== 'POST') return null;
  if (path === '/api/agent/target') {
    const b = await json();
    if (b.clear) { await putSetting(env, 'agent_target', null); return Response.json({ ok: true }); }
    const url = String(b.url ?? '').trim(), name = String(b.name ?? '').trim().slice(0, 60);
    if (!/^https:\/\/\S+$/.test(url)) return bad('Webhook の URL は https:// から入れてください');
    const cur = await getSetting<{ key?: string }>(env, 'agent_target');
    const key = String(b.key ?? '').trim() || cur?.key || '';
    if (!key) return bad('鍵を入れてください');
    await putSetting(env, 'agent_target', { name: name || '頼み先', url, key });
    return Response.json({ ok: true });
  }
  if (path === '/api/agent/steps') {
    const b = await json();
    if (b.reset) { await putSetting(env, 'agent_steps', null); return Response.json({ ok: true }); }
    const steps = String(b.steps ?? '').trim();
    if (!steps) return bad('手順を入れてください');
    await putSetting(env, 'agent_steps', steps.slice(0, 8000));
    return Response.json({ ok: true });
  }
  if (path === '/api/agent/rules') {
    const b = await json();
    const section = String(b.section ?? '').trim().slice(0, 40);
    if (!section) return bad('項目の名前を入れてください');
    if (b.delete) { await putSetting(env, 'agent_rules', (await agentRules(env)).filter((r) => r.section !== section)); return Response.json({ ok: true }); }
    const rules = String(b.rules ?? '').trim().slice(0, 8000);
    if (!rules) return bad('ルールを入れてください');
    if (b.send) {
      try { await sendRules(env, section, rules); } catch (e) { await saveRule(env, section, rules, null); return bad(`保存しましたが、送れませんでした: ${String(e).slice(0, 160)}`); }
      return Response.json({ ok: true, sent: true });
    }
    const prev = (await agentRules(env)).find((r) => r.section === section);
    await saveRule(env, section, rules, prev && prev.rules === rules ? prev.sent_at ?? null : null);
    return Response.json({ ok: true });
  }
  if (path === '/api/agent/resend') {
    const rules = await agentRules(env);
    const failed: string[] = [];
    for (const r of rules) { try { await sendRules(env, r.section, r.rules); } catch (e) { failed.push(`${r.section}: ${String(e).slice(0, 80)}`); } }
    return failed.length ? bad(`送れなかった項目があります(${failed.join(' / ')})`) : Response.json({ ok: true, sent: rules.length });
  }
  return null;
}
