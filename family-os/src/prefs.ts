// 人ごとの設定: 通知をどう出すか・タイムラインの「すべて」に何を出すか。
// 設定は本人だけが変えられる(画面の「通知とタイムライン」、LINE の家庭秘書)。行がなければ下の既定で動く。
import type { Env, Member, ToolSpec } from './types';
import { ToolError, type Handler, S, str } from './toolkit';
import { sqlNow } from './time';

export type NotifyLevel = 'push' | 'bell' | 'off';
const LEVELS: NotifyLevel[] = ['push', 'bell', 'off'];
const LEVEL_LABEL: Record<NotifyLevel, string> = { push: '端末にも届ける', bell: 'ベルだけ', off: '出さない' };

// 通知の種類。parentOnly は親にしか出ない種類(子の設定画面には出さない)
export const NOTIFY_KINDS: { kind: string; label: string; note: string; def: NotifyLevel; parentOnly?: boolean; adminOnly?: boolean }[] = [
  { kind: 'digest', label: '朝のまとめ', note: '毎朝7時。今日までのタスク・今日の予定(メモの段取りも)など。家族の LINE グループには、この設定とは別に毎朝届きます', def: 'push' },
  { kind: 'plan', label: '明日の段取り', note: '毎晩20時。明日の予定のうち、メモに段取り(だれが何時に何をするか)を書いたものを、メモごと。メモのある予定がない日は届きません', def: 'push', parentOnly: true },
  { kind: 'reminder', label: 'リマインド', note: '時刻を決めて頼んだリマインド', def: 'push' },
  { kind: 'task_assigned', label: '任されたタスク', note: 'ほかの人がタスクの担当にしたとき', def: 'push' },
  { kind: 'task_comment', label: 'タスクへのコメント', note: '自分が担当か自分が依頼したタスクに、ほかの人がコメントしたとき', def: 'push' },
  { kind: 'task_done', label: 'タスクの完了報告', note: '自分が依頼したタスク(担当のタスク)を、ほかの人が完了にしたとき', def: 'push' },
  { kind: 'task_update', label: 'タスクの変更', note: '自分が依頼したか担当のタスクの、着手・期限の変更・担当の変更・中止・やり直しを、ほかの人がしたとき', def: 'push' },
  { kind: 'task_overdue', label: '依頼したタスクの遅れ', note: '毎朝7時。ほかの人に頼んだタスクが期限を過ぎたとき(期限ごとに1回)', def: 'push' },
  { kind: 'comment', label: 'タイムラインのコメント', note: '予定・記録・アルバム・写真・提案などに家族がコメントしたとき(タスクへのコメントは上の設定)', def: 'push' },
  { kind: 'mention', label: 'メンション', note: 'コメントや返信で、家族が「@自分の名前」と呼んだとき', def: 'push' },
  { kind: 'like', label: 'いいね', note: '自分が作った予定・記録・写真などに家族がいいねしたとき', def: 'push' },
  { kind: 'baby_rhythm', label: 'お昼寝・寝かしつけの時間帯', note: '育児記録のいつもの流れから、お昼寝や寝かしつけの時間帯に入るころ(保育園の時間中、今日もう寝た記録があるとき、丸1日記録がないときは届きません)', def: 'push', parentOnly: true },
  { kind: 'event_assigned', label: '予定に入れられた', note: 'ほかの人が予定の参加者や送迎の担当にしたとき', def: 'off' },
  { kind: 'album_month', label: 'アルバムのふりかえり', note: '月のはじめに、前の月に残した写真・動画をまとめて', def: 'push' },
  { kind: 'insight', label: '新しい提案', note: '家庭秘書の調べ物・提案が届いたとき', def: 'off' },
  { kind: 'request_decided', label: '申請の結果', note: '自分の申請が承認・却下されたとき', def: 'push' },
  { kind: 'request', label: '申請', note: '家族が申請を出したとき', def: 'push', parentOnly: true },
  { kind: 'mail', label: 'メール', note: '家族のアドレスにメールが届いたとき', def: 'push', parentOnly: true },
  { kind: 'nursery', label: '保育園の日誌', note: 'ポピンズのメモリーを読み取れなかったとき(ログインできない・ID とパスワードがまだない)', def: 'push', parentOnly: true },
  { kind: 'member_pending', label: '家族の登録', note: '知らない人が LINE で登録を求めたとき', def: 'push', parentOnly: true },
  { kind: 'routine_dispatch_failed', label: 'ルーティンの失敗', note: 'ルーティンを頼み先(Grok など)に頼めなかったとき', def: 'push', adminOnly: true },
];
const KIND_DEF = new Map(NOTIFY_KINDS.map((k) => [k.kind, k.def]));

// タイムラインのタブ(src/web.ts の TIMELINE_PARTS と同じ名前)
export const FEED_GROUPS: { group: string; label: string; parentOnly?: boolean }[] = [
  { group: 'insights', label: '提案' },
  { group: 'tasks', label: 'タスク' },
  { group: 'events', label: '予定' },
  { group: 'records', label: '記録' },
  { group: 'album', label: 'アルバム' },
  { group: 'family', label: '会議・申請' },
  { group: 'mail', label: 'メール', parentOnly: true },
  { group: 'documents', label: '書類', parentOnly: true },
];

