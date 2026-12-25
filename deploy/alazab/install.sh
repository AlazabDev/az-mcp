#!/usr/bin/env bash
# Build and (re)start the Alazab MCP Hub from this checkout.
# Touches only this folder, the backup folder and the PM2 process "az-mcp".
# It never edits Nginx, DNS, or any other PM2 process.
set -Eeuo pipefail
umask 077

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PORT="${AZ_MCP_PORT:-3210}"
BASE_URL="${AZ_MCP_URL:-https://mcp.alazab.com}"
BACKUP="${AZ_MCP_BACKUP_DIR:-$HOME/az-mcp-backups}/$(date +%Y%m%d-%H%M%S)"
SETTINGS="$ROOT/data/mcp_settings.json"
cd "$ROOT"

say() { printf '\n== %s\n' "$*"; }
die() { printf '\nSTOP: %s\n' "$*" >&2; exit 1; }

say "Checking requirements"
for tool in node corepack pm2 openssl curl; do
  command -v "$tool" >/dev/null || die "$tool is not installed or not in PATH"
done
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' \
  || die "Node.js 22 or newer is required (found $(node -v))"

RUNNING=0
pm2 describe az-mcp >/dev/null 2>&1 && RUNNING=1
if [ "$RUNNING" = 0 ] && (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
  die "port $PORT is already in use; rerun with AZ_MCP_PORT=<free port> and set the same port in Nginx"
fi

say "Backing up settings to $BACKUP"
mkdir -p "$BACKUP" "$ROOT/data"
for item in .env data mcp_settings.json*; do
  [ -e "$item" ] && cp -a "$item" "$BACKUP/"
done

# Live settings move out of the git-tracked demo file into data/ (git-ignored).
if [ ! -f "$SETTINGS" ]; then
  if [ -d .git ] && ! git diff --quiet HEAD -- mcp_settings.json 2>/dev/null; then
    say "Moving your existing settings into data/"
    for item in mcp_settings.json*; do cp -a "$item" "data/$item"; done
  else
    say "Creating empty settings (no demo servers)"
    node -e '
      const fs = require("fs");
      const s = JSON.parse(fs.readFileSync("mcp_settings.json", "utf8"));
      s.mcpServers = {}; s.users = [];
      fs.writeFileSync(process.argv[1], JSON.stringify(s, null, 2));' "$SETTINGS"
  fi
fi

say "Preparing .env (existing values are kept)"
touch .env; chmod 600 .env
[ -z "$(tail -c1 .env)" ] || echo >> .env
put() { grep -qE "^(export )?$1=" .env || printf '%s=%s\n' "$1" "$2" >> .env; }
put MCPHUB_SETTING_PATH "$SETTINGS"
put MCPHUB_HOST 127.0.0.1
put TRUST_PROXY 1
put INSTALL_BASE_URL "$BASE_URL"
put AZ_MCP_DISCOVERY_ROOT "$(dirname "$ROOT")"
put JWT_SECRET "$(openssl rand -hex 32)"
# A new key would make already-encrypted credentials unreadable.
if ! ls data/*.credentials.key mcp_settings.json*.key >/dev/null 2>&1; then
  put MCPHUB_CREDENTIAL_ENCRYPTION_KEY "$(openssl rand -base64 32)"
fi
NEW_ADMIN=0
if node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1]));process.exit((s.users||[]).length?1:0)' "$SETTINGS" \
  && ! grep -qE '^(export )?(DB_URL|USE_DB=true)' .env; then
  put ADMIN_PASSWORD "$(openssl rand -hex 12)"; NEW_ADMIN=1
fi

say "Installing packages and building"
corepack pnpm install --frozen-lockfile
corepack pnpm build
node scripts/verify-dist.js

say "Starting az-mcp on 127.0.0.1:$PORT"
[ "$RUNNING" = 1 ] && pm2 delete az-mcp >/dev/null
AZ_MCP_PORT="$PORT" pm2 start deploy/alazab/ecosystem.config.cjs --only az-mcp
for _ in $(seq 1 60); do
  if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/health"; then
    pm2 save >/dev/null
    say "The hub is running on 127.0.0.1:$PORT"
    [ "$NEW_ADMIN" = 1 ] && echo "First login: user admin, password is ADMIN_PASSWORD in $ROOT/.env"
    echo "Next: apply deploy/alazab/nginx-mcp.alazab.com.conf (see deploy/alazab/README.md)"
    exit 0
  fi
  sleep 1
done
pm2 logs az-mcp --lines 40 --nostream || true
die "the hub did not become healthy; the backup is in $BACKUP"
