#!/usr/bin/env bash
# Disconnect one server:  bash deploy/alazab/ops/remove-server.sh <id> <ssh target, or local>
# Removes only what add-server.sh created. /etc/alazab-ops stays, because it may hold your own tasks.
set -Eeuo pipefail
[ $# -eq 2 ] && [[ "$1" =~ ^[a-z][a-z0-9-]{1,30}$ ]] && [[ "$2" != -* ]] || { sed -n '2,3p' "$0"; exit 2; }
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
FILE="${MCPHUB_DATA_DIR:-$ROOT/data}/alazab-ops/servers/$1.json"
[ -f "$FILE" ] || { echo "STOP: $1 is not connected" >&2; exit 1; }
MACHINE="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["machineId"])' "$FILE")"
if [ "$2" = local ]; then [ "$(id -u)" -eq 0 ] || sudo -v; run=(bash -s -- "$MACHINE"); else run=(ssh -T "$2" bash -s -- "$MACHINE"); fi
"${run[@]}" <<'REMOTE'
set -eu
[ "$(cat /etc/machine-id)" = "$1" ] || { echo "STOP: this is a different machine; nothing was removed" >&2; exit 1; }
S=""; [ "$(id -u)" -eq 0 ] || S="sudo -n"
$S rm -f /etc/sudoers.d/alazab-ops /home/alazabops/.ssh/authorized_keys /usr/local/sbin/alazab-ops-agent
if [ "$(getent passwd alazabops | cut -d: -f5)" = "ALAZAB operations hub" ]; then $S userdel alazabops; $S rm -rf /home/alazabops; fi
REMOTE
rm -f "$FILE" "${FILE%.json}.known_hosts"
echo "$1 is disconnected."
