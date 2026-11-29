#!/usr/bin/env bash
# Records replies from your own Dispatcharr for the Dispatcharr plugin's tests, with anything
# personal replaced by placeholders, into tests/dispatcharr/recorded/.
#
#   DISPATCHARR_URL=http://dispatcharr.local:9191/ DISPATCHARR_KEY=… bash scripts/record-dispatcharr.sh
#
# It calls only the read-only routes the plugin reads. The key goes to curl in a header read
# from a pipe, so it never appears in the process list, and the script checks that no output
# contains it. It keeps the first 15 channels (by number), the guide data and programmes for
# them, and drops provider addresses, usernames, passwords and stream URLs; viewers' addresses
# become documentation addresses (192.0.2.x). Needs curl and jq. Read the files before you
# commit them.
set -euo pipefail

url=${DISPATCHARR_URL:?Set DISPATCHARR_URL to your Dispatcharr address, such as http://dispatcharr.local:9191/}
: "${DISPATCHARR_KEY:?Set DISPATCHARR_KEY to an Admin user’s API key (your user → API & XC → Generate API Key).}"
url=${url%/}/
out=$(cd "$(dirname "$0")/.." && pwd)/tests/dispatcharr/recorded
mkdir -p "$out"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

iso() { date -u -v"$1"M +%Y-%m-%dT%H:%M:00Z 2>/dev/null || date -u -d "$1 minutes" +%Y-%m-%dT%H:%M:00Z; }
start=$(iso -30)
end=$(iso +360)

get() {
  curl -fsS --max-time 60 -H @<(printf 'X-API-Key: %s\n' "$DISPATCHARR_KEY") -H 'Accept: application/json' "$url$1" > "$work/$2" \
    || { echo "Dispatcharr didn't answer $1 (wrong URL or key, or not an Admin user's key?)" >&2; exit 1; }
}
get 'api/channels/channels/?page_size=1000&page=1' channels.json
get 'api/channels/logos/?page_size=1000&page=1' logos.json
get 'api/channels/groups/' groups.json
get 'api/channels/profiles/' profiles.json
get 'api/core/outputprofiles/' outputprofiles.json
get 'api/epg/epgdata/' epgdata.json
get 'api/epg/sources/' sources.json
get 'api/core/version/' version.json
get "api/epg/grid/?start=$start&end=$end" grid.json
get 'proxy/stats/' stats.json
get 'api/m3u/accounts/' accounts.json
get 'api/channels/recordings/' recordings.json

rows='if type == "array" then . else .results end'
# The first 15 channels by number, and what they reference.
jq "[$rows | sort_by(.effective_channel_number // .channel_number // 1e9 | tonumber? // 1e9) | .[:15][]]" "$work/channels.json" > "$out/summary.json"
jq '{count: (. | length), next: null, previous: null, results: .}' "$out/summary.json" > "$out/channels.json"
# Their first streams, for the playlist's logos. A stream's URL often holds the provider
# account's credentials: only its id and logo are kept.
ids=$(jq -c '{ids: [.[] | .streams[0] | select(. != null)]}' "$out/summary.json")
curl -fsS --max-time 60 -X POST -H @<(printf 'X-API-Key: %s\n' "$DISPATCHARR_KEY") -H 'Content-Type: application/json' \
  -H 'Accept: application/json' -d "$ids" "${url}api/channels/streams/by-ids/" > "$work/streams.json"
jq '[.[] | {id, logo_url}]' "$work/streams.json" > "$out/streams.json"
jq --slurpfile c "$out/summary.json" "
  ([\$c[0][] | (.effective_epg_data_id // .epg_data_id) | select(. != null) | tostring]) as \$ids
  | [$rows | .[] | select((.id | tostring) as \$i | \$ids | index(\$i))]" "$work/epgdata.json" > "$out/epgdata.json"
jq --slurpfile c "$out/summary.json" --slurpfile e "$out/epgdata.json" '
  ([$c[0][].uuid] + [$e[0][].tvg_id]) as $keys
  | {data: [.data[] | select(.tvg_id as $t | $keys | index($t))]}' "$work/grid.json" > "$out/grid.json"
jq "[$rows | .[] | .channels = (.channels // [])]" "$work/profiles.json" > "$out/profiles.json"
cp "$work/version.json" "$out/"
jq --slurpfile c "$out/summary.json" '[$c[0][] | (.effective_channel_group_id // .channel_group_id)] as $g
  | [(if type == "array" then . else .results end)[] | select(.id as $i | $g | index($i)) | {id, name}]' "$work/groups.json" > "$out/groups.json"
# The logos the recorded channels, streams and guide data point at.
jq --slurpfile c "$out/summary.json" --slurpfile s "$out/streams.json" --slurpfile e "$out/epgdata.json" '
  [$c[0][].logo_id] as $ids | ([$s[0][].logo_url] + [$e[0][].icon_url]) as $urls
  | {count: 0, next: null, previous: null,
     results: [.results[] | select((.id as $i | $ids | index($i)) or (.url as $u | $urls | index($u))) | {id, name, url}]}' \
  "$work/logos.json" > "$out/logos.json"
jq "[$rows | .[] | {id, name, command, parameters: \"\", is_active, locked}]" "$work/outputprofiles.json" > "$out/outputprofiles.json"
jq "[$rows | .[] | .name = \"Guide \(.id)\" | .url = (if .url then \"http://guide.example/xmltv.xml\" else .url end) | .username = \"\" | .password = \"\" | .file_path = \"\" | .custom_properties = {}]" "$work/sources.json" > "$out/sources.json"
# Playlists keep their credentials' fields, filled with placeholders, so the tests can check
# that the connector never passes them on.
jq "[$rows | .[] | .name = \"Playlist \(.id)\" | .last_message = (if .status == \"error\" then \"Provider answered HTTP 403\" else \"\" end) | .server_url = \"http://provider.example/\" | .username = \"recorded-user\" | .password = \"recorded-pass\"
  | .file_path = \"\" | .hash_key = \"\" | .profiles = [(.profiles // [])[] | {id, name: \"Connection \\(.id)\", max_streams, is_active, is_default, search_pattern: \"recorded-pattern\", replace_pattern: \"recorded-replace\"}] | .filters = [] | .custom_properties = {} | .channel_groups = []]" "$work/accounts.json" > "$out/accounts.json"
jq '.live.channels |= [to_entries[] | .key as $i | .value
      | .url = "http://provider.example/live/\($i).ts"
      | .clients = [(.clients // [])[] | .ip_address = "192.0.2.\(10 + $i)" | .user_id = 1]]
    | .vod = {} | .catchup = {}' "$work/stats.json" > "$out/stats.json"
jq "[$rows | .[] | .custom_properties = {program: (.custom_properties.program // {} | {title, sub_title, description, start_time, end_time, id}), status: (.custom_properties.status // \"\")}]" "$work/recordings.json" > "$out/recordings.json"

if grep -rqF -- "$DISPATCHARR_KEY" "$out"; then
  echo "A recording contains the API key; not keeping any of them." >&2
  rm -f "$out"/*.json
  exit 1
fi
echo "Recorded into $out. Read the files before you commit them."
