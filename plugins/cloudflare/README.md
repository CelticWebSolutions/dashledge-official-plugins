# Cloudflare

Your [Cloudflare](https://www.cloudflare.com) zones with their status and traffic, beside your Cloudflare Tunnels and any Pages build that failed. It connects to Cloudflare's API v4 with a read-only API token, which stays in Dashledge. It only reads: it never purges a cache, pauses a zone or changes a setting.

## What it shows

It's drawn in the Cloudflare dashboard's own design language, Kumo, Cloudflare's published design system: Inter type, Kumo's neutral surfaces and hairline rings, layer cards with a table inside, and Kumo's pill status badges (**Active**, **Pending**, **Healthy**, **Degraded**, **Down**, **Inactive**). Cloudflare orange is the accent only, in the traffic chart. Like the dashboard it has a light design and a dark one: it follows Dashledge's appearance unless the placement's **Appearance** picks one.

- **Header:** "Cloudflare", a slash and your account's name, like the dashboard's breadcrumb. Then problems first, in their colour: "1 tunnel down", "1 tunnel degraded", "1 Pages build failed", "2 zones need attention". Then the zone count, the requests over the chosen window and the share served from cache. Figures that don't fit drop from the end, so the problems stay. A status chip reads **Up to date**, **Updated 12 min ago** with **Retry** when the data is stale, **Traffic unavailable**, **Traffic incomplete** or **Tunnels unavailable** when one part couldn't be read, or **Token refused** with **Check connection** when Cloudflare refuses the token. The account's name keeps its room before the figures. While the whole widget shows a state (connecting, unavailable), the Zones and Tunnels tabs hide.
- **Analytics** (the full Edge): the dashboard's overview for every zone whose traffic is in, added up: total requests, percent cached, threats and data served over the window, and a bar chart of requests per hour, with its peak. The header then leaves the traffic figures to it.
- **Zones:** a table, with a row for each zone: its name and plan, its status badge, then requests, cached, threats and data served.
  - A zone in trouble comes first, with Cloudflare's status and what it means: **Moved** in red (the domain no longer uses Cloudflare's nameservers), then **Paused**, **Pending** and **Setting up** in amber.
  - Healthy zones follow, busiest first, with their plan (and account, when the token sees several).
  - The reading is the requests over the window, then the share cached, threats and bandwidth served.
  - A zone that isn't serving traffic says so. A zone the analytics don't cover (its plan, or the token's Zone Resources) says "No analytics for this zone" and keeps its status.
- **Tunnels:** a table with a row for each Cloudflare Tunnel and its status badge, as Zero Trust shows them: **Down** in red (no connections, with how long), **Degraded** in amber, **Healthy** in green with its connections and data centres, and **Inactive** in grey for a tunnel cloudflared has never connected. A Pages project whose latest deployment failed appears here too, in red, with its branch and when.
- **Tapping a row** opens it in the Cloudflare dashboard: a zone's overview, the account's tunnels in Zero Trust, or the Pages project.
- **Layout:**
  - The full Edge shows Analytics, zones and tunnels side by side. Any placement 1000 pixels wide or more shows zones and tunnels.
  - A smaller placement shows one, with the other a tap away on the segmented tabs at the top. Each tab counts its problems.
  - The zone table drops whole columns as it narrows, bandwidth first, then threats, then the cache share and the header row, so zone names keep their room. In the smallest placement a healthy zone drops its badge, and a zone in trouble shows its badge in place of readings.
  - Each table shows only whole rows: they share the card's height, and scrolling snaps a page at a time.
  - A short placement slims the header and rows.
- **States:**
  - Connecting, and no connection chosen (with **Choose a connection**).
  - No zones on the token (with **Check connection**), or none of the chosen ones (with **Change what's shown**). No tunnels on the account.
  - Cloudflare unavailable, with its reason and **Retry**. A refused token also offers **Check connection**.
  - A token without Cloudflare Tunnel → Read: the Tunnels pane says which permission to add. Zones still work.
  - Stale data after a failed refresh, or after a restart until Cloudflare answers: the last good data stays, and the status chip says how old it is.

## Settings (per placement)

- **Accounts:** whose zones, tunnels and Pages projects to show. The list is what the token can see. All by default.
- **Zones:** which zones to list, from the token's zones (the first 64 by name). All by default.
- **Traffic over:** the last 24 hours (the default) or the last 3 days. A plan that keeps less than 3 days of hourly data shows 24 hours, and says so.
- **Appearance:** **Automatic** (the default) follows Dashledge's light or dark appearance; **Light** or **Dark** keeps this placement in the dashboard's light or dark design.
- **In a small placement, show:** **Tunnels when one is down** (the default) opens on Tunnels when a tunnel is down or degraded or a Pages build failed, else on Zones. Or always Zones, or always Tunnels.

## Connecting

In Widget Studio, add a connection with the address `https://api.cloudflare.com/` and an API token. Create the token in the Cloudflare dashboard under **My Profile → API Tokens → Create Token → Create Custom Token**, with these permissions, all **Read**:

| Permission | For |
|---|---|
| Zone → Zone → Read | The zones and their status. Required. |
| Zone → Analytics → Read | Requests, cache share, threats and bandwidth. |
| Account → Account Settings → Read | Your accounts' names. Without it, the zones name their accounts. |
| Account → Cloudflare Tunnel → Read | Tunnels and their health. |
| Account → Cloudflare Pages → Read | Failed Pages builds. |

Under **Zone Resources** choose **All zones**, or the zones you want, and under **Account Resources** your accounts. **Test** reads `client/v4/zones?per_page=1`. It passes when the token can list zones, and a refused token fails. The widget names the connection with the name you gave it, else your first account's name. Dashledge 0.20.1 or later.

## What it may do

| Grant | Why |
|---|---|
| A connection (`Authorization: Bearer`) | Reads Cloudflare's API at `https://api.cloudflare.com/`. Dashledge adds the token to requests for that address only, so the plugin never sees it. |
| Connector, no other hosts | It reads five routes, all read-only. `client/v4/zones` (up to 4 pages of 50) and `client/v4/accounts` every 2 minutes. `client/v4/accounts/{id}/cfd_tunnel?is_deleted=false` every minute, for up to 10 accounts. `client/v4/accounts/{id}/pages/projects` every 5 minutes. `client/v4/graphql` every 5 minutes: a POST because Cloudflare's GraphQL Analytics API takes queries that way, and only a fixed `httpRequests1hGroups` query with zone IDs and times filled in, never a mutation, at most 10 zones a query and 100 zones in all. A section the token isn't allowed is asked again every 30 minutes. It reaches nothing but Cloudflare's API. |
| Command `refresh` | **Retry**: reads everything again now. |
| `links` to `https://dash.cloudflare.com` and `https://one.dash.cloudflare.com` | A tapped zone opens `dash.cloudflare.com/<account>/<zone>`, a failed Pages build opens `dash.cloudflare.com/<account>/pages/view/<project>`, and a tunnel opens `one.dash.cloudflare.com/<account>/networks/tunnels`, in your browser. |
| `settings` | Each placement keeps its own accounts, zones, window, first pane and appearance. |
| `settings.choices` | Lists your accounts and zones in the placement's settings. |
| `ui` | Dashledge's sizing and state classes, restyled in Cloudflare's colours. |

One connector serves every placement on a connection. Placement settings reach only the view, so the connector reads every zone and the widest window, and each view filters it. Tunnel origin IPs, name servers, owners and Pages environment variables never leave the connector. The last good reading is stored, up to 256 KiB, so a restart shows it at once, marked stale until Cloudflare answers.

## Limits

A large account shows only part of what it has:

- **Zones:** the first 200, by name (4 pages of 50). The **Zones** setting offers only the first 64 of them by name; a zone past that can't be picked on its own, but shows when all zones are.
- **Traffic:** for the first 100 zones, active ones first, and the widget says so when there are more. When one batch of 10 zones fails, the others still show, that batch keeps its last reading or says its traffic didn't load, and the status chip offers **Retry**.
- **Tunnels:** the first 100 per account, for up to 10 accounts.
- **Pages:** up to 5 pages of projects per account, for up to 10 accounts.

## Look and credits

- Colours, surfaces, badges and layout: from [Kumo](https://github.com/cloudflare/kumo), Cloudflare's design system (MIT), its `theme-kumo.css` tokens and its LayerCard, Table, Tabs and Badge components. Cloudflare orange `#f6821f` is Kumo's brand text colour; `#fbad41` is the lighter orange of Cloudflare's brand palette. Every value and its source is listed at the top of `view/style.css`.
- Type: [Inter](https://rsms.me/inter/) by The Inter Project Authors, the typeface of Cloudflare's dashboard, as its variable Latin subset (`view/fonts/inter-var-latin.woff2`, 38 KB) under the SIL Open Font License 1.1 (`view/fonts/OFL-inter.txt`).
- No Cloudflare logo or artwork: the view names Cloudflare in plain text, and the plugin's icon is its own.

Cloudflare is a registered trademark of Cloudflare, Inc. This plugin is not made by or affiliated with Cloudflare, Inc.; it borrows only Cloudflare's name, its status words and its published design system.

## Changes

- **1.0.0:** First release. Zones with their status and traffic beside Cloudflare Tunnels and failed Pages builds, problems first, each opening its page in the Cloudflare dashboard, in the Cloudflare dashboard's own light and dark design, with an Analytics overview on the full Edge and an Appearance setting.
