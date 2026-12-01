# TrueNAS

A Dashledge widget for one TrueNAS server. It only reads: it never changes a setting, starts a scrub or touches an app.

## What it shows

It's drawn in TrueNAS's own look, modernised: TrueNAS's blue, ZFS's status words (**ONLINE**, **DEGRADED**, **FAULTED**…) in TrueNAS's outlined status pills and colours, and each pool as TrueNAS's pool card with its **Usage** ring gauge (blue, orange from 80% used, red from 90%), in IBM Plex Sans, TrueNAS's typeface. The rest is calmer than TrueNAS's Angular Material pages: quiet cards with hairline borders, generous spacing and colour only where it means something. It has a light design (from TrueNAS's ix-blue theme) and a dark one (ix-dark), matching Dashledge's appearance or the **Appearance** setting.

- **Pools, first.** Each pool's status as ZFS words it (ONLINE in green; DEGRADED in orange; FAULTED, OFFLINE and the like in red; an ONLINE pool TrueNAS flags as unhealthy in orange), how full it is as a ring gauge with the percentage inside, its usable capacity, used and available space (usable space, net of parity, as TrueNAS's Storage page shows it, from the pool's root dataset; until that's read, or if it can't be, the pool's raw size with parity included, labelled **Raw Capacity**), and its scrub: the last one's age and errors, or a running scrub or resilver with its progress and time left. Pools that need attention come first, and the header sums them up ("All 3 pools healthy", "backup degraded").
- **Alerts.** How many are critical (Error and above), warning and info, then the list, worst first, with how long ago each happened. Dismissed alerts are left out. TrueNAS's **Deprecated REST API usage** warning is marked "Includes this widget's own reads" (see below).
- **System.** CPU use and memory in use as two ring gauges, from TrueNAS's own reporting, with the CPU's thread count.
- **Disks.** Each disk's temperature, hottest first, with its pool and model. A disk at or above the placement's threshold shows as hot.
- **Apps.** How many run, are stopped or crashed, and which have an update; crashed apps first.
- **Replication and cloud sync.** Whether every task's last run succeeded, and each failed task with its error.
- **The server.** Its name, TrueNAS version and uptime in the header.

On the full Edge the four panels sit side by side: pools (the widest, two cards across), alerts, system and disks, apps and tasks. A medium placement drops apps and tasks. A compact placement shows **Storage** (pools and alerts) or **System** (CPU, memory, disks, apps and tasks) with tabs, and each tab carries a count of what needs a look on that side. A very narrow placement shows the alert counts over one pool card on Storage, and CPU, memory and disks on System.

Every card and row is shown whole or not at all: a list keeps what fits and its caption says how many it left out ("2 pools · 1 more"). Where even one pool card doesn't fit, the card gets more compact first (a smaller ring, then the ring beside the space without the capacity line, the pool's detail, then the scrub line; in a very narrow placement, last, the alert counts above it). A short placement shows each alert on one line.

Data that couldn't be refreshed stays on screen, marked with its age and the reason, with Retry. If the connector itself stops, its last data stays, the status chip reads **Stopped**, and a line above the panels says why, with **Retry**. A part this TrueNAS doesn't have (such as apps before 24.10) says so in place and the rest keeps working.

## Which TrueNAS

TrueNAS **24.10 to 25.10** (Electric Eel, Fangtooth, Goldeye), through the REST API at `/api/v2.0`. TrueNAS 26.04 removes that API in favour of a JSON-RPC WebSocket, which this widget can't sign in to yet (see below); there it says so instead of showing an empty widget.

The releases report CPU and memory differently, and the widget reads each by its columns: 24.10 sends netdata's `system.cpu` (use is 100 − idle) and `system.ram` in MiB (available is free + cached + buffers); 25.04 and later send a `cpu` column and `available` in bytes.

**The daily REST warning.** From 25.10.2, TrueNAS counts every sign-in to the REST API and raises a **Deprecated REST API usage** warning once a day while there have been any, listing the addresses they came from. This widget signs in with each read, so the warning appears daily while it runs. It reads as seldom as a glance allows (see the table below), which lowers the count the warning reports but can't stop it. The warning goes away only when the widget moves to the JSON-RPC API, which needs Dashledge's help (see below).

## Connecting

