// 外のサーバーから受け取る本文を、決めた大きさまでしか読まない(大きすぎる応答で Worker のメモリを使い切らないように)。
//   truncate: true なら上限で切って返す(HTML の head だけ読みたいときなど)。false なら上限を超えたら null
export async function readLimited(res: Response, max: number, truncate = false): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (!truncate && declared > max) { await res.body?.cancel(); return null; }
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > max) {
      await reader.cancel();
      if (!truncate) return null;
      chunks.push(value.slice(0, max - size)); size = max;
      break;
    }
    chunks.push(value); size += value.byteLength;
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}
