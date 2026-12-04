// ルーティンの実行ログと稼働レポート。
//
// 1回の実行(Grok に頼んだ → complete_routine で書き戻した)を routine_runs に1行で残す(migrations/0028_routine_runs.sql)。
//   頼むとき(src/grok-webhook.ts)… claimDispatch で requested の行を作る。頼めなかったら logDispatchFailed で failed にする
//                                   (次の10分で頼み直すと、同じ日の failed の行を使い回して attempts を増やす)
//                                   その日の requested の行が「今日はもう頼んだ」の印で、10分ごとの処理が二度頼まないための鍵になる
//   書き戻したとき(complete_routine)… logCompletion で、返事待ちの行を posted・skipped にする。頼まずに呼ばれたら direct の行を作る
//   返事がないとき … 次に同じルーティンを頼むとき、または頼んでから1日たったら missed にする(sweepStaleRuns)
// 書き戻すほうは、ログを書けなくても止めない(呼ぶ側で握りつぶす)。頼むほうは、ログ(印)を書けなければ頼まない(二度頼まないため)。
import type { Env, ToolSpec } from './types';
import { addDays, atOf, nowAt, todayJST } from './time';
import { ToolError, type Handler, requireParent, S, int } from './toolkit';

export const RUN_STATUS: Record<string, string> = { requested: '返事待ち', posted: '投稿', skipped: '見送り', failed: '頼めなかった', missed: '返事なし' };
export const RUN_TRIGGER: Record<string, string> = { schedule: '定期', manual: '今すぐ', direct: '直接' };
const CADENCE_DAYS: Record<string, number> = { daily: 1, weekly: 7, biweekly: 14, monthly: 30.4, quarterly: 91.3 };
const CADENCE_LABEL: Record<string, string> = { daily: '毎日', weekly: '毎週', biweekly: '2週ごと', monthly: '毎月', quarterly: '3か月ごと' };
const STALE_HOURS = 24;
const LATE_MISSED_DAYS = 3; // 返事なしにしたあと、この日数のうちに書き戻されたら、その行を直す

const iso = () => nowAt();

// 頼んでから STALE_HOURS たっても書き戻されないものを「返事なし」にする
// ルーティンを時刻を待たずに回す(10分以内に頼み先へ)。今日すでに頼んだものも、もう一度頼めるようにする。止めてあるものは回さない
export async function runRoutineNow(env: Env, id: number): Promise<void> {
  const today = todayJST();
  await env.DB.prepare(`UPDATE routines SET run_now = 1, next_run_on = CASE WHEN next_run_on > ? THEN ? ELSE next_run_on END WHERE id = ? AND enabled = 1`).bind(today, today, id).run();
  // 返事待ちの行が「今日はもう頼んだ」の印なので、返事なしにして、もう一度頼めるようにする(書き戻されたら、その行を埋め直す。logCompletion)
  await env.DB.prepare(`UPDATE routine_runs SET status = 'missed', completed_at = ? WHERE routine_id = ? AND status = 'requested'`).bind(iso(), id).run();
}

export async function sweepStaleRuns(env: Env): Promise<void> {
  const before = atOf(Date.now() - STALE_HOURS * 3600e3);
  await env.DB.prepare(`UPDATE routine_runs SET status = 'missed', completed_at = ? WHERE status = 'requested' AND requested_at < ?`).bind(iso(), before).run();
}

