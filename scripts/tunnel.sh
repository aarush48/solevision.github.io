#!/usr/bin/env bash
# Public HTTPS link for the running server (free Cloudflare Quick Tunnel, no account).
# Usage: npm run tunnel     (the server must already run on PORT, default 3000)
set -euo pipefail
cd "$(dirname "$0")/.."

PORT="${PORT:-3000}"
BIN="bin/cloudflared"

if [ ! -x "$BIN" ]; then
  mkdir -p bin
  os=$(uname -s)
  arch=$(uname -m)
  case "$os-$arch" in
    Linux-x86_64) url="https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64" ;;
    Linux-aarch64|Linux-arm64) url="https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64" ;;
    Darwin-arm64) url="https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-arm64.tgz" ;;
    Darwin-x86_64) url="https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-amd64.tgz" ;;
    *) echo "No cloudflared download for $os-$arch. Install it with: brew install cloudflared"; exit 1 ;;
  esac
  echo "Downloading cloudflared..."
  if [[ "$url" == *.tgz ]]; then
    curl -fsSL "$url" | tar -xz -C bin cloudflared
  else
    curl -fsSL -o "$BIN" "$url"
  fi
  chmod +x "$BIN"
fi

# Stable link (named Cloudflare tunnel with your own domain):
#   CLOUDFLARE_TUNNEL_TOKEN=... npm run tunnel     (or: npm run tunnel -- <token>)
# The public hostname (for example app.yourcompany.com) is set in the Cloudflare dashboard:
# Zero Trust -> Networks -> Tunnels -> your tunnel -> Public hostname -> http://localhost:$PORT
TOKEN="${CLOUDFLARE_TUNNEL_TOKEN:-${1:-}}"
if [ -n "$TOKEN" ]; then
  echo "Starting named tunnel. The app stays at your own hostname (set in the Cloudflare dashboard)."
  echo "Keep this window open. Press Ctrl+C to stop the link."
  exec "$BIN" tunnel run --token "$TOKEN" --no-autoupdate
fi

LOG="${TMPDIR:-/tmp}/solevision-tunnel.log"
"$BIN" tunnel --url "http://localhost:$PORT" --no-autoupdate > "$LOG" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null' EXIT INT TERM

URL=""
for _ in $(seq 1 40); do
  URL=$(grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" | head -n 1 || true)
  [ -n "$URL" ] && break
  sleep 1
done
if [ -z "$URL" ]; then
  echo "Tunnel did not start. See $LOG"
  exit 1
fi

echo "Public link: $URL"
echo "Keep this window open. Press Ctrl+C to stop the link."
wait "$PID"
