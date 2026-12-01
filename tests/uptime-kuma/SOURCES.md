# Where these replies come from

None of these files is recorded from a real server: no Uptime Kuma was at hand. All of them
are written from Uptime Kuma's own source and wiki, with invented monitor names and
`example.com` / `.lan` hosts. Re-record them from a real server before release (see the PR).

| File | Route | Written from |
|---|---|---|
| `metrics.txt` | `GET /metrics` | [`server/prometheus.js`](https://github.com/louislam/uptime-kuma/blob/2.5.9/server/prometheus.js) at 2.5.9 (gauges `monitor_status`, `monitor_response_time`, `monitor_cert_days_remaining`, `monitor_cert_is_valid`, `monitor_uptime_ratio`, `monitor_response_time_seconds`; labels `monitor_id`, `monitor_name`, `monitor_type`, `monitor_url`, `monitor_hostname`, `monitor_port` plus one per tag), prom-client's text format, and the wiki's [Prometheus Integration](https://github.com/louislam/uptime-kuma/wiki/Prometheus-Integration). A few Node process and HTTP metrics are mixed in, as `prometheus-api-metrics` adds them. Monitors with no URL carry `monitor_url="https://"` and unset labels `"null"`, as Uptime Kuma sends them. |
| `metrics-all-up.txt` | `GET /metrics` | The same, every monitor up. |
| `metrics-1.23.txt` | `GET /metrics` | The same without `monitor_id`, tags and the uptime gauges, as [1.23.x](https://github.com/louislam/uptime-kuma/blob/1.23.16/server/prometheus.js) labels them. |
| `status-page.json` | `GET /api/status-page/home` | `StatusPage.getStatusPageData` and `toPublicJSON` in [`server/model/status_page.js`](https://github.com/louislam/uptime-kuma/blob/2.5.9/server/model/status_page.js), `group.js`, `monitor.js` (`certExpiryDaysRemaining`, `validCert`) and `incident.js` at 2.5.9. |
| `status-page-1.23.json` | the same, on 1.23.x | The same page as [1.23.16](https://github.com/louislam/uptime-kuma/blob/1.23.16/server/routers/status-page-router.js) sends it: the one pinned incident as `incident` (`Incident.toPublicJSON`), or `null`, instead of an `incidents` list. |
| `status-heartbeat.json` | `GET /api/status-page/heartbeat/home` | [`server/routers/status-page-router.js`](https://github.com/louislam/uptime-kuma/blob/2.5.9/server/routers/status-page-router.js) at 2.5.9: the last 100 heartbeats per monitor (`Heartbeat.toPublicJSON`: `status`, `time` in UTC as `YYYY-MM-DD HH:mm:ss.SSS`, empty `msg`, `ping`) and `uptimeList` keyed `<id>_24`. Pings are generated. |
| `status-heartbeat-all-up.json` | the same | The same, every check up. |
| `status-page-missing.json` | `GET /api/status-page/<unknown>` | `sendHttpError` in `server/util-server.js`: HTTP 404 with `{"status": "fail", "msg": "Status Page Not Found"}`. |
