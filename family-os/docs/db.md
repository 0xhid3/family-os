# データベースの決めごと

家族OS のデータは Cloudflare D1(SQLite)に入れる。表の形は `scripts/schema/target.sql` にまとめてあり、
`migrations/0056_schema_v2.sql` はそこから `scripts/schema/rebuild.mjs` で作った。

## 時刻と日付

| 種類 | 形 | 例 |
|---|---|---|
| 時刻 | 日本時間の RFC 3339(秒まで、`+09:00` 付き) | `2026-12-04T09:30:00+09:00` |
| 日付 | `YYYY-MM-DD` | `2026-12-04` |
| 月 | `YYYY-MM` | `2026-12` |
| 予定の開始・終了 | 終日は日付、時刻があれば時刻 | `2026-12-04` / `2026-12-04T10:00:00+09:00` |

- どの時刻の列も、CHECK で形をしばってある。世界標準時(`2026-12-04 00:30:00`・`…Z`)や秒のない形(`2026-12-04T09:30`)で書くと、書き込みが止まる。
- どれも同じ長さ・同じ時差なので、文字のまま大小を比べられる。日付は頭の10文字、時:分は 12〜16 文字目。
- 日付で引くときは `substr(col, 1, 10) = ?` ではなく、`col >= 'その日' AND col < '次の日'` にする(索引が効く。`dayAfter()`)。
- **SQL の `date()`・`datetime()` は時刻の列に使わない。** `+09:00` を読んで世界標準時に戻してしまう。`julianday()` の差は使ってよい。
- 今の時刻は、コードでは `nowAt()`(`src/time.ts`)、SQL の中では `sqlNow()` の式。列の既定の値も同じ式。
- 画面や AI から来た時刻は `toAt()` で DB の形にする(時差がなければ日本時間として読む)。
- 育児の記録(`baby_logs.at`)は、コードの中では分までの形(`2026-12-04T09:30`)で扱い、DB との出入りで形を変える(`atFromMinute()`・`substr(at, 1, 16)`)。
- `substr(at, 1, 16) AS at` のように列と同じ名前の別名を付けたら、並べるときは `ORDER BY 表.at` と書く。`ORDER BY at` は別名(式)を指すので、索引の順で読めず、全部を並べ替える。最初・最後の1行は `min(substr(…))` ではなく `ORDER BY 表.at LIMIT 1` で引く。

## 表の決まり

- すべての表を `STRICT` にする。整数の列に小数は入らない(量・分は四捨五入してから書く)。
- 直せる行を持つ表には `updated_at` を置く。トリガー(`<表>_touch`)が、行を直したときに自動で今の時刻にする。
- お金の表(`fin_*`・`kid_pots`・`kid_savings`・`gifts`)は、直す・消す前の行を `change_log` に残す(トリガー)。
- 家族(`members`)にぶら下がる行(ログイン・通知・好みなど)は `ON DELETE CASCADE`。家族の行そのものは消さず、`status` で止める。
- JSON の配列で ID を持たない。予定の参加者は `event_participants`、提案に付けた写真は `insight_photos` に入れる。

## タイムラインの表(feed_items)

タイムラインに出る投稿の「何が・いつ・誰に見せるか」だけを `feed_items` に置く(type・item_id・grp(タブ)・at・dept・audience・owner_id)。
画面は、この表を新しい順に30件読み、中身(題・人の名前・補足)だけを元の表から id で引く(`src/web.ts` の `TIMELINE_PARTS`)。

- 元の表のトリガー(`<表>_feed_insert`・`_feed_update`・`_feed_delete`)が、行が増えた・直った・消えたときに、その行から作る投稿を消してから作り直す。トリガーは `scripts/schema/feed.mjs` で作る。
- **タイムラインに出す表を足すとき・投稿の決まり(どの行が投稿になるか・時刻・部門・誰に見せるか)を変えるときは、`feed.mjs` と `TIMELINE_PARTS` を一緒に直し、`node scripts/schema/feed.mjs` で作ったトリガーを migration にする**(古いトリガーは `DROP TRIGGER` してから作る)。トリガーを足さずに表だけ足すと、タイムラインに出ない。
- 写真の投稿は、同じアルバム・同じ人・同じ分(`created_at` の先頭16文字)の写真を1つにまとめる。id はまとめた中でいちばん新しい写真の id。
- 提案へのコメントは投稿にせず、もとの提案の `at` をいちばん新しいコメントの時刻に上げる。
- 子に見せない決まり(親だけのタブ・家計の部門・`audience = 'parents'`・ほかの人の申請)は、`feed_items` の列で決める(`CHILD_FEED`)。
- 続きの位置は、前のページの最後の投稿の「時刻|種類|id」。同じ時刻の投稿がページの境目にあっても落とさない。

## 返信・メモの添付(comment_files)

返信(タイムライン)とメールのメモに付けた写真・動画・ファイルは `comment_files` に置く(`src/comment-files.ts`)。本体は R2(`PHOTOS` の `comments/` の下)で、アルバムには入れない。

- コメントは4つの表(`feed_comments`・`task_comments`・`insight_comments`・`photo_comments`)に分かれているので、どの表のコメントかは `th`(コメント欄。`'feed:mail_received:12'`・`'task:3'` など)で表し、`comment_id` はその表の id。外部キーは付けられないので、付けるときに「その欄にある、本人のコメントか」を確かめる。
- 見られるのは、そのコメント欄を見られる人だけ(親だけのメールのメモ・家計のタスク・子に見せない提案は、子には見せない)。
- 画面はコメントを書いてから、返ってきた id にファイルを付ける(`status` は送っている間 `'uploading'`、送り終えたら `'ready'`)。1つ 95MB・1つのコメントに10個まで。

## 列の意味が変わったところ(0056 から)

| 前 | 今 |
|---|---|
| `events.participant_ids`(JSON。空なら全員) | `event_participants` + `events.for_all`。API では `participant_ids` を今までどおり返す(`src/event-people.ts`) |
| `insights.photo_ids`(JSON) | `insight_photos`(並び順つき) |
| `tasks.source = 'recurrence:<id>'` | `tasks.recurrence_of` |
| `baby_logs.kind = 'custom:<id>'` | `kind = 'custom'` + `custom_kind_id`。画面と AI には `custom:<id>` で見せる |
| `feed_likes.th` | `feed_likes.item_type` + `item_id` |

## 表を作り直すとき

1. `scripts/schema/target.sql` を直す。
2. `node scripts/schema/rebuild.mjs scripts/schema/target.sql <今の形の DB> <出力 .sql> <展開した target>` で migration を作る。
3. 本番の写しで、行の数・お金の合計・参照・続き番号が変わらないことを確かめてから出す。

D1 では LIKE・GLOB の型は 50 バイトまで。CHECK の形の確かめは、GLOB ではなく関数で往復させて同じ値に戻るかで見ている。
