#!/bin/bash
# Sync the Cloudflare Pages deploy directory from the source project.
set -euo pipefail
SRC=/workspace/i_really_hate_skywalk
OUT=/workspace/work_cloudflare/site
rm -rf "$OUT"
mkdir -p "$OUT/functions/api"
cp "$SRC/index.html" "$SRC/hwanyeong.html" "$SRC/hw-u6wb7u.html" "$SRC/hw-diary-q8m4v2.html" "$SRC/seoha.html" "$SRC/board.html" "$SRC/admin.html" "$SRC/nick-check-hw9k3m.html" "$SRC/market-vote-mh8q2w.html" "$SRC/catalog-base.json" "$SRC/notices.json" "$SRC/feedback-thanks.html" "$OUT/"
cp -r "$SRC/myhome_material_icons" "$OUT/"
cp -r "$SRC/assets" "$OUT/"
cp "$SRC/functions/api/market.js" "$OUT/functions/api/market.js"
cp "$SRC/functions/api/hwanyeong.js" "$OUT/functions/api/hwanyeong.js"
cp "$SRC/functions/api/feedback.js" "$OUT/functions/api/feedback.js"
cp "$SRC/functions/api/guestbook.js" "$OUT/functions/api/guestbook.js"
cp "$SRC/functions/api/board.js" "$OUT/functions/api/board.js"
cp "$SRC/functions/api/seoha-stats.js" "$OUT/functions/api/seoha-stats.js"
cp "$SRC/functions/api/hw-diary.js" "$OUT/functions/api/hw-diary.js"
cp "$SRC/functions/api/hw-og-image.js" "$OUT/functions/api/hw-og-image.js"
cp "$SRC/functions/api/hw-diary-og-image.js" "$OUT/functions/api/hw-diary-og-image.js"
cp "$SRC/functions/api/nick-check.js" "$OUT/functions/api/nick-check.js"
cp "$SRC/functions/api/market-vote.js" "$OUT/functions/api/market-vote.js"
cp "$SRC/functions/hw-u6wb7u.js" "$OUT/functions/hw-u6wb7u.js"
cp "$SRC/functions/hw-diary-q8m4v2.js" "$OUT/functions/hw-diary-q8m4v2.js"
echo "site contents:"
ls -la "$OUT"
echo "icons: $(ls "$OUT/myhome_material_icons" | wc -l)"
echo "assets: $(ls "$OUT/assets" | wc -l)"
