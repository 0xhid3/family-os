import type { Env, Member, ToolSpec } from './types';
import { familyProfile, requireParent, ToolError, type Handler } from './toolkit';
import { describeNow } from './time';
import { agentTarget, postToAgent } from './agent-target';

// 家族会議を録音して、文字起こしから議事録を作る(画面の「家族経営 › 議事録」)。
//
//   1. 画面が録音を30秒ずつに区切り、16kHz の WAV にして POST /api/minutes/transcribe に送る(multipart。前の区切りの終わりも本文で)
//      → Cloudflare Workers AI の Whisper(@cf/openai/whisper-large-v3-turbo)で文字にして返す。音声は残さない
//   2. 終わったら、文字起こしの全文を POST /api/minutes/draft に送る
//      → 頼み先(家庭秘書。src/agent-target.ts)があれば Webhook(type: minutes.draft)で頼み、家庭秘書が submit_minutes_draft で返す。
//        画面は GET /api/minutes/drafts/:id を数秒ごとに見に来る。頼めなかったとき・返ってこないとき(direct: true)は、
//        ここで Workers AI(@cf/openai/gpt-oss-120b)が議事録の下書き(題・本文・決めたこと・次に話すこと・やること)を作って返す
//   3. 画面で下書きを直してから、add_minutes で残す(文字起こしの全文も transcript に入れる)
//
// 使えるのは親だけ(議事録を残せるのが親だけなので)。
const MODEL = '@cf/openai/whisper-large-v3-turbo';
const MAX_AUDIO = 4 * 1024 * 1024;   // 30秒の 16kHz モノラル WAV は約1MB
// 無音のときに Whisper が書きがちな決まり文句
const HALLUCINATION = /^(ご視聴ありがとうございました|ご清聴ありがとうございました|チャンネル登録(をお願いします|よろしくお願いします)?|おやすみなさい)[。.!！]*$/;

function b64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function handleMinutesAudioApi(req: Request, env: Env, me: Member, path: string): Promise<Response | null> {
  const bad = (msg: string, status = 400) => Response.json({ error: msg }, { status });
  const dm = path.match(/^\/api\/minutes\/drafts\/(\d+)$/);
  if (req.method === 'GET' && dm) return me.role === 'parent' ? draftStatus(env, Number(dm[1])) : bad('議事録を作れるのは親だけです', 403);
  if (req.method !== 'POST' || (path !== '/api/minutes/transcribe' && path !== '/api/minutes/draft')) return null;
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return bad('forbidden', 403);
  if (me.role !== 'parent') return bad('議事録を作れるのは親だけです', 403);

  if (path === '/api/minutes/transcribe') {
    if (!env.AI) return bad('文字起こし(Workers AI)がつながっていません', 503);
    // 音声(audio)と、前の区切りの終わり(prev)を multipart で受ける。prev は会話の中身なので URL には載せない(URL はログに残る)
    const type = (req.headers.get('content-type') ?? '').split(';')[0].trim();
    if (type !== 'multipart/form-data' || Number(req.headers.get('content-length') ?? 0) > MAX_AUDIO + 64 * 1024) return bad('音声を送ってください', 415);
    const form = await req.formData().catch(() => null);
    const audio = form?.get('audio');
    if (!audio || typeof audio === 'string' || !audio.type.startsWith('audio/')) return bad('音声を送ってください', 415);
    const buf = await audio.arrayBuffer();
    if (!buf.byteLength || buf.byteLength > MAX_AUDIO) return bad('音声は4MBまでに区切って送ってください', 413);
    // 前の区切りの終わりを渡すと、言葉のつながりがよくなる
    const prev = String(form?.get('prev') ?? '').slice(-120);
    try {
      const out = await env.AI.run(MODEL, { audio: b64(buf), task: 'transcribe', language: 'ja', vad_filter: true, ...(prev ? { initial_prompt: prev } : {}) }) as { text?: string };
      const text = String(out?.text ?? '').trim();
      return Response.json({ text: HALLUCINATION.test(text) ? '' : text });
    } catch (e) {
      console.error('transcribe failed', e);
      return bad(`文字起こしに失敗しました: ${String(e).slice(0, 120)}`, 502);
    }
  }

  // 下書き: 既定では Cloudflare の中(Workers AI)で作る。画面で「頼み先の AI にまとめてもらう」を選んだとき(via_agent)だけ、
  // 頼み先(家庭秘書)に Webhook で頼む(会話の全文が外の AI に送られるため)。頼めなかった・返ってこなかったときもここで作る
  const b = (await req.json().catch(() => ({}))) as { transcript?: string; held_on?: string; attendees?: string; direct?: boolean; via_agent?: boolean };
  const transcript = String(b.transcript ?? '').trim().slice(0, 100000);
  if (transcript.length < 10) return bad('文字起こしが短すぎます');
  const heldOn = /^\d{4}-\d{2}-\d{2}$/.test(String(b.held_on)) ? String(b.held_on) : null;
  const attendees = b.attendees ? String(b.attendees).slice(0, 200) : null;
  const rules = await draftRules(env, heldOn, attendees);
  if (b.via_agent === true && !b.direct && (await agentTarget(env))) {
    const row = await env.DB.prepare(`INSERT INTO minutes_drafts (held_on, attendees, transcript, created_by) VALUES (?, ?, ?, ?) RETURNING id`)
      .bind(heldOn, attendees, transcript, me.id).first<{ id: number }>();
    try {
      await askAgentForDraft(env, row!.id, transcript, rules);
      return Response.json({ waiting: true, id: row!.id });
    } catch (e) {
      console.error('minutes draft webhook failed', e);
      await env.DB.prepare(`UPDATE minutes_drafts SET status = 'failed', updated_at = datetime('now') WHERE id = ?`).bind(row!.id).run();
    }
  }
  const user = `文字起こし:\n${transcript}`;
  const system = `あなたは家族会議の書記です。家族会議の録音の文字起こしから、議事録の下書きを作り、${TOOL.name} を1回だけ呼んで渡します。\n${rules}`;
  // 家庭秘書がいないとき・頼めなかったとき・返ってこなかったときは、Workers AI で作る
  let a: Record<string, any> | null = null;
  let error = '';
  if (env.AI) {
    try { a = await draftWithWorkersAI(env, system, user, TOOL); } catch (e) { error = String(e); console.error('minutes draft (Workers AI) failed', e); }
  }
  if (!a) return bad(`下書きを作れませんでした。もう一度試してください${error ? `(${error.slice(0, 80)})` : ''}`, 502);
  return Response.json(normalizeDraft(a));
}

