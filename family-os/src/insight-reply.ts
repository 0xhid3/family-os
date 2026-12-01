import type { Env } from './types';
import { describeNow } from './time';
import { agentTarget, postToAgent } from './agent-target';

// 家族が画面で提案にコメントしたら、頼み先(Grok などの家庭秘書。src/agent-target.ts)に Webhook で渡し、
// コメントを踏まえた返信を書いてもらう。家庭秘書は家族OSの MCP で add_insight_comment を as_secretary: true で呼んで書き戻す
// (書き戻したコメントは「家庭秘書」の名前で出る。member_id は NULL、author が「家庭秘書」)。
//
// 頼むときの acting_as は、コメントを書いた本人(親なら親、子なら子の権限で調べて答える)。
// 画面(via: 'web')のコメントだけを渡す。LINE の家庭秘書を通したコメントは、その会話の中で家庭秘書が答えているので渡さない。
// 家庭秘書が書いた返信は画面からは書けないので、ここに戻ってきて返信が返信を呼ぶことはない。
export const SECRETARY = '家庭秘書';
// 返信の書き方(提案へのコメント・メールのメモで同じ)
export const REPLY_FORMAT = '返信はスマホで読みやすく、Markdown で書く: 最初に1〜2文で答え、そのあと手順や項目があれば「1. 」「- 」で1行に1つずつ(①②のように1段落に続けて書かない)。段落のあいだは空行。期限・金額など大事なところだけ **太字**。出典は本文の該当箇所に [ページの名前](URL) の形で入れ、URL をそのまま書かない。最後の問いかけ(「タスクにしましょうか？」など)は別の段落に。全体で15行まで。';

export async function askAgentToReply(env: Env, insightId: number, commentId: number): Promise<void> {
  if (!(await agentTarget(env))) return;
  const ins = await env.DB.prepare(
    `SELECT i.id, i.title, i.summary, i.body, i.links, d.name AS department FROM insights i JOIN departments d ON d.id = i.department_id WHERE i.id = ?`,
  ).bind(insightId).first<{ id: number; title: string; summary: string | null; body: string | null; links: string | null; department: string }>();
  if (!ins) return;
  const comments = (await env.DB.prepare(
    `SELECT c.id, COALESCE(c.author, m.name) AS by, c.body, c.created_at FROM insight_comments c LEFT JOIN members m ON m.id = c.member_id
     WHERE c.insight_id = ? ORDER BY c.id`,
  ).bind(insightId).all<{ id: number; by: string | null; body: string; created_at: string }>()).results;
  const comment = comments.find((c) => c.id === commentId);
  if (!comment) return;
  // コメントを書いた本人として頼む(子のコメントで、親や管理者の権限を借りられないように)
  const actingAs = (await env.DB.prepare(
    `SELECT m.name FROM insight_comments c JOIN members m ON m.id = c.member_id WHERE c.id = ? AND m.status = 'active'`,
  ).bind(commentId).first<{ name: string }>())?.name;
  if (!actingAs) return;

  await postToAgent(env, {
    type: 'insight.comment',
    requested_by: '提案へのコメント',
    acting_as: actingAs,
    now: describeNow(),
    insight: { id: ins.id, department: ins.department, title: ins.title, summary: ins.summary, body: ins.body, links: ins.links ? JSON.parse(ins.links) : [] },
    comment,
    comments,
    instructions: [
      `MCP(family-os)の道具は、すべて acting_as を「${actingAs}」にして呼ぶ。`,
      `${comment.by ?? '家族'}さんが、家庭秘書の提案「${ins.title}」にコメントした(comment)。提案の中身(insight)とそれまでのやり取り(comments)を踏まえて、家庭秘書として返信を1つ書く。`,
      '質問には答え、足りないことは調べる(調べたら出典の URL を添える)。感想には短く応え、次にできることがあれば1つだけ添える。',
      'コメントが頼みごと(タスクにして・会議で話したい・予定に入れて など)なら、MCP(family-os)の道具でやってから、やったことを返信で伝える。',
      `返信は add_insight_comment を id: ${ins.id}、as_secretary: true で呼んで書く。話し言葉で、家族の名前は「さん」付けで呼ぶ。`,
      REPLY_FORMAT,
      'LINE には送らない。',
    ].join('\n'),
  });
}
