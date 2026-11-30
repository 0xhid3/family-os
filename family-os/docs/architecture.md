# 家族OSの全体の構成

```mermaid
flowchart TB
  subgraph 入口
    WEB["画面<br/>os.family.example"]
    GROK["LINE と Grok<br/>家庭秘書"]
    CLAUDE["Claude など<br/>個人のトークン"]
    MAIL["家族メール<br/>@family.example"]
  end

  subgraph WORKER["Cloudflare Worker(family-os)"]
    API["画面の API /api<br/>パスキーでログイン"]
    MCP["MCP の窓口 /mcp<br/>話している人の権限で動く"]
    MAILIN["メールの受け口<br/>Gmail に転送して分類"]
    TOOLS["道具(tools)<br/>7部門 × 6つの共通機能"]
    CRON["定期実行<br/>3時間ごと: 予定の取り込み<br/>毎朝7時: LINE の通知(停止中)"]
    ADMIN["管理 /admin<br/>取り込み・トークン発行"]
  end

  subgraph 置き場
    D1[("D1 family-os<br/>家族のデータ")]
    R2[("R2<br/>写真と動画")]
    DEMO[("D1 デモ<br/>デモの家族")]
    CAL["外のカレンダー<br/>iCal"]
  end

  WEB --> API
  GROK --> MCP
  CLAUDE --> MCP
  MAIL --> MAILIN
  API --> TOOLS
  MCP --> TOOLS
  TOOLS --> D1
  TOOLS --> R2
  API -. デモモード .-> DEMO
  MAILIN --> D1
  CRON --> CAL
  CRON --> D1
  ADMIN --> D1
  ADMIN --> R2
```


## コードとデータの分離

リポジトリには、どの家族でも同じ「仕組み」だけを置き、家族ごとのものは Cloudflare に置きます(The Twelve-Factor App の「設定は環境に」「データは外部のサービスに」と同じ考え方)。

| 種類 | 置き場所 |
| --- | --- |
| コード・DB の形(migrations)・一般的な手順(docs) | リポジトリ |
| 家族のデータ(タスク・予定・お金・記録・コンテキスト・ルーティンの指示・給与の内訳 など) | D1 |
| 写真・書類のファイル | R2 |
| 鍵・トークン・Webhook の URL | Worker のシークレット |
| 本番のドメイン・画面の URL(APP_URL) | Worker の変数・`.deploy.env`(リポジトリに入れない) |
| 家族ごとの運用の手引き | 家族OSのルールブック(家族経営) |

画面の入力例や docs に出てくる家族は、デモと同じ例の家族(健太・美咲・陽菜、ドメインは family.example)です。
