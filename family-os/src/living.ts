// 暮らしの道具: 買い物・住まいの期限(防災の備え・交換や点検・保証・契約の更新)
//   買い物は暮らし部門のタスク(kind = 'shopping')として持つ。タスクの一覧やリマインドにもそのまま出る。家族みんなが使える
//   住まいの期限は、見るのと「済み」はみんな、足す・直すのは親だけ
//   (献立の機能はやめた。meals の表は残っているが使わない)
import type { ToolSpec } from './types';
import { addDays, todayJST } from './time';
import { likeContains } from './like';
import { ToolError, type Ctx, type Handler, requireParent, isParent, update, getRow, col, S, str, int, DATE } from './toolkit';

const bool = (d: string) => ({ type: 'boolean', description: d });
const text = (v: unknown, max = 500) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, max));
const ymd = (v: unknown, what: string): string | null => {
  if (v == null || v === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw new ToolError(`${what}は YYYY-MM-DD で入れてください`);
  return String(v);
};
export function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

export const HOME_KINDS: Record<string, string> = { stock: '防災の備え', maintenance: '交換・点検', warranty: '保証', contract: '契約の更新', other: 'その他' };

export const livingToolSpecs: ToolSpec[] = [
  // ───────── 買い物 ─────────
  {
    name: 'list_shopping',
    description: '買い物リストを見る(家族みんな)。買い物は暮らし部門のタスク(買い物の印つき)。既定ではまだ買っていないもの。include_bought で直近7日に買ったものも出す。',
    parameters: S({ store: str('お店で絞る'), include_bought: bool('買ったものも出す') }),
  },
  {
    name: 'add_shopping',
    description: '買い物リストに足す(家族みんな)。暮らし部門のタスク(買い物の印つき)として入る。「牛乳と卵買っといて」なら items に [{"name":"牛乳"},{"name":"卵"}]。量や銘柄は note、お店は store、期限は due_date、担当は assignee。同じ名前でまだ買っていないものがあれば足さない。',
    parameters: S({
      items: { type: 'array', description: '買うもの', items: { type: 'object', properties: { name: { type: 'string', description: '牛乳 など' }, note: { type: 'string', description: '量・銘柄' }, store: { type: 'string', description: 'お店' } }, required: ['name'] } },
      store: str('お店(全部に付ける)'), due_date: str('いつまでに YYYY-MM-DD(全部に付ける)'), assignee: str('担当(家族の名前)'),
    }, ['items']),
  },
  {
    name: 'check_shopping',
    description: '買ったものを済みにする(家族みんな)。ids(タスクの id)か names(名前)で指定。undo で戻す。remove で取り消す(間違えて足したとき)。',
    parameters: S({
      ids: { type: 'array', items: { type: 'integer' }, description: '買い物の id' }, names: { type: 'array', items: { type: 'string' }, description: '名前(「牛乳」など)' },
      undo: bool('買っていないに戻す'), remove: bool('リストから取り消す'),
    }),
  },
  {
    name: 'get_residence',
    description: '今の住まい(住所・郵便番号・建物と部屋・入居日・管理会社と連絡先・メモ)を返す(家族みんな)。親には暮らしの書類(契約書の保管場所など)も返す。「住所なんだっけ」「管理会社の電話は？」に使う。',
    parameters: S({}),
  },
  {
    name: 'set_residence',
    description: '今の住まいの情報を入れる・直す(親だけ)。引っ越したら moved true で、前の住まいを過去にして新しく作る。',
    parameters: S({
      postal_code: str('郵便番号'), address: str('住所(都道府県から番地まで)'), building: str('建物名・部屋番号'), moved_in_on: DATE('入居日'),
      manager: str('管理会社・大家'), manager_contact: str('連絡先'), notes: str('メモ(ゴミの日・駐輪場 など)'), moved: bool('引っ越した(新しい住まいとして作る)'),
    }),
  },
  // ───────── 住まいの期限 ─────────
  {
    name: 'list_home_items',
    description: '住まいの期限を見る(家族みんな): 防災の備え(stock)・交換や点検(maintenance)・保証(warranty)・契約の更新(contract)。期限の近い順。',
    parameters: S({ kind: { type: 'string', enum: Object.keys(HOME_KINDS) }, include_done: bool('済み・しまったものも出す') }),
  },
  {
    name: 'add_home_item',
    description: '住まいの期限を足す(親だけ)。例: 保存水の賞味期限、エアコンのフィルター掃除(cycle_months: 1)、冷蔵庫の保証(warranty)、火災保険の更新(contract)。くり返すものは cycle_months を入れると、済みにしたとき次の日が進む。',
    parameters: S({
      kind: { type: 'string', enum: Object.keys(HOME_KINDS) }, name: str('なに(保存水 2L×6本 など)'), due_on: DATE('期限・次の日'), cycle_months: int('くり返す間隔(月)'),
      place: str('どこにあるか'), note: str('メモ(型番・連絡先・更新の手続き など)'),
    }, ['kind', 'name']),
  },
  {
    name: 'update_home_item',
    description: '住まいの期限を直す・済みにする。done を true にすると済み(くり返すものは次の日が cycle_months だけ進む)。済みにするのは家族みんな、ほかの変更は親だけ。',
    parameters: S({
      id: int('id'), done: bool('済みにする'), done_on: DATE('済ませた日(既定は今日)'), name: str('なに'), due_on: DATE('期限・次の日'), cycle_months: int('くり返す間隔(月)'),
      place: str('どこに'), note: str('メモ'), status: { type: 'string', enum: ['active', 'done', 'archived'] },
    }, ['id']),
  },
];

async function openShopping(ctx: Ctx) {
  return (await ctx.env.DB.prepare(`SELECT id, title AS name FROM tasks WHERE kind = 'shopping' AND status = 'open'`).all<{ id: number; name: string }>()).results;
}

export const livingHandlers: Record<string, Handler> = {
  async list_shopping(ctx, a) {
    const where = [a.include_bought ? `(t.status = 'open' OR (t.status = 'done' AND t.completed_at >= ?))` : `t.status = 'open'`];
    const binds: unknown[] = a.include_bought ? [new Date(Date.now() - 7 * 86400000).toISOString()] : [];
    if (a.store) { where.push(`t.notes LIKE ?`); binds.push(likeContains(String(a.store))); }
    return (await ctx.env.DB.prepare(
      `SELECT t.id, t.title AS name, t.notes AS note, CASE t.status WHEN 'done' THEN 'bought' ELSE 'open' END AS status, t.completed_at AS bought_at,
         t.due_date, ${col('t.assignee_id', 'assignee')}, ${col('t.created_by', 'added_by')}, t.created_at
       FROM tasks t WHERE t.kind = 'shopping' AND ${where.join(' AND ')} ORDER BY t.status = 'done', t.created_at`,
    ).bind(...binds).all()).results;
  },

  async add_shopping(ctx, a) {
    const list = (Array.isArray(a.items) ? a.items : [a.items]).filter(Boolean).slice(0, 50)
      .map((x: any) => (typeof x === 'string' ? { name: x } : x))
      .map((x: any) => ({ name: text(x.name, 60), note: [text(x.note, 100), text(x.store ?? a.store, 40) && `${text(x.store ?? a.store, 40)}で`].filter(Boolean).join(' ') || null }))
      .filter((x: any) => x.name);
    if (!list.length) throw new ToolError('買うものを入れてください');
    const due = ymd(a.due_date, 'due_date');
    const assignee = a.assignee ? await ctx.env.DB.prepare(`SELECT id FROM members WHERE name = ? AND status = 'active'`).bind(String(a.assignee)).first<{ id: number }>() : null;
    if (a.assignee && !assignee) throw new ToolError(`家族が見つかりません: ${a.assignee}`);
    const have = new Set((await openShopping(ctx)).map((r) => r.name));
    const added: string[] = [], skipped: string[] = [];
    for (const x of list) {
      if (have.has(x.name)) { skipped.push(x.name); continue; }
      await ctx.env.DB.prepare(`INSERT INTO tasks (title, department_id, assignee_id, due_date, notes, kind, created_by) VALUES (?, 'living', ?, ?, ?, 'shopping', ?)`)
        .bind(x.name, assignee?.id ?? null, due, x.note, ctx.me.id).run();
      have.add(x.name); added.push(x.name);
    }
    return { ok: true, added, already_on_list: skipped };
  },

  async check_shopping(ctx, a) {
    const ids = new Set<number>((Array.isArray(a.ids) ? a.ids : []).map(Number).filter(Number.isFinite));
    if (Array.isArray(a.names) && a.names.length) {
      const pool = a.undo
        ? (await ctx.env.DB.prepare(`SELECT id, title AS name FROM tasks WHERE kind = 'shopping' AND status = 'done' ORDER BY completed_at DESC LIMIT 200`).all<{ id: number; name: string }>()).results
        : await openShopping(ctx);
      const missing: string[] = [];
      for (const n of a.names.map((x: unknown) => String(x).trim())) {
        const hit = pool.find((r) => r.name === n) ?? pool.find((r) => r.name.includes(n) || n.includes(r.name));
        if (hit) ids.add(hit.id); else missing.push(n);
      }
      if (!ids.size) throw new ToolError(`リストに見つかりません: ${missing.join('、')}`);
    }
    if (!ids.size) throw new ToolError('ids か names で指定してください');
    const q = a.remove
      ? `UPDATE tasks SET status = 'cancelled' WHERE id = ? AND kind = 'shopping'`
      : a.undo ? `UPDATE tasks SET status = 'open', completed_at = NULL WHERE id = ? AND kind = 'shopping'`
        : `UPDATE tasks SET status = 'done', completed_at = ? WHERE id = ? AND kind = 'shopping' AND status = 'open'`;
    const now = new Date().toISOString();
    await ctx.env.DB.batch([...ids].map((id) => (a.remove || a.undo ? ctx.env.DB.prepare(q).bind(id) : ctx.env.DB.prepare(q).bind(now, id))));
    return { ok: true, count: ids.size };
  },

  async get_residence(ctx) {
    const home = await ctx.env.DB.prepare(
      `SELECT id, label, postal_code, address, building, moved_in_on, manager, manager_contact, notes, ${col('updated_by', 'updated_by')}, updated_at FROM residences WHERE status = 'current' ORDER BY id DESC LIMIT 1`,
    ).first();
    // 書類は親だけが見られる(子には住所と管理会社だけ)
    if (!isParent(ctx)) return { residence: home ?? null, documents: [] };
    const documents = (await ctx.env.DB.prepare(
      `SELECT id, title, location, expires_on, notes FROM documents WHERE department_id = (SELECT id FROM departments WHERE name = '暮らし') ORDER BY expires_on IS NULL, expires_on, id`,
    ).all()).results;
    return { residence: home ?? null, documents };
  },

  async set_residence(ctx, a) {
    requireParent(ctx, '住まいの登録');
    const fields = ['postal_code', 'address', 'building', 'moved_in_on', 'manager', 'manager_contact', 'notes'];
    const v: Record<string, unknown> = {};
    for (const k of fields) if (a[k] !== undefined) v[k] = k === 'moved_in_on' ? ymd(a[k], '入居日') : text(a[k], k === 'notes' ? 2000 : 300);
    const cur = await ctx.env.DB.prepare(`SELECT id FROM residences WHERE status = 'current' ORDER BY id DESC LIMIT 1`).first<{ id: number }>();
    if (cur && a.moved) await ctx.env.DB.prepare(`UPDATE residences SET status = 'past' WHERE id = ?`).bind(cur.id).run();
    if (cur && !a.moved) {
      if (!Object.keys(v).length) throw new ToolError('直す項目を入れてください');
      await update(ctx.env, 'residences', cur.id, { ...v, updated_by: ctx.me.id, updated_at: new Date().toISOString().replace('T', ' ').slice(0, 19) });
      return { ok: true, id: cur.id };
    }
    const keys = Object.keys(v);
    const r = await ctx.env.DB.prepare(
      `INSERT INTO residences (${[...keys, 'updated_by'].join(', ')}) VALUES (${[...keys, 'updated_by'].map(() => '?').join(', ')}) RETURNING id`,
    ).bind(...keys.map((k) => v[k]), ctx.me.id).first<{ id: number }>();
    return { ok: true, id: r!.id };
  },

  async list_home_items(ctx, a) {
    const where = [a.include_done ? `1` : `h.status = 'active'`], binds: unknown[] = [];
    if (a.kind) { where.push('h.kind = ?'); binds.push(String(a.kind)); }
    const today = todayJST();
    const rows = (await ctx.env.DB.prepare(
      `SELECT h.id, h.kind, h.name, h.place, h.due_on, h.cycle_months, h.last_done_on, h.note, h.status FROM home_items h
       WHERE ${where.join(' AND ')} ORDER BY h.status <> 'active', h.due_on IS NULL, h.due_on, h.id`,
    ).bind(...binds).all<any>()).results;
    return rows.map((r) => ({
      ...r, kind_label: HOME_KINDS[r.kind],
      state: r.status !== 'active' || !r.due_on ? null : r.due_on < today ? 'overdue' : r.due_on <= addDays(today, 30) ? 'soon' : 'later',
    }));
  },

  async add_home_item(ctx, a) {
    requireParent(ctx, '住まいの期限の登録');
    if (!HOME_KINDS[a.kind]) throw new ToolError('kind は stock・maintenance・warranty・contract・other のどれかです');
    const name = text(a.name, 100);
    if (!name) throw new ToolError('なにかを入れてください');
    const cycle = a.cycle_months != null && a.cycle_months !== '' ? Math.max(1, Math.round(Number(a.cycle_months))) : null;
    const due = ymd(a.due_on, '期限') ?? (cycle ? addMonths(todayJST(), cycle) : null);
    const r = await ctx.env.DB.prepare(
      `INSERT INTO home_items (kind, name, place, due_on, cycle_months, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(a.kind, name, text(a.place, 100), due, cycle, text(a.note, 1000), ctx.me.id).first<{ id: number }>();
    return { ok: true, id: r!.id, due_on: due };
  },

  async update_home_item(ctx, a) {
    const row = await getRow<any>(ctx.env, 'home_items', a.id);
    const f: Record<string, unknown> = {};
    if (a.done) {
      const on = ymd(a.done_on, '済ませた日') ?? todayJST();
      f.last_done_on = on;
      if (row.cycle_months) f.due_on = addMonths(on, row.cycle_months); else f.status = 'done';
    }
    const edits = ['name', 'due_on', 'cycle_months', 'place', 'note', 'status'].filter((k) => a[k] !== undefined);
    if (edits.length) {
      requireParent(ctx, '住まいの期限の変更');
      for (const k of edits) f[k] = k === 'due_on' ? ymd(a.due_on, '期限') : k === 'cycle_months' ? (a.cycle_months ? Math.max(1, Math.round(Number(a.cycle_months))) : null) : a[k];
    }
    await update(ctx.env, 'home_items', a.id, f);
    return { ok: true, due_on: f.due_on ?? row.due_on, status: f.status ?? row.status };
  },
};
