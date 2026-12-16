import type { Env, Member } from './types';
import { findLineMedia } from './line-archive';
import { ToolError } from './toolkit';
import { atOf, nowAt } from './time';
import { brandInfo } from './brand';

// 書類に付けるファイル(PDF・写真・Office の文書など)。画面から使う。書類と同じく親だけ。
//   上げる: POST /api/documents/<id>/files(本文にファイルそのもの。名前は x-file-name に URL エンコードして入れる)
//   見る:   GET  /api/document-files/<id>(PDF・画像はブラウザでそのまま開く。?download=1 で保存)
//   消す:   DELETE /api/document-files/<id>
//   サムネ: PUT /api/document-files/<id>/thumb(画面が PDF の1ページ目・写真を縮めて上げる。JPEG・PNG・WebP で 512KB まで)
//   共有:   GET /d/<共有の券>(ログインなしで、ファイルの名前とサムネの OGP だけを返し、書類の画面へ送る。中身を開くにはログインが要る)
//           GET /d/<共有の券>/image(そのサムネ)
//   LINE から: attachLineMedia(家庭秘書が add_document・update_document の line_message_ids・line_media_ids で付ける)
//   AI から: 道具の get_upload_url でもらった URL に PUT /doc-upload/<券>/<名前>(家庭秘書が作った PDF など。curl -T で上げる)
//            小さいものは add_document・update_document の file_base64 でも付けられる(attachBase64)
// 書類の URL(画面の #/documents/<id>。中身を見られる書類のページ)とファイルの URL は、道具の返事の url に入れる。どちらも開くにはログインが要る
// 本体は R2(PHOTOS のバケットの docs/ の下)。デモでは demoEnv がデモ用の場所に向ける

const MAX_SIZE = 30 * 1024 * 1024;
const ALLOWED = /^(application\/pdf|image\/(jpeg|png|webp|heic|heif|gif)|text\/plain|application\/(msword|vnd\.openxmlformats-officedocument\.[a-z.]+|vnd\.ms-excel|vnd\.ms-powerpoint))$/;
const INLINE = /^(application\/pdf|image\/(jpeg|png|webp|gif)|text\/plain)$/;

const json = (data: unknown, status = 200) => Response.json(data, { status });
const err = (message: string, status = 400) => json({ error: message }, status);

export async function handleDocFilesApi(req: Request, env: Env, me: Member, path: string): Promise<Response | null> {
  let m: RegExpMatchArray | null;
  if ((m = path.match(/^\/api\/documents\/(\d+)\/files$/)) && req.method === 'POST') return upload(req, env, me, Number(m[1]));
  if ((m = path.match(/^\/api\/document-files\/(\d+)$/))) {
    if (req.method === 'GET' || req.method === 'HEAD') return serve(req, env, me, Number(m[1]));
    if (req.method === 'DELETE') return remove(env, me, Number(m[1]));
  }
  if ((m = path.match(/^\/api\/document-files\/(\d+)\/thumb$/)) && req.method === 'PUT') return putThumb(req, env, me, Number(m[1]));
  return null;
}

async function upload(req: Request, env: Env, me: Member, docId: number) {
  if (me.role !== 'parent') return err('書類にファイルを付けられるのは親だけです', 403);
  const doc = await env.DB.prepare(`SELECT id FROM documents WHERE id = ?`).bind(docId).first();
  if (!doc) return err('書類が見つかりません', 404);
  const type = (req.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!ALLOWED.test(type)) return err(`${KINDS}のファイルを付けてください`);
  const len = Number(req.headers.get('content-length') ?? 0);
  if (!req.body || !len) return err('ファイルが空です');
  if (len > MAX_SIZE) return err('ファイルが大きすぎます(30MB まで)', 413);
  let name = 'file';
  try { name = decodeURIComponent(req.headers.get('x-file-name') ?? 'file'); } catch { /* そのまま */ }
  return json({ ok: true, ...(await storeFile(env, me, docId, name, type, req.body, len)) });
}