// Grok に頼む直前に呼ぶ。今日の返事待ちの行がないルーティンだけ、返事待ちの行を作って(今日頼めなかった行があれば、それを頼み直しにして)押さえる。
// 確かめと書き込みを1つの SQL でするので、10分ごとの処理が重なっても、同じルーティンを同じ日に二度頼まない。
// 返り値は押さえられたルーティンと、その実行ログの id(頼めなかったときに logDispatchFailed へ渡す)。
// 途中で書けなくなったら、そこまでに押さえた分だけを返す(押さえたまま頼まないと、1日たつまで頼まなくなるため)
export async function claimDispatch<T extends { id: number; title: string; department_id: string; run_now: number }>(
  env: Env, today: string, routines: T[],
): Promise<{ routine: T; runId: number }[]> {
  const now = iso(), out: { routine: T; runId: number }[] = [];
  const free = `NOT EXISTS (SELECT 1 FROM routine_runs WHERE routine_id = ? AND run_on = ? AND status = 'requested')`;
  for (const r of routines) try {
    // 前の日に頼んだまま返事のないものは「返事なし」にする(頼み直すのはその分)
    await env.DB.prepare(`UPDATE routine_runs SET status = 'missed', completed_at = ? WHERE routine_id = ? AND status = 'requested' AND run_on < ?`).bind(now, r.id, today).run();
    const trigger = r.run_now ? 'manual' : 'schedule';
    const retry = await env.DB.prepare(
      `UPDATE routine_runs SET status = 'requested', attempts = attempts + 1, requested_at = ?, completed_at = NULL, reason = NULL, trigger = ?
       WHERE id = (SELECT id FROM routine_runs WHERE routine_id = ? AND run_on = ? AND status = 'failed' ORDER BY id DESC LIMIT 1) AND ${free} RETURNING id`,
    ).bind(now, trigger, r.id, today, r.id, today).first<{ id: number }>();
    const row = retry ?? await env.DB.prepare(
      `INSERT INTO routine_runs (routine_id, routine_title, department_id, run_on, trigger, status, requested_at)
       SELECT ?, ?, ?, ?, ?, 'requested', ? WHERE ${free} RETURNING id`,
    ).bind(r.id, r.title, r.department_id, today, trigger, now, r.id, today).first<{ id: number }>();
    if (row) out.push({ routine: r, runId: row.id });
  } catch (e) {
    console.error('routine run log failed', e);
    break;
  }
  return out;
}

export async function logDispatchFailed(env: Env, runIds: number[], error: string): Promise<void> {
  if (!runIds.length) return;
  await env.DB.prepare(`UPDATE routine_runs SET status = 'failed', completed_at = ?, reason = ? WHERE id IN (${runIds.map(() => '?').join(',')})`)
    .bind(iso(), error.slice(0, 500), ...runIds).run();
}

// complete_routine のあとに呼ぶ。返事待ちの行(なければ、少し前に「返事なし」にした行)を結果で埋める。どちらもなければ direct の行を作る
export async function logCompletion(env: Env, r: { id: number; title: string; department_id: string },
  res: { posted: boolean; insightId?: number | null; reason?: string | null }): Promise<void> {
  const now = iso(), status = res.posted ? 'posted' : 'skipped', reason = res.reason ? String(res.reason).slice(0, 500) : null;
  const since = atOf(Date.now() - LATE_MISSED_DAYS * 86400e3);
  const hit = await env.DB.prepare(
    `UPDATE routine_runs SET status = ?, completed_at = ?, insight_id = ?, reason = ?
     WHERE id = (SELECT id FROM routine_runs WHERE routine_id = ? AND (status = 'requested' OR (status = 'missed' AND requested_at >= ?))
                 ORDER BY (status = 'requested') DESC, id DESC LIMIT 1) RETURNING id`,
  ).bind(status, now, res.insightId ?? null, reason, r.id, since).first();
  if (hit) return;
  await env.DB.prepare(
    `INSERT INTO routine_runs (routine_id, routine_title, department_id, run_on, trigger, status, requested_at, completed_at, insight_id, reason) VALUES (?, ?, ?, ?, 'direct', ?, ?, ?, ?, ?)`,
  ).bind(r.id, r.title, r.department_id, todayJST(), status, now, now, res.insightId ?? null, reason).run();
}

// 書き戻すまでにかかった分(頼まずに直接書き戻したものは数えない)
const minutesOf = (x: { trigger: string; requested_at: string | null; completed_at: string | null; status: string }) =>
  x.trigger !== 'direct' && x.requested_at && x.completed_at && (x.status === 'posted' || x.status === 'skipped')
    ? Math.max(0, Math.round((Date.parse(x.completed_at) - Date.parse(x.requested_at)) / 60000)) : null;

