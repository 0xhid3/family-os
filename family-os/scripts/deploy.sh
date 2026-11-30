#!/bin/sh
# 本番に出す。家族ごとの値(本番のドメイン)はリポジトリに置かず、.deploy.env から読む(コードとデータの分離)。
#   .deploy.env の例:  FAMILY_OS_DOMAIN=os.family.example
# 画面の URL(APP_URL)は Cloudflare の Worker の変数(ダッシュボード)か wrangler secret put APP_URL で入れておく(keep_vars で消さない)。
set -e
cd "$(dirname "$0")/.."
[ -f .deploy.env ] && . ./.deploy.env
if [ -n "$FAMILY_OS_DOMAIN" ]; then
  npx wrangler deploy --domain "$FAMILY_OS_DOMAIN" "$@"
else
  echo "FAMILY_OS_DOMAIN がないので、workers.dev だけに出します(.deploy.env に書くと本番のドメインにも出します)" >&2
  npx wrangler deploy "$@"
fi
