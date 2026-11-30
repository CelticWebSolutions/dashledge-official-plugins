# TrueNAS

A Dashledge widget for one TrueNAS server. It only reads: it never changes a setting, starts a scrub or touches an app.

## What it shows

- **Pools, first.** Each pool's health (Healthy, Degraded, Faulted…), how full it is as a large percentage with a bar, used of total and what's free, and its scrub: the last one's age and errors, or a running scrub or resilver with its progress and time left. Pools that need attention come first, and the header sums them up ("All 3 pools healthy", "backup degraded").
- **Alerts.** How many are critical (Error and above), warning and info, then the list, worst first, with how long ago each happened. Dismissed alerts are left out.
- **System.** CPU use and memory in use, from TrueNAS's own reporting, with the CPU's thread count.
- **Disks.** Each disk's temperature, hottest first, with its pool and model. A disk at or above the placement's threshold shows as hot.
- **Apps.** How many run, are stopped or crashed, and which have an update; crashed apps first.
- **Replication and cloud sync.** Whether every task's last run succeeded, and each failed task with its error.
- **The server.** Its name, TrueNAS version and uptime in the header.

On the full Edge the four panels sit side by side: pools (the widest), alerts, system and disks, apps and tasks. A medium placement drops apps and tasks. A compact placement shows **Storage** (pools and alerts) or **System** (CPU, memory, disks, apps and tasks) with tabs, and each tab carries a count of what needs a look on that side. A narrow placement stacks pools above the alert counts and the two latest alerts.

Data that couldn't be refreshed stays on screen, marked with its age and the reason, with Retry. A part this TrueNAS doesn't have (such as apps before 24.10) says so in place and the rest keeps working.

## Which TrueNAS

TrueNAS **24.10 to 25.10** (Electric Eel, Fangtooth, Goldeye), through the REST API at `/api/v2.0`. TrueNAS 26 and later removed that API in favour of a JSON-RPC WebSocket, which this widget can't sign in to yet (see below); on those versions it says so instead of showing an empty widget.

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

## Grants

| Grant | Why |
| --- | --- |
| A connection, with an API key sent as `Authorization: Bearer` | To read TrueNAS's REST API. Dashledge adds the key; the widget never sees it. |
| `settings` | The three settings above, per placement. |
| `ui` | Dashledge's look. |
| Connector | Joins nine read-only routes into one view and keeps the last good data across restarts. It reaches only the connection: no other host. |

The connector reads, all from the connection:

| Route | For | How often |
| --- | --- | --- |
| `GET api/v2.0/system/info` | Name, version, uptime, memory size | every minute |
| `GET api/v2.0/pool` | Pools | every 30 s, 10 s while a scrub or resilver runs |
| `GET api/v2.0/alert/list` | Alerts | every 30 s |
| `POST api/v2.0/reporting/netdata_get_data` | CPU and memory over the last two minutes | every 15 s |
| `GET api/v2.0/disk?extra.pools=true` | Disk names, models and pools | every 10 min |
| `POST api/v2.0/disk/temperatures` | Disk temperatures (TrueNAS caches them for 5 min) | every 5 min |
| `GET api/v2.0/app` | Apps | every minute |
| `GET api/v2.0/replication`, `GET api/v2.0/cloudsync` | Task state and last error | every 2 min |

The two POSTs are how TrueNAS's REST API exposes those two queries; neither changes anything.

## Needs from Dashledge

TrueNAS 26 and later answer only on the JSON-RPC 2.0 WebSocket (`wss://<host>/api/current`). It ignores an `Authorization` header on the upgrade and signs in only with an in-band call such as `auth.login_ex` with `{"mechanism": "API_KEY_PLAIN", "username": …, "api_key": …}`, which needs the key a connector never sees. Supporting it needs a Dashledge auth form that sends a sign-in message on a connector's socket for it, filled in and scrubbed by Rust, and checks the reply before handing the socket over.

## Changes

- **1.0.0:** First release.
