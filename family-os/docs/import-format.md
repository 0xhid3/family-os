# 既存データの取り込み

Notion のページや Grok のメモリーにあるデータを、次の JSON にまとめて `POST /admin/import` に送ります。

- 既定は **dry run**(書き込まずに、件数と問題点だけを返す)。`?dry_run=0` を付けたときだけ書き込みます。
- 問題点(`problems`)が1つでもあると、`dry_run=0` でも書き込みません。全部直してから送ります。
- 取り込んだレコードには `source` の値が入るので、あとで取り込み元ごとに確認・削除できます。

## 形式

```json
{
  "source": "notion",
  "members": [
    { "name": "健太", "role": "parent" },
    { "name": "たろう", "role": "child" }
  ],
  "tasks": [
    { "title": "車検の予約", "department": "暮らし", "assignee": "健太", "due_date": "2026-12-10", "status": "open", "recurrence": null, "notes": "" }
  ],
  "events": [
    { "title": "保育園の面談", "department": "学び", "starts_at": "2026-12-03T10:00", "ends_at": "2026-12-03T10:30", "location": "", "participants": ["健太"], "driver": null }
  ],
  "meeting_items": [
    { "kind": "decision", "content": "お小遣いは月1000円", "department": "家計", "held_on": "2026-10-01" },
    { "kind": "topic", "content": "年末の帰省の日程" }
  ],
  "documents": [
    { "title": "パスポート(たろう)", "department": "暮らし", "owner": "たろう", "expires_on": "2028-04-01", "location": "書斎の引き出し" }
  ],
  "rules": [
    { "kind": "rule", "title": "ゲームの時間", "body": "平日は1日1時間まで", "department": "学び" },
    { "kind": "procedure", "title": "地震のとき", "body": "1. 机の下 2. 揺れが収まったら玄関を開ける 3. 集合場所は〇〇公園", "department": "暮らし" }
  ]
}
```

| 項目 | 値 |
|---|---|
| department | 家族経営・家計・暮らし・学び・健康・つきあい・余暇(英字の id も可) |
| 日付 | `YYYY-MM-DD`。予定の日時は `YYYY-MM-DDTHH:MM`(日本時間) |
| status(tasks) | open / done / cancelled |
| recurrence | daily / weekly / monthly / yearly / null |
| kind(meeting_items) | decision(決めたこと) / topic(次に話すこと) |
| kind(rules) | rule(ルール) / procedure(手順) |
| assignee・owner・participants・driver | `members` の name と同じ名前 |

## 最初の管理者を決める

`members` で入れた家族は、まだ誰も管理者ではありません。親の1人を管理者にします。

```bash
npx wrangler d1 execute family-os --remote --command "UPDATE members SET is_admin = 1 WHERE name = '健太'"
```

2人目からの家族は、管理者が画面の「家族」で足せます。

## Grok から書き出すときの頼み方

Grok に次のように頼むと、この形式の JSON を作らせられます。

> あなたが覚えている家族のタスク・予定・決めたこと・書類・ルールを、全部次の JSON 形式で書き出してください。部門は 家族経営・家計・暮らし・学び・健康・つきあい・余暇 のどれかを選び、日付は YYYY-MM-DD にしてください。(上の形式を貼る)

## 送り方

```bash
node scripts/import.mjs data.json            # dry run
node scripts/import.mjs data.json --write    # 書き込む
```

環境変数 `FAMILY_OS_URL`(Worker の URL)と `ADMIN_TOKEN` を設定しておきます。

## ステップ離乳食の「食べた食材の履歴」

ステップ離乳食(カラダノート)の「レポート」で書き出した PDF から、食べた食材・初めて食べた日・好み(すき・ふつう・にがて)を食材リストに入れる。

```bash
node scripts/stepbaby-import.mjs stepbabyfood-memory.pdf <子どもの名前> --dry-run   # 読み取った食材・好みを見るだけ
FAMILY_OS_URL=https://... node scripts/stepbaby-import.mjs stepbabyfood-memory.pdf <子どもの名前>
```

- PDF を読むのに poppler の `pdftotext`・`pdftoppm` を使う(`brew install poppler`)
- 名前は家族OSの見本の一覧(`src/weaning-data.ts`)にそろえる。前から入っていた「ご飯」「パン」なども「白米」「食パン」にまとまり、初めての日は早いほうが残る
- 何度取り込んでも同じ食材は増えない
- 好みは、行の右の顔の絵の色で読む(ピンク=すき・緑=ふつう・黄=にがて・絵がなければまだ)。家族OSで好みをもう付けた食材は上書きしない
- 書き出した PDF は家族の記録なので、リポジトリに入れない(`.gitignore` で `stepbaby*.pdf` などを外している)
