// 育児記録の取り込み(ぴよログの書き出しを scripts/piyolog-parse.mjs で JSON にしたもの)
//   POST /admin/import-baby  { member, reset, custom_kinds, events, growth, diaries }
//   - reset が true なら、その子の source='piyolog' の記録と、ぴよログから入れた成長の記録を先に消す(取り込み直し)
//   - 育児日記は、家族OSですでに書いた日は上書きしない。replace_diaries なら、前に取り込んだ日記(updated_by が空)は入れ替える
//   - 取り込んだ日記の updated_at はその日の夜(日本時間21時)にして、タイムラインで取り込んだ時刻に並ばないようにする
//   - 離乳食・おやつ・ごはんの中身は記録のメモとして残す(食材リストへは extract_foods のときだけ)
import type { Env } from './types';
import { ToolError } from './tools';
import { atFromMinute } from './time';

const GROWTH_NOTE = 'ぴよログから';
const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const KINDS = new Set(['breast', 'formula', 'pumped', 'solids', 'snack', 'meal', 'drink', 'sleep', 'wake', 'pee', 'poop', 'both', 'temp', 'cough', 'vomit', 'rash', 'injury', 'medicine', 'hospital', 'vaccine', 'bath', 'walk', 'pump', 'milestone', 'other', 'memo']);

export async function importBaby(env: Env, body: any) {
  const member = await env.DB.prepare(`SELECT id, name FROM members WHERE name = ? AND status = 'active'`).bind(String(body.member ?? '')).first<{ id: number; name: string }>();
  if (!member) throw new ToolError('member(子どもの名前)が見つかりません');
  const source = String(body.source ?? 'piyolog');

  if (body.reset) {
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM baby_logs WHERE member_id = ? AND source = ?`).bind(member.id, source),
      env.DB.prepare(`DELETE FROM growth_records WHERE member_id = ? AND notes = ?`).bind(member.id, GROWTH_NOTE),
    ]);
  }
  // 自分で作った種類
  const kindIds = new Map<string, number>();
  for (const label of (Array.isArray(body.custom_kinds) ? body.custom_kinds : []).slice(0, 50)) {
    const l = String(label).slice(0, 20);
    await env.DB.prepare(`INSERT INTO baby_kinds (label) VALUES (?) ON CONFLICT(label) DO UPDATE SET status = 'active'`).bind(l).run();
  }
  for (const k of (await env.DB.prepare(`SELECT id, label FROM baby_kinds`).all<{ id: number; label: string }>()).results) kindIds.set(k.label, k.id);

  const stmts: D1PreparedStatement[] = [];
  let skipped = 0;
  for (const e of Array.isArray(body.events) ? body.events : []) {
    let kind = String(e.kind ?? '');
    let customId: number | null = null;
    if (kind.startsWith('custom:')) { const id = kindIds.get(kind.slice(7)); if (!id) { skipped++; continue; } kind = 'custom'; customId = id; }
    else if (!KINDS.has(kind)) { skipped++; continue; }
    if (!AT.test(String(e.at))) { skipped++; continue; }
    const num = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
    const int = (v: unknown) => { const n = num(v); return n == null ? null : Math.round(n); };
    const text = e.text ? String(e.text).slice(0, 300) : null;
    stmts.push(env.DB.prepare(
      `INSERT INTO baby_logs (member_id, kind, custom_kind_id, at, amount_ml, left_min, right_min, value, text, note, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(member.id, kind, customId, atFromMinute(String(e.at)), int(e.amount_ml), int(e.left_min), int(e.right_min), num(e.value), text, e.note ? String(e.note).slice(0, 500) : null, source));
    // 食材リストは、書き出しの文が折り返しで切れて正しく分けられないことがあるので、頼まれたときだけ作る
    if (body.extract_foods && text && ['solids', 'snack', 'meal'].includes(kind)) {
      for (const f of [...new Set(text.split(/[、,，・\s]+/).map((x) => x.replace(/[！!。]+$/, '').trim()).filter((x) => x && x.length <= 20))].slice(0, 15)) {
        stmts.push(env.DB.prepare(`INSERT INTO baby_foods (member_id, food, first_on) VALUES (?, ?, ?) ON CONFLICT(member_id, food) DO UPDATE SET first_on = min(first_on, excluded.first_on)`)
          .bind(member.id, f, e.at.slice(0, 10)));
      }
    }
  }
  for (const g of Array.isArray(body.growth) ? body.growth : []) {
    const col = ['height_cm', 'weight_kg', 'head_cm', 'chest_cm', 'foot_cm'].find((k) => g[k] != null);
    if (!col || !/^\d{4}-\d{2}-\d{2}$/.test(String(g.date))) { skipped++; continue; }
    // created_at は測った日(タイムラインで取り込んだ時刻に並ばないように)
    stmts.push(env.DB.prepare(`INSERT INTO growth_records (member_id, measured_on, ${col}, notes, created_at) VALUES (?, ?, ?, ?, ?)`).bind(member.id, g.date, Number(g[col]), GROWTH_NOTE, `${g.date}T12:00:00+09:00`));
  }
  let diaries = 0;
  for (const d of Array.isArray(body.diaries) ? body.diaries : []) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.day)) || !d.body) continue;
    const at = `${d.day}T21:00:00+09:00`;
    stmts.push(body.replace_diaries
      ? env.DB.prepare(`INSERT INTO baby_diary (member_id, day, body, updated_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(member_id, day) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at WHERE baby_diary.updated_by IS NULL`).bind(member.id, d.day, String(d.body).slice(0, 5000), at)
      : env.DB.prepare(`INSERT OR IGNORE INTO baby_diary (member_id, day, body, updated_at) VALUES (?, ?, ?, ?)`).bind(member.id, d.day, String(d.body).slice(0, 5000), at));
    diaries++;
  }
  for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
  return { ok: true, member: member.name, statements: stmts.length, diaries, skipped };
}
