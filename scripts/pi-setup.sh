#!/usr/bin/env bash
# Sets up the poker server on a Raspberry Pi, or updates it.
#
#   bash scripts/pi-setup.sh
#
# Safe to run again: after "git pull", run it to rebuild and restart.
# The guide that goes with it is docs/RASPBERRY_PI.md.
#
# What it does:
#   1. Installs Node.js 22 if it's missing (from NodeSource, the usual source for Debian)
#   2. Builds the game
#   3. Makes it a background service called "poker" that starts with the Pi
#
# The server only listens on the Pi itself. Nothing outside can reach it until
# you connect a Cloudflare Tunnel, which this script does not do.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
repo=$PWD
port=8787
unit=/etc/systemd/system/poker.service

say() { printf '\n\033[1;36m%s\033[0m\n' "$*"; }
stop() { printf '\n\033[1;31m%s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -ne 0 ] || stop "Run this without sudo. It asks for your password when it needs it."
command -v systemctl >/dev/null || stop "This needs a system with systemd, such as Raspberry Pi OS."
case "$repo" in *[[:space:]%\"\\]*) stop "Move this folder somewhere without spaces or symbols in its path, then try again." ;; esac

node_major() { command -v node >/dev/null && node -p 'process.versions.node.split(".")[0]' || echo 0; }

if [ "$(node_major)" -lt 22 ]; then
  case "$(uname -m)" in
    aarch64 | x86_64) ;;
    *) stop "This needs the 64-bit version of Raspberry Pi OS. Re-flash the card and pick the 64-bit one." ;;
  esac
  say "Installing Node.js 22"
  sudo apt-get install -y curl
  installer=$(mktemp)
  curl -fsSL https://deb.nodesource.com/setup_22.x -o "$installer"
  sudo -E bash "$installer"
  rm -f "$installer"
  sudo apt-get install -y nodejs
  hash -r
  [ "$(node_major)" -ge 22 ] || stop "Node.js 22 didn't install. The messages above should say why."
fi

say "Building the game (a few minutes on a Pi)"
npm ci --no-audit --no-fund
npm run build

say "Setting up the background service"
sudo tee "$unit" >/dev/null <<UNIT
[Unit]
Description=Poker game server
After=network-online.target
Wants=network-online.target

[Service]
User=$(id -un)
WorkingDirectory=$repo
ExecStart=$(command -v node) $repo/apps/server/dist/server.mjs
Environment=NODE_ENV=production PORT=$port HOST=127.0.0.1 TRUST_PROXY=cloudflare
Restart=always
RestartSec=3
# It only needs to read its own files, so it isn't allowed to change anything.
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=read-only
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable poker
sudo systemctl restart poker

for _ in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:$port/healthz" >/dev/null 2>&1; then
    say "The poker server is running on this Pi."
    echo "It starts by itself whenever the Pi does. Next: connect the tunnel (docs/RASPBERRY_PI.md, step 4)."
    exit 0
  fi
  sleep 1
done
stop "The server didn't answer. See what it said with:  journalctl -u poker -n 30"
