#!/usr/bin/env bash
# Prints one version's entry from a README's Changes list as a single line: the
# "- **<version>:** " line and its indented continuation lines, joined with spaces.
# Usage: scripts/changes.sh <README.md> <version>. Prints nothing when there's no entry.
# release.sh puts this in the release notes and the listing's notes; check.sh checks it.
set -euo pipefail
awk -v head="- **$2:** " '
  index($0, head) == 1 { found = 1; out = substr($0, length(head) + 1); next }
  found && /^[ \t]+[^ \t]/ { sub(/^[ \t]+/, ""); out = out " " $0; next }
  found { exit }
  END { if (found) print out }
' "$1"