type RunRow = {
  id: number; routine_id: number | null; routine_title: string; department: string | null; run_on: string; trigger: string; status: string;
  attempts: number; requested_at: string | null; completed_at: string | null; insight_id: number | null; reason: string | null;
  insight_title?: string | null; saved?: number; dismissed?: number; acted?: number;
};

const RUN_SELECT = `SELECT x.id, x.routine_id, COALESCE(r.title, x.routine_title) AS routine_title, d.name AS department, x.run_on, x.trigger, x.status, x.attempts,
    x.requested_at, x.completed_at, x.insight_id, x.reason, i.title AS insight_title,
    (i.saved_at IS NOT NULL) AS saved, (i.status = 'archived' AND i.archived_by IS NOT NULL) AS dismissed, (i.task_id IS NOT NULL OR i.meeting_item_id IS NOT NULL) AS acted
  FROM routine_runs x LEFT JOIN routines r ON r.id = x.routine_id LEFT JOIN departments d ON d.id = x.department_id LEFT JOIN insights i ON i.id = x.insight_id`;

const shape = (x: RunRow) => ({
  id: x.id, routine_id: x.routine_id, routine: x.routine_title, department: x.department, run_on: x.run_on,
  trigger: x.trigger, trigger_label: RUN_TRIGGER[x.trigger], status: x.status, status_label: RUN_STATUS[x.status],
  attempts: x.attempts, requested_at: x.requested_at, completed_at: x.completed_at, minutes: minutesOf(x),
  insight_id: x.insight_id, insight_title: x.insight_title ?? null,
  reaction: x.insight_id ? (x.dismissed ? 'dismissed' : x.saved ? 'saved' : x.acted ? 'acted' : null) : null,
  reason: x.reason,
});

// ルーティンごとの直近の実行(一覧の小さな点に使う)。{ routine_id: [{ run_on, status }] } 新しい順
export async function recentRunsByRoutine(env: Env, ids: number[], per = 8): Promise<Map<number, { run_on: string; status: string }[]>> {
  const out = new Map<number, { run_on: string; status: string }[]>();
  if (!ids.length) return out;
  const rows = (await env.DB.prepare(
    `SELECT routine_id, run_on, status FROM routine_runs WHERE routine_id IN (${ids.map(() => '?').join(',')}) AND run_on >= ? ORDER BY run_on DESC, id DESC`,
  ).bind(...ids, addDays(todayJST(), -400)).all<{ routine_id: number; run_on: string; status: string }>()).results;
  for (const r of rows) {
    const list = out.get(r.routine_id) ?? [];
    if (list.length < per) list.push({ run_on: r.run_on, status: r.status });
    out.set(r.routine_id, list);
  }
  return out;
}

export const routineRunToolSpecs: ToolSpec[] = [
  {
    name: 'list_routine_runs',
    description: 'ルーティンの実行ログを新しい順に返す(親だけ)。1行が1回の実行で、status は requested(返事待ち)・posted(提案を投稿)・skipped(見送り)・failed(Grok に頼めなかった)・missed(頼んだのに書き戻されなかった)。trigger は schedule(定期)・manual(今すぐ回す)・direct(頼まずに直接書き戻した)。「〇〇のルーティン、ちゃんと回ってる？」「最近見送りが多い理由は？」に使う。',
    parameters: S({
      routine: int('ルーティンの id(省略で全部)'),
      status: { type: 'string', enum: ['requested', 'posted', 'skipped', 'failed', 'missed', 'problem'], description: 'problem = 頼めなかった・返事なし' },
      days: int('何日前まで(既定90)'), limit: int('件数(既定50・最大300)'),
    }),
  },
  {
    name: 'routine_report',
    description: 'ルーティン全体の稼働レポート(親だけ)。期間(既定30日)の実行の回数・投稿・見送り・失敗・返事なし、書き戻しの割合、返事までの時間、提案への反応(残す・いらない)、日ごとの数、ルーティンごとの成績、気をつけること(次の日が過ぎたまま・頼めない・返事がない)を返す。「ルーティンの調子は？」「今月の稼働は？」に使う。',
    parameters: S({ days: int('期間の日数(7〜365。既定30)') }),
  },
];

