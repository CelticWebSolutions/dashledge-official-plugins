# Docker recorded replies

Recorded on 2026-12-02 from **Docker Engine 29.9.3** (API 1.56, Docker Desktop on macOS, arm64) through **wollomatic/socket-proxy:1** at `http://127.0.0.1:23751/`, with the allowlist in the plugin's setup steps. The host ran a throwaway Compose project of six services (an nginx with a passing health check, a redis, a worker that exits with status 1 every 8 seconds under `restart: unless-stopped`, an alpine whose health check always fails, a one-shot that exits 0, and Tecnativa's socket proxy), a standalone alpine labelled as an Unraid template, and a created, never started container.

Each request was a plain `curl` GET to the proxy:

| File | Request |
|---|---|
| `version.json` | `version` |
| `info.json` | `info` |
| `containers.json` | `containers/json?all=1` |
| `containers-restarting.json` | `containers/json?all=1`, caught while the worker restarted |
| `inspect-*.json` | `containers/<id>/json` for web, api (the failing health check), worker and cache |
| `inspect-worker-restarting.json` | `containers/<id>/json` for the worker while restarting |
| `stats-*-1.json`, `stats-*-2.json` | `containers/<id>/stats?stream=false&one-shot=true`, twice; the web server served 3000 requests between its two |
| `images.json` | `images/json` |
| `df.json` | `system/df` |

Then, to keep them small and free of anything personal:

- Only the fields the connector reads are kept, plus a few neighbours (`Command`, `Ports`) to keep the shape. Labels other than the Compose and Unraid ones, mounts, networks, image layers, and the per-item lists inside `df.json`'s `*Usage` summaries are left out. `info.json`'s ID is zeroed.
- The project and containers are renamed: `dlfixture` → `shop`; its services `sick` → `api`, `done` → `migrate`, `proxy` → `old-proxy`; the wollomatic proxy → `socket-proxy`, the standalone alpine → `pihole`, the created one → `backup-job`. IDs, states, statuses, times and counters are as recorded.

Derived, not recorded:

- `df-legacy.json`: `df.json` in the shape engines before API 1.52 answer, lists without the `*Usage` summaries (two volumes added, one of unknown size).
- `unraid-*.json`: an Unraid-shaped host (Tower, Unraid OS 7.1, Docker 27.5.1) for the gallery and the two-host tests, built from the recorded container shape: linuxserver templates, an immich and a nextcloud Compose project, one restarting.
- `fake.mjs` answers by route from these files. For containers without a recording of their own it borrows the cache container's inspect and stats replies, with that container's state and times, and spreads the counters so each reads its own CPU and memory.
