import { handleBrandAsset } from './brand';
import type { Env, Member } from './types';
import { addDays, todayJST } from './time';
import { digestParts, morningDigest } from './reminders';
import { syncRunInvites, SCHOOL_RUN_RULES } from './school-run';
import { runDueReminders, runMorning } from './notify';
import { runOverdueTasks } from './task-notify';
import { processPoppins } from './poppins';
import { runBabyNudges } from './baby-rhythm';
import { runEveningPlan, eveningPlanBody } from './day-plan';
import { dispatchDueRoutines, sendRulesToGrok } from './grok-webhook';
import { importData } from './importer';
import { handleMcp, issueToken, setClientIdentity } from './mcp';
import { ToolError } from './tools';
import { handleApi, handleLogin, handleLogout } from './web';
import { handlePasskey } from './passkey';
import { handleLineAuth } from './line-login';
import { handleEmail } from './mail';
import { syncCalendars } from './leisure';
import { importBaby } from './baby-import';
import { importFoods } from './weaning';
import { albumImport } from './album-import';
import { handleLineWebhook, handleLineMediaLink, retryLineMedia } from './line-archive';
import { makeVideoViews } from './media-view';
import { handleDocUpload, handleDocShare } from './doc-files';

// Worker が返すすべての応答に付けるセキュリティのヘッダー(public/ の静的ファイルには public/_headers が付く)。
// 応答がすでに決めているもの(写真の CSP など)は上書きしない
const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

// 秘密の値を、かかる時間が中身で変わらないように比べる(長さの違いも出ないよう、ハッシュにしてから比べる)
async function sameSecret(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  return crypto.subtle.timingSafeEqual(x, y);
}

function secure(res: Response): Response {
  if (res.status === 101) return res;
  const out = new Response(res.body, res); // ヘッダーを書き換えられるように写す
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!out.headers.has(k)) out.headers.set(k, v);
  return out;
}

