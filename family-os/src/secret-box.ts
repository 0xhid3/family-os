import type { Env } from './types';

// 画面で入れてもらったパスワードなどを、暗号にして D1 にしまう(AES-GCM)。
// 鍵は Worker のシークレット CREDENTIALS_KEY(32バイトを base64 にしたもの。最初に1回だけ入れる)。
// D1 の中身が外に出ても、この鍵がなければ読めない。label は何のための値か(取り違えて開けないように)。
//   openssl rand -base64 32 | npx wrangler secret put CREDENTIALS_KEY

export type Sealed = { v: 1; iv: string; ct: string };

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function boxReady(env: Env): boolean {
  try { return unb64(env.CREDENTIALS_KEY ?? '').length === 32; } catch { return false; }
}

async function key(env: Env): Promise<CryptoKey> {
  if (!boxReady(env)) throw new Error('暗号の鍵(CREDENTIALS_KEY)がまだありません');
  return crypto.subtle.importKey('raw', unb64(env.CREDENTIALS_KEY!), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function seal(env: Env, label: string, plain: string): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(label) }, await key(env), new TextEncoder().encode(plain));
  return { v: 1, iv: b64(iv), ct: b64(new Uint8Array(ct)) };
}

export async function unseal(env: Env, label: string, box: Sealed): Promise<string> {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv), additionalData: new TextEncoder().encode(label) }, await key(env), unb64(box.ct));
  return new TextDecoder().decode(pt);
}