// 頼んだ下書きの様子(画面が数秒ごとに見に来る)
async function draftStatus(env: Env, id: number): Promise<Response> {
  const r = await env.DB.prepare(`SELECT status, draft FROM minutes_drafts WHERE id = ?`).bind(id).first<{ status: string; draft: string | null }>();
  if (!r) return Response.json({ error: '下書きが見つかりません' }, { status: 404 });
  return Response.json({ status: r.status, ...(r.status === 'ready' && r.draft ? { draft: JSON.parse(r.draft) } : {}) });
}

// 議事録の書き方(ここで作るときも、家庭秘書に頼むときも同じ)
async function draftRules(env: Env, heldOn: string | null, attendees: string | null): Promise<string> {
  const family = await familyProfile(env);
  const depts = (await env.DB.prepare(`SELECT name FROM departments ORDER BY sort`).all<{ name: string }>()).results.map((d) => d.name);
  return [
    '文字起こしは音声認識なので、聞き間違い・話し手の区別なし・言いよどみがあります。前後から意味をくみ取り、はっきりしないことは書かないでください。',
    '人の名前は聞き間違えやすいので、家族の名前に音や字が近いものは家族の名前に直してください(例: 家族に「陽菜」がいれば「春菜」「ハルナ」は「陽菜」)。',
    `家族: ${family.map((f) => `${f.name}(${[f.relation, f.role, f.age].filter(Boolean).join('・')})`).join('、')}`,
    `部門: ${depts.join('、')}`,
    heldOn ? `会議の日: ${heldOn}(「来週」「月末」などの期限は、この日から計算する)` : '',
    attendees ? `出た人: ${attendees}` : '',
    '書き方:',
    '- title: 何を話した会議かがわかる題(20字まで)',
    '- body: 話したことの要点を、話題ごとの箇条書き(「- 」で始める)で。1行は短く。だれの意見かがわかるときは名前を添える',
    '- decisions: 決まったこと。決まっていないことは入れない',
    '- topics: 結論が出ず、次の会議で話すこと',
    '- tasks: だれかがやると決まったこと。assignee は家族の名前(わからなければ省く)、department は部門の名前、due_date は YYYY-MM-DD(言っていなければ省く)',
  ].filter(Boolean).join('\n');
}

const DRAFT_PROPS = {
  title: { type: 'string' }, body: { type: 'string' },
  decisions: { type: 'array', items: { type: 'string' } },
  topics: { type: 'array', items: { type: 'string' } },
  tasks: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, assignee: { type: 'string' }, department: { type: 'string' }, due_date: { type: 'string' } }, required: ['title'] } },
};
const TOOL: ToolSpec = { name: 'minutes_draft', description: '議事録の下書きを渡す', parameters: { type: 'object', properties: DRAFT_PROPS, required: ['title', 'body', 'decisions', 'topics', 'tasks'] } };

