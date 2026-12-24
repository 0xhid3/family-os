export interface Env {
  DB: D1Database;
  LINE_CHANNEL_ACCESS_TOKEN: string;
  ADMIN_TOKEN?: string;
  APP_URL?: string; // 画面の URL(ログインのリンクに使う)
  ASSETS?: Fetcher; // 画面のファイル(public/)
  PHOTOS: R2Bucket; // アルバムの写真・動画
  IMAGES?: ImagesBinding; // 写真を画面用に縮める(src/media-view.ts)
  MEDIA?: MediaBinding;   // 動画を画面用に縮める(src/media-view.ts)
  AI?: Ai; // Workers AI(家族会議の録音の文字起こし。src/minutes-audio.ts)
  DEMO_DB?: D1Database; // デモモードのダミーデータ(src/demo.ts)。なければデモモードは使えない
  MAIL_FORWARD_TO?: string; // 家族メールの転送先(カンマ区切り。Email Routing で確認済みのアドレス)
  LINE_GROUP_ID?: string; // 朝のまとめを送る家族の LINE グループ(secret。なければ webhook で記録したグループ)
  LINE_API_BASE?: string; // テスト用。通常は未設定
  VAPID_PUBLIC_KEY?: string;  // Web Push の公開鍵(secret。scripts/vapid-keys.mjs で作る)
  VAPID_PRIVATE_KEY?: string; // Web Push の秘密鍵(secret)
  VAPID_SUBJECT?: string;     // Web Push の送り手の連絡先(mailto: か https:。省略すると APP_URL)
  GROK_WEBHOOK_URL?: string;  // ルーティンを頼む Grok(家族OS Webhook)の URL(secret)。画面の「ルーティン › 頼み先」で入れたものがあればそちらを使う
  GROK_WEBHOOK_KEY?: string;  // その Webhook の鍵。Authorization: Bearer で付ける(secret)
  MAILER?: SendEmail;         // メールを送る(送り・お迎えの招待。wrangler.jsonc の send_email)
  LINE_LOGIN_CHANNEL_ID?: string;     // LINE ログインのチャネル ID(登録と入り直しだけに使う。src/line-login.ts)
  LINE_LOGIN_CHANNEL_SECRET?: string; // そのチャネルシークレット(secret)
  LINE_LOGIN_TEST_BASE?: string;      // テスト用。http://localhost の にせの LINE だけ受け付ける
  MAIL_FROM?: string;         // 送り手のアドレス(家族のドメインの os@ など。Worker の変数)
  LINE_CHANNEL_SECRET?: string; // Messaging API のチャネルシークレット。LINE の Webhook の署名を確かめる(secret。src/line-archive.ts)
  LINE_FORWARD_URL?: string;    // LINE の Webhook をそのまま渡す先(家庭秘書=Grok の LINE の Webhook。secret)
  POPPINS_BASE?: string;        // テスト用。ポピンズの代わりに似せた画面へ向ける。通常は未設定(src/poppins.ts)
  CREDENTIALS_KEY?: string;     // 画面で入れたパスワード(ポピンズなど)を暗号にする鍵。32バイトの base64(secret。src/secret-box.ts)
  LINE_DATA_API_BASE?: string;  // テスト用。http://localhost の にせの LINE だけ受け付ける
}

export interface Member {
  id: number;
  line_user_id: string | null;
  name: string;
  role: 'parent' | 'child';
  status: 'active' | 'pending' | 'disabled';
  is_admin?: number;
  birth_date?: string | null;
  relation?: string | null;
}

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>; // JSON Schema
}