// 本体を R2 に置いて、書類のファイルの行を足す(種類と大きさは呼ぶ側で確かめておく)
async function storeFile(env: Env, me: Member, docId: number, rawName: string, type: string, body: ReadableStream | ArrayBuffer, len: number) {
  const name = rawName.replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 200) || 'file';
  const key = `docs/${docId}/${crypto.randomUUID()}`;
  await env.PHOTOS.put(key, body, { httpMetadata: { contentType: type } });
  const row = await env.DB.prepare(
    `INSERT INTO document_files (document_id, name, content_type, size, r2_key, uploaded_by, share_token) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id, share_token`,
  ).bind(docId, name, type, len, key, me.id, newShareToken()).first<{ id: number; share_token: string }>();
  return { id: row!.id, name, size: len, content_type: type, url: shareUrl(env, row!.share_token) ?? documentUrl(env, docId, row!.id), file_url: fileUrl(env, row!.id) };
}

// ───────── URL ─────────
const appUrl = (env: Env) => (env.APP_URL ?? '').replace(/\/$/, '');
// 書類の画面(その書類のところまで送る)と、ファイルそのもの。どちらも開くにはログインが要る
// 書類の画面の URL。fileId を付けると、そのファイルを開いた画面(書類にファイルがいくつかあるとき、どの版を見せるか)
export const documentUrl = (env: Env, id: number, fileId?: number | null) => (env.APP_URL ? `${appUrl(env)}/#/documents/${id}${fileId ? `/${fileId}` : ''}` : null);
export const fileUrl = (env: Env, id: number) => (env.APP_URL ? `${appUrl(env)}/api/document-files/${id}` : null);
// 共有リンク: 貼るとファイルの名前とサムネが出て、押すとそのファイルを開いた書類の画面へ行く(中身を見るにはログインが要る)
export const shareUrl = (env: Env, token: string | null | undefined) => (env.APP_URL && token ? `${appUrl(env)}/d/${token}` : null);
export function newShareToken() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// 名前の拡張子から種類を決める(curl -T などで、種類を付けずに送られたとき)
const BY_EXT: Record<string, string> = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', gif: 'image/gif', txt: 'text/plain',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
function typeOf(name: string, header?: string | null): string | null {
  const h = (header ?? '').split(';')[0].trim().toLowerCase();
  if (ALLOWED.test(h)) return h;
  const t = BY_EXT[name.match(/\.([a-z0-9]{1,5})$/i)?.[1]?.toLowerCase() ?? ''];
  return t ?? null;
}
const KINDS = 'PDF・写真・Word・Excel・PowerPoint・テキスト';