function normalizeDraft(a: Record<string, any>) {
  const strs = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x ?? '').trim()).filter(Boolean).slice(0, 30) : []);
  return {
    title: String(a.title ?? '').slice(0, 100),
    body: String(a.body ?? '').replace(/\\n/g, '\n').slice(0, 20000),
    decisions: strs(a.decisions), topics: strs(a.topics),
    tasks: (Array.isArray(a.tasks) ? a.tasks : []).slice(0, 50).map((t: any) => ({
      title: String(t?.title ?? '').slice(0, 200), assignee: t?.assignee ? String(t.assignee) : undefined,
      department: t?.department ? String(t.department) : undefined,
      due_date: /^\d{4}-\d{2}-\d{2}$/.test(String(t?.due_date)) ? String(t.due_date) : undefined,
    })).filter((t: any) => t.title),
  };
}

// 家庭秘書(頼み先)に下書きを頼む。家庭秘書は submit_minutes_draft で返す(議事録そのものは家族が画面で直してから残す)
async function askAgentForDraft(env: Env, id: number, transcript: string, rules: string) {
  const actingAs = (await env.DB.prepare(`SELECT name FROM members WHERE role = 'parent' AND status = 'active' AND is_admin = 1 ORDER BY id LIMIT 1`).first<{ name: string }>())?.name ?? '管理者';
  await postToAgent(env, {
    type: 'minutes.draft',
    requested_by: '家族会議の議事録',
    acting_as: actingAs,
    now: describeNow(),
    draft_id: id,
    transcript,
    instructions: [
      `MCP(family-os)の道具は、すべて acting_as を「${actingAs}」にして呼ぶ。`,
      '家族会議の録音の文字起こし(transcript)から、家族会議の書記として議事録の下書きを作る。',
      rules,
      `できたら submit_minutes_draft を id: ${id} で呼んで返す。add_minutes は呼ばない(家族が画面で下書きを直してから残す)。タスクも作らない。`,
      'LINE には送らない。',
    ].join('\n'),
  });
}

// 家庭秘書が下書きを返す道具
export const minutesDraftToolSpecs: ToolSpec[] = [{
  name: 'submit_minutes_draft',
  description: '家族会議の議事録の下書きを返す(minutes.draft の依頼が来たときだけ使う)。家族が画面で直してから議事録として残す。',
  parameters: { type: 'object', properties: { id: { type: 'integer', description: '依頼の draft_id' }, ...DRAFT_PROPS }, required: ['id', 'title', 'body'] },
}];
export const minutesDraftHandlers: Record<string, Handler> = {
  async submit_minutes_draft(ctx, a) {
    requireParent(ctx, '議事録の下書き');
    const r = await ctx.env.DB.prepare(`UPDATE minutes_drafts SET status = 'ready', draft = ?, updated_at = datetime('now') WHERE id = ? AND status <> 'ready' RETURNING id`)
      .bind(JSON.stringify(normalizeDraft(a ?? {})), Number(a?.id)).first<{ id: number }>();
    if (!r) throw new ToolError('この下書きの依頼は見つからないか、もう返してあります');
    return { ok: true, id: r.id };
  },
};

// Workers AI(Cloudflare の中の LLM)で下書きを作る。道具の呼び出しで受け取り、なければ本文の JSON を読む
const DRAFT_MODEL = '@cf/openai/gpt-oss-120b';
async function draftWithWorkersAI(env: Env, system: string, user: string, tool: ToolSpec): Promise<Record<string, any> | null> {
  const out = await env.AI!.run(DRAFT_MODEL, {
    messages: [{ role: 'system', content: `${system}\n道具が使えないときは、minutes_draft に渡す内容を JSON だけで返してください。` }, { role: 'user', content: user }],
    tools: [{ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.parameters } }],
    tool_choice: { type: 'function', function: { name: tool.name } },
    reasoning_effort: 'low',
    max_tokens: 6000,
  } as any) as any;
  const msg = out?.choices?.[0]?.message ?? {};
  const call = (msg.tool_calls ?? []).find((c: any) => c?.function?.name === tool.name) ?? msg.tool_calls?.[0];
  const parse = (v: unknown) => { if (v && typeof v === 'object') return v as Record<string, any>; try { return JSON.parse(String(v)); } catch { return null; } };
  if (call) return parse(call.function?.arguments);
  const text = String(msg.content ?? out?.response ?? '');
  const m = text.match(/\{[\s\S]*\}/);
  return m ? parse(m[0]) : null;
}