- **TrueNAS URL:** the address you open TrueNAS at, starting with `https://`. Only the origin is used, so pasting `https://truenas.local/ui/dashboard` works too.
- **API key:** in TrueNAS, the user menu at the top right → **My API Keys** → **Add**. TrueNAS shows the key once. A user with the **Read-only Administrator** role is enough.
- **Use https.** TrueNAS revokes an API key that's sent over plain http. For TrueNAS's own self-signed certificate, download it from **Credentials → Certificates** and paste it in the connection's **CA certificate** field.

## Settings

| Setting | What it does |
| --- | --- |
| Temperatures in | Celsius or Fahrenheit. |
| Disk is hot at (°C) | Disks at or above this temperature show as hot (default 50 °C); 5 °C below it they show as warm. |
| In a small placement, show | Pools and alerts, or system, disks, apps and tasks. The other is a tap away. |
| Appearance | **Automatic** (the default) follows Dashledge's light or dark appearance; **Light** or **Dark** keeps this placement in the light or dark design. |

## Grants

| Grant | Why |
| --- | --- |
| A connection, with an API key sent as `Authorization: Bearer` | To read TrueNAS's REST API. Dashledge adds the key; the widget never sees it. |
| `settings` | The four settings above, per placement. |
| `ui` | Dashledge's kit: its rows, buttons and state styles, restyled in TrueNAS's colours. |
| Connector | Joins ten read-only routes into one view and keeps the last good data across restarts. It reaches only the connection: no other host. |

The connector reads, all from the connection:

| Route | For | How often |
| --- | --- | --- |
| `GET api/v2.0/system/info` | Name, version, uptime, memory size | every 5 min |
| `GET api/v2.0/pool` | Pools: health, raw size, scrub | every minute, 30 s while a scrub or resilver runs |
| `GET api/v2.0/pool/dataset/id/<pool>?extra.retrieve_children=false&extra.properties=["used","available"]` | Each pool's usable space, from its root dataset alone | every 5 min, one read per pool |
| `GET api/v2.0/alert/list` | Alerts | every minute |
| `POST api/v2.0/reporting/netdata_get_data` | CPU and memory over the last two minutes | every 30 s |
| `GET api/v2.0/disk?extra.pools=true` | Disk names, models and pools | every 30 min |
| `POST api/v2.0/disk/temperatures` | Disk temperatures (TrueNAS caches them for 5 min) | every 5 min |
| `GET api/v2.0/app` | Apps | every 5 min |
| `GET api/v2.0/replication`, `GET api/v2.0/cloudsync` | Task state and last error | every 5 min |

That’s about five reads a minute with one pool.

The two POSTs are how TrueNAS's REST API exposes those two queries; neither changes anything.

## Needs from Dashledge

TrueNAS 26.04 and later answer only on the JSON-RPC 2.0 WebSocket (`wss://<host>/api/current`). It ignores an `Authorization` header on the upgrade and signs in only with an in-band call such as `auth.login_ex` with `{"mechanism": "API_KEY_PLAIN", "username": …, "api_key": …}`, which needs the key a connector never sees. Supporting it needs a Dashledge auth form that sends a sign-in message on a connector's socket for it, filled in and scrubbed by Rust, and checks the reply before handing the socket over.

## Credits

- Type: [IBM Plex Sans](https://github.com/IBM/plex) by IBM, TrueNAS's body typeface, the variable Latin subset Google Fonts serves (`view/fonts/ibm-plex-sans-var-latin.woff2`, 43 KB, weights 300 to 700, unmodified), under the SIL Open Font License 1.1 (`view/fonts/OFL-ibm-plex-sans.txt`).
- Colours: TrueNAS's web interface ([truenas/webui](https://github.com/truenas/webui), `src/app/modules/theme/theme.constants.ts`): its blue `#0095D5`, green, orange, red and yellow, and the surfaces of its ix-dark and ix-blue themes; the status pill from `status-pill.scss` and the Usage gauge's colours and 80 % and 90 % thresholds from `pool-capacity.constant.ts`. Hairlines, greys, radii, the layout and the text shades deepened or lifted for contrast are this plugin's own. `view/style.css` lists every value and where it came from.
- The mark is the plugin's own `icon.svg`, not a TrueNAS or iXsystems logo.

TrueNAS and iXsystems are trademarks of iXsystems, Inc. This plugin is not made by or affiliated with iXsystems; it borrows only TrueNAS's name, its status words and the colours and type that carry its look.

## Changes

- **1.0.0:** First release, in a modern light and dark design that keeps TrueNAS's identity.
