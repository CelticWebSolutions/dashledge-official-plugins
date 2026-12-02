# Where these replies come from

## Recorded

`recorded/` holds replies from a real Ollama 0.35.1 (`ollama serve` on a Mac, with only
`smollm2:135m` pulled), recorded on 2 December 2026 around 05:19 UTC:

- `version.json`, `ps-empty.json`, `tags-empty.json` (before the pull), and `tags.json` (after);
- `generate-not-found.json`: the 404 body of `POST /api/generate {"model":"nope","keep_alive":0}`;
- `ps-loaded.json`: after `POST /api/generate {"model":"smollm2:135m","keep_alive":"5m"}`, wholly on
  the GPU, expiring in five minutes;
- `keep-reply.json` and `ps-kept.json`: after `keep_alive: -1`, which Ollama reports as an
  expiry in the year 2319;
- `stop-reply.json` and `ps-after-stop.json`: after `keep_alive: 0` (`done_reason: "unload"`; the
  model is gone from `/api/ps` at once);
- `ps-cpu.json`: after loading it with `"options": {"num_gpu": 0}`, so `size_vram` is 0.

`parent_model` in `/api/tags`, a path on the model's build machine, was blanked. The tests run
the connector on all of them.

## Written from the API reference

A single 135M model can't show several models, a CPU/GPU split, a cloud model or a long
Hugging Face name, so the files below are written from Ollama's API reference (docs/api.md in github.com/ollama/ollama), with made-up model
choices, times and sizes. Field names, types and the timestamp form (local time with an offset
and nanoseconds) follow what a real server sends.
Their capabilities follow what `/api/tags` reports for those models.

- `version.json`: `GET /api/version`.
- `ps.json`, `ps-empty.json`, `ps-cpu.json`: `GET /api/ps`. `ps.json` holds one model wholly on the
  GPU that unloads in 4½ minutes, and one split between CPU and GPU kept loaded with
  `keep_alive: -1`, which Ollama reports as an `expires_at` in the year 2318. `ps-cpu.json` is a
  model wholly in system memory (`size_vram: 0`) whose keep-alive ran out 41 seconds ago.
- `tags.json`, `tags-empty.json`, `tags-small.json`: `GET /api/tags`. `tags.json` has a cloud model
  (`remote_model`, `remote_host`, a few hundred bytes on disk) and a model pulled from Hugging Face.
- `stop-reply.json`, `keep-reply.json`: `POST /api/generate` with only `model` and `keep_alive`
  (0 to unload, -1 to keep loaded; Ollama answers the second with `done_reason: "load"`).
  `not-found.json` is its 404 body, as `recorded/generate-not-found.json` shows it.

The fake clock in the tests starts at 2026-12-01 18:00:00 UTC (10:00 in the replies' −08:00).
