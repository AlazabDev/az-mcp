#!/usr/bin/env bash
# Connect one server to the ALAZAB Operations MCP. Run it on the hub's server, as the hub's user:
#
#   bash deploy/alazab/ops/add-server.sh <id> <ssh target> [--allow "nginx pm2:api docker:erp"] [--commands on|off] [--no-from]
#   bash deploy/alazab/ops/add-server.sh oci1 ubuntu@1.2.3.4
#
# Use the word local as the target for the hub's own server:  add-server.sh gcp local
# When only your own computer can log in to the server, run this one line there instead. The
# installer passes through your computer; none of your keys leave it:
#   ssh HUB "bash .../add-server.sh oci1 export" | ssh -T SERVER "tr -d '\r' | bash -s" | ssh HUB "bash .../add-server.sh oci1 import"
#   (import --host ADDRESS  if the server's public address is not the one it goes out with)
# <ssh target> is an existing administrator login (alias or user@host) that can use sudo.
# It is used once, for the installation. Your aliases, keys and ~/.ssh are never changed.
#
# On the server it adds: user "alazabops" (no password), the agent, its sudo rule, /etc/alazab-ops.
# --allow   everything the hub may start, stop, restart or reload there. Without it nothing can be
#           changed. Re-running replaces the list; without --allow the current list stays.
# --commands on   let the hub run a repair command there as root. Each one waits until you approve
#           its exact text on the dashboard. Without the option the current setting stays (off at first).
# --no-from do not tie the key to this hub's address (only if that address changes).
set -Eeuo pipefail
umask 077
die() { printf '\nSTOP: %s\n' "$*" >&2; exit 1; }
say() { printf '\n== %s\n' "$*"; }

[ $# -ge 2 ] || { sed -n '2,23p' "$0"; exit 2; }
ID="$1"; TARGET="$2"; shift 2
ALLOW=""; SET_ALLOW=0; USE_FROM=1; GIVEN_HOST=""; COMMANDS=""
while [ $# -gt 0 ]; do
  case "$1" in
    --allow) ALLOW="${2-}"; SET_ALLOW=1; shift 2 ;;
    --commands) COMMANDS="${2-}"; [[ "$COMMANDS" =~ ^(on|off)$ ]] || die "--commands must be on or off"; shift 2 ;;
    --no-from) USE_FROM=0; shift ;;
    --host) GIVEN_HOST="${2-}"; [[ "$GIVEN_HOST" =~ ^[A-Za-z0-9][A-Za-z0-9.:-]*$ ]] || die "invalid address in --host"; shift 2 ;;
    *) die "unknown option: $1" ;;
  esac
done
[[ "$ID" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || die "id: small letters, digits and -, for example oci1"
[[ "$TARGET" != -* ]] || die "invalid ssh target"
for item in $ALLOW; do
  [[ "$item" =~ ^((pm2|docker):)?[A-Za-z0-9][A-Za-z0-9_.@-]{0,127}$ ]] || die "invalid name in --allow: $item"
done
for tool in ssh ssh-keygen python3 base64; do command -v "$tool" >/dev/null || die "$tool is not installed"; done

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
DATA="${MCPHUB_DATA_DIR:-$ROOT/data}/alazab-ops"
[ "$(id -u)" -ne 0 ] || [ "$(stat -c %u "$ROOT")" -eq 0 ] || die "run this as the hub's user, not with sudo"
mkdir -p "$DATA/servers"; chmod 700 "$DATA" "$DATA/servers"
KEY="$DATA/id_ed25519"
# In the one-line form export and import start together; only export makes the key.
[ "$TARGET" = import ] || [ -f "$KEY" ] || ssh-keygen -q -t ed25519 -N '' -C alazab-ops-hub -f "$KEY"

# The address this machine goes out with. It is only a proposal: the test login below must succeed on it.
PUBLIC_IP='import urllib.request as u; print(u.build_opener(u.ProxyHandler({})).open("https://checkip.amazonaws.com", timeout=10).read().decode().strip())'
HUB_IP=""
if [ "$TARGET" = export ] || [ "$TARGET" = import ]; then
  HUB_IP="${OPS_HUB_IP:-$(python3 -c "$PUBLIC_IP" 2>/dev/null || true)}"
  [[ "$HUB_IP" =~ ^[0-9]+(\.[0-9]+){3}$ ]] || [ "$USE_FROM" = 0 ] || die "this server's public address is unknown; set OPS_HUB_IP=<address>"
  HOST="$GIVEN_HOST"; PORT=""
elif [ "$TARGET" = local ]; then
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
/usr/bin/python3 -I -c '
import json, os, sys
path, allow, set_allow, commands = sys.argv[1:]
config = json.load(open(path)) if os.path.exists(path) else {"allow": allow.split()}
if set_allow == "1": config["allow"] = allow.split()
if commands: config["commands"] = commands == "on"
print(json.dumps(config, indent=2))' /etc/alazab-ops/config.json "$ALLOW" "$SET_ALLOW" "$COMMANDS" > "$T/config"
$S install -o root -g root -m 644 "$T/config" /etc/alazab-ops/config.json
cat > "$T/sudoers" <<'SUDO'
Defaults:alazabops !requiretty
alazabops ALL=(root) NOPASSWD: /usr/local/sbin/alazab-ops-agent ""
SUDO
$S visudo -cqf "$T/sudoers" || fail "the sudo rule was refused"
$S install -o root -g root -m 440 "$T/sudoers" /etc/sudoers.d/alazab-ops
FROM=""
if [ "$USE_FROM" = 1 ]; then
  IP="${HUB_IP:-${SSH_CONNECTION%% *}}"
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
[ "$REPORT_IP" = 0 ] || echo "ADDRESS=$(/usr/bin/python3 -c "$PUBLIC_IP" 2>/dev/null || true)"
echo "SSHPORT=$($S sshd -T 2>/dev/null | awk '$1=="port"{print $2; exit}')"
for f in /etc/ssh/ssh_host_*_key.pub; do echo "HOSTKEY=$(cut -d' ' -f1,2 "$f")"; done
REMOTE_SCRIPT

quote() { printf '%q' "$1"; }
installer() {
  echo "AGENT=$(base64 -w0 "$HERE/alazab-ops-agent")"
  echo "PUBKEY=$(quote "$(cut -d' ' -f1,2 "$KEY.pub")")"
  echo "ALLOW=$(quote "$ALLOW")"; echo "SET_ALLOW=$SET_ALLOW"; echo "COMMANDS=$COMMANDS"; echo "USE_FROM=$USE_FROM"
  echo "HUB_IP=$(quote "$HUB_IP")"; echo "REPORT_IP=$REPORT_IP"; echo "PUBLIC_IP=$(quote "$PUBLIC_IP")"
  printf '%s\n' "$REMOTE"
}
REPORT_IP=0
case "$TARGET" in
  export) REPORT_IP=1; installer; exit 0 ;;
  import)
    OUT="$(tr -d '\r')"
    grep -q '^MACHINE=' <<<"$OUT" || die "nothing was installed on $ID; the reason is above"
    [ -n "$HOST" ] || HOST="$(sed -n 's/^ADDRESS=//p' <<<"$OUT")"
    [[ "$HOST" =~ ^[A-Za-z0-9][A-Za-z0-9.:-]*$ ]] || die "installed, but the server's address is unknown. Repeat the line with: import --host ADDRESS"
    ;;
  *)
    say "Installing on $TARGET ($HOST${PORT:+:$PORT})"
    OUT="$(installer | install_on)" || die "installation on $TARGET failed; the message is above" ;;
