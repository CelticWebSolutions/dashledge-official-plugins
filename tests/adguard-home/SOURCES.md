# Where these replies come from

## Recorded from a real AdGuard Home

Recorded on 2026-12-02 from AdGuard Home **v1.0.0**, the official Docker image `adguard/adguardhome` (`sha256:f00a586f0d1caa74f149340bfb225014960310488ffa838406b89256900a96c2`), run locally for the recording and set up with a throwaway username and password through its setup wizard. Its default blocklist (AdGuard DNS filter) was loaded. DNS traffic came from a short script that asked for a mix of popular and ad or tracking domains from four throwaway containers on Docker's bridge network, so the client addresses are Docker's own (`172.17.0.x`), and two of them were named in **Settings → Client settings** (`Living room TV`, `Office MacBook`). Nothing personal is in these files: no real network, names or addresses.

Every reply is AdGuard Home's body as it came back, pretty-printed. The ones whose status, headers or plain text matter are wrapped as `{status, headers, text}`.

| File | Request |
| --- | --- |
| `status.json` | `GET control/status`: protection on |
| `status-paused.json` | `GET control/status` just after `POST control/protection {"enabled": false, "duration": 600000}`: `protection_disabled_duration` is the milliseconds left |
| `status-off.json` | `GET control/status` after `POST control/protection {"enabled": false}`: off with no time left |
| `status-fresh.json` | `GET control/status` on a second, just-installed server |
| `stats.json` | `GET control/stats`: a few minutes of traffic, 24 hourly buckets |
| `stats-fresh.json` | `GET control/stats` on the just-installed server: all zero |
| `stats-month.json` | `GET control/stats` with statistics kept for 30 days: `time_units: "days"`, 30 buckets |
| `stats-week.json` | `GET control/stats` with statistics kept for 7 days: still `hours`, 168 buckets |
| `stats-disabled.json` | `GET control/stats` with statistics turned off: AdGuard Home still answers with the old figures, so the widget reads `stats/config` too |
| `stats-config.json`, `stats-config-disabled.json` | `GET control/stats/config`, on and off |
| `querylog.json` | `GET control/querylog?limit=30`: processed and blocked queries |
| `querylog-fresh.json` | `GET control/querylog?limit=30` on the just-installed server: no entries |
| `querylog-disabled.json` | `GET control/querylog?limit=30` with the query log turned off: the old entries still come back |
| `querylog-config.json`, `querylog-config-disabled.json` | `GET control/querylog/config`, on and off |
| `dns-info.json`, `dns-info-fresh.json` | `GET control/dns_info`: the upstreams (Cloudflare over DNS-over-HTTPS, the default) |
| `dns-info-paused.json` | `GET control/dns_info` while paused (`protection_disabled_until`) |
| `clients.json` | `GET control/clients`: the two named clients and the runtime ones |
| `reply-pause.json`, `reply-resume.json`, `reply-off.json` | `POST control/protection`: `200`, `text/plain` `OK` |
| `reply-unauthorized.json` | any route with a wrong password: `401` with an empty body |

AdGuard Home refuses a `POST` without `Content-Type: application/json` (415), and after five wrong passwords it refuses the right one too, for 15 minutes, with the same empty `401`. Both were seen while recording.

## Derived for the gallery

The recording covers only minutes of traffic, so its chart is a single spike. For the gallery's screenshots only, `stats-day.json` and `dns-info-day.json` were derived from `stats.json` and `dns-info.json` by a script: a day-shaped curve of hourly queries totalling 41,873, blocked at 15–22% of each hour, the top lists scaled to match, and a second upstream (Quad9 over DNS-over-TLS) plus a `[/home.arpa/]` local one. The tests don't use them.
