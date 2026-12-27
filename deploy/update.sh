#!/usr/bin/env bash
# On the server: unpack an uploaded bundle into /opt/surplus and restart the keeper.
# Usage: bash update.sh [path/to/surplus-deploy.tgz]   (default ~/surplus-deploy.tgz)
set -euo pipefail
BUNDLE="${1:-$HOME/surplus-deploy.tgz}"
APP=/opt/surplus
sudo mkdir -p "$APP" && sudo chown "$USER":"$USER" "$APP"
# keep the server's .env and node_modules; replace everything else
find "$APP" -mindepth 1 -maxdepth 1 ! -name .env ! -name node_modules -exec rm -rf {} +
tar -xzf "$BUNDLE" -C "$APP"
cd "$APP" && npm install --omit=dev --no-audit --no-fund --loglevel=error
if systemctl list-unit-files surplus-keeper.service >/dev/null 2>&1 && grep -qE '^BSC_TESTNET_PRIVATE_KEY=0x' "$APP/.env" 2>/dev/null; then
  sudo systemctl restart surplus-keeper
  sleep 2; sudo systemctl --no-pager status surplus-keeper | head -n 5
fi
echo "site files in $APP/web updated"
