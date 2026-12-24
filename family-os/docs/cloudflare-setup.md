# Cloudflare のセットアップ(ターミナルだけで最後まで)

この手順を上から順に実行すれば、まっさらな PC から家族OSが本番で動くところまで終わります。
コマンドはすべて `family-os/`(このリポジトリの `family-os` フォルダ)で実行します。

```
画面・家庭秘書(MCP)─▶ Worker(family-os) ─▶ Workers AI(文字起こし・議事録の下書き)
                    ├─ D1  family-os        … 正本のデータ
                    ├─ D1  family-os-demo   … デモモードのダミーデータ
                    ├─ R2  family-os-photos … アルバムの写真・動画・書類のファイル
                    ├─ Cron                 … 朝7時のまとめ / 3時間ごとのカレンダー / 10分ごとのリマインド
                    └─ Email Routing        … 家族メールの受け取り(任意)
```

所要時間の目安: 30〜45分。

---

## 0. 先に用意するもの

| もの | どこで | 使う場所 |
|---|---|---|
| Cloudflare のアカウント | https://dash.cloudflare.com/sign-up | すべて |
| R2 の有効化(1回だけ) | ダッシュボード → R2 → 「購入」/「有効にする」(無料枠内なら課金されないが、支払い方法の登録が要る) | 手順3 |
| LINE の Messaging API チャネル(任意) | 朝のまとめを LINE のグループに送るときだけ。家庭秘書のボットのチャネルを使う | 手順5 |
| 自分のドメイン(任意) | Cloudflare にゾーンとして追加済みのもの | 手順7 |

R2 の有効化だけは、アカウントごとに1回ダッシュボードで行う必要があります(ターミナルからはできません)。済んでいないと手順3の `r2 bucket create` が失敗します。

### ターミナルの道具

```bash
node -v    # v20 以上(wrangler 4 の要件)。なければ https://nodejs.org か nvm / brew で入れる
npm -v
git --version
```

macOS で何も入っていない場合の例:

```bash
brew install node git
```

---

## 1. リポジトリを取ってきて依存を入れる

```bash
git clone https://github.com/0xhid3/family-os.git
cd family-os/family-os
npm install            # wrangler もここに入る。以降は npx wrangler で呼ぶ
npx wrangler --version
```

---

## 2. Cloudflare にログインする

### 2-a. ブラウザが開ける PC(ふつうはこちら)

```bash
npx wrangler logout          # 前に別のアカウントで入っていたら抜ける
npx wrangler login           # ブラウザが開くので「Allow」
npx wrangler whoami          # アカウント名と Account ID が出れば OK
```

アカウントが複数出る場合は、使うものの Account ID を控えて、以降のコマンドの前に付けます。

```bash
export CLOUDFLARE_ACCOUNT_ID=<使うアカウントの ID>
```

### 2-b. ブラウザが開けない環境(SSH 先・CI など)

ダッシュボード → 右上のアイコン → My Profile → API Tokens → Create Token で、テンプレート「Edit Cloudflare Workers」から作り、次の権限が入っているか確かめて足します。

| 対象 | 権限 |
|---|---|
| Account / Workers Scripts | Edit |
| Account / D1 | Edit |
| Account / Workers R2 Storage | Edit |
| Account / Account Settings | Read |
| Zone / Workers Routes・DNS(本番ドメインを使うとき) | Edit |
| Zone / Email Routing Rules(家族メールを使うとき) | Edit |

```bash
export CLOUDFLARE_API_TOKEN=<作ったトークン>
export CLOUDFLARE_ACCOUNT_ID=<Account ID>
npx wrangler whoami
```

---

## 3. D1 と R2 を作る

```bash
npx wrangler d1 create family-os          # 本番のデータ
npx wrangler d1 create family-os-demo     # デモモード用
npx wrangler r2 bucket create family-os-photos
```

- 出てくる `database_id` は **`wrangler.jsonc` に書かなくてよい**。名前(`database_name`)で引くので、そのまま次へ進みます。
- 名前は `wrangler.jsonc` と同じにします。変える場合は `wrangler.jsonc` の `database_name` / `bucket_name` も合わせて変えます。
- D1 の場所は自動で近いリージョンになります。日本から使うなら `--location apac` を付けても構いません。

確かめる:

```bash
npx wrangler d1 list
npx wrangler r2 bucket list
```

---

## 4. 表を作る(マイグレーション)

```bash
npx wrangler d1 migrations apply family-os --remote
npx wrangler d1 migrations list  family-os --remote   # 「No migrations to apply」なら全部済み
```

- `family-os-demo` には適用しません(Worker が本物の DB の形を写して自動で作ります)。
- `--remote` を付け忘れると手元(`.wrangler/`)の DB にだけ入ります。

---

## 5. 秘密情報を入れる

`secret put` は値を聞いてくるので貼り付けて Enter。**Worker がまだ無くても、このとき空の Worker が作られる**ので、デプロイの前でも後でも構いません。