async function route(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);

    // 画面: ログインのリンク・ログアウト・API(画面のファイルは public/ から配信される)
    if (url.pathname.startsWith('/auth/passkey/')) return handlePasskey(req, env, url.pathname);
    if (url.pathname.startsWith('/auth/line/')) return handleLineAuth(req, env, url.pathname);
    const login = url.pathname.match(/^\/login\/([A-Za-z0-9_-]+)$/);
    if (login) return handleLogin(req, env, login[1]);
    if (url.pathname === '/logout' && req.method === 'POST') return handleLogout(req, env);
    // LINE の Webhook: 家族のグループの会話を残し、家庭秘書(Grok)にそのまま渡す(src/line-archive.ts)
    if (url.pathname === '/line/webhook') return handleLineWebhook(req, env, ctx);
    // 家庭秘書が LINE の写真を開く、15分だけの URL(get_line_media が渡す)
    if (req.method === 'GET' && url.pathname.startsWith('/line/media/')) return handleLineMediaLink(req, env, url.pathname);
    // 家庭秘書など AI が、道具の get_upload_url でもらった券で書類にファイルを上げる(src/doc-files.ts)
    if (url.pathname.startsWith('/doc-upload/')) return handleDocUpload(req, env, url.pathname);
    // 書類のファイルの共有リンク: 貼るとファイルの名前とサムネが出る。開くと書類の画面へ(中身はログインが要る。src/doc-files.ts)
    if (url.pathname.startsWith('/d/')) return handleDocShare(req, env, url.pathname);
    if (url.pathname.startsWith('/api/')) return handleApi(req, env, url.pathname, ctx);
    if (url.pathname.startsWith('/brand/')) { const r = await handleBrandAsset(req, env, url.pathname); if (r) return r; }

    // MCP: /mcp(Authorization ヘッダー)または /mcp/<トークン>
    if (url.pathname === '/mcp' || url.pathname.startsWith('/mcp/')) {
      const pathToken = url.pathname.slice('/mcp/'.length) || undefined;
      return handleMcp(req, env, pathToken);
    }

    // 管理用: 既存データの取り込み、MCP のトークン、朝の通知の手動実行
    if (url.pathname.startsWith('/admin/')) {
      if (!env.ADMIN_TOKEN || !(await sameSecret(req.headers.get('authorization') ?? '', `Bearer ${env.ADMIN_TOKEN}`))) {
        return new Response('unauthorized', { status: 401 });
      }
      try {
        if (req.method === 'POST' && url.pathname === '/admin/import') {
          const dryRun = url.searchParams.get('dry_run') !== '0';
          return Response.json(await importData(env, await req.json(), dryRun));
        }
        if (req.method === 'POST' && url.pathname === '/admin/import-baby') {
          return Response.json(await importBaby(env, await req.json()));
        }
        if (req.method === 'POST' && url.pathname === '/admin/import-foods') {
          return Response.json(await importFoods(env, await req.json()));
        }
        if (req.method === 'POST' && url.pathname === '/admin/mcp-token') {
          return Response.json(await issueToken(env, await req.json()));
        }
        if (req.method === 'POST' && url.pathname === '/admin/mcp-client') {
          // 代理のトークンの確かめ方を変える({ client, identity: 'line' | 'name' })。line にすると、LINE の userId か依頼の鍵がない呼び出しを断る
          return Response.json(await setClientIdentity(env, await req.json()));
        }
        if (req.method === 'POST' && url.pathname === '/admin/grok-rules') {
          // 家庭秘書(Grok)のルールに足してほしいことを、Grok の Webhook で送る。既定は送り・お迎えのルール
          const b = await req.json().catch(() => ({})) as { section?: string; rules?: string };
          return Response.json(await sendRulesToGrok(env, b.section || '予定とカレンダー', b.rules || SCHOOL_RUN_RULES));
        }
        if (req.method === 'POST' && url.pathname === '/admin/digest') {
          // ベル・Web Push の朝のまとめ(同じ日は2回作らない)と、LINE の朝のまとめ。
          // ?dry=1 なら何も送らず、LINE のまとめを作って LINE の検証に通した結果だけを返す
          if (url.searchParams.get('dry') === '1') return Response.json({ line: env.LINE_CHANNEL_ACCESS_TOKEN ? await morningDigest(env, { dry: true }) : null });
          return Response.json({ ...(await runMorning(env)), line: env.LINE_CHANNEL_ACCESS_TOKEN ? await morningDigest(env) : null });
        }
        if (req.method === 'POST' && url.pathname === '/admin/plan') {
          // 前の晩の「明日の段取り」。?dry=1&date=YYYY-MM-DD なら送らずに、親ごとの本文と、その日の朝のまとめの本文だけを返す
          if (url.searchParams.get('dry') === '1') {
            const date = url.searchParams.get('date') || addDays(todayJST(), 1);
            const parents = (await env.DB.prepare(`SELECT * FROM members WHERE status = 'active' AND role = 'parent'`).all<Member>()).results;
            return Response.json({ date, plans: await Promise.all(parents.map(async (m) => ({ to: m.name, body: await eveningPlanBody(env, m, date), morning: (await digestParts(env, m, date)).join('\n\n') }))) });
          }
          return Response.json(await runEveningPlan(env, { force: true }));
        }
        if (url.pathname.startsWith('/admin/album-import/')) {
          const r = await albumImport(req, env, url.pathname);
          if (r) return r;
        }
      } catch (e) {
        if (e instanceof ToolError) return Response.json({ error: e.message }, { status: 400 });
        throw e;
      }
    }

    return new Response('family-os', { status: 404 });
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return secure(await route(req, env, ctx));
  },

  // 家族メール(Cloudflare Email Routing から届く)
  async email(message: ForwardableEmailMessage, env: Env, ctx: ExecutionContext) {
    await handleEmail(message, env);
    // ポピンズの日誌のメールなら、すぐ読みに行く(src/poppins.ts)
    ctx.waitUntil(processPoppins(env).then((r) => { if (r.saved || r.skipped) console.log('poppins', JSON.stringify(r)); }).catch((e) => console.error('poppins failed', e)));
  },

  async scheduled(ev: ScheduledController, env: Env, ctx: ExecutionContext) {
    // 3時間ごと: 外のカレンダーを読み込む
    if (ev.cron === '0 */3 * * *') {
      ctx.waitUntil(syncCalendars(env).then((r) => console.log('calendars synced', JSON.stringify(r))));
      return;
    }
    // 10分ごと: 時刻が来たリマインドを通知にする(ベルと Web Push)。
    // あわせて、回す時期が来たルーティンを Grok(家族OS Webhook)に頼む(日本時間の7時〜21時台。src/grok-webhook.ts)
    if (ev.cron === '*/10 * * * *') {
      ctx.waitUntil(runDueReminders(env).then((r) => console.log('reminders sent', r.sent)));
      // そろそろ昼寝・ねんねの時間を親に(育児記録のいつもの流れから。src/baby-rhythm.ts)
      ctx.waitUntil(runBabyNudges(env).then((r) => { if (r.sent) console.log('baby nudges', r.sent); }));
      // 毎晩20時: 明日の予定のメモの段取りを親に(src/day-plan.ts。20:00〜20:09 の回だけ動く)
      ctx.waitUntil(runEveningPlan(env).then((r) => { if (r.made) console.log('evening plan', r.made); }).catch((e) => console.error('evening plan failed', e)));
      ctx.waitUntil(dispatchDueRoutines(env).then((r) => console.log('routines dispatched', JSON.stringify(r))));
      // 送り・お迎えの招待を、担当の会社のカレンダーへ(src/school-run.ts)
      ctx.waitUntil(syncRunInvites(env).then((r) => { if (r.sent || r.cancelled || r.failed) console.log('run invites', JSON.stringify(r)); }));
      // LINE から取り出せていない写真・動画をやり直す(src/line-archive.ts)
      // 読めていない保育園(ポピンズ)の日誌を読み直す(src/poppins.ts)
      ctx.waitUntil(processPoppins(env).then((r) => { if (r.saved) console.log('poppins', r.saved); }).catch((e) => console.error('poppins failed', e)));
      ctx.waitUntil(retryLineMedia(env).then((r) => { if (r.ready) console.log('line media', r.ready); }).catch((e) => console.error('line media retry failed', e)));
      // 動画の軽い版を少しずつ作る(src/media-view.ts)
      ctx.waitUntil(makeVideoViews(env).then((r) => { if (r.made || r.skipped || r.failed) console.log('video views', JSON.stringify(r)); }).catch((e) => console.error('video views failed', e)));
      return;
    }
    // 毎朝7時: 朝のまとめをベルと Web Push で届け、家族の LINE グループにも今日の予定とタスクを送る(src/reminders.ts。LINE をつなぐまでは送らない)
    ctx.waitUntil((async () => {
      console.log('morning notifications', (await runMorning(env)).made);
      // 人に頼んだタスクが期限を過ぎたら、頼んだ人に知らせる(src/task-notify.ts)
      console.log('overdue tasks', (await runOverdueTasks(env).catch((e) => { console.error('overdue failed', e); return { made: 0 }; })).made);
      if (env.LINE_CHANNEL_ACCESS_TOKEN) console.log('digest sent', (await morningDigest(env)).sent);
    })());
  },
} satisfies ExportedHandler<Env>;
