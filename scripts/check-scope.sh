#!/usr/bin/env bash
# Fails a pull request that touches more than one plugin, or a plugin and shared files
# together, so every plugin branch holds that plugin alone.
#
# A plugin's files are plugins/<folder>/, tests/<folder>.test.mjs, tests/<folder>-*.test.mjs,
# tests/<folder>/, scripts/<folder>/ and scripts/record-<folder>.sh. Everything else, such as
# the harness, check.sh, the workflows and AGENTS.md, is shared and goes in its own pull request.
#
# Environment: BASE (the ref the branch is compared with; default origin/main).
# GITHUB_STEP_SUMMARY (optional, a Markdown summary).
set -euo pipefail

base=${BASE:-origin/main}
summary=${GITHUB_STEP_SUMMARY:-/dev/null}

# Every plugin folder on either side, longest first, so speedtest-tracker wins over speedtest.
plugins=$( { git ls-tree -d --name-only "$base" plugins/ 2> /dev/null; git ls-tree -d --name-only HEAD plugins/; } \
  | sed 's#^plugins/##' | sort -u | awk '{ print length, $0 }' | sort -rn | cut -d' ' -f2-)

owner() {
  local path=$1 rest name
  case "$path" in
    plugins/*/*) rest=${path#plugins/}; echo "${rest%%/*}"; return ;;
    tests/*/*) rest=${path#tests/}; name=${rest%%/*} ;;
    tests/*.test.mjs) rest=${path#tests/}; name=${rest%.test.mjs} ;;
    scripts/*/*) rest=${path#scripts/}; name=${rest%%/*} ;;
    scripts/record-*.sh) rest=${path#scripts/record-}; name=${rest%.sh} ;;
    *) return ;;
  esac
  local p
  for p in $plugins; do
    if [ "$name" = "$p" ] || { [[ "$path" == tests/*.test.mjs ]] && [[ "$name" == "$p"-* ]]; }; then
      echo "$p"
      return
    fi
  done
}

changed=$(git diff --name-only --no-renames "$(git merge-base "$base" HEAD)" HEAD)
[ -n "$changed" ] || { echo "No changes against $base."; exit 0; }

owners=""
shared=""
while IFS= read -r path; do
  o=$(owner "$path")
  if [ -n "$o" ]; then owners+="$o"$'\n'; else shared+="$path"$'\n'; fi
done <<< "$changed"
owners=$(printf '%s' "$owners" | sort -u | sed '/^$/d')
shared=$(printf '%s' "$shared" | sed '/^$/d')
count=$(printf '%s' "$owners" | grep -c . || true)

echo "## Pull request scope" >> "$summary"
if [ "$count" -gt 1 ]; then
  msg="This branch changes $count plugins: $(echo $owners | sed 's/ /, /g'). Give each plugin its own branch from main and its own pull request."
  echo "::error::$msg"; echo "- ❌ $msg" >> "$summary"; exit 1
fi
if [ "$count" -eq 1 ] && [ -n "$shared" ]; then
  msg="This branch changes the $owners plugin and shared files: $(echo $shared | sed 's/ /, /g'). Put the shared change in its own pull request, merge it, then rebase this one on main."
  echo "::error::$msg"; echo "- ❌ $msg" >> "$summary"; exit 1
fi
if [ "$count" -eq 1 ]; then
  echo "Only the $owners plugin changes."; echo "- ✅ Only **$owners** changes." >> "$summary"
else
  echo "Only shared files change."; echo "- ✅ Only shared files change." >> "$summary"
fi
