# Uptime Kuma

Your [Uptime Kuma](https://github.com/louislam/uptime-kuma) monitors at a glance: anything down first and in red, then what's pending or in maintenance, then everything that's up, with response times and certificate days left. It reads one Uptime Kuma server (1.21 or later) in one of two ways, and never changes anything on it.

Uptime Kuma's own app talks over Socket.IO and signs in inside that connection, which a plugin can't do without seeing your password. So the plugin reads the two HTTP routes Uptime Kuma publishes for other tools:

- **Metrics (API key):** every monitor, from Uptime Kuma's Prometheus endpoint (`/metrics`), with an API key that stays in Dashledge.
- **Status page (public):** the monitors on one status page, as anyone opening that page sees them. No key.

## What it shows

- **Header:** a heartbeat mark (red while anything is down), the connection's name and, for a status page, the page's title. Then the counts, such as "2 down · 1 pending · 11 up", and a status chip: **Live**, or **Updated 12 min ago** with **Retry** when the data is stale.
- **The reading:** the panel noticed first.
  - **Anything down:** a red panel with how many are down, the first three by name (with how long each has been down, when known), and the other counts.
  - **Nothing down, but something pending, in maintenance or without data:** the same in amber or blue.
  - **All up:** a calm panel with the number up, the average response time and the next certificate to expire.
- **The monitors,** worst first: down, pending, maintenance, no data, then up. Within each, an expired or soon-expiring certificate comes first, then names A to Z. Each row shows:
  - its status pill, name, what it checks (address or host and port, or its group on a status page) and today's uptime;
  - how long it has been down or pending;
  - a sparkline of its recent response times (the last 40 checks), with a gap where a check failed, and the latest time in milliseconds;
  - certificate days left: amber under your threshold, red when expired or invalid.
- **Incidents and maintenance** that a status page pins show above its monitors. Uptime Kuma 1.23 sends its one pinned incident, and 2.x its list; both show.
- **Layout:**
  - The full Edge, or any placement 1200 pixels wide or more, shows the reading beside the monitors in as many columns as fit.
  - Narrower, the reading becomes a band above the list. Then sparklines, what each monitor checks, the certificate column (unless it warns), the header's counts and, in a small split, the response time drop out in turn, before any text shrinks.
  - With **List monitors that are up** off and nothing wrong, the calm reading fills the placement.
- **States:**
  - Connecting; no server chosen (**Choose a server**); a status page connection with no page chosen, or an invalid slug (**Choose a status page**).
  - No monitors, and every monitor up with up monitors hidden.
  - Uptime Kuma unavailable, with the reason and **Retry**. A refused key, a missing status page or a missing metrics endpoint also offer **Check settings**.
  - Stale data after a failed refresh, or after a restart until Uptime Kuma answers: the last good data stays, and the status chip says how old it is.

## Settings (per placement)

- **Status page:** for a status page connection, the page's slug: the last part of its address, such as `home` in `/status/home`. Pasting the page's whole address works too.
- **Warn about certificates expiring within:** days, 1 to 90. The default is 14.
- **List monitors that are up:** on by default. Off lists only monitors that need attention; the counts still include every monitor.

## Connecting

The connection form in Widget Studio walks you through it. Dashledge 0.10.0 or later. Choose the type first.

- **Metrics (API key).** Enter your **Uptime Kuma URL**, such as `http://uptime-kuma.local:3001/`. In Uptime Kuma, open **Settings → API Keys**, choose **Add API Key**, then **Generate**, and copy the key (it starts with `uk`, and it's shown only once). Uptime Kuma ignores the username with an API key, but the form needs one: any word works, such as `kuma`. A server with no API keys yet uses its normal username and password for `/metrics` instead; once you add a key, only keys work. On Uptime Kuma 3, also turn on **Settings → General → Prometheus API**.
- **Status page (public).** Enter the same URL, without `/status/…`. Pick the page in each placement's settings.

**Test checks only the address, not the key.** It reads `api/entry-page`, which every Uptime Kuma answers with JSON without a key, so it passes with a wrong key too. The key is checked when the widget first reads `/metrics`. Test can't check it: Dashledge's Test needs a JSON route, and Uptime Kuma accepts the key only on `/metrics`, which is text. A wrong key shows in the widget as **Uptime Kuma refused the API key**, with **Check settings**.

## What it may do

| Grant | Why |
|---|---|
| A connection: `basic` auth for Metrics, none for Status page | Reads your Uptime Kuma. For Metrics, Dashledge sends the API key (or username and password) as HTTP basic auth to that address only, so the plugin never sees it. |
| Connector, no other hosts | Metrics: `GET metrics` every 30 seconds, read as Prometheus text. Status page: `GET api/status-page/<slug>` every 5 minutes and `GET api/status-page/heartbeat/<slug>` every minute, for each page a placement asks for. All read-only, and it reaches nothing but your Uptime Kuma. |
| Command `refresh` | **Retry**: reads everything again now. |
| Command `watch` | A placement on a status page connection asks for its page by slug, every 2 minutes while it's open. The connector reads at most 8 pages, and forgets one nobody has asked for in 10 minutes. |
| `settings` | Each placement keeps its own status page, certificate threshold and whether up monitors are listed. |
| `ui` | Dashledge's look: its tokens, panels, rows, buttons and state styles. |

One connector serves every placement on a connection. With Metrics, it keeps each monitor's last 40 response times, so the sparklines fill in over 20 minutes, and notes when a monitor's status changes, so "for 5 min" appears after the first change it sees. The last good data and those histories are stored so a restart shows them at once, marked stale until Uptime Kuma answers. What is stored stays under 256 KiB: when it wouldn't fit, the histories go first, then monitors that are up, then the pages asked about longest ago. A refused write never fails a read. Group monitors are left out: their members are listed instead.

## Changes

- **1.0.0:** First release.
