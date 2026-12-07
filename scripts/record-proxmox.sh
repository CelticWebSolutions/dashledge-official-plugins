#!/usr/bin/env bash
# Records replies from your own Proxmox VE for the Proxmox plugin's tests, with anything
# personal replaced by placeholders, into tests/proxmox/recorded/.
#
#   PROXMOX_URL=https://pve.local:8006 PROXMOX_TOKEN='root@pam!dashledge=…' \
#     [PROXMOX_CA=/path/to/pve-root-ca.pem] bash scripts/record-proxmox.sh
#
# It calls only the two read-only routes the plugin reads: api2/json/cluster/resources and
# api2/json/cluster/status. A PVEAuditor token is enough. The token goes to curl in a
# header read from a pipe, so it never appears in the process list, and the script checks
# that no output contains it. PROXMOX_CA is the cluster's CA (/etc/pve/pve-root-ca.pem on
# any node) when Proxmox uses its own certificate. Needs curl and jq. Read the files
# before you commit them.
set -euo pipefail

url=${PROXMOX_URL:?Set PROXMOX_URL to a node’s address, such as https://pve.local:8006}
: "${PROXMOX_TOKEN:?Set PROXMOX_TOKEN to user@realm!tokenid=secret (Datacenter → Permissions → API Tokens).}"
url=${url%/}/
out=$(cd "$(dirname "$0")/.." && pwd)/tests/proxmox/recorded
mkdir -p "$out"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
ca=()
[ -n "${PROXMOX_CA:-}" ] && ca=(--cacert "$PROXMOX_CA")

get() {
  curl -fsS --max-time 30 ${ca[@]+"${ca[@]}"} -H @<(printf 'Authorization: PVEAPIToken=%s\n' "$PROXMOX_TOKEN") \
    -H 'Accept: application/json' "${url}api2/json/$1" > "$work/$2" \
    || { echo "Proxmox didn't answer $1 (wrong URL, token or CA?)" >&2; exit 1; }
}
get cluster/resources resources.json
get cluster/status status.json

# Placeholders for everything that names or locates the cluster: node names become
# node1…, guests "VM <id>" or "CT <id>", storage "storage<n>", the cluster "Homelab",
# and addresses, tags, pools and descriptions go. Load, memory, uptime and counts stay.
nodes=$(jq -c '[.data[] | select(.type == "node") | .node] | unique | to_entries | map({key: .value, value: "node\(.key + 1)"}) | from_entries' "$work/resources.json")
scrub='
  def node: if type == "string" then ($nodes[.] // "node0") else . end;
  def plain: del(.tags, .pool, .lock, .hastate, .description, .ip, .cgroup_mode, ."cgroup-mode", .level, .content, .plugintype);
'
jq --argjson nodes "$nodes" "$scrub"'
  .data |= ([.[] | ((.storage // "") | tostring) as $s
    | .node |= node
    | if .type == "qemu" then .name = "VM \(.vmid)"
      elif .type == "lxc" then .name = "CT \(.vmid)"
      elif .type == "storage" then .storage = "storage" | .id = "storage/\(.node)/storage"
      elif .type == "sdn" then .sdn = "zone" | .id = "sdn/\(.node)/zone"
      elif .type == "network" then .network = "zone" | .id = "network/\(.node)/zone/zone"
      elif .type == "pool" then .pool = "pool" | .id = "/pool/pool"
      else . end
    | if .type == "node" then .id = "node/\(.node)" elif (.type == "qemu" or .type == "lxc") then .id = "\(.type)/\(.vmid)" else . end
    | plain])
' "$work/resources.json" > "$out/resources.json"
jq --argjson nodes "$nodes" "$scrub"'
  .data |= map(
    if .type == "cluster" then .name = "Homelab" | .id = "cluster"
    else .name |= node | .id = "node/\(.name)" | del(.ip) end | plain)
' "$work/status.json" > "$out/status.json"

if grep -rqF -- "${PROXMOX_TOKEN#*=}" "$out"; then
  echo "A recorded file contains the token. Delete $out and try again." >&2
  exit 1
fi
echo "Recorded $(jq '[.data[] | select(.type == "node")] | length' "$out/resources.json") nodes and $(jq '[.data[] | select(.type == "qemu" or .type == "lxc")] | length' "$out/resources.json") guests into $out. Read them before you commit."
