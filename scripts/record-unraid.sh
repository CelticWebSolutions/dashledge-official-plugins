#!/usr/bin/env bash
# Records replies from your own Unraid Management Agent for the Unraid plugin's tests, with
# anything personal replaced by placeholders, into tests/unraid/recorded/.
#
#   UNRAID_URL=http://tower.local:8043/api/v1/ [UNRAID_TOKEN=…] bash scripts/record-unraid.sh
#
# It calls only the five read-only routes the plugin reads: system, array, network, disks and
# docker. It reads disks twice, one agent sample apart (the agent samples disks every five
# minutes, so this can take that long), so a test can work out disk I/O from two samples. UNRAID_TOKEN is the agent's API token, if you set one; it goes to curl in a
# header read from a pipe, so it never appears in the process list, and the script checks
# that no output contains it. Needs curl and jq. Read the files before you commit them.
set -euo pipefail

url=${UNRAID_URL:?Set UNRAID_URL to the agent’s API address, such as http://tower.local:8043/api/v1/}
url=${url%/}/
out=$(cd "$(dirname "$0")/.." && pwd)/tests/unraid/recorded
mkdir -p "$out"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

get() {
  if [ -n "${UNRAID_TOKEN:-}" ]; then
    curl -fsS --max-time 30 -H @<(printf 'Authorization: Bearer %s\n' "$UNRAID_TOKEN") "${url}$1" > "$work/$2"
  else
    curl -fsS --max-time 30 "${url}$1" > "$work/$2"
  fi || { echo "The agent didn't answer $1 (wrong URL or token?)" >&2; exit 1; }
}
get system system.json
get array array.json
get network network.json
get docker docker.json
get disks disks.json
# The agent refreshes disk counters every five minutes: wait for the array disks' next sample.
stamp() { jq -r '[.[] | select(.name | test("^(disk[0-9]+|parity[0-9]*)$")) | .timestamp] | max' "$1"; }
first=$(stamp "$work/disks.json")
later=$first
for _ in $(seq 1 80); do
  sleep 5
  get disks disks-later.json
  later=$(stamp "$work/disks-later.json")
  [[ "$later" > "$first" ]] && break
done
[[ "$later" > "$first" ]] || { echo "The agent didn't sample the disks again within 400 seconds." >&2; exit 1; }

# Placeholders for everything that names or locates the server: the hostname becomes Tower,
# addresses TEST-NET (192.0.2.x), MACs zeros; serial numbers, disk IDs, board, BIOS, network
# IDs, ports and volume paths go. Load, sizes, temperatures, counters and names of disks and
# containers stay.
jq '.hostname = "Tower" | del(.server_model, .bios_version, .bios_date, .cpu_per_core_usage, .cpu_power_state, .temperatures, .fans, .openssl_version)' \
  "$work/system.json" > "$out/system.json"
cp "$work/array.json" "$out/array.json"
host=$(printf '%s' "$url" | sed -E 's#^[a-z]+://([^/:]+).*#\1#')
jq --arg host "$host" '[.[] | select(.name == "br0" or .name == "eth0" or .name == "docker0" or .name == "lo" or .ip_address == $host)]
  | to_entries | map(.value
    | .mac_address = "00:00:00:00:00:00"
    | .ip_address = (if .ip_address == $host then "192.0.2.8" elif (.ip_address // "") == "" then "" else "192.0.2.\(100 + .key)" end))' \
  "$work/network.json" > "$out/network.json"
# The agent sometimes puts a drive's serial in its model, such as "M000G-2KH103 SM ZL2A2RZX":
# drop any word of the serial, and any later word that looks like one (8 or more capitals and
# digits, with both).
scrub_disks='[.[] | (.serial_number // "") as $s
  | .model = ((.model // "") | split(" ") | to_entries
    | map(select(.value as $w | ($w == "" or ($s | contains($w)) or (.key > 0 and ($w | test("^(?=.*[0-9])(?=.*[A-Z])[A-Z0-9]{8,}$"))))) | not) | .value)
    | join(" "))
  | del(.serial_number, .smart_attributes) | .id = (.device // .name)]'
jq "$scrub_disks" "$work/disks.json" > "$out/disks.json"
jq "$scrub_disks" "$work/disks-later.json" > "$out/disks-later.json"
jq '[.[] | del(.id, .ip_address, .mac_address, .networks, .ports, .port_mappings, .volume_mappings, .network_mode)]' \
  "$work/docker.json" > "$out/docker.json"

if [ -n "${UNRAID_TOKEN:-}" ] && grep -rqF -- "$UNRAID_TOKEN" "$out"; then
  echo "A recorded reply contains the token. Not keeping them." >&2
  rm -f "$out"/*.json
  exit 1
fi
echo "Recorded into $out. Read the files before you commit them."
