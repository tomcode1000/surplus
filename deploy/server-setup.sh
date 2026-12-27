#!/usr/bin/env bash
# One-time setup of Surplus on the Lightsail server that already runs Detour behind Caddy.
# Usage: bash server-setup.sh surplus.54-255-109-186.sslip.io [path/to/surplus-deploy.tgz]
# Adds a second Caddy site (Detour's block is left as it is), unpacks the bundle into /opt/surplus
# and installs the keeper as a service. The testnet key goes in /opt/surplus/.env; this script never asks for it.
set -euo pipefail
DOMAIN="${1:?usage: bash server-setup.sh your.domain [bundle.tgz]}"
BUNDLE="${2:-$HOME/surplus-deploy.tgz}"
APP=/opt/surplus
HERE="$(mktemp -d)"; tar -xzf "$BUNDLE" -C "$HERE" ./deploy/update.sh
command -v node >/dev/null || { curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -; sudo apt-get install -y nodejs; }
command -v caddy >/dev/null || { echo "Caddy not found: this script expects the Detour server" >&2; exit 1; }

bash "$HERE/deploy/update.sh" "$BUNDLE"

if [ ! -f "$APP/.env" ]; then
  printf 'BSC_TESTNET_PRIVATE_KEY=\nKEEPER_MAX_RUNS_PER_DAY=20\n' > "$APP/.env"
fi
# The keeper gets its own port (8787 can be taken by another app on a shared server).
grep -q '^KEEPER_PORT=' "$APP/.env" || printf 'KEEPER_PORT=8797\n' >> "$APP/.env"
PORT="$(grep '^KEEPER_PORT=' "$APP/.env" | cut -d= -f2)"
chmod 600 "$APP/.env"

sudo tee /etc/systemd/system/surplus-keeper.service >/dev/null <<UNIT
[Unit]
Description=Surplus demo keeper (BSC testnet)
After=network-online.target

[Service]
User=$USER
WorkingDirectory=$APP
ExecStart=/usr/bin/node scripts/keeper.mjs
Restart=always
RestartSec=10
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable surplus-keeper >/dev/null

# Add the Surplus site to Caddy, only if it is not there yet, and only if the new config validates.
if ! grep -q "^$DOMAIN " /etc/caddy/Caddyfile; then
  sudo cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-surplus
  TMP="$(mktemp)"
  sudo cat /etc/caddy/Caddyfile > "$TMP"
  cat >> "$TMP" <<CADDY

$DOMAIN {
  encode gzip
  handle_path /keeper/* {
    reverse_proxy 127.0.0.1:$PORT
  }
  handle {
    root * $APP/web
    file_server
  }
}
CADDY
  sudo caddy validate --adapter caddyfile --config "$TMP" >/dev/null
  sudo cp "$TMP" /etc/caddy/Caddyfile
  sudo systemctl reload caddy
fi

if grep -qE '^BSC_TESTNET_PRIVATE_KEY=0x' "$APP/.env"; then
  sudo systemctl restart surplus-keeper
  echo "keeper started"
else
  echo "Next: put the testnet key in $APP/.env  (nano $APP/.env), then: sudo systemctl restart surplus-keeper"
fi
echo "site: https://$DOMAIN"
