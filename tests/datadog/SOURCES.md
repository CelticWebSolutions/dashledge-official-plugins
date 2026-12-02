# Where these replies come from

**Written from Datadog's API reference**, not yet recorded: no Datadog org was reachable from the build machine. Each file follows the response schema and example on its docs page, with invented, neutral values (services such as `checkout-api`, the example creator `platform@example.com`, IDs starting `48213`), and times set against the tests' clock (2026-11-27 19:00 UTC).

| File | Route | Docs | Notes |
|---|---|---|---|
| `monitor-search.json` | `GET /api/v1/monitor/search?query=&per_page=100` | [Monitors search](https://docs.datadoghq.com/api/latest/monitors/#monitors-search) | 44 monitors: 3 `Alert`, 2 `Warn`, 1 `No Data`, 38 `OK`, with `counts.status`, `counts.muted` and `metadata.total_count`. `last_triggered_ts` in seconds. |
| `monitor-search-triggered.json` | `GET /api/v1/monitor/search?query=status:(alert OR warn OR "no data")` | same | The 6 triggered monitors from the file above, with their own counts. |
| `incidents-search.json` | `GET /api/v2/incidents/search?query=state:(active OR stable)` | [Search for incidents](https://docs.datadoghq.com/api/latest/incidents/#search-for-incidents) | One active SEV-2 with customer impact, one stable SEV-4, under `data.attributes.incidents[].data`. |
| `slo-search.json` | `GET /api/v1/slo/search` | [Search for SLOs](https://docs.datadoghq.com/api/latest/service-level-objectives/#search-for-slos) | 5 SLOs (breached, warning, ok) under `data.attributes.slos[].data`. Each has two `overall_status` entries, the 90d one first, so a test checks the primary threshold's timeframe is the one read. |
| `metrics.json` | `GET /api/v1/metrics?from=` | [Get active metrics list](https://docs.datadoghq.com/api/latest/metrics/#get-active-metrics-list) | 17 metric names: integrations' (system, APM, AWS, Datadog), two custom ones, and variants (`.p99`, `.by_http_status`) the offer leaves out. |
| `query.json` | `GET /api/v1/query` | [Query timeseries points](https://docs.datadoghq.com/api/latest/metrics/#query-timeseries-points) | One series of 240 points over the past hour (15 s interval), unit `percent` (`%`). |

**Derived in `tests/datadog.test.mjs`** and the gallery scenarios: every monitor OK, an empty org, long names, and the error replies (401, 403 with `{"errors": [...]}`, 404, 429, a 400 for a bad metric query, no answer).

**Recorded**, once a real org is available: `node scripts/datadog/record.mjs` with `DD_API` (the site's API address) and `DD_TOKEN` (a read-only access token) in the environment. It makes the connector's own GETs, replaces names, titles, tags, handles, emails, queries and IDs with consistent placeholders, shifts times to the tests' clock, and writes `tests/datadog/recorded/`. A test runs the connector over those files when they're present; the detailed tests keep using the files above. Read the recorded files for anything about the org before committing them.

`recorded/` was recorded on 2026-12-02 from a real US1 org with `scripts/datadog/record.mjs` (key pair): 38 monitors (5 Alert, 13 No Data, 20 OK; synthetics, log, metric and APM monitors), no active incidents, 2 SLOs (one breached at −99900% budget), `sum:trace.http.request.hits{*}.as_count()` for the past hour, and the active metric list, kept to integrations' own names (AWS, APM, Vercel, RUM, Synthetics, Datadog), since custom metric names can say what an org builds. Only the fields the connector reads were kept; names, tags, metrics and IDs are placeholders.