```bash
npx wrangler secret put LINE_CHANNEL_ACCESS_TOKEN  # 任意。「Messaging API設定」のチャネルアクセストークン(長期)。朝のまとめを LINE に送るとき
npx wrangler secret put APP_URL                    # 画面の URL。例 https://os.family.example(ドメインを使わないなら手順8の workers.dev の URL)
```

`ADMIN_TOKEN`(`/admin/*` と手元のスクリプトの鍵)は、作って `.admin-token` にも残しておくと後の手順で楽です。

```bash
openssl rand -hex 32 > .admin-token                # .admin-token は .gitignore 済み
npx wrangler secret put ADMIN_TOKEN < .admin-token
```

### Web Push の鍵(端末への通知。推奨)

```bash
node scripts/vapid-keys.mjs                        # 2つの値が出る
npx wrangler secret put VAPID_PUBLIC_KEY           # 出た VAPID_PUBLIC_KEY を貼る
npx wrangler secret put VAPID_PRIVATE_KEY          # 出た VAPID_PRIVATE_KEY を貼る
```

### あとから足せるもの(任意)

| 名前 | 中身 | 説明 |
|---|---|---|
| `LINE_GROUP_ID` | `C` で始まる LINE グループの ID | 朝のまとめを送るグループ。`docs/push-setup.md` |
| `MAIL_FORWARD_TO` | 転送先のアドレス(カンマ区切り) | 家族メール。`docs/mail-setup.md` |
| `GROK_WEBHOOK_URL` / `GROK_WEBHOOK_KEY` | Grok のルーティンの Webhook | `docs/grok-morning-task.md` |
| `VAPID_SUBJECT` | `mailto:you@example.com` | 省略すると `APP_URL` |

入ったかどうか(値は見えず、名前だけ出る):

```bash
npx wrangler secret list
```

---

## 6. 型と設定を確かめる(任意)

```bash
npx tsc --noEmit                    # 型エラーがないか
npx wrangler deploy --dry-run       # 設定(D1・R2・Cron の結び付け)が読めるか。実際には出さない
```

`--dry-run` の出力に `DB` / `DEMO_DB`(D1)、`PHOTOS`(R2)、`ASSETS` が並べば結び付けは合っています。

---

## 7. 本番のドメインを決める(任意)

使わないなら飛ばします(`family-os.<サブドメイン>.workers.dev` だけで動きます)。

```bash
cp .deploy.env.example .deploy.env
# .deploy.env の FAMILY_OS_DOMAIN=os.family.example を自分のドメインに書き換える(Cloudflare で管理しているゾーンの下)
```

`.deploy.env` は `.gitignore` 済みです。DNS レコードはデプロイのときに Cloudflare が自動で作ります(同じ名前の既存レコードがあると失敗するので、先に消しておきます)。

---

## 8. デプロイする

```bash
npm run deploy
```

出力の最後に URL が出ます(`https://family-os.<サブドメイン>.workers.dev` と、手順7を設定していれば `https://os.family.example`)。
`APP_URL` を手順5で仮に入れていたなら、ここで正しい URL に入れ直します。

```bash
npx wrangler secret put APP_URL
```

---

## 9. 家族を入れて、家庭秘書をつなぐ

1. 家族を `/admin/import` で入れ、親の1人を管理者にする(`docs/import-format.md`)
2. 家庭秘書(Grok の LINE ボットなど)に家族OSの MCP をつなぐ(`docs/grok-setup.md`)
3. 家庭秘書に Webhook で頼めるようにする(画面の「ルーティン › 頼み先」。`docs/grok-morning-task.md`)

頼み先がなくても、文字起こしと議事録の下書きは Workers AI で動きます。

---

## 10. 動いているか確かめる

```bash
# リアルタイムのログ(画面を触りながら見る。Ctrl+C で止める)
npx wrangler tail

# 家族が登録されたか
npx wrangler d1 execute family-os --remote --command "SELECT id, name, role, status, is_admin FROM members"

# Cron は npm run deploy の出力の「schedule:」に3つ(0 22 * * * / 0 */3 * * * / */10 * * * *)出ていれば登録済み

# 朝のまとめを手で作ってみる(同じ日は2回作らない)
curl -X POST -H "Authorization: Bearer $(cat .admin-token)" https://<URL>/admin/digest
```

画面は `APP_URL` をブラウザで開きます。ログインのリンクは、MCP をつないだ家庭秘書に「画面を開いて」と頼むと届きます(道具 `create_login_link`)。

---

## 11. 続けてやること(必要なものだけ)

| やること | 手順 |
|---|---|
| 既存データの取り込み | `FAMILY_OS_URL=https://<URL> node scripts/import.mjs data.json`(dry run)→ `--write`。形式は `docs/import-format.md` |
| Claude / Grok から MCP で使う | `FAMILY_OS_URL=https://<URL> node scripts/mcp-token.mjs --member <名前>`(個人)/ `--client <名前>`(代理)。`docs/grok-setup.md` |
| 端末への通知 | 画面のベル →「届ける」。`docs/push-setup.md` |
| 家族メール | Email Routing を有効にし、キャッチオールを Worker に向ける。`docs/mail-setup.md` |

---

## 運用のコマンド

### 更新を出す

