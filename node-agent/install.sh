#!/usr/bin/env bash
# install.sh — Sentinel node-agent installer.
#
# Usage:
#   ./install.sh            # manual mode: writes .env, prints nohup / Termux steps
#   ./install.sh --systemd  # Linux VPS/desktop with systemd: installs a user service
#
# What it does:
#   1. creates SENTINEL_NODE_HOME (default ~/sentinel-node)
#   2. generates a random NODE_SECRET (openssl rand -hex 24, /dev/urandom fallback)
#   3. writes a .env next to node-agent.js (chmod 600; node-agent.js auto-loads it)
#   4. optionally installs a systemd user unit
#   5. prints EXACT next steps (start, HTTPS exposure, register in Sentinel UI)

set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AGENT="$DIR/node-agent.js"

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'
  exit 0
fi

MODE="manual"
[[ "${1:-}" == "--systemd" ]] && MODE="systemd"

[[ -f "$AGENT" ]] || { echo "ERROR: node-agent.js must sit next to install.sh (looked in $DIR)"; exit 1; }
chmod +x "$AGENT"

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: node not found — install Node.js >= 18 first."
  echo "  Debian/Ubuntu:  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash - && sudo apt-get install -y nodejs"
  echo "  Arch:           sudo pacman -S nodejs"
  echo "  Termux:         pkg install nodejs-lts"
  exit 1
fi
node --check "$AGENT"   # prove the agent parses before we wire it up
NODE_BIN="$(command -v node)"

# --- 1. fs root -------------------------------------------------------------
HOME_DIR="${SENTINEL_NODE_HOME:-$HOME/sentinel-node}"
mkdir -p "$HOME_DIR"
echo "-> fs root ready: $HOME_DIR"

# --- 2+3. secret + .env ------------------------------------------------------
ENV_FILE="$DIR/.env"
if [[ -f "$ENV_FILE" && -n "$(sed -n 's/^NODE_SECRET=\(.*\)$/\1/p' "$ENV_FILE" | head -n1)" ]]; then
  SECRET="$(sed -n 's/^NODE_SECRET=\(.*\)$/\1/p' "$ENV_FILE" | head -n1)"
  echo "-> reusing existing NODE_SECRET from $ENV_FILE (your Sentinel registration stays valid)"
else
  if command -v openssl >/dev/null 2>&1; then
    SECRET="$(openssl rand -hex 24)"
  else
    SECRET="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"   # 48 hex chars, same as openssl
  fi
  # .env holds the secret — write it owner-only.
  ( umask 077
    cat > "$ENV_FILE" <<EOF
# sentinel node-agent config — loaded automatically by node-agent.js; chmod 600
PORT=${PORT:-8787}
BIND=${BIND:-127.0.0.1}
NODE_SECRET=$SECRET
SENTINEL_NODE_HOME=$HOME_DIR
# ALLOW_SHELL=1
EOF
  )
  chmod 600 "$ENV_FILE"
  echo "-> wrote $ENV_FILE (chmod 600)"
fi

# --- 4a. systemd user unit (Linux VPS / desktop) -----------------------------
IS_TERMUX=0
case "${PREFIX:-}" in *com.termux*) IS_TERMUX=1 ;; esac

if [[ "$MODE" == "systemd" ]] && ! command -v systemctl >/dev/null 2>&1; then
  echo "WARN: --systemd requested but systemctl not found — falling back to manual mode."
  MODE="manual"
fi

if [[ "$MODE" == "systemd" ]]; then
  UNIT_DIR="$HOME/.config/systemd/user"
  mkdir -p "$UNIT_DIR"
  UNIT="$UNIT_DIR/sentinel-node.service"
  cat > "$UNIT" <<EOF
[Unit]
Description=Sentinel node agent
After=network-online.target

[Service]
ExecStart=$NODE_BIN $AGENT
EnvironmentFile=$ENV_FILE
WorkingDirectory=$DIR
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable --now sentinel-node.service
  # User units only run at boot with lingering enabled.
  loginctl enable-linger "$USER" >/dev/null 2>&1 \
    || echo "   (tip: run 'sudo loginctl enable-linger $USER' so the agent starts at boot without login)"
  sleep 1
  echo "-> service: $(systemctl --user is-active sentinel-node.service)"
fi

# --- 4b. Termux service unit (runit via termux-services) ---------------------
if [[ "$IS_TERMUX" -eq 1 ]]; then
  SVC_DIR="${PREFIX}/var/service/sentinel-node"
  mkdir -p "$SVC_DIR" 2>/dev/null || true
  if [[ -d "$SVC_DIR" ]]; then
    printf '#!/data/data/com.termux/files/usr/bin/sh\nexec %s %s 2>&1\n' "$NODE_BIN" "$AGENT" > "$SVC_DIR/run"
    chmod +x "$SVC_DIR/run"
    echo "-> termux-services unit written: $SVC_DIR/run"
  fi
fi

# --- 5. EXACT next steps ------------------------------------------------------
echo
echo "================ NEXT STEPS ================"
echo "1) Start the agent:"
if [[ "$MODE" == "systemd" ]]; then
  echo "   already started:  systemctl --user status sentinel-node"
  echo "   logs:             journalctl --user -u sentinel-node -f"
elif [[ "$IS_TERMUX" -eq 1 ]]; then
  echo "   pkg install termux-services   # if not installed yet"
  echo "   sv up sentinel-node"
  echo "   termux-wake-lock              # keep Android from sleeping the agent"
  echo "   (or one-off: nohup \"$NODE_BIN\" \"$AGENT\" >>\"$DIR/agent.log\" 2>&1 &)"
else
  echo "   nohup \"$NODE_BIN\" \"$AGENT\" >>\"$DIR/agent.log\" 2>&1 &"
fi
echo
echo "2) Expose it over HTTPS (Sentinel is serverless and can only reach HTTPS URLs):"
echo "   quick + free:   cloudflared tunnel --url http://127.0.0.1:${PORT:-8787}"
echo "   own domain:     echo 'nodes.yourdomain.com { reverse_proxy 127.0.0.1:${PORT:-8787} }' >> Caddyfile && caddy run"
echo "   ( BIND stays 127.0.0.1 — the tunnel terminates TLS and forwards locally )"
echo
echo "3) Register the node in Sentinel UI -> Nodes -> Add node:"
echo "   name:   <pick something, e.g. home-vps>"
echo "   kind:   vps | termux | desktop"
echo "   url:    https://<your-public-host>     # no trailing slash, HTTPS required"
echo "   secret: $SECRET"
echo
echo "4) Local smoke test:"
echo "   curl -s -X POST http://127.0.0.1:${PORT:-8787}/health -H 'content-type: application/json' -H \"authorization: Bearer $SECRET\" -d '{}'"
echo "============================================"
