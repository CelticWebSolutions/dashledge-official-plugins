#!/usr/bin/env bash
# Records the ComfyUI replies tests/comfyui.test.mjs plays back, from a real server, and strips
# anything personal first: prompts and every node input, file names and folders, client IDs, the
# command line ComfyUI was started with (it holds paths), and history's metadata.
#
#   COMFYUI=http://studio.local:8188 bash scripts/record-comfyui.sh
#
# Host Helper's /v1/gpu and /v1/system are recorded by hand from a paired helper: see
# tests/comfyui/README.md.
set -euo pipefail
base=${COMFYUI:?Set COMFYUI to the ComfyUI address, such as http://studio.local:8188}
out=$(dirname "$0")/../tests/comfyui
mkdir -p "$out"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl -fsS -m 10 "$base/system_stats" -o "$work/system_stats.json"
curl -fsS -m 10 "$base/queue" -o "$work/queue.json"
curl -fsS -m 10 "$base/history?max_items=8" -o "$work/history.json"
curl -fsS -m 10 "$base/dashledge/device" -o "$work/device.json" || echo '{}' > "$work/device.json"
node - "$work" "$out" <<'EOF'
const fs = require('node:fs'), path = require('node:path');
const [work, out] = process.argv.slice(2);
const read = f => JSON.parse(fs.readFileSync(path.join(work, f), 'utf8'));
const write = (f, v) => fs.writeFileSync(path.join(out, f), JSON.stringify(v, null, 1) + '\n');
// A workflow keeps its node IDs and classes; every input, which holds prompts and model names, goes.
const graph = g => Object.fromEntries(Object.entries(g || {}).map(([id, n]) => [id, {class_type: n?.class_type || 'Node', inputs: {}}]));
const tuple = t => [t[0], t[1], graph(t[2]), {client_id: 'client'}, t[4] || []];
let n = 0;
// An output keeps its kind; its name, folder, full path and workflow file go.
const file = i => ({filename: 'ComfyUI_' + String(++n).padStart(5, '0') + '_.png', subfolder: '', type: i.type, ...(typeof i.format === 'string' ? {format: i.format} : {})});
const stats = read('system_stats.json');
delete stats.system.argv;
write('system_stats.json', stats);
const queue = read('queue.json');
write('queue.json', {queue_running: queue.queue_running.map(tuple), queue_pending: queue.queue_pending.map(tuple)});
const history = read('history.json');
write('history.json', Object.fromEntries(Object.entries(history).map(([id, h]) => [id, {
  prompt: tuple(h.prompt),
  outputs: Object.fromEntries(Object.entries(h.outputs || {}).map(([node, o]) => [node, Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Array.isArray(v) ? v.map(i => (i && typeof i === 'object' && i.filename ? file(i) : i)) : v]))])),
  status: h.status,
}])));
write('device.json', read('device.json'));
EOF
echo "Recorded into $out. Read the files before committing them."
