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
