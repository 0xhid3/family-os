import type { Env, Member } from './types';
import { findLineMedia } from './line-archive';
import { ToolError } from './toolkit';

// 書類に付けるファイル(PDF・写真・Office の文書など)。画面から使う。書類と同じく親だけ。
//   上げる: POST /api/documents/<id>/files(本文にファイルそのもの。名前は x-file-name に URL エンコードして入れる)
//   見る:   GET  /api/document-files/<id>(PDF・画像はブラウザでそのまま開く。?download=1 で保存)
//   消す:   DELETE /api/document-files/<id>
//   LINE から: attachLineMedia(家庭秘書が add_document・update_document の line_message_ids・line_media_ids で付ける)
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
  return null;
}

async function upload(req: Request, env: Env, me: Member, docId: number) {
  if (me.role !== 'parent') return err('書類にファイルを付けられるのは親だけです', 403);
  const doc = await env.DB.prepare(`SELECT id FROM documents WHERE id = ?`).bind(docId).first();
  if (!doc) return err('書類が見つかりません', 404);
  const type = (req.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!ALLOWED.test(type)) return err('PDF・写真・Word・Excel・PowerPoint・テキストのファイルを付けてください');
  const len = Number(req.headers.get('content-length') ?? 0);
  if (!req.body || !len) return err('ファイルが空です');
  if (len > MAX_SIZE) return err('ファイルが大きすぎます(30MB まで)', 413);
  let name = 'file';
  try { name = decodeURIComponent(req.headers.get('x-file-name') ?? 'file'); } catch { /* そのまま */ }
  name = name.replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 200) || 'file';
  const key = `docs/${docId}/${crypto.randomUUID()}`;
  await env.PHOTOS.put(key, req.body, { httpMetadata: { contentType: type } });
  const row = await env.DB.prepare(
    `INSERT INTO document_files (document_id, name, content_type, size, r2_key, uploaded_by) VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
  ).bind(docId, name, type, len, key, me.id).first<{ id: number }>();
  return json({ ok: true, id: row!.id, name, size: len, content_type: type });
}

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
  // PDF・画像はブラウザで開く。それ以外と ?download=1 は保存
  const inline = INLINE.test(f.content_type) && !new URL(req.url).searchParams.get('download');
  headers.set('content-disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  return new Response(req.method === 'HEAD' ? null : obj.body, { headers });
}

async function remove(env: Env, me: Member, id: number) {
  if (me.role !== 'parent') return err('消せるのは親だけです', 403);
  const f = await env.DB.prepare(`SELECT * FROM document_files WHERE id = ?`).bind(id).first<any>();
  if (!f) return err('ファイルが見つかりません', 404);
  await env.PHOTOS.delete(f.r2_key);
  await env.DB.prepare(`DELETE FROM document_files WHERE id = ?`).bind(id).run();
  return json({ ok: true });
}

// 書類を消すときに、付いているファイルの本体も消す
export async function deleteDocumentFiles(env: Env, docId: number) {
  const keys = (await env.DB.prepare(`SELECT r2_key FROM document_files WHERE document_id = ?`).bind(docId).all<{ r2_key: string }>()).results.map((r) => r.r2_key);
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
  const attached: { id: number; name: string; content_type: string; size: number }[] = [];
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
      `INSERT INTO document_files (document_id, name, content_type, size, r2_key, uploaded_by) VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
    ).bind(docId, name, type, obj.size, key, me.id).first<{ id: number }>();
    attached.push({ id: r!.id, name, content_type: type, size: obj.size });
  }
  return { attached, ...(skipped.length ? { skipped } : {}) };
}
