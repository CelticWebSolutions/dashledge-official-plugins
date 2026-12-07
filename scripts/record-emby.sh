#!/usr/bin/env bash
# Records replies from your own Emby Server for the Emby plugin's tests, with anything
# personal replaced by placeholders, into tests/emby/recorded/.
#
#   EMBY_URL=http://media.local:8096/emby/ EMBY_KEY=… bash scripts/record-emby.sh
#
# It calls only read-only routes the plugin reads: Sessions, System/Info, Items (the newest
# movies and series), ScheduledTasks, System/ActivityLog/Entries and Items/Counts. The key
# goes to curl in a header read from a pipe, so it never appears in the process list, and the
# script checks that no output contains it. Needs curl and jq. Read the files before you
# commit them.
set -euo pipefail

url=${EMBY_URL:?Set EMBY_URL to your Emby address, such as http://media.local:8096/emby/}
: "${EMBY_KEY:?Set EMBY_KEY to an Emby API key (dashboard → Advanced → API Keys).}"
url=${url%/}/
out=$(cd "$(dirname "$0")/.." && pwd)/tests/emby/recorded
mkdir -p "$out"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

get() {
  curl -fsS --max-time 30 -H @<(printf 'X-Emby-Token: %s\n' "$EMBY_KEY") -H 'Accept: application/json' "$url$1" > "$work/$2" \
    || { echo "Emby didn't answer $1 (wrong URL or key?)" >&2; exit 1; }
}
get 'Sessions' sessions.json
get 'System/Info' system-info.json
get 'Items?Recursive=true&IncludeItemTypes=Movie%2CSeries&SortBy=DateCreated&SortOrder=Descending&Limit=8' recent.json
get 'ScheduledTasks' scheduled-tasks.json
get 'System/ActivityLog/Entries?Limit=1' activity-log.json
get 'Items/Counts' counts.json

# Placeholders for everything that names, locates or fingerprints the user and their library.
# Titles stay: they're what the view lays out. User and device names, addresses, paths and
# IDs that aren't item IDs go.
scrub='
  def item: if type == "object" then
      del(.Path, .MediaSources[]?.Path, .ExternalUrls, .ProviderIds, .People, .Studios)
      | .Overview = (if .Overview then "Overview." else .Overview end)
    else . end;
  walk(if type == "object" then
      (if has("UserName") then .UserName = "User" else . end)
      | (if has("DeviceName") then .DeviceName = "Device" else . end)
      | (if has("DeviceId") then .DeviceId = "device" else . end)
      | (if has("RemoteEndPoint") then .RemoteEndPoint = "192.0.2.1" else . end)
      | (if has("ServerName") then .ServerName = "Emby" else . end)
      | (if has("LocalAddress") then .LocalAddress = "http://192.0.2.1:8096" else . end)
      | (if has("WanAddress") then .WanAddress = "http://203.0.113.1:8096" else . end)
      | (if has("LocalAddresses") then .LocalAddresses = [] else . end)
      | (if has("RemoteAddresses") then .RemoteAddresses = [] else . end)
      | (if has("ProgramDataPath") then del(.ProgramDataPath, .ItemsByNamePath, .CachePath, .LogPath, .InternalMetadataPath, .TranscodingTempPath) else . end)
      | (if has("NowPlayingItem") then .NowPlayingItem |= item else . end)
    else . end)
  | if type == "object" and has("Items") then .Items |= map(item) else . end
  | if type == "object" and has("Items") and (.Items | length) > 0 and (.Items[0] | has("ShortOverview") or has("Severity")) then .Items |= map(.Name = "Activity" | del(.ShortOverview)) else . end'
for f in "$work"/*.json; do
  jq "$scrub" "$f" > "$out/$(basename "$f")"
done
if grep -rqF -- "$EMBY_KEY" "$out"; then
  echo "A recorded reply contains the key; deleting them." >&2
  rm -f "$out"/*.json
  exit 1
fi
echo "Recorded into $out. Read them before you commit them."