export const routineRunHandlers: Record<string, Handler> = {
  async list_routine_runs(ctx, a) {
    requireParent(ctx, 'ルーティンの実行ログを見ること');
    const where = ['x.run_on >= ?'], binds: unknown[] = [addDays(todayJST(), -Math.min(730, Math.max(1, Number(a.days) || 90)))];
    if (a.routine != null) { where.push('x.routine_id = ?'); binds.push(Number(a.routine)); }
    if (a.status === 'problem') where.push(`x.status IN ('failed', 'missed')`);
    else if (a.status) {
      if (!RUN_STATUS[a.status as string]) throw new ToolError('status が違います');
      where.push('x.status = ?'); binds.push(a.status);
    }
    const rows = (await ctx.env.DB.prepare(`${RUN_SELECT} WHERE ${where.join(' AND ')} ORDER BY x.run_on DESC, x.id DESC LIMIT ?`)
      .bind(...binds, Math.min(300, Math.max(1, Number(a.limit) || 50))).all<RunRow>()).results;
    return rows.map(shape);
  },

  async routine_report(ctx, a) {
    requireParent(ctx, 'ルーティンの稼働レポート');
    const days = Math.min(365, Math.max(7, Number(a.days) || 30));
    const today = todayJST(), from = addDays(today, -(days - 1));
    const runs = (await ctx.env.DB.prepare(`${RUN_SELECT} WHERE x.run_on >= ? ORDER BY x.run_on, x.id`).bind(from).all<RunRow>()).results;
    const routines = (await ctx.env.DB.prepare(
      `SELECT r.id, r.title, d.name AS department, r.cadence, r.enabled, r.next_run_on, r.last_run_at, r.run_hour, r.created_at
       FROM routines r JOIN departments d ON d.id = r.department_id ORDER BY d.sort, r.id`,
    ).all<{ id: number; title: string; department: string; cadence: string; enabled: number; next_run_on: string; last_run_at: string | null; run_hour: number | null; created_at: string }>()).results;

    const blank = () => ({ runs: 0, posted: 0, skipped: 0, failed: 0, missed: 0, pending: 0 });
    const bump = (t: ReturnType<typeof blank>, s: string) => { t.runs++; if (s === 'requested') t.pending++; else (t as any)[s]++; };
    const totals = blank();
    const reactions = { saved: 0, acted: 0, dismissed: 0 };
    const mins: number[] = [];
    const daily = new Map<string, ReturnType<typeof blank>>();
    for (let i = 0; i < days; i++) daily.set(addDays(from, i), blank());
    const per = new Map<string, ReturnType<typeof blank> & { mins: number[]; saved: number; dismissed: number; last: RunRow | null; title: string; department: string | null; routine_id: number | null }>();

    for (const x of runs) {
      bump(totals, x.status);
      const dd = daily.get(x.run_on); if (dd) bump(dd, x.status);
      const m = minutesOf(x); if (m != null) mins.push(m);
      if (x.status === 'posted') { if (x.saved) reactions.saved++; if (x.acted) reactions.acted++; if (x.dismissed) reactions.dismissed++; }
      const key = x.routine_id != null ? `r${x.routine_id}` : `t${x.routine_title}`;
      const p = per.get(key) ?? { ...blank(), mins: [], saved: 0, dismissed: 0, last: null, title: x.routine_title, department: x.department, routine_id: x.routine_id };
      bump(p, x.status);
      if (m != null) p.mins.push(m);
      if (x.saved) p.saved++;
      if (x.dismissed) p.dismissed++;
      p.last = x;
      per.set(key, p);
    }
    const avg = (xs: number[]) => xs.length ? Math.round(xs.reduce((s, v) => s + v, 0) / xs.length) : null;
    const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
    const finished = totals.runs - totals.pending;
    const pct = (n: number, d: number) => d ? Math.round((n / d) * 1000) / 10 : null;

    // ルーティンごと。いまあるものは全部(期間に動いていなくても出す)、消したものは期間に動いた分だけ
    const createdDay = (s: string) => s.slice(0, 10);
    const byRoutine = [
      ...routines.map((r) => {
        const p = per.get(`r${r.id}`);
        // 期間のうち、このルーティンがあった日数から、回るはずの回数の目安を出す(止めているものは出さない)
        const alive = Math.max(1, Math.min(days, Math.round((Date.parse(today) - Date.parse(createdDay(r.created_at))) / 86400e3) + 1));
        const expected = r.enabled ? Math.max(1, Math.floor(alive / (CADENCE_DAYS[r.cadence] ?? 30))) : null;
        return {
          routine_id: r.id, title: r.title, department: r.department, cadence: r.cadence, cadence_label: CADENCE_LABEL[r.cadence], enabled: !!r.enabled,
          next_run_on: r.next_run_on, overdue: !!r.enabled && r.next_run_on < today, expected,
          ...(p ? { runs: p.runs, posted: p.posted, skipped: p.skipped, failed: p.failed, missed: p.missed, pending: p.pending, avg_minutes: avg(p.mins), saved: p.saved, dismissed: p.dismissed }
            : { ...blank(), avg_minutes: null, saved: 0, dismissed: 0 }),
          last_run: p?.last ? { run_on: p.last.run_on, status: p.last.status, status_label: RUN_STATUS[p.last.status] } : null,
          deleted: false,
        };
      }),
      ...[...per.values()].filter((p) => p.routine_id == null || !routines.some((r) => r.id === p.routine_id)).map((p) => ({
        routine_id: null, title: p.title, department: p.department, cadence: null, cadence_label: null, enabled: false, next_run_on: null, overdue: false, expected: null,
        runs: p.runs, posted: p.posted, skipped: p.skipped, failed: p.failed, missed: p.missed, pending: p.pending, avg_minutes: avg(p.mins), saved: p.saved, dismissed: p.dismissed,
        last_run: p.last ? { run_on: p.last.run_on, status: p.last.status, status_label: RUN_STATUS[p.last.status] } : null,
        deleted: true,
      })),
    ];

    // 気をつけること
    const alerts: { level: 'error' | 'warn'; routine_id: number | null; title: string; message: string }[] = [];
    for (const r of byRoutine) {
      if (r.deleted || !r.enabled) continue;
      // いま頼んで返事待ちのものは、遅れとしては出さない
      if (r.last_run?.status === 'failed') alerts.push({ level: 'error', routine_id: r.routine_id, title: r.title, message: '最後の実行で Grok に頼めませんでした' });
      else if (r.last_run?.status === 'missed') alerts.push({ level: 'warn', routine_id: r.routine_id, title: r.title, message: '最後の実行で書き戻しがありませんでした' });
      else if (r.overdue && r.last_run?.status !== 'requested') alerts.push({ level: 'warn', routine_id: r.routine_id, title: r.title, message: `次に回す日(${r.next_run_on})を過ぎても回っていません` });
      if (r.runs >= 3 && r.skipped === r.runs) alerts.push({ level: 'warn', routine_id: r.routine_id, title: r.title, message: `期間の ${r.runs} 回すべて見送りでした。条件や中身を見直すとよいかもしれません` });
      if (r.dismissed >= 2 && r.dismissed >= r.saved * 2) alerts.push({ level: 'warn', routine_id: r.routine_id, title: r.title, message: `提案が「いらない」になることが多めです(いらない ${r.dismissed}・残す ${r.saved})` });
    }

    const issues = runs.filter((x) => x.status === 'failed' || x.status === 'missed' || (x.status === 'skipped' && x.reason)).slice(-12).reverse().map(shape);

    return {
      period: { from, to: today, days },
      totals: { ...totals, completion_rate: pct(totals.posted + totals.skipped, finished), post_rate: pct(totals.posted, finished) },
      response_minutes: { avg: avg(mins), median: median(mins) },
      reactions: { ...reactions, posted: totals.posted },
      daily: [...daily.entries()].map(([date, t]) => ({ date, ...t })),
      routines: byRoutine,
      alerts,
      issues,
      labels: { status: RUN_STATUS, trigger: RUN_TRIGGER },
    };
  },
};
