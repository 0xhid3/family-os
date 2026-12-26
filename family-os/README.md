# 家族OS

タスク・予定・家族会議の記録・書類・申請・家のルールを管理する仕組み。
画面(Web)と、MCP でつないだ家庭秘書(Grok の LINE ボットなど)から使う。Cloudflare Workers + D1 で動く。

自分の家族用に、自分の Cloudflare アカウントへデプロイして使う。1つのデプロイが1つの家族の分になる(手順は「セットアップ」)。

```
画面(家族)──────────────▶ Worker ─ D1(正本のデータ)
LINE ─ 家庭秘書(Grok など)─ MCP ─▶   │   R2(写真・書類)
                    ◀─ Webhook(ルーティン・議事録の下書き・コメントへの返信)
            Cron(毎朝7時)→ 朝のまとめを LINE のグループに送る
```

家族OS自身は LLM の鍵を持たない。考える仕事は頼み先(家庭秘書)に Webhook で頼み、文字起こしと、頼めなかったときの議事録の下書きは Cloudflare Workers AI で行う。

## MCP

同じ道具を MCP(`/mcp`)でも公開している。Grok の LINE ボットや Claude から使える。手順は `docs/grok-setup.md`。

| トークン | 使い道 | 発行 |
|---|---|---|
| 個人 | 本人が Claude などから使う。その人の権限で動く | `node scripts/mcp-token.mjs --member <名前>` |
| 代理 | 複数の家族の発言を受けるボット用。呼ぶたびに `acting_as` で話している人を渡し、その人の権限で動く | `node scripts/mcp-token.mjs --client <名前>` |

トークンはハッシュだけを DB に保存する。発行し直すと古いものは使えなくなり、`--revoke` で取り消せる。

## 考え方

- **リポジトリには仕組みだけを置く。** 家族の名前・ドメイン・口座・金額・お店の一覧などのデータは、コードにもマイグレーションにも書かない。すべて Cloudflare(D1・R2・シークレット・Worker の変数)に置く(コードとデータの分離。`docs/architecture.md`)。
- **データは D1 が正本。** 家庭秘書は `src/tools.ts` の道具(MCP)を通してしか DB に触らない。家庭秘書の記憶には何も置かない。
- **7つの部門 × 6つの共通機能。** 部門はテーブルを分けず、各レコードの `department_id` で持つ。

| 部門 | 中身 |
|---|---|
| 家族経営 | 方針と目標、家族会議、夫婦の分担 |
| 家計 | 収支と予算、資産と保険、税金と相続 |
| 暮らし | 家事と食事、住まいと防災、契約とアカウント |
| 学び | 学校と進路、習い事、大人の学び直し |
| 健康 | 通院と健診、心身のケア、介護 |
| つきあい | 親族、友人と地域、冠婚葬祭と贈り物 |
| 余暇 | 旅行と週末、趣味、思い出 |

| 共通機能 | テーブル |
|---|---|
| タスク(繰り返し含む) | `tasks` |
| カレンダー | `events` |
| 家族会議の記録 | `meeting_items`(決めたこと / 次に話すこと) |
| 書類 | `documents` |
| 申請 | `requests` |
| 家のルールブック | `rules`(ルール / 手順) |

## 権限

| | 親 | 子 |
|---|---|---|
| タスク・予定 | すべて | 見る・足す。直せるのは自分が担当か自分が作ったものだけ |
| 家計の部門 | ○ | 見られない(申請だけは出せる) |
| 書類 | ○ | × |
| 申請 | 承認・却下(自分の申請は別の親が承認) | 出す・取り下げる。自分の申請だけ見える |
| 家族会議 | すべて | 議題を出せる。決めたことは記録できない |
| ルール | 編集できる | 見るだけ |
| 家族の承認 | ○ | × |

家族の登録: 最初の家族は `/admin/import` で入れ(`docs/import-format.md`)、親の1人を管理者にする。2人目からは、管理者が画面の「家族」で足す。

## セットアップ

まっさらな PC からターミナルだけで終わらせる詳しい手順(ログイン・D1・R2・秘密情報・デプロイ・確かめ方・運用・つまずいたとき)は [`docs/cloudflare-setup.md`](docs/cloudflare-setup.md)。下は要点だけ。

1. **Cloudflare に使うアカウントでログインし、依存を入れる**(個人のアカウントで作る場合は先に切り替える)
   ```bash
   npx wrangler logout && npx wrangler login
   npm install
   ```
2. **D1(本番用・デモ用)と R2(写真)を作る**。`database_id` は `wrangler.jsonc` に書かなくてよい(名前で引く。デプロイのたびに、いま Worker に付いている同じ名前の DB を使い続ける)
   ```bash
   npx wrangler d1 create family-os
   npx wrangler d1 create family-os-demo
   npx wrangler r2 bucket create family-os-photos
   ```
3. **表を作る**
   ```bash
   npx wrangler d1 migrations apply family-os --remote
   ```
