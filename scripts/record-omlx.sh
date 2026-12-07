#!/usr/bin/env bash
# Records replies from your own oMLX server, and optionally from Dashledge Host Helper on the
# same Mac, for the oMLX plugin's tests, into tests/omlx/recorded/.
#
#   bash scripts/record-omlx.sh                        oMLX only
#   RECORD_HELPER=1 bash scripts/record-omlx.sh        oMLX, then the helper
#   RECORD_HELPER=only bash scripts/record-omlx.sh     the helper alone
#   OMLX_URL=http://studio.local:8000/ bash scripts/record-omlx.sh
#
# It asks for oMLX's main API key and, with RECORD_HELPER=1, the helper's pairing code (the
# dlh1. line from sudo dashledge-helper pair) without echoing them; it reads the helper's
# address, token and CA certificate from the code. Nothing secret goes on a command line. It calls only the routes the plugin reads, all GETs:
#   oMLX:   api/status, v1/models/status, admin/api/activity, admin/api/usage?range=7d
#   helper: v1/health, v1/system, v1/gpu
# Request IDs, home folders, host names and the helper's serial-like model string are replaced
# with placeholders, and the script refuses to write anything that echoes a key or token.
# Run it while a model generates to record a busy server too: RECORD_AS=busy bash … writes
# busy-*.json beside the idle ones. Needs curl and jq. Read the files before you commit them.
set -euo pipefail

omlx=${OMLX_URL:-http://localhost:8000/}
omlx=${omlx%/}/
as=${RECORD_AS:-idle}
out=$(cd "$(dirname "$0")/.." && pwd)/tests/omlx/recorded
mkdir -p "$out"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

key=""
[[ ${RECORD_HELPER:-} == only ]] || { read -rsp "oMLX main API key (Enter for none): " key; echo; }
get() { # base, auth header file or "", route, file, curl options…  (OPTIONAL=1: a 404 writes nothing)
  local base=$1 auth=$2 route=$3 file=$4; shift 4
  local args=(-sS --max-time 20 -H 'Accept: application/json' -o "$work/$file" -w '%{http_code}')
  [[ -n $auth ]] && args+=(-H "@$auth")
  local code; code=$(curl "${args[@]}" "$@" "$base$route") || { echo "No answer from $base$route" >&2; exit 1; }
  if [[ $code == 404 && -n ${OPTIONAL:-} ]]; then echo "$base$route answered 404: this helper has no such route, so it isn't recorded." >&2; rm -f "$work/$file"; return 0; fi
  [[ $code == 200 ]] || { echo "$base$route answered HTTP $code" >&2; exit 1; }
}
auth=""
if [[ -n $key ]]; then auth=$work/omlx.h; printf 'Authorization: Bearer %s\n' "$key" > "$auth"; fi
if [[ ${RECORD_HELPER:-} != only ]]; then
  get "$omlx" "$auth" api/status status.json
  get "$omlx" "$auth" v1/models/status models.json
  get "$omlx" "$auth" admin/api/activity activity.json
  get "$omlx" "$auth" 'admin/api/usage?range=7d' usage.json
fi

# Strings that would place or name the user: their home folder, request IDs, host names.
user=$(id -un)
scrub='
  walk(if type == "string" then
      gsub("/(Users|home)/[^/\"]+"; "/Users/user") | gsub($user; "user")
    else . end)
  | walk(if type == "object" then
      (if has("request_id") then .request_id = "req-\(.request_id | tostring | length)" else . end)
      | (if has("model_path") and (.model_path | type) == "string" then .model_path |= sub("^.*/"; "/models/") else . end)
      | (if has("hostname") then .hostname = "example-host" else . end)
      | (if has("host") and (.host | type) == "string" then .host = "example-host" else . end)
    else . end)
'
for f in status models activity usage; do [[ -f $work/$f.json ]] || continue; jq --arg user "$user" "$scrub" "$work/$f.json" > "$work/$f.clean.json"; done

token=""
if [[ -n ${RECORD_HELPER:-} ]]; then
  read -rsp "Host Helper pairing code (dlh1.…): " code; echo
  # dlh1.<base64url of {v, address, token, caPem}>
  b64=${code#dlh1.}; b64=$(printf '%s' "$b64" | tr '_-' '/+'); while (( ${#b64} % 4 )); do b64+="="; done
  printf '%s' "$b64" | base64 -d > "$work/code.json" 2>/dev/null || { echo "That isn't a dlh1. pairing code." >&2; exit 1; }
  helper=$(jq -r .address "$work/code.json"); helper=${helper%/}/
  token=$(jq -r .token "$work/code.json")
  jq -r .caPem "$work/code.json" > "$work/ca.pem"
  hauth=$work/helper.h
  printf 'Authorization: Bearer %s\n' "$token" > "$hauth"
  tls=(--cacert "$work/ca.pem")
  get "$helper" "" v1/health health.json "${tls[@]}"
  get "$helper" "$hauth" v1/system system.json "${tls[@]}"
  OPTIONAL=1 get "$helper" "$hauth" v1/gpu gpu.json "${tls[@]}"   # Host Helper 0.1.0 has no v1/gpu
  jq '.hostName = "example-host"' "$work/system.json" > "$work/system.clean.json"
  cp "$work/health.json" "$work/health.clean.json"
  [[ -f $work/gpu.json ]] && jq --arg user "$user" "$scrub" "$work/gpu.json" > "$work/gpu.clean.json"
fi

for f in "$work"/*.clean.json; do
  for secret in "$key" "$token"; do
    if [[ -n $secret ]] && grep -qF -- "$secret" "$f"; then echo "A reply echoed a key or token, so nothing was written." >&2; exit 1; fi
  done
done
for f in "$work"/*.clean.json; do
  name=$(basename "$f" .clean.json)
  case $name in health|system|gpu) dest="$out/helper-$name.json" ;; *) dest="$out/$as-$name.json" ;; esac
  cp "$f" "$dest"
done
echo "Wrote $(ls "$work"/*.clean.json | wc -l | tr -d ' ') replies to tests/omlx/recorded/."
echo "Read them before committing, then run: node --test tests/omlx.test.mjs"
