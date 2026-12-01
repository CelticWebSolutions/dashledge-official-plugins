#!/usr/bin/env bash
# Records replies from your own Jellyseerr, Seerr or Overseerr for the Jellyseerr plugin's
# tests, with anything personal replaced by placeholders, into tests/jellyseerr/recorded/.
#
#   SEERR_URL=http://jellyseerr.local:5055/ SEERR_KEY=… bash scripts/record-jellyseerr.sh
#
# It sends only GET requests, to the read-only routes the plugin reads: api/v1/request/count,
# the pending and recent request lists, and api/v1/movie/{id} or api/v1/tv/{id} for each
# title in them. It never approves, declines or changes anything. The key goes to curl in a
# header read from a pipe, so it never appears in the process list, and the script checks
# that no output contains it. Needs curl and jq. Read the files before you commit them.
set -euo pipefail

url=${SEERR_URL:?Set SEERR_URL to your server address, such as http://jellyseerr.local:5055/}
: "${SEERR_KEY:?Set SEERR_KEY to your API key (Settings → General).}"
url=${url%/}/
out=$(cd "$(dirname "$0")/.." && pwd)/tests/jellyseerr/recorded
mkdir -p "$out/details"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

get() {
  curl -fsS --max-time 30 -X GET -H @<(printf 'X-Api-Key: %s\n' "$SEERR_KEY") -H 'Accept: application/json' "$url$1" > "$work/$2" \
    || { echo "The server didn't answer $1 (wrong URL or key?)" >&2; exit 1; }
}
get 'api/v1/request/count' count.json
get 'api/v1/request?take=50&skip=0&filter=pending&sort=added' pending.json
get 'api/v1/request?take=30&skip=0&filter=all&sort=modified' recent.json

# Users become "user<id>"; folders, tags and service links go.
scrub='
  def user: if type == "object" then (.id | tostring) as $id
    | {id, userType, permissions, createdAt, updatedAt, requestCount, displayName: "user\($id)", username: "user\($id)"} else . end;
  .results |= map(.requestedBy |= user | .modifiedBy |= user | .rootFolder = "/media" | .tags = []
    | .media |= (if type == "object" then with_entries(select(.key | test("^(serviceUrl|externalService|ratingKey|jellyfinMediaId|serviceId)") | not)) else . end))
'
jq . "$work/count.json" > "$out/request-count.json"
jq "$scrub" "$work/pending.json" > "$out/requests-pending.json"
jq "$scrub" "$work/recent.json" > "$out/requests-recent.json"

# Each title once, trimmed to what the plugin reads.
jq -r '.results[] | "\(.type) \(.media.tmdbId)"' "$work/pending.json" "$work/recent.json" | sort -u | while read -r type id; do
  [[ "$type" =~ ^(movie|tv)$ && "$id" =~ ^[0-9]+$ ]] || continue
  if curl -fsS --max-time 30 -X GET -H @<(printf 'X-Api-Key: %s\n' "$SEERR_KEY") -H 'Accept: application/json' "${url}api/v1/$type/$id" > "$work/d.json"; then
    jq '{id, title, originalTitle, name, originalName, releaseDate, firstAirDate, posterPath}' "$work/d.json" > "$out/details/$type-$id.json"
  fi
done

if grep -rqF -- "$SEERR_KEY" "$out"; then
  rm -rf "$out"
  echo "A reply echoed the API key, so nothing was written." >&2
  exit 1
fi
echo "Wrote $(jq '.results | length' "$out/requests-pending.json") pending and $(jq '.results | length' "$out/requests-recent.json") recent requests, and $(ls "$out/details" | wc -l | tr -d ' ') titles, to tests/jellyseerr/recorded/."
echo "Read them before committing, then run: node --test tests/jellyseerr.test.mjs"