esac
MACHINE="$(sed -n 's/^MACHINE=//p' <<<"$OUT")"
[[ "$MACHINE" =~ ^[0-9a-f]{32}$ ]] || die "the server did not report a machine id"
if [ -z "$PORT" ]; then PORT="$(sed -n 's/^SSHPORT=//p' <<<"$OUT")"; PORT="${PORT:-22}"; fi
for other in "$DATA"/servers/*.json; do
  [ -f "$other" ] && [ "$(basename "$other" .json)" != "$ID" ] && grep -q "\"$MACHINE\"" "$other" \
    && die "$(basename "$other" .json) is already this same machine"
done

say "Saving the connection"
# Host keys come from the authenticated login above, not from the network.
NEW=1; [ ! -f "$DATA/servers/$ID.json" ] || NEW=0
sed -n "s/^HOSTKEY=/$ID /p" <<<"$OUT" > "$DATA/servers/$ID.known_hosts"
[ -s "$DATA/servers/$ID.known_hosts" ] || die "the server did not report its host keys"
python3 -c 'import json,sys; print(json.dumps({"host": sys.argv[1], "port": int(sys.argv[2]), "user": "alazabops", "machineId": sys.argv[3]}, indent=2))' \
  "$HOST" "$PORT" "$MACHINE" > "$DATA/servers/$ID.json"

say "Testing with the hub's own key"
ANSWER="$(printf '{"op":"health","machineId":"%s"}' "$MACHINE" | ssh -T -F none -i "$KEY" -p "$PORT" -l alazabops \
  -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes -o StrictHostKeyChecking=yes -o HostKeyAlias="$ID" \
  -o UserKnownHostsFile="$DATA/servers/$ID.known_hosts" -o GlobalKnownHostsFile=/dev/null -o ConnectTimeout=10 "$HOST")" \
  || {
    [ "$NEW" = 0 ] || rm -f "$DATA/servers/$ID.json" "$DATA/servers/$ID.known_hosts"
    die "installed, but the hub could not log in to $HOST:$PORT; ssh says why above.
  timed out:         the server's firewall must accept port $PORT from this hub${HUB_IP:+ ($HUB_IP)}
  permission denied: if sshd uses AllowUsers or AllowGroups, add alazabops there
  wrong address:     repeat the line with: import --host ADDRESS"
  }
python3 -c '
import json, sys
a = json.loads(sys.argv[1])
if not a["ok"]: sys.exit(a["error"])
d = a["data"]
print("Connected: %s, %s" % (d["hostname"], d["os"]))
print("May change: %s" % (", ".join(d["allowedToChange"]) or "no service"))
print("Repair commands: %s" % ("on, each one waits for your approval" if d.get("commands") else "off"))' "$ANSWER" || die "the agent refused the test"
echo "Next: open the Operations page on the hub and choose the access level of $ID."
