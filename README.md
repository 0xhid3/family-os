# 家族OS

家族の LINE と画面から、タスク・予定・家族会議・書類・家計・健康・育児の記録などを管理する仕組み。Cloudflare Workers + D1 で動き、LLM(Grok・GPT・Claude など)は差し替えられる。

本体は [`family-os/`](family-os/) にある。説明は [`family-os/README.md`](family-os/README.md)、Cloudflare(Workers・D1・R2)のセットアップをターミナルだけで行う手順は [`family-os/docs/cloudflare-setup.md`](family-os/docs/cloudflare-setup.md)。

- リポジトリには仕組み(コード・DB の形・一般的な手順)だけを置き、家族のデータは各自の Cloudflare に置く
- ライセンス: MIT(`LICENSE`)
