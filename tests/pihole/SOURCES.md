# Where these replies come from

## Recorded from a real Pi-hole

Recorded on 2026-11-29 from a Pi-hole 6 (API spec version "6.0", the box's own `/api/docs/specs/main.yaml`) on a home network, **without signing in**: no password, token or key was used. Each file wraps the reply as `{status, json}` exactly as it came back; `took` is the server's own timing.

| File | Request |
| --- | --- |
| `recorded-auth-get.json` | `GET api/auth` with no session: 401, `valid: false`, `"no SID provided"` |
| `recorded-info-login.json` | `GET api/info/login`: 200, unauthenticated |
| `recorded-unauthorized.json` | `GET api/stats/summary` with no session: 401, the `unauthorized` error object every authenticated route answers |

## Written from Pi-hole's API documentation

Every authenticated reply below was written by hand from the OpenAPI spec the same Pi-hole serves at `/api/docs/specs/*.yaml` (also at https://docs.pi-hole.net/api/ and https://ftl.pi-hole.net/master/docs/), because no password or app password was available. The numbers, domains (under `example.com`, `example.net`, `example.org`) and client addresses (`192.0.2.0/24`, the documentation range) are invented.

| File | Shape from |
| --- | --- |
| `blocking-*.json`, `pause-reply.json`, `resume-reply.json` | `dns.yaml`: `GET`/`POST /dns/blocking` (`blocking`, `timer`) |
| `summary.json` | `stats.yaml`: `GET /stats/summary` (`queries`, `clients`, `gravity`) |
| `history.json`, `history-empty.json` | `history.yaml`: `GET /history`, 144 ten-minute buckets |
| `top-blocked*.json` | `stats.yaml`: `GET /stats/top_domains?blocked=true` |
| `top-clients*.json` | `stats.yaml`: `GET /stats/top_clients` |

Sign-in (`POST api/auth`) never reaches the connector: Dashledge posts it and keeps the session. The tests stand in for its failures with the fixed error text from Dashledge's `src-tauri/src/sessions.rs`.
