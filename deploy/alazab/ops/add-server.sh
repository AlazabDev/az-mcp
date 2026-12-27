#!/usr/bin/env bash
# Connect one server to the ALAZAB Operations MCP. Run it on the hub's server, as the hub's user:
#
#   bash deploy/alazab/ops/add-server.sh <id> <ssh target> [--allow "nginx pm2:api docker:erp"] [--no-from]
#   bash deploy/alazab/ops/add-server.sh oci1 ubuntu@1.2.3.4
#
# Use the word local as the target for the hub's own server:  add-server.sh gcp local
# <ssh target> is an existing administrator login (alias or user@host) that can use sudo.
# It is used once, for the installation. Your aliases, keys and ~/.ssh are never changed.
#
# On the server it adds: user "alazabops" (no password), the agent, its sudo rule, /etc/alazab-ops.
# --allow   everything the hub may start, stop, restart or reload there. Without it nothing can be
#           changed. Re-running replaces the list; without --allow the current list stays.
# --no-from do not tie the key to this hub's address (only if that address changes).
set -Eeuo pipefail
umask 077
die() { printf '\nSTOP: %s\n' "$*" >&2; exit 1; }
say() { printf '\n== %s\n' "$*"; }

[ $# -ge 2 ] || { sed -n '2,17p' "$0"; exit 2; }
ID="$1"; TARGET="$2"; shift 2
ALLOW=""; SET_ALLOW=0; USE_FROM=1
while [ $# -gt 0 ]; do
  case "$1" in
    --allow) ALLOW="${2-}"; SET_ALLOW=1; shift 2 ;;
    --no-from) USE_FROM=0; shift ;;
    *) die "unknown option: $1" ;;
  esac