```bash
git pull
npm install
npx wrangler d1 migrations apply family-os --remote   # 新しい migrations があれば先に
npm run deploy
```

### main に入ったら自動で本番に出す(GitHub Actions。任意)

`.github/workflows/deploy.yml` が、main に入るたびに型を確かめ、migrations を当ててから本番に出します。GitHub の画面(Actions →「本番に出す」→ Run workflow)から手でも動かせます。
Secrets を入れるまでは何もしません。

1. Cloudflare のダッシュボードの Account API tokens で、テンプレート「Edit Cloudflare Workers」からトークンを作る。権限に D1 の書き込みを足し、対象は使うアカウントとゾーンだけにする
2. GitHub のリポジトリの Settings → Secrets and variables → Actions に入れる

| Secret | 値 |
|---|---|
| `CLOUDFLARE_API_TOKEN` | 1 で作ったトークン |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare のアカウントの ID |
| `FAMILY_OS_DOMAIN` | 本番のドメイン(`.deploy.env` と同じ) |

リポジトリが公開なら、実行の記録もだれでも見られます。Secrets は GitHub が伏せ、D1 の id・メール・workers.dev の URL は `scripts/mask-log.sh` が伏せます。
migrations は Worker より先に当たるので、前の版の Worker でも動く形(列や表を足すだけ)で書きます。

### バックアップと戻し

```bash
# D1 を SQL に書き出す
npx wrangler d1 export family-os --remote --output backup-$(date +%Y%m%d).sql

# D1 を過去の時点に戻す(Time Travel。30日以内)
npx wrangler d1 time-travel info    family-os
npx wrangler d1 time-travel restore family-os --timestamp 2026-11-20T12:00:00+09:00

# Worker を前の版に戻す
npx wrangler deployments list
npx wrangler rollback
```

書き出した `backup-*.sql` には家族のデータが入るので、リポジトリには入れません。

### R2 の中身を見る・取り出す

```bash
npx wrangler r2 object get family-os-photos/<キー> --remote --file ./out.jpg
npx wrangler r2 object put family-os-photos/<キー> --remote --file ./in.jpg
```

一覧はダッシュボード(R2 → family-os-photos)で見ます。まとめて取り込むときは `scripts/album-import.mjs` を使います。

### 手元で動かす

```bash
cp .dev.vars.example .dev.vars     # 値を入れる(.gitignore 済み)
npx wrangler d1 migrations apply family-os --local
npx wrangler dev                   # http://localhost:8787
```

---

## つまずいたとき

| 症状 | 原因と直し方 |
|---|---|
| `r2 bucket create` が `Please enable R2` で失敗 | ダッシュボードで R2 を1回有効にする(手順0) |
| `Couldn't find a D1 DB with the name or binding 'family-os'` | 手順3の `d1 create` が違うアカウントで行われた。`wrangler whoami` と `CLOUDFLARE_ACCOUNT_ID` を確かめる |
| `deploy` で `Authentication error [code: 10000]` | API トークンの権限不足(手順2-b の表)。または期限切れ → `wrangler login` し直す |
| `--domain` で失敗する | ドメインが同じアカウントのゾーンにない / 同じ名前の DNS レコードがすでにある |
| 議事録の下書きが返ってこない | 頼み先の Webhook が届いているか(画面の「ルーティン › 頼み先」)。4分たつと Workers AI で作り直す |
| 画面のログインのリンクが違う URL になる | `APP_URL` を入れ直す(手順8) |
| `no such table` | 手順4を `--remote` で実行していない |
| デプロイでダッシュボードで足した変数が消えた | `wrangler.jsonc` の `keep_vars: true` を消していないか |

---

## 片付ける(全部消すとき)

元に戻せません。先にバックアップを取ります。

```bash
npx wrangler d1 export family-os --remote --output final-backup.sql
npx wrangler delete                               # Worker(Cron・ドメインの結び付けも外れる)
npx wrangler d1 delete family-os
npx wrangler d1 delete family-os-demo
npx wrangler r2 bucket delete family-os-photos    # 中身が空でないと消せない(ダッシュボードで先に空にする)
```

## LINE ログイン(登録と入り直し)

家族の登録と、パスキーをなくしたときの入り直しに LINE ログインを使えます。普段のログインはパスキーだけです(LINE のアカウントを乗っ取られても入られないよう、LINE で入った人には「パスキーを作るだけ」の許可しか渡しません。入り直しは、ほかの親の承認が要ります)。

1. LINE Developers で、**公式アカウント(Messaging API)と同じプロバイダーの下に** LINE ログインのチャネルを作る(プロバイダーが違うと、同じ人でも userId が別の値になります)
2. コールバック URL を `https://os.family.example/auth/line/callback` にする
3. チャネル ID とチャネルシークレットを Worker のシークレットに入れる

```bash
npx wrangler secret put LINE_LOGIN_CHANNEL_ID
npx wrangler secret put LINE_LOGIN_CHANNEL_SECRET
```

入れると、ログインの画面に「LINE で登録・入り直し」が、「ログインと端末」に「LINE を結び付ける」が出ます。いまの家族は、ログインしてから「LINE を結び付ける」で自分の LINE を結び付けておきます。
