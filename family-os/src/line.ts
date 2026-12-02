import type { Env } from './types';

const MAX_TEXT = 4900; // LINE のテキストは 5000 文字まで

function apiBase(env: Env): string {
  return env.LINE_API_BASE || 'https://api.line.me';
}

async function call(env: Env, path: string, body: unknown, method = 'POST'): Promise<any> {
  const res = await fetch(`${apiBase(env)}${path}`, {
    method,
    headers: { authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`, 'content-type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`LINE API ${path} ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

function textMessages(text: string) {
  return [{ type: 'text', text: text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + '…' : text }];
}

// 返信(受けた発言の replyToken で返す。通数に数えない。replyToken は1回だけ・受けてから短い間しか使えない)
export function reply(env: Env, replyToken: string, text: string) {
  return call(env, '/v2/bot/message/reply', { replyToken, messages: textMessages(text) });
}

// 返信でメッセージ(Flex Message など)をそのまま送る。1回で5件まで
export function replyMessages(env: Env, replyToken: string, messages: unknown[]) {
  return call(env, '/v2/bot/message/reply', { replyToken, messages: messages.slice(0, 5) });
}

export const textMessage = (text: string) => textMessages(text)[0];

// プッシュ(こちらから送る。プランの月の通数に数えられる)
export function push(env: Env, to: string, text: string) {
  return call(env, '/v2/bot/message/push', { to, messages: textMessages(text) });
}

// メッセージ(Flex Message など)をそのまま送る。1回で5件まで
export function pushMessages(env: Env, to: string, messages: unknown[]) {
  return call(env, '/v2/bot/message/push', { to, messages: messages.slice(0, 5) });
}

// 送らずに、メッセージの形が LINE に受け付けられるかだけを確かめる(通数に数えない)
export function validatePush(env: Env, messages: unknown[]) {
  return call(env, '/v2/bot/message/validate/push', { messages: messages.slice(0, 5) });
}
