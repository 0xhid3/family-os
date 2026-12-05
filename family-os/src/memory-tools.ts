import type { Env, ToolSpec } from './types';
import { type Handler, requireParent, S, DATE, ageLabel } from './toolkit';
import { dayAfter, todayJST } from './time';

// 思い出: 「半年前の今日」「1年前の今日」… にアルバムに撮った写真と、その日の育児日記・予定を集める。
// ルーティン(家庭秘書)が読んで、思い出の投稿にする。写真は complete_routine の photo_ids でカードに出せる
// (提案の画像は GET /api/insights/<id>/image が、その写真のサムネイルを出す。src/insight-image.ts)

// n か月前の同じ日(その月に同じ日がなければ月末)
function monthsBefore(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const total = y * 12 + (m - 1) - n;
  const yy = Math.floor(total / 12), mm = total % 12;
  const last = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
  return `${String(yy).padStart(4, '0')}-${String(mm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

type Moment = { label: string; date: string };
// 見る日: 半年前と、1年前・2年前…(写真がある一番古い年まで)
async function moments(env: Env, today: string): Promise<Moment[]> {
  const oldest = (await env.DB.prepare(`SELECT substr(taken_at, 1, 4) AS y FROM photos WHERE status = 'ready' AND taken_at IS NOT NULL ORDER BY taken_at LIMIT 1`).first<{ y: string | null }>())?.y;
  const out: Moment[] = [{ label: '半年前', date: monthsBefore(today, 6) }];
  const years = oldest ? Math.min(Number(today.slice(0, 4)) - Number(oldest), 30) : 0;
  for (let n = 1; n <= years; n++) out.push({ label: `${n}年前`, date: monthsBefore(today, 12 * n) });
  return out;
}

export const memoryToolSpecs: ToolSpec[] = [
  {
    name: 'get_memories',
    description: '思い出(親だけ)。今日から見て半年前・1年前・2年前…の同じ日に、アルバムに撮った写真(撮影日で探す)・育児日記・予定を返す。何もない日は返さない。'
      + '写真は id をそのまま complete_routine / post_insight の photo_ids に入れると、提案のカードに写真が出る。ages はその日の子どもの年齢。',
    parameters: S({ date: DATE('この日を「今日」として見る(省略で今日)') }),
  },
];

export const memoryHandlers: Record<string, Handler> = {
  async get_memories(ctx, a) {
    requireParent(ctx, '思い出');
    const env = ctx.env;
    const today = /^\d{4}-\d{2}-\d{2}$/.test(String(a.date ?? '')) ? String(a.date) : todayJST();
    const kids = (await env.DB.prepare(`SELECT name, birth_date FROM members WHERE status = 'active' AND role = 'child' AND birth_date IS NOT NULL`).all<{ name: string; birth_date: string }>()).results;
    const out = [];
    for (const m of await moments(env, today)) {
      const [photos, diary, events] = await Promise.all([
        env.DB.prepare(
          `SELECT p.id, p.album_id, a.title AS album, p.kind, p.taken_at, p.caption, (SELECT name FROM members WHERE id = p.uploaded_by) AS by,
             (SELECT COALESCE(sum(taps), 0) FROM photo_likes WHERE photo_id = p.id) AS likes, (SELECT count(*) FROM photo_comments WHERE photo_id = p.id) AS comments
           FROM photos p JOIN albums a ON a.id = p.album_id
           WHERE p.status = 'ready' AND p.taken_at >= ? AND p.taken_at < ? ORDER BY likes DESC, comments DESC, p.taken_at, p.id LIMIT 12`,
        ).bind(m.date, dayAfter(m.date)).all(),
        env.DB.prepare(
          `SELECT m.name AS child, d.body FROM baby_diary d JOIN members m ON m.id = d.member_id WHERE d.day = ? AND d.body IS NOT NULL AND trim(d.body) <> ''`,
        ).bind(m.date).all(),
        env.DB.prepare(
          `SELECT title, starts_at, location FROM events WHERE starts_at >= ? AND starts_at < ? AND department_id <> 'finance' AND kind IS NULL ORDER BY starts_at LIMIT 10`,
        ).bind(m.date, dayAfter(m.date)).all(),
      ]);
      if (!photos.results.length && !diary.results.length && !events.results.length) continue;
      out.push({
        ...m,
        ages: kids.filter((k) => k.birth_date <= m.date).map((k) => `${k.name} ${ageLabel(k.birth_date, m.date)}`),
        photos: photos.results.map((p: any) => ({ ...p, link: `#/albums/${p.album_id}/${p.id}` })),
        diary: diary.results,
        events: events.results,
      });
    }
    return {
      today,
      note: out.length ? 'photos は「いいね」とコメントの多い順。' : '思い出になる写真・日記・予定がありません。',
      memories: out,
    };
  },
};