4. **秘密情報を入れる**(管理用の任意の長い文字列と画面の URL。朝のまとめを LINE に送るなら、LINE の Messaging API チャネルのアクセストークン)
   ```bash
   npx wrangler secret put ADMIN_TOKEN
   npx wrangler secret put LINE_CHANNEL_ACCESS_TOKEN   # 朝のまとめを LINE に送るときだけ
   npx wrangler secret put APP_URL     # 画面の URL(例: https://os.family.example)。ログインのリンク・パスキー・LINE のボタンに使う
   ```
5. **本番のドメインを決める**(使わないなら飛ばす。workers.dev の URL だけで動く)
   ```bash
   cp .deploy.env.example .deploy.env   # FAMILY_OS_DOMAIN を自分のドメインに書き換える。.deploy.env はリポジトリに入れない
   ```
6. **デプロイする**
   ```bash
   npm run deploy   # .deploy.env の FAMILY_OS_DOMAIN を本番のドメインとして渡す
   ```
7. **家族を入れる・既存データを取り込む**: `docs/import-format.md` を参照。
8. **家庭秘書をつなぐ**: `docs/grok-setup.md`(MCP)と `docs/grok-morning-task.md`(頼み先の Webhook)を参照。
9. **端末への通知(Web Push)を使えるようにする**: `docs/push-setup.md` を参照。

## デモモード

管理者は画面右上のアカウントのメニューから「デモモードを始める」を押すと、その端末だけダミーの家族(佐藤さん一家・4人)のデータで動く。人に見せるときに使う。

- 本物のデータには触れない。デモ用の D1(`DEMO_DB`)を別に持ち、画面の API をそちらへ向ける。写真は R2 の `demo/` の下。LINE の通知・メールの転送は送らない
- デモの中で足したり変えたりしてよい。「デモのデータを作り直す」で最初の状態に戻る
- 日付は今日を基準に作るので、いつ見せても最近のデータに見える。中身は `src/demo.ts`
- 表は本物の DB の形を写して作る。migrations を足したら、次にデモを開いたときに自動で作り直される

デモ用の D1 は `family-os-demo`(`wrangler.jsonc` の `DEMO_DB`)。作り直すときは `npx wrangler d1 create family-os-demo` で作るだけでよい(名前で引く)。

## 手元での確認

```bash
cp .dev.vars.example .dev.vars   # 値を入れる
npx wrangler d1 migrations apply family-os --local
npx wrangler dev
```

## 注意

- 通知(朝のまとめ・前の晩20時の「明日の段取り」(予定のメモに書いた段取りを親に。`src/day-plan.ts`)・時刻を決めたリマインド・任されたタスク・申請・家族のアドレスに届いたメール)は、画面の上の帯のベルに出し、許可した端末には Web Push で届ける。LINE の push は月の無料通数に数えられるので使わない。例外は朝のまとめで、毎朝7時に家族の LINE グループへ、今日の予定とタスクを Flex Message のカルーセル1通(総合・部門別・一人ずつの予定・新しい提案)で送る(`LINE_CHANNEL_ACCESS_TOKEN` と `LINE_GROUP_ID` があるとき。`docs/push-setup.md`)。
- 通知の出し方は、人ごと・種類ごとに「端末にも届ける・ベルだけ・出さない」を選べる(画面右上のアカウントのメニューの「通知とタイムライン」、または LINE で「提案の通知を届けて」のように頼む)。タスクへのコメント・新しい提案・予定に入れられた、も通知できる(提案と予定は、既定では出さない)。同じ画面で、タイムラインの「すべて」に出すタブも選べる。
- 保育園の日を入れると、送り・お迎えの予定が45分前から入り、曜日ごとの担当が付く。担当の会社のカレンダーには「私用」の招待を送る(`docs/push-setup.md`)。
- Grok に頼むと、保育園のアプリの連絡帳の家庭の欄(体温・睡眠・食事・連絡など)を書いて一時保存する。送信は親がアプリで中身を見てから押す(`src/nursery-diary.ts`)。
- ホームの上に、住まいの住所の市区町村の天気(今・24時間・7日間)を出す(`src/weather.ts`)。鍵はいらない。外に渡すのは市区町村の名前とおよその緯度経度だけ(国土地理院の住所検索と Open-Meteo。Open-Meteo の無料の API は非商用に限る)。
- `/admin/*` は `ADMIN_TOKEN` がないと使えない。`POST /admin/digest` で朝のまとめを手動で作れる(ベル・Web Push は同じ日は2回作らない。LINE には呼ぶたびに送る)。`POST /admin/digest?dry=1` は何も送らず、LINE のまとめを作って LINE の検証に通した結果を返す。`POST /admin/plan` で「明日の段取り」を手動で作れる(同じ日は2回作らない)。`POST /admin/plan?dry=1&date=YYYY-MM-DD` は何も送らず、親ごとの「明日の段取り」と、その日の朝のまとめの本文を返す。

## ライセンス

MIT License(`LICENSE`)。
