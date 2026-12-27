#!/usr/bin/env bash
# Build dist/surplus-deploy.tgz: the site, the keeper and what it reads. Run locally after `npm run compile`.
# Upload the file to the server and run deploy/server-setup.sh (first time) or deploy/update.sh (later).
# No keys go in the bundle: the server keeps its own /opt/surplus/.env.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=dist/bundle
rm -rf "$OUT" && mkdir -p "$OUT/scripts" "$OUT/docs/runs" "$OUT/deploy"
tar --exclude=design -cf - web | tar -xf - -C "$OUT"
cp scripts/keeper.mjs "$OUT/scripts/"
cp "docs/runs/$(ls docs/runs | grep -- '-deploy-venus.json$' | sort | tail -n 1)" "$OUT/docs/runs/"
for a in LendingPool.sol/LendingPool.json LiquidationAuction.sol/LiquidationAuction.json \
         VenusPriceSource.sol/VenusPriceSource.json mocks/MockToken.sol/MockToken.json; do
  mkdir -p "$OUT/artifacts/contracts/$(dirname "$a")" && cp "artifacts/contracts/$a" "$OUT/artifacts/contracts/$a"
done
cp deploy/server-setup.sh deploy/update.sh "$OUT/deploy/"
cat > "$OUT/package.json" <<JSON
{ "name": "surplus-keeper", "private": true, "type": "module",
  "dependencies": { "viem": "2.55.19", "@fhevm/sdk": "0.14.9" } }
JSON
if grep -rqiE 'PRIVATE_KEY=0x[0-9a-f]{8}' "$OUT"; then echo "refusing: a key is in the bundle" >&2; exit 1; fi
tar -czf dist/surplus-deploy.tgz -C "$OUT" .
echo "built dist/surplus-deploy.tgz ($(du -h dist/surplus-deploy.tgz | cut -f1))"