// ───────── AI から上げる(DAM OS のドライブの券と同じ作り) ─────────
const TICKET_MINUTES = 60;
const sha256 = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function issueUploadUrl(env: Env, me: Member, docId: number) {
  if (!env.APP_URL) throw new ToolError('家族OSの URL(APP_URL)が設定されていないので、上げる URL を作れません');
  const token = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const expires_at = atOf(Date.now() + TICKET_MINUTES * 60000);
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM doc_upload_tickets WHERE expires_at < ?`).bind(nowAt()),
    env.DB.prepare(`INSERT INTO doc_upload_tickets (token_hash, member_id, document_id, expires_at) VALUES (?, ?, ?, ?)`).bind(await sha256(token), me.id, docId, expires_at),
  ]);
  return { url: `${appUrl(env)}/doc-upload/${token}`, expires_at };
}

// PUT /doc-upload/<券>/<名前>。ログインの代わりに券で、券を出した人として書類にファイルを付ける
export async function handleDocUpload(req: Request, env: Env, pathname: string): Promise<Response> {
  const m = pathname.match(/^\/doc-upload\/([0-9a-f]{48})(?:\/([^/]*))?$/);
  if (!m) return new Response('not found', { status: 404 });
  if (req.method !== 'PUT' && req.method !== 'POST') return err('PUT で上げてください', 405);
  const t = await env.DB.prepare(
    `SELECT k.document_id, m.* FROM doc_upload_tickets k JOIN members m ON m.id = k.member_id WHERE k.token_hash = ? AND k.expires_at >= ?`,
  ).bind(await sha256(m[1]), nowAt()).first<Member & { document_id: number }>();
  if (!t || t.status !== 'active' || t.role !== 'parent') return err('この URL は使えません(期限が切れたか、まちがっています)。もう一度、道具で URL をもらってください', 403);
  let name = '';
  try { name = decodeURIComponent(m[2] ?? ''); } catch { return err('名前を URL エンコードしてください'); }
  if (!name) return err('URL の後ろに「/名前.拡張子」を付けてください');
  const type = typeOf(name, req.headers.get('content-type'));
  if (!type) return err(`${KINDS}のファイルを上げてください(名前に .pdf などの拡張子を付ける)`);
  const len = Number(req.headers.get('content-length') ?? 0);
  if (!req.body || !len) return err('ファイルが空です');
  if (len > MAX_SIZE) return err('ファイルが大きすぎます(30MB まで)', 413);
  const { document_id, ...me } = t;
  const f = await storeFile(env, me as Member, document_id, name, type, req.body, len);
  return json({ ok: true, document_id, document_url: f.url, file: f });
}

// add_document・update_document の file_base64。小さいもの向け(大きいものは get_upload_url)
const MAX_INLINE = 5 * 1024 * 1024;
export function decodeBase64File(name: unknown, b64: unknown): { name: string; type: string; body: ArrayBuffer } {
  const n = String(name ?? '').trim();
  if (!n) throw new ToolError('file_base64 を渡すときは、file_name(拡張子つき)も渡してください');
  const type = typeOf(n);
  if (!type) throw new ToolError(`${KINDS}のファイルを付けてください(file_name に .pdf などの拡張子を付ける)`);
  let body: ArrayBuffer;
  try { body = Uint8Array.from(atob(String(b64).replace(/^data:[^,]*,/, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0)).buffer as ArrayBuffer; }
  catch { throw new ToolError('file_base64 が Base64 として読めません'); }
  if (!body.byteLength) throw new ToolError('ファイルが空です');
  if (body.byteLength > MAX_INLINE) throw new ToolError('file_base64 で付けられるのは 5MB までです。get_upload_url で URL をもらって上げてください');
  return { name: n, type, body };
}
export const attachBase64 = (env: Env, me: Member, docId: number, f: { name: string; type: string; body: ArrayBuffer }) =>
  storeFile(env, me, docId, f.name, f.type, f.body, f.body.byteLength);

async function serve(req: Request, env: Env, me: Member, id: number) {
  if (me.role !== 'parent') return new Response('forbidden', { status: 403 });
  const f = await env.DB.prepare(`SELECT * FROM document_files WHERE id = ?`).bind(id).first<any>();
  if (!f) return new Response('not found', { status: 404 });
  const obj = await env.PHOTOS.get(f.r2_key);
  if (!obj) return new Response('not found', { status: 404 });
  const headers = new Headers();
  headers.set('content-type', f.content_type);
  headers.set('content-length', String(obj.size));
  headers.set('cache-control', 'private, no-store'); // 身分証などもあるので端末に残さない
  headers.set('x-content-type-options', 'nosniff');
  // 書類のページ(#/documents/<id>)の枠の中で見せられるように、同じ画面からの枠だけ許す(DAM OS の書類と同じ決まり)
  headers.set('x-frame-options', 'SAMEORIGIN');
  headers.set('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'");
  // PDF・画像はブラウザで開く。それ以外と ?download=1 は保存
  const inline = INLINE.test(f.content_type) && !new URL(req.url).searchParams.get('download');
  headers.set('content-disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  return new Response(req.method === 'HEAD' ? null : obj.body, { headers });
}

async function remove(env: Env, me: Member, id: number) {
  if (me.role !== 'parent') return err('消せるのは親だけです', 403);
  const f = await env.DB.prepare(`SELECT * FROM document_files WHERE id = ?`).bind(id).first<any>();
  if (!f) return err('ファイルが見つかりません', 404);
  await env.PHOTOS.delete([f.r2_key, ...(f.thumb_key ? [f.thumb_key] : [])]);
  await env.DB.prepare(`DELETE FROM document_files WHERE id = ?`).bind(id).run();
  return json({ ok: true });
}

// 書類を消すときに、付いているファイルの本体も消す
export async function deleteDocumentFiles(env: Env, docId: number) {
  const keys = (await env.DB.prepare(`SELECT r2_key, thumb_key FROM document_files WHERE document_id = ?`).bind(docId).all<{ r2_key: string; thumb_key: string | null }>()).results
    .flatMap((r) => (r.thumb_key ? [r.r2_key, r.thumb_key] : [r.r2_key]));
  if (keys.length) await env.PHOTOS.delete(keys);
  await env.DB.prepare(`DELETE FROM document_files WHERE document_id = ?`).bind(docId).run();
}

// LINE のグループに送られた写真・ファイルを書類に付ける。本体は docs/ の下に写す
// (書類を消しても LINE の記録は残り、LINE の送信が取り消されても書類のファイルは残る)。
// 先に prepareLineMedia で全部を確かめてから(新しい書類なら、書類を作る前に)、attachLineMedia で付ける。
// 同じ写真を同じ書類に2回付けても、1つにする(r2_key を LINE の記録の id で決める)
type LineMediaItem = { label: string; row: any; type: string };
export type PreparedLineMedia = { items: LineMediaItem[]; skipped: { ref: string; reason: string }[] };

export async function prepareLineMedia(env: Env, refs: { message_id?: string; id?: number }[]): Promise<PreparedLineMedia> {
  const items: LineMediaItem[] = [];
  const skipped: { ref: string; reason: string }[] = [];
  for (const ref of refs) {
    const label = ref.message_id ? `message_id ${ref.message_id}` : `id ${ref.id}`;
    const row = await findLineMedia(env, ref);
    if (row.media_status !== 'ready') {
      throw new ToolError(`${label} の写真・ファイルを LINE から${row.media_status === 'pending' ? 'まだ取り出せていません。少しあとでもう一度試してください' : '取り出せませんでした(ほかのアプリから送られたもの・大きすぎるもの・LINE の保存期間を過ぎたもの)'}`);
    }
    const type = String(row.content_type ?? '').toLowerCase();
    if (!ALLOWED.test(type)) { skipped.push({ ref: label, reason: `書類に付けられない種類です(${type || '不明'})。PDF・写真・Word・Excel・PowerPoint・テキストだけ付けられます` }); continue; }
    if ((row.size ?? 0) > MAX_SIZE) { skipped.push({ ref: label, reason: 'ファイルが大きすぎます(30MB まで)' }); continue; }
    if (!(await env.PHOTOS.head(row.r2_key))) throw new ToolError(`${label} の本体が見つかりません`);
    items.push({ label, row, type });
  }
  return { items, skipped };
}

export async function attachLineMedia(env: Env, me: Member, docId: number, p: PreparedLineMedia) {
  const attached: { id: number; name: string; content_type: string; size: number; url: string | null; file_url: string | null }[] = [];
  const skipped = [...p.skipped];
  for (const { label, row, type } of p.items) {
    const key = `docs/${docId}/line-${row.id}`;
    if (await env.DB.prepare(`SELECT 1 FROM document_files WHERE r2_key = ?`).bind(key).first()) { skipped.push({ ref: label, reason: 'この書類にもう付いています' }); continue; }
    const obj = await env.PHOTOS.get(row.r2_key);
    if (!obj) { skipped.push({ ref: label, reason: '本体が見つかりません' }); continue; }
    const fixed = new FixedLengthStream(obj.size);
    obj.body.pipeTo(fixed.writable).catch(() => {});
    await env.PHOTOS.put(key, fixed.readable, { httpMetadata: { contentType: type } });
    const ext = row.r2_key.match(/\.([a-z0-9]{1,5})$/)?.[1] ?? '';
    const name = (row.file_name || `LINEの${row.type === 'image' ? '写真' : 'ファイル'}_${String(row.sent_at).slice(0, 16).replace('T', '_').replace(':', '')}${ext ? '.' + ext : ''}`)
      .replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 200);
    const r = await env.DB.prepare(
      `INSERT INTO document_files (document_id, name, content_type, size, r2_key, uploaded_by, share_token) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id, share_token`,
    ).bind(docId, name, type, obj.size, key, me.id, newShareToken()).first<{ id: number; share_token: string }>();
    attached.push({ id: r!.id, name, content_type: type, size: obj.size, url: shareUrl(env, r!.share_token) ?? documentUrl(env, docId, r!.id), file_url: fileUrl(env, r!.id) });
  }
  return { attached, ...(skipped.length ? { skipped } : {}) };
}

// ───────── サムネ(画面が作って上げる) ─────────
const THUMB_MAX = 512 * 1024;
async function putThumb(req: Request, env: Env, me: Member, id: number) {
  if (me.role !== 'parent') return err('サムネを付けられるのは親だけです', 403);
  const type = (req.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!/^image\/(jpeg|png|webp)$/.test(type)) return err('サムネは JPEG・PNG・WebP で上げてください');
  const body = await req.arrayBuffer();
  if (!body.byteLength) return err('サムネが空です');
  if (body.byteLength > THUMB_MAX) return err('サムネが大きすぎます(512KB まで)', 413);
  const f = await env.DB.prepare(`SELECT document_id, thumb_key FROM document_files WHERE id = ?`).bind(id).first<{ document_id: number; thumb_key: string | null }>();
  if (!f) return err('ファイルが見つかりません', 404);
  const key = `docs/${f.document_id}/thumb-${crypto.randomUUID()}`;
  await env.PHOTOS.put(key, body, { httpMetadata: { contentType: type } });
  await env.DB.prepare(`UPDATE document_files SET thumb_key = ? WHERE id = ?`).bind(key, id).run();
  if (f.thumb_key) await env.PHOTOS.delete(f.thumb_key);
  return json({ ok: true });
}

// ───────── 共有リンク(ログインなし) ─────────
// LINE などはリンクを貼ると、ログインせずにこのページを読んで、名前とサムネを出す。ここで返すのはファイルの名前・書類の名前・サムネだけ。
// 開いた人はそのまま書類の画面(#/documents/<書類>/<ファイル>)へ送り、そこでログインを求める
const escHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const PREVIEW_IMAGE_MAX = 1024 * 1024;   // サムネがないとき、写真そのものをプレビューに使う大きさの上限
export async function handleDocShare(req: Request, env: Env, path: string): Promise<Response> {
  const m = path.match(/^\/d\/([0-9a-f]{32})(\/image)?$/);
  if (!m || (req.method !== 'GET' && req.method !== 'HEAD')) return new Response('not found', { status: 404 });
  const f = await env.DB.prepare(
    `SELECT f.id, f.document_id, f.name, f.content_type, f.size, f.r2_key, f.thumb_key, d.title FROM document_files f JOIN documents d ON d.id = f.document_id WHERE f.share_token = ?`,
  ).bind(m[1]).first<{ id: number; document_id: number; name: string; content_type: string; size: number; r2_key: string; thumb_key: string | null; title: string }>();
  if (!f) return new Response('not found', { status: 404 });
  const origin = appUrl(env) || new URL(req.url).origin;
  const brand = await brandInfo(env);
  if (m[2]) {
    // サムネ。なければ小さな写真はそのもの、それ以外は家族OS のアイコン
    const key = f.thumb_key ?? (/^image\/(jpeg|png|webp|gif)$/.test(f.content_type) && f.size <= PREVIEW_IMAGE_MAX ? f.r2_key : null);
    const obj = key ? await env.PHOTOS.get(key) : null;
    if (!obj) return Response.redirect(new URL(brand.icon, origin).toString(), 302);
    return new Response(req.method === 'HEAD' ? null : obj.body, {
      headers: { 'content-type': obj.httpMetadata?.contentType ?? 'image/jpeg', 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' },
    });
  }
  const page = `/#/documents/${f.document_id}/${f.id}`;
  const title = escHtml(f.name), desc = escHtml(`${f.title} · ${brand.name}`), self = `${origin}/d/${m[1]}`;
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} - ${escHtml(brand.name)}</title><meta name="robots" content="noindex,nofollow">
<meta property="og:type" content="website"><meta property="og:site_name" content="${escHtml(brand.name)}"><meta property="og:url" content="${self}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${desc}"><meta property="og:image" content="${self}/image">
<meta name="twitter:card" content="summary_large_image"><meta http-equiv="refresh" content="0;url=${page}"></head>
<body><p><a href="${page}">${title} を開く</a></p></body></html>`;
  return new Response(req.method === 'HEAD' ? null : html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, max-age=60', 'x-robots-tag': 'noindex' } });
}
