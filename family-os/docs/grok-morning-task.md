# ルーティンを Grok に頼む(家族OS Webhook)

ルーティン(部門ごとの調べもの)は、家族OSが Grok を Webhook で呼んで頼みます。
Grok は家族OSの MCP(family-os)で調べた結果を書き戻します。LINE には送りません。

## 流れ

1. 家族OSの10分ごとの Cron が、日本時間の7時〜21時台に、回す時期が来たルーティン(`next_run_on` が今日以前)を探す
2. まだ今日頼んでいないものがあれば、Grok の「家族OS Webhook」に POST する(`src/grok-webhook.ts`)
3. Grok は `get_due_routines` を呼び、`routine_ids` のルーティンを1つずつ調べて、`complete_routine` で「提案」に書き戻す
4. 書き戻すと次の実行日に進む。頼んだのに書き戻されなかったものは、次の日にまた頼む

画面の「次の実行で回す」を押すと、10分以内に Grok に頼みます。

## 頼み先の設定

画面の **ルーティン › 頼み先**(管理者だけ)で、Webhook の URL と鍵を入れます。頼み先を Grok 以外の AI に替えるときもここで替えます(`src/agent-target.ts`)。

- **頼み先**: 名前・Webhook の URL・鍵。鍵は画面に出さず、末尾4文字だけ見せます
- **頼むときの手順**: ルーティンを頼むたびに本文の `instructions` に入れる手順。既定の手順から変えられます
- **家庭秘書のルール**: 頼み先にずっと従ってほしいことを項目ごとに残します。「保存して送る」で `rules.update` を送り、MCP でつないだ AI にも最初の説明で渡します。新しい頼み先には「すべてを今の頼み先に送り直す」でまとめて送れます
- **新しい頼み先に貼る設定**: つなぎ方・届く本文・手順・ルールをまとめた文。新しい AI の設定に貼れば、同じ動きを作り直せます(鍵とトークンは入っていません)

これらは家族OSの D1(`settings` の `agent_target`・`agent_steps`・`agent_rules`)に入ります。AI(MCP の道具)からは変えられません。

画面で入れていないときは、これまでどおり Worker のシークレットを使います。

```bash
npx wrangler secret put GROK_WEBHOOK_URL   # Grok の「家族OS Webhook」の URL
npx wrangler secret put GROK_WEBHOOK_KEY   # Grok のルーティンの画面でコピーした鍵
```

鍵は `Authorization: Bearer <鍵>` で付けます。URL か鍵がないときは頼みません。
頼めなかった(Webhook がエラーを返した)ときは、管理者のベルに出し、10分後にもう一度頼みます。

## 送る本文(JSON)

```json
{
  "type": "routines.due",
  "requested_by": "家族OS(ルーティンの定期実行)",
  "acting_as": "健太",
  "now": "2026-11-27(金) 07:00",
  "date": "2026-11-27",
  "routine_ids": [10],
  "routines": [{ "id": 10, "title": "今週の献立", "cadence": "weekly", "department": "暮らし", "instructions": "よく行くスーパー: スーパー…(ルーティンの指示)" }],
  "instructions": "家族OSの MCP の道具は acting_as を…(手順)"
}
```

Grok への指示は家族OS側で管理します。

## 家庭秘書のルールを足す(rules.update)

家庭秘書のルールに足してほしいことも、同じ Webhook で送れます。管理用のトークンで `POST /admin/grok-rules` を呼ぶと、次の本文を送ります(`section`・`rules` を省くと、保育園と送り・お迎えのルール)。

```json
{
  "type": "rules.update",
  "requested_by": "家族OS(管理者)",
  "now": "2026-11-27(金) 11:00",
  "section": "予定とカレンダー",
  "rules": "- 保育園・学校の予定表(スクショ)が送られてきたら…",
  "instructions": "家庭秘書のルールの【予定とカレンダー】に、rules の行を足して、これからずっと従う…"
}
```

同じルールは、家族OSの MCP の最初の説明(`initialize` の `instructions`)にも入っているので、家庭秘書がルールを覚えきれなくても、つなぐたびに読みます。

- `routines[].instructions`: そのルーティンで何を調べ、何を伝えるか。家族OSのルーティンの画面の「直す」で変えると、次から Grok に渡る指示が変わる
- `instructions`: どのルーティンにも共通の手順(get_due_routines で家族のコンテキストを読む → 調べる → complete_routine で書き戻す、LINE には送らない)

Grok 側の「家族OS Webhook」には、受け取った本文の指示に従うことだけを持たせ、ルーティンごとの中身は書かない。

## 前の形(Grok の毎朝のタスク)

前は Grok のアプリに「毎朝7時に get_due_routines を呼ぶ」タスクを登録していました。
Webhook に切り替えたら、そのタスクは消してください。残っていると、同じルーティンを二度調べます。
