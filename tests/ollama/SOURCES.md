# Where these replies come from

Written from Ollama's API reference (docs/api.md in github.com/ollama/ollama) and the shapes
Ollama 0.12 returns, with made-up model choices, times and sizes. Field names, types and the
timestamp form (local time with an offset and nanoseconds) follow what a real server sends.

- `version.json`: `GET /api/version`.
- `ps.json`, `ps-empty.json`, `ps-cpu.json`: `GET /api/ps`. `ps.json` holds one model wholly on the
  GPU that unloads in 4½ minutes, and one split between CPU and GPU kept loaded with
  `keep_alive: -1`, which Ollama reports as an `expires_at` in the year 2318. `ps-cpu.json` is a
  model wholly in system memory (`size_vram: 0`) whose keep-alive ran out 41 seconds ago.
- `tags.json`, `tags-empty.json`, `tags-small.json`: `GET /api/tags`. `tags.json` has a cloud model
  (`remote_model`, `remote_host`, a few hundred bytes on disk) and a model pulled from Hugging Face.
- `stop-reply.json`, `keep-reply.json`: `POST /api/generate` with only `model` and `keep_alive`
  (0 to unload, -1 to keep loaded). `not-found.json` is its 404 body.

The fake clock in the tests starts at 2026-12-01 18:00:00 UTC (10:00 in the replies' −08:00).
