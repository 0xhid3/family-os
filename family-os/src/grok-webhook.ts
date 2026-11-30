import type { Env } from './types';
import { todayJST, describeNow, nowJST } from './time';
import { notifySafe } from './notify';
import { logDispatch, logDispatchFailed, sweepStaleRuns } from './routine-runs';
import { agentName, agentSteps, agentTarget, postToAgent, sendRules } from './agent-target';

// ルーティンを頼み先(既定は Grok の「家族OS Webhook」。画面の「ルーティン › 頼み先」で変えられる。src/agent-target.ts)に頼む。
// 10分ごとの Cron から呼ぶ。回す日が来て、回す時刻(run_hour、なければ7時)を過ぎたルーティンのうち、まだ頼んでいないものだけを Webhook で渡す。
// 「今すぐ回す」(run_now)を押したものは時刻を待たない。夜中(5時より前)は「今すぐ」以外は頼まない。
// 何をするかは家族OSのルーティン(画面の「直す」で変えられる instructions)が決める。本文に各ルーティンの instructions をそのまま入れ、
// Grok 側には手順(調べて complete_routine で書き戻す)以外を持たせない。
// Grok は家族OSの MCP で get_due_routines を呼んで家族のコンテキストを読み、調べて complete_routine で書き戻す。
// LINE には、ルーティンの「LINE にも送る」(send_line)が付いたものだけ、書き戻したあと Grok が家族のグループに要点を送る。
// 書き戻すと next_run_on が進むので、同じルーティンを同じ日に二度頼まない(頼んだ id は settings に日付ごとに覚える)。
// 頼んだのに書き戻されなかったものは、次の日にまた頼む。
// 頼んだこと・頼めなかったことは実行ログ(routine_runs。src/routine-runs.ts)に残す。
const DEFAULT_HOUR = 7, QUIET_UNTIL = 5;

export async function dispatchDueRoutines(env: Env, opts: { force?: boolean } = {}): Promise<{ sent: number[]; skipped?: string }> {
  if (!(await agentTarget(env))) return { sent: [], skipped: '頼み先(Webhook の URL と鍵)がありません' };
  const hour = opts.force ? 24 : nowJST().getUTCHours();
  await sweepStaleRuns(env).catch((e) => console.error('routine run sweep failed', e));

  const today = todayJST();
  const due = (await env.DB.prepare(
    `SELECT r.id, r.title, r.cadence, r.department_id, d.name AS department, r.instructions, r.condition, r.run_now, r.send_line
     FROM routines r JOIN departments d ON d.id = r.department_id
     WHERE r.enabled = 1 AND r.next_run_on <= ? AND (r.run_now = 1 OR (? >= ? AND COALESCE(r.run_hour, ?) <= ?))
     ORDER BY d.sort, r.id`,
  ).bind(today, hour, QUIET_UNTIL, DEFAULT_HOUR, hour).all<{ id: number; title: string; cadence: string; department_id: string; department: string; instructions: string; condition: string | null; run_now: number; send_line: number }>()).results;
  if (!due.length) return { sent: [] };

  const key = `grok_dispatch:${today}`;
  const done = new Set<number>(JSON.parse((await env.DB.prepare(`SELECT value FROM settings WHERE key = ?`).bind(key).first<{ value: string }>())?.value ?? '[]'));
  const fresh = due.filter((r) => !done.has(r.id));
  if (!fresh.length) return { sent: [] };

  // 先に「頼んだ」と記録する(10分ごとの Cron が重なっても二度頼まない)
  await env.DB.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .bind(key, JSON.stringify([...done, ...fresh.map((r) => r.id)])).run();
  const runIds = await logDispatch(env, today, fresh).catch((e) => { console.error('routine run log failed', e); return [] as number[]; });

  const actingAs = (await env.DB.prepare(`SELECT name FROM members WHERE role = 'parent' AND status = 'active' AND is_admin = 1 ORDER BY id LIMIT 1`).first<{ name: string }>())?.name ?? null;
  const body = {
    type: 'routines.due',
    requested_by: 'ルーティンの定期実行',
    acting_as: actingAs,
    now: describeNow(),
    date: today,
    routine_ids: fresh.map((r) => r.id),
    routines: fresh.map(({ run_now: _n, department_id: _d, condition, send_line, ...r }) => ({ ...r, send_line: !!send_line, ...(condition ? { condition } : {}) })),
    instructions: await agentSteps(env, actingAs),
  };

  try {
    await postToAgent(env, body);
    return { sent: fresh.map((r) => r.id) };
  } catch (e) {
    // 頼めなかったら記録を戻し、管理者のベルに出す(次の10分でもう一度頼む)
    await env.DB.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .bind(key, JSON.stringify([...done])).run();
    console.error('agent webhook failed', e);
    await logDispatchFailed(env, runIds, String(e)).catch((err) => console.error('routine run log failed', err));
    const admins = (await env.DB.prepare(`SELECT id FROM members WHERE is_admin = 1 AND status = 'active'`).all<{ id: number }>()).results;
    await notifySafe(env, admins.map((a) => a.id), {
      kind: 'routine_dispatch_failed', title: `ルーティンを${await agentName(env)}に頼めませんでした`, body: String(e).slice(0, 200), url: '#/', key: `grok_dispatch_failed:${today}`,
    });
    return { sent: [], skipped: String(e) };
  }
}

// 家庭秘書(頼み先)のルールに足してほしいことを送る(/admin/grok-rules から)。送ったものは家族OSに残る
export const sendRulesToGrok = sendRules;
