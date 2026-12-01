# Uptime Kuma

Your [Uptime Kuma](https://github.com/louislam/uptime-kuma) monitors at a glance: anything down first and in red, then what's pending or in maintenance, then everything that's up, with response times and certificate days left. It reads one Uptime Kuma server (1.21 or later) in one of two ways, and never changes anything on it.

Uptime Kuma's own app talks over Socket.IO and signs in inside that connection, which a plugin can't do without seeing your password. So the plugin reads the two HTTP routes Uptime Kuma publishes for other tools:

- **Metrics (API key):** every monitor, from Uptime Kuma's Prometheus endpoint (`/metrics`), with an API key that stays in Dashledge.
- **Status page (public):** the monitors on one status page, as anyone opening that page sees them. No key.

It keeps Uptime Kuma's identity (its green, red, orange and blue heartbeat colours, the row of heartbeat bars beside each monitor, the uptime-percentage pill, its words **Up**, **Down**, **Pending** and **Maintenance**, and the certificate's days left) in a modern design of its own rather than Uptime Kuma's Bootstrap pages: calm neutral cards with hairlines, one strong reading, and colour only where it means something. It has a light and a dark design, matching Dashledge's appearance (or the **Appearance** setting), laid out for a touch display.

## What it shows

- **Header:** the plugin's heartbeat mark (red while anything is down), the connection's name and, for a status page, the page's title. Then the counts, such as "2 down · 1 pending · 11 up", and a status chip: **Live**, or **Updated 12 min ago** with **Retry** when the data is stale.
- **The reading:** the panel noticed first.
  - **Anything down:** a red panel with how many are down, the first three by name (with how long each has been down, when known), and the other counts.
  - **Nothing down, but something pending, in maintenance or without data:** the same in amber or blue.
  - **All up:** a calm panel with the number up in Uptime Kuma's green, the average response time and the next certificate to expire.
- **The monitors,** worst first: down, pending, maintenance, no data, then up. Within each, an expired or soon-expiring certificate comes first, then names A to Z. Each row shows, as Uptime Kuma lists it:
  - the uptime pill: the last 24 hours' uptime, filled in the colour of the latest check (the status word when Uptime Kuma sends no uptime);
  - its name, its status word in its colour, how long it has been down or pending, and what it checks (address or host and port, or its group on a status page);
  - the heartbeat bar: one bar per check, newest on the right, green up, red down, orange pending and blue maintenance (up to the last 40 checks, as many as fit);
  - the latest response time;
  - certificate days left: amber under your threshold, red when expired or invalid.
- Only whole rows show: the list fits as many as its height holds and scrolls a row at a time.
- **Incidents and maintenance** that a status page pins show above its monitors. Uptime Kuma 1.23 sends its one pinned incident, and 2.x its list; both show.
- **Layout:**
  - The full Edge, or any placement 1200 pixels wide or more, shows the reading beside the monitors in as many columns as fit.
  - Narrower, the reading becomes a band above the list, and the heartbeat bar shows fewer checks. In a strip or small split, the header goes and the status chip sits in the reading's corner. Then the header's counts, the certificate column (unless it warns) and, in a small split, the heartbeat bar and the response time drop out in turn, before any text shrinks. In a short placement each row is one line, and its pill shows the status word.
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
- **Appearance:** **Automatic** (the default) follows Dashledge's light or dark appearance; **Light** or **Dark** keeps this placement in the light or dark design.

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
| `ui` | Dashledge's kit: its rows, buttons and state styles, restyled in Uptime Kuma's colours. |

One connector serves every placement on a connection. With Metrics, it keeps each monitor's last 40 checks (status and response time), so the heartbeat bars fill in over 20 minutes, and notes when a monitor's status changes, so "for 5 min" appears after the first change it sees. The last good data and those histories are stored so a restart shows them at once, marked stale until Uptime Kuma answers. What is stored stays under 256 KiB: when it wouldn't fit, the histories go first, then monitors that are up, then the pages asked about longest ago. A refused write never fails a read. Group monitors are left out: their members are listed instead.

## Credits

- Colours: Uptime Kuma's up green, down red, pending orange and maintenance blue, its dark surfaces and its heartbeat bar and pill shapes, from [louislam/uptime-kuma](https://github.com/louislam/uptime-kuma) (MIT): `src/assets/vars.scss`, `src/assets/app.scss`, `HeartbeatBar.vue` and `Uptime.vue`. The light design's greys are Bootstrap 5's, which Uptime Kuma builds on. The layout and the remaining greys are this plugin's own.
- Type: Uptime Kuma's own system font stack; no font is bundled.
- The mark is the plugin's own drawing, not Uptime Kuma's logo.

Uptime Kuma is a project by Louis Lam. This plugin is not made by or affiliated with Uptime Kuma or its maintainers; it borrows only Uptime Kuma's name, its status words and the colours that carry meaning.

## Changes

- **1.0.0:** First release. Monitors worst first with Uptime Kuma's uptime pills and heartbeat bars, response times and certificate days, in a modern light and dark design that keeps Uptime Kuma's identity.
