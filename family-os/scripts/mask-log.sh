#!/bin/sh
# wrangler の出力から、家族ごとの値(D1 などの id・メール・workers.dev の URL)を消す。公開のリポジトリの Actions の記録用。
exec sed -E \
  -e 's/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/<id>/g' \
  -e 's/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/<mail>/g' \
  -e 's#[A-Za-z0-9.-]+\.workers\.dev#<workers.dev>#g' \
  -e 's#accounts/[0-9a-f]{32}#accounts/<id>#g'
