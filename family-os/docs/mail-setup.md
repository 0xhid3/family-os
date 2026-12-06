# 家族メール(family.example)

家庭で登録するサービスのメールを family.example に集め、家族OSが受け取ります。

```
サービス → xxx@family.example → Cloudflare Email Routing → family-os Worker
                                                          ├ 夫婦の Gmail に転送(MAIL_FORWARD_TO)
                                                          └ 読み取り → 部門・要対応・期限 → タイムライン / メールの画面
```

## 今の設定(2026-11-24)

- Email Routing: 有効(MX・SPF・DKIM は Cloudflare が自動で設定)
- `os@family.example` → Worker `family-os`
- キャッチオール(それ以外の宛先): **ダッシュボードで Worker に向ける必要あり**(下の手順)。wrangler からはキャッチオールに Worker を選べない
- 転送先(`MAIL_FORWARD_TO` の秘密情報): 健太。美咲の Gmail は確認後に足す

## キャッチオールを家族OSに向ける(ダッシュボード)

Cloudflare のダッシュボード → family.example → Email → Email Routing → Routing rules → Catch-all address の Edit → Action を「Send to a Worker」、Destination を `family-os` にして保存し、有効にする。

これで `amazon@family.example` のように、サービスごとに好きなアドレスで登録できます。どの宛先に届いたかで、どのサービスのメールかがわかり、迷惑メールが来たときにどこから漏れたかもわかります。

## 転送先を足す

```bash
npx wrangler email routing addresses create <Gmail のアドレス>
```

本人に確認のメールが届くので、リンクを押してもらいます。確認できたら、転送先を全部カンマ区切りで入れ直します。

```bash
printf 'a@gmail.com,b@gmail.com' | npx wrangler secret put MAIL_FORWARD_TO
```

## 振り分けのルール

差出人のドメイン(またはアドレス)で部門とサービス名を決めます。はじめから電力・ガス・通信・銀行・証券・旅行などのルールが入っています。LINE で家庭秘書に頼めば足せます。

> @Grok example.co.jp のメールは学びの部門で、名前は「〇〇塾」にして

(道具 `add_mail_rule`。一覧は `list_mail_rules`)

「お支払」「期限」「更新」「提出」などの言葉があるメールは「要対応」になり、期限らしい日付を本文から拾います。タイムラインかメールの画面の「タスクにする」でタスクにできます(LINE なら道具 `mail_to_task`)。

メールの中身は親だけが見られます。

## 家族のアドレスから送る

空メールで登録する配信サービス(学校・自治体・お店のお知らせなど)や短い問い合わせは、家族のアドレス(`MAIL_FROM`)から送れます。メールの画面の「送る」か、家庭秘書に頼みます(道具 `send_mail`。送った記録は `list_sent_mails`)。

- 返信は家族メールに届きます。登録の確認のリンクなどは、メールの画面で開きます
- 送れるのは親だけ。送る前に宛先と中身を確かめます(画面は確認を出し、家庭秘書は家族の OK をもらってから送る)。1日に家族で10通まで
- 送った記録は、送れなかったものも含めて `sent_mails` に残ります

家族の外の宛先に送るには、Cloudflare の Email Sending でドメインを登録し(`npx wrangler email sending enable <ドメイン>`)、Workers の有料プランで使います。無料プランや未登録のときは、Email Routing で「確認済み」にした宛先にしか送れません。
