import type { Env } from './types';
import { resolveDept, ToolError } from './tools';
import { eventTime } from './event-people';

// 既存データ(Notion のページ、Grok のメモリーなど)の取り込み。
// 形式は docs/import-format.md を参照。dry_run では書き込まずに、件数と問題点だけ返す。

interface ImportPayload {
  source: string;
  members?: { name: string; role?: 'parent' | 'child' }[];
  tasks?: { title: string; department: string; assignee?: string; due_date?: string; status?: string; recurrence?: string; notes?: string }[];
  events?: { title: string; department: string; starts_at: string; ends_at?: string; location?: string; participants?: string[]; driver?: string; notes?: string }[];
  meeting_items?: { kind: 'decision' | 'topic'; content: string; department?: string; held_on?: string; status?: string }[];
  documents?: { title: string; department: string; owner?: string; expires_on?: string; location?: string; notes?: string }[];
  rules?: { kind?: 'rule' | 'procedure'; title: string; body: string; department?: string }[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;

interface ImportResult {
  dry_run: boolean;
  written: boolean;
  counts: Record<string, number>;
  problems: string[];
}

export async function importData(env: Env, p: ImportPayload, dryRun: boolean): Promise<ImportResult> {
  if (!p?.source) throw new ToolError('source(取り込み元の名前)を入れてください');
  // 書き込む前に、まず書き込まずに全体を検証する(問題があれば家族の行も作らない)
  if (!dryRun) {
    const check = await importData(env, p, true);
    if (check.problems.length) return { ...check, dry_run: false };
  }
  const problems: string[] = [];
  const stmts: D1PreparedStatement[] = [];
  const counts: Record<string, number> = {};
  const bump = (k: string) => (counts[k] = (counts[k] ?? 0) + 1);

  // 家族: 名前で照合し、いなければ LINE なしの家族として作る
  const existing = (await env.DB.prepare(`SELECT id, name FROM members`).all<{ id: number; name: string }>()).results;
  const memberIds = new Map(existing.map((m) => [m.name, m.id]));
  for (const m of p.members ?? []) {
    if (memberIds.has(m.name)) continue;
    if (dryRun) { memberIds.set(m.name, -1); bump('members'); continue; }
    const r = await env.DB.prepare(`INSERT INTO members (name, role, status) VALUES (?, ?, 'active') RETURNING id`)
      .bind(m.name, m.role ?? 'parent').first<{ id: number }>();
    memberIds.set(m.name, r!.id);
    bump('members');
  }
  const who = (name: string | undefined, where: string): number | null => {
    if (!name) return null;
    const id = memberIds.get(name);
    if (id === undefined) { problems.push(`${where}: 家族「${name}」がいません(members に入れてください)`); return null; }
    return id;
  };
  const dept = (v: string | undefined, where: string, required = true): string | null | undefined => {
    try { return resolveDept(v, required); } catch (e) { problems.push(`${where}: ${(e as Error).message}`); return undefined; }
  };
  const checkDate = (v: string | undefined, re: RegExp, where: string) => {
    if (v && !re.test(v)) problems.push(`${where}: 日付の形式が違います「${v}」`);
  };

  (p.tasks ?? []).forEach((t, i) => {
    const w = `tasks[${i}]「${t.title}」`;
    const d = dept(t.department, w);
    checkDate(t.due_date, DATE, w);
    const status = t.status ?? 'open';
    if (!['open', 'done', 'cancelled'].includes(status)) problems.push(`${w}: status が不正です`);
    if (t.recurrence && !['daily', 'weekly', 'monthly', 'yearly'].includes(t.recurrence)) problems.push(`${w}: recurrence が不正です`);
    if (d === undefined) return;
    stmts.push(env.DB.prepare(
      `INSERT INTO tasks (title, department_id, assignee_id, due_date, status, recurrence, notes, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(t.title, d, who(t.assignee, w), t.due_date ?? null, status, t.recurrence ?? null, t.notes ?? null, p.source));
    bump('tasks');
  });

  (p.events ?? []).forEach((e, i) => {
    const w = `events[${i}]「${e.title}」`;
    const d = dept(e.department, w);
    checkDate(e.starts_at, DATETIME, w);
    checkDate(e.ends_at, DATETIME, w);
    if (d === undefined) return;
    const ids = (e.participants ?? []).map((n) => who(n, w)).filter((x): x is number => x != null);
    stmts.push(env.DB.prepare(
      `INSERT INTO events (title, department_id, starts_at, ends_at, location, for_all, driver_id, notes, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(e.title, d, eventTime(e.starts_at) ?? e.starts_at, eventTime(e.ends_at), e.location ?? null, ids.length ? 0 : 1, who(e.driver, w), e.notes ?? null, p.source));
    // 同じ batch(1つのトランザクション)の中なので、いちばん大きい id が今入れた予定
    for (const id of new Set(ids)) stmts.push(env.DB.prepare(`INSERT INTO event_participants (event_id, member_id) SELECT max(id), ? FROM events`).bind(id));
    bump('events');
  });

  (p.meeting_items ?? []).forEach((m, i) => {
    const w = `meeting_items[${i}]`;
    if (!['decision', 'topic'].includes(m.kind)) problems.push(`${w}: kind は decision か topic です`);
    const d = dept(m.department, w, false);
    checkDate(m.held_on, DATE, w);
    if (d === undefined) return;
    stmts.push(env.DB.prepare(
      `INSERT INTO meeting_items (kind, content, department_id, held_on, status, source) VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(m.kind, m.content, d, m.held_on ?? null, m.status ?? 'open', p.source));
    bump('meeting_items');
  });

  (p.documents ?? []).forEach((x, i) => {
    const w = `documents[${i}]「${x.title}」`;
    const d = dept(x.department, w);
    checkDate(x.expires_on, DATE, w);
    if (d === undefined) return;
    stmts.push(env.DB.prepare(
      `INSERT INTO documents (title, department_id, owner_id, expires_on, location, notes, source) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(x.title, d, who(x.owner, w), x.expires_on ?? null, x.location ?? null, x.notes ?? null, p.source));
    bump('documents');
  });

  (p.rules ?? []).forEach((r, i) => {
    const w = `rules[${i}]「${r.title}」`;
    const d = dept(r.department, w, false);
    if (d === undefined) return;
    stmts.push(env.DB.prepare(`INSERT INTO rules (kind, title, body, department_id, source) VALUES (?, ?, ?, ?, ?)`)
      .bind(r.kind ?? 'rule', r.title, r.body, d, p.source));
    bump('rules');
  });

  if (dryRun || problems.length) {
    return { dry_run: dryRun, written: false, counts, problems };
  }
  if (stmts.length) await env.DB.batch(stmts);
  return { dry_run: false, written: true, counts, problems };
}