done
[[ "$ID" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || die "id: small letters, digits and -, for example oci1"
[[ "$TARGET" != -* ]] || die "invalid ssh target"
for item in $ALLOW; do
  [[ "$item" =~ ^((pm2|docker):)?[A-Za-z0-9][A-Za-z0-9_.@-]{0,127}$ ]] || die "invalid name in --allow: $item"
done
for tool in ssh ssh-keygen ssh-keyscan node base64; do command -v "$tool" >/dev/null || die "$tool is not installed"; done

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
DATA="${MCPHUB_DATA_DIR:-$ROOT/data}/alazab-ops"
[ "$(id -u)" -ne 0 ] || [ "$(stat -c %u "$ROOT")" -eq 0 ] || die "run this as the hub's user, not with sudo"
mkdir -p "$DATA/servers"; chmod 700 "$DATA" "$DATA/servers"
KEY="$DATA/id_ed25519"
[ -f "$KEY" ] || ssh-keygen -q -t ed25519 -N '' -C alazab-ops-hub -f "$KEY"

if [ "$TARGET" = local ]; then
  HOST=127.0.0.1; PORT=""
  [ "$(id -u)" -eq 0 ] || sudo -v || die "this user needs sudo for the installation"
  # The hub reaches itself over the loopback address, so the key is tied to that address.
  install_on() { SSH_CONNECTION="127.0.0.1 0 127.0.0.1 0" bash -s; }
else
RESOLVED="$(ssh -G "$TARGET")"
field() { awk -v k="$1" '$1==k{print $2; exit}' <<<"$RESOLVED"; }
HOST="$(field hostname)"; PORT="$(field port)"
if grep -qiE '^proxy(jump|command) ' <<<"$RESOLVED" && ! grep -qiE '^proxy(jump|command) none' <<<"$RESOLVED"; then
  die "$TARGET goes through another server (ProxyJump/ProxyCommand). The hub needs a direct address"
fi
install_on() { ssh -T "$TARGET" bash -s; }
fi

say "Installing on $TARGET ($HOST${PORT:+:$PORT})"
read -r -d '' REMOTE <<'REMOTE_SCRIPT' || true
set -eu
umask 022
fail() { echo "REMOTE-STOP: $*" >&2; exit 1; }
S=""; [ "$(id -u)" -eq 0 ] || S="sudo -n"
$S true 2>/dev/null || fail "this login cannot use sudo without a password"
PYV="$(/usr/bin/python3 -c 'import sys; print(int(sys.version_info >= (3,6)))' 2>/dev/null || echo 0)"
[ "$PYV" = 1 ] || fail "/usr/bin/python3 3.6 or newer is required"
[ -s /etc/machine-id ] || fail "/etc/machine-id is empty"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
printf '%s' "$AGENT" | base64 -d > "$T/agent"
/usr/bin/python3 -I -c 'import sys; compile(open(sys.argv[1]).read(), "agent", "exec")' "$T/agent"
if id alazabops >/dev/null 2>&1; then
  [ "$(getent passwd alazabops | cut -d: -f5)" = "ALAZAB operations hub" ] || fail "a different user named alazabops already exists"
else
  $S useradd --system --create-home --home-dir /home/alazabops --shell /bin/sh --comment "ALAZAB operations hub" alazabops
fi
# No password at all; '*' keeps key login working where PAM is off.
$S usermod -p '*' alazabops
$S install -o root -g root -m 755 "$T/agent" /usr/local/sbin/alazab-ops-agent
$S install -d -o root -g root -m 755 /etc/alazab-ops /etc/alazab-ops/tasks
if [ "$SET_ALLOW" = 1 ] || [ ! -f /etc/alazab-ops/config.json ]; then
  /usr/bin/python3 -I -c 'import json,sys; print(json.dumps({"allow": sys.argv[1].split()}, indent=2))' "$ALLOW" > "$T/config"
  $S install -o root -g root -m 644 "$T/config" /etc/alazab-ops/config.json
fi
cat > "$T/sudoers" <<'SUDO'
Defaults:alazabops !requiretty
alazabops ALL=(root) NOPASSWD: /usr/local/sbin/alazab-ops-agent ""
SUDO
$S visudo -cqf "$T/sudoers" || fail "the sudo rule was refused"
$S install -o root -g root -m 440 "$T/sudoers" /etc/sudoers.d/alazab-ops
FROM=""
if [ "$USE_FROM" = 1 ]; then
  IP="${SSH_CONNECTION%% *}"
  [ -n "$IP" ] || fail "the hub's address is unknown; use --no-from"
  FROM="from=\"$IP\","
fi
printf '%srestrict,command="sudo -n /usr/local/sbin/alazab-ops-agent" %s\n' "$FROM" "$PUBKEY" > "$T/keys"
# Files belong to root, so the account cannot loosen its own key.
$S install -d -o root -g root -m 755 /home/alazabops/.ssh
$S install -o root -g root -m 644 "$T/keys" /home/alazabops/.ssh/authorized_keys
$S chown root:root /home/alazabops; $S chmod 755 /home/alazabops
command -v restorecon >/dev/null 2>&1 && $S restorecon -R /home/alazabops/.ssh || true
echo "MACHINE=$(cat /etc/machine-id)"
echo "SSHPORT=$($S sshd -T 2>/dev/null | awk '$1=="port"{print $2; exit}')"
for f in /etc/ssh/ssh_host_*_key.pub; do echo "HOSTKEY=$(cut -d' ' -f1,2 "$f")"; done
REMOTE_SCRIPT

quote() { printf '%q' "$1"; }
OUT="$({
  echo "AGENT=$(base64 -w0 "$HERE/alazab-ops-agent")"
  echo "PUBKEY=$(quote "$(cut -d' ' -f1,2 "$KEY.pub")")"
  echo "ALLOW=$(quote "$ALLOW")"; echo "SET_ALLOW=$SET_ALLOW"; echo "USE_FROM=$USE_FROM"
  printf '%s\n' "$REMOTE"
} | install_on)" || die "installation on $TARGET failed; the message is above"
MACHINE="$(sed -n 's/^MACHINE=//p' <<<"$OUT")"
[[ "$MACHINE" =~ ^[0-9a-f]{32}$ ]] || die "the server did not report a machine id"
if [ -z "$PORT" ]; then PORT="$(sed -n 's/^SSHPORT=//p' <<<"$OUT")"; PORT="${PORT:-22}"; fi
for other in "$DATA"/servers/*.json; do
  [ -f "$other" ] && [ "$(basename "$other" .json)" != "$ID" ] && grep -q "\"$MACHINE\"" "$other" \
    && die "$(basename "$other" .json) is already this same machine"
done

say "Saving the connection"
# Host keys come from the authenticated login above, not from the network.
sed -n "s/^HOSTKEY=/$ID /p" <<<"$OUT" > "$DATA/servers/$ID.known_hosts"
[ -s "$DATA/servers/$ID.known_hosts" ] || die "the server did not report its host keys"
node -e '
  const [file, host, port, machineId] = process.argv.slice(1);
  require("fs").writeFileSync(file, JSON.stringify({ host, port: Number(port), user: "alazabops", machineId }, null, 2) + "\n", { mode: 0o600 });
' "$DATA/servers/$ID.json" "$HOST" "$PORT" "$MACHINE"

say "Testing with the hub's own key"
ANSWER="$(printf '{"op":"health","machineId":"%s"}' "$MACHINE" | ssh -T -F none -i "$KEY" -p "$PORT" -l alazabops \
  -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes -o StrictHostKeyChecking=yes -o HostKeyAlias="$ID" \
  -o UserKnownHostsFile="$DATA/servers/$ID.known_hosts" -o GlobalKnownHostsFile=/dev/null -o ConnectTimeout=10 "$HOST")" \
  || die "installed, but the hub's key could not log in. If sshd uses AllowUsers or AllowGroups, add alazabops there"
node -e '
  const a = JSON.parse(process.argv[1]);
  if (!a.ok) { console.error(a.error); process.exit(1); }
  const d = a.data;
  console.log(`Connected: ${d.hostname}, ${d.os}`);
  console.log(`May change: ${d.allowedToChange.join(", ") || "nothing (read only)"}`);' "$ANSWER" || die "the agent refused the test"
echo "Next: open the Operations page on the hub and choose the access level of $ID."