// 通知の出し方。種類が一覧にないもの(テストの通知など)は、いつも端末にも届ける
export async function notifyLevels(env: Env, memberIds: number[], kind: string): Promise<Map<number, NotifyLevel>> {
  const def = KIND_DEF.get(kind) ?? 'push';
  const out = new Map<number, NotifyLevel>(memberIds.map((id) => [id, def]));
  if (!KIND_DEF.has(kind) || !memberIds.length) return out;
  const rows = (await env.DB.prepare(
    `SELECT member_id, value FROM member_prefs WHERE key = ? AND member_id IN (${memberIds.map(() => '?').join(',')})`,
  ).bind(`notify:${kind}`, ...memberIds).all<{ member_id: number; value: string }>()).results;
  for (const r of rows) if ((LEVELS as string[]).includes(r.value)) out.set(r.member_id, r.value as NotifyLevel);
  return out;
}

// タイムラインの「すべて」から外したタブ
export async function hiddenFeedGroups(env: Env, memberId: number): Promise<Set<string>> {
  const rows = (await env.DB.prepare(`SELECT key FROM member_prefs WHERE member_id = ? AND key LIKE 'feed:%' AND value = 'off'`)
    .bind(memberId).all<{ key: string }>()).results;
  return new Set(rows.map((r) => r.key.slice(5)));
}

const visibleKinds = (m: Member) => NOTIFY_KINDS.filter((k) => (!k.parentOnly || m.role === 'parent') && (!k.adminOnly || (m.role === 'parent' && !!m.is_admin)));
const visibleGroups = (m: Member) => FEED_GROUPS.filter((g) => !g.parentOnly || m.role === 'parent');

export const prefToolSpecs: ToolSpec[] = [
  {
    name: 'get_prefs',
    description: '自分の通知とタイムラインの設定を見る。通知は種類ごとに push(端末にも届ける)・bell(ベルだけ)・off(出さない)。タイムラインはタブごとに「すべて」に出すか。',
    parameters: S({}),
  },
  {
    name: 'set_pref',
    description: '自分の通知かタイムラインの設定を変える(本人の分だけ)。通知: notify に種類(digest・plan・reminder・task_assigned・task_comment・task_done・task_update・task_overdue・comment・mention・like・baby_rhythm・event_assigned・insight・request_decided・request・mail・member_pending)と level(push・bell・off)。タイムライン: feed にタブ(insights・tasks・events・records・album・family・mail・documents)と show(true/false)。',
    parameters: S({
      notify: str('通知の種類'),
      level: { type: 'string', enum: LEVELS, description: 'push=端末にも届ける・bell=ベルだけ・off=出さない' },
      feed: str('タイムラインのタブ'),
      show: { type: 'boolean', description: 'タイムラインの「すべて」に出すか' },
    }),
  },
];

export const prefHandlers: Record<string, Handler> = {
  async get_prefs(ctx) {
    const kinds = visibleKinds(ctx.me), groups = visibleGroups(ctx.me);
    const levels = new Map<string, NotifyLevel>();
    for (const k of kinds) levels.set(k.kind, (await notifyLevels(ctx.env, [ctx.me.id], k.kind)).get(ctx.me.id)!);
    const hidden = await hiddenFeedGroups(ctx.env, ctx.me.id);
    return {
      levels: LEVELS.map((l) => ({ level: l, label: LEVEL_LABEL[l] })),
      notify: kinds.map((k) => ({ kind: k.kind, label: k.label, note: k.note, level: levels.get(k.kind), default: k.def })),
      feed: groups.map((g) => ({ group: g.group, label: g.label, show: !hidden.has(g.group) })),
    };
  },

  async set_pref(ctx, a) {
    if (a.notify) {
      const k = visibleKinds(ctx.me).find((x) => x.kind === a.notify);
      if (!k) throw new ToolError('その通知の種類はありません');
      if (!(LEVELS as string[]).includes(a.level)) throw new ToolError('level は push・bell・off のどれかです');
      await put(ctx.env, ctx.me.id, `notify:${k.kind}`, a.level);
      return { ok: true, notify: k.kind, level: a.level, label: `${k.label}: ${LEVEL_LABEL[a.level as NotifyLevel]}` };
    }
    if (a.feed) {
      const g = visibleGroups(ctx.me).find((x) => x.group === a.feed);
      if (!g) throw new ToolError('そのタブはありません');
      if (typeof a.show !== 'boolean') throw new ToolError('show は true か false です');
      await put(ctx.env, ctx.me.id, `feed:${g.group}`, a.show ? 'on' : 'off');
      return { ok: true, feed: g.group, show: a.show };
    }
    throw new ToolError('notify と level、または feed と show を入れてください');
  },
};

async function put(env: Env, memberId: number, key: string, value: string) {
  await env.DB.prepare(
    `INSERT INTO member_prefs (member_id, key, value) VALUES (?, ?, ?)
     ON CONFLICT (member_id, key) DO UPDATE SET value = excluded.value, updated_at = ${sqlNow()}`,
  ).bind(memberId, key, value).run();
}
