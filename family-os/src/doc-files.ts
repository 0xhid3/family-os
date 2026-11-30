import type { Env, Member } from './types';

// 書類に付けるファイル(PDF・写真・Office の文書など)。画面から使う。書類と同じく親だけ。
//   上げる: POST /api/documents/<id>/files(本文にファイルそのもの。名前は x-file-name に URL エンコードして入れる)
//   見る:   GET  /api/document-files/<id>(PDF・画像はブラウザでそのまま開く。?download=1 で保存)
//   消す:   DELETE /api/document-files/<id>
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
