# Datadog

Your [Datadog](https://www.datadoghq.com) monitors at a glance: how many are alerting, warning, without data and OK, which ones are triggered and for how long, the active incidents, each SLO's error budget, and a metric query of your choice as a live reading. It reads Datadog's API on your site with an access token. The token stays in Dashledge, and the widget only ever reads.

Not made by or affiliated with Datadog, Inc.

## What it shows

It's drawn as one of Datadog's dashboards, in Datadog's own design tokens: the purple navigation rail with Monitors selected, a dashboard header with the template variable and the time frame, and widgets on Datadog's grey canvas. The colours are its surfaces, text, borders, Alert, Warn, No Data and OK, and its purple, and the type is its own (Noto Sans and Roboto Mono). Like Datadog it has a light theme and a dark one. It follows Dashledge's theme unless the placement's **Appearance** picks one.

- **Rail** (full Edge): Datadog's purple navigation rail with an original paw-print mark, and four views of the placement: **Overview** (the dashboard), **Monitors**, **SLOs** and **Incidents**, each showing that list full width beside the counts. A list the placement's **Show** setting leaves out is greyed. A view can't store anything, so the choice isn't remembered: two minutes after the last tap it returns to Overview.
- **Header:** **Monitors**, the placement's monitor filter as a template-variable pill, and the connection's name with the site (US1, EU1…). On the right, the time frame (**Past 1 Hour**, when a metric shows) and **Updated 20s ago**, or **Couldn't refresh** with **Retry**. A refused token reads **Token refused** with **Fix**; a token that lacks one section's scope reads **Missing a scope**.
- **Query Value widgets** for Alert, Warn, No Data and OK, with Datadog's conditional formatting: a count in use takes its status colour (the number, a tinted card and a coloured top edge). Each shows the change in the last hour (**▲3 · 1h**, red when it's worse, green when it's better) and the past two hours as a line under the number. The connector keeps those two hours of counts, so the line starts flat and fills in, and survives a restart. Each opens Datadog's monitor list filtered to that status. The number muted shows under them on the full Edge.
- **Triggered monitors** (the **Monitor list** look), as Datadog's Monitor Summary table: the status pill, an icon for its type (Synthetics, Log, Metric, APM, Check or Event), the monitor's name with its service, team and env tags, its priority, and how long it has been in its current state, right-aligned. Most severe first, the longest in its state first. With nothing triggered it reads **All monitors OK**.
- **Status map** (the other look): every monitor as a hexagon in its status colour, most severe first, like Datadog's maps. Each hexagon is at least a fingertip wide; when there are more monitors than fit, the most severe show and the header says how many of how many.
- **Metric:** a Timeseries widget of the placement's metric query over the past hour, with round y-axis ticks, times along the bottom and the latest value with its unit.
- **Incidents:** active and stable incidents, with severity, title, number, state, customer impact and how long ago they were declared.
- **SLOs**, as Datadog's SLO List: each SLO's SLI in its state's colour, against its target and timeframe, and the error budget left as a bar (red when it's overspent, **Over budget** past −100%). Breached first.
- **Tap** a monitor, incident, SLO or count to open it in Datadog in your browser, on your own site's web app (`app.datadoghq.com`, `us3.datadoghq.com`, `app.datadoghq.eu`…).
- **Layout:**
  - The full Edge shows the navigation rail, the four counts, the monitors, and the metric over the SLOs and incidents.
  - A large split shows the counts across the top, the monitors, and a side column with the metric and one list: the incidents while there are any, else the SLOs.
  - A tall narrow placement shows the counts and the monitors.
  - A short placement shows the four counts and the worst triggered monitor; a small one the four counts.
  - Lists show only whole rows. The rest scroll.
- **States:** connecting; no connection (**Connect Datadog**); nothing to show (**All monitors OK**, **No active incidents**, **No SLOs yet**); a filter that matches nothing; a token without a section's scope (that section says which scope, the rest still show); Datadog unavailable, with the reason and **Retry** (a refused token offers **Check connection**); a rate limit, retried after two minutes; and stale data after a failed refresh or a restart, with its age.

## Settings (per placement)

- **Look:** **Monitor list** (the default) or **Status map**.
- **Monitors:** a monitor search, as in Datadog's Monitors list, such as `tag:team:payments` or `env:prod`. Empty shows every monitor.
- **Show:** **Incidents**, **SLOs** and **Metric** beside the monitors, when there's room. All of them by default.
- **Metric query:** a metric query, such as `avg:system.cpu.user{env:prod}`. Needs the `timeseries_query` scope.
- **Metric name:** what to call it. The query's own name unless you set one.
- **Appearance:** **Automatic** (the default) follows Dashledge's light or dark theme; **Light** or **Dark** keeps one.

## Connecting

Dashledge 0.20.1 or later (it opens pages with the `links` capability). In Widget Studio, add a connection:

- **API address:** your site's API address. Find your site in the address you sign in at:

  | Site | Sign in at | API address |
  |---|---|---|
  | US1 | app.datadoghq.com | `https://api.datadoghq.com` |
  | US3 | us3.datadoghq.com | `https://api.us3.datadoghq.com` |
  | US5 | us5.datadoghq.com | `https://api.us5.datadoghq.com` |
  | EU1 | app.datadoghq.eu | `https://api.datadoghq.eu` |
  | AP1 | ap1.datadoghq.com | `https://api.ap1.datadoghq.com` |
  | AP2 | ap2.datadoghq.com | `https://api.ap2.datadoghq.com` |
  | UK1 | uk1.datadoghq.com | `https://api.uk1.datadoghq.com` |
  | US1-FED | app.ddog-gov.com | `https://api.ddog-gov.com` |
  | US2-FED | us2.ddog-gov.com | `https://api.us2.ddog-gov.com` |

- **Access token:** a Datadog access token, which Datadog recommends for new integrations and which needs no API key.
  - **A service access token** keeps a wall display working when people come and go: open **Organization Settings → Service Accounts**, choose or create a read-only service account, and under **Access Tokens** click **New Token**. It can be set never to expire. See [Datadog's service access tokens guide](https://docs.datadoghq.com/account_management/service-access-tokens/).
  - **Or a personal access token:** **Personal Settings → Access Tokens → New Access Token**. It expires within a year. See [Datadog's personal access tokens guide](https://docs.datadoghq.com/account_management/personal-access-tokens/).
  - Give it the scopes `monitors_read`, `incident_read` and `slos_read`, and `timeseries_query` to show a metric. A token can only hold scopes its owner has. Without one of them, that section says which scope it needs and the rest still work.

**Test** reads `api/v1/monitor/search?per_page=1`, which fails for a refused token or one without `monitors_read`.

## What it may do

| Grant | Why |
|---|---|
| A connection (bearer token) | Reads Datadog's API at your site's API address. Dashledge adds the token as `Authorization: Bearer …` to requests for that address only, so the plugin never sees it. |
| Connector, no other hosts | Every request is a GET. `api/v1/monitor/search` reads the counts and up to 100 monitors, and the triggered ones, for every monitor and each placement's filter, every 30 seconds, and keeps the counts for two hours (at most 240 readings). `api/v2/incidents/search` reads active and stable incidents every minute. `api/v1/slo/search` reads up to 50 SLOs with their status every 5 minutes. `api/v1/query` reads each placement's metric for the past hour every minute. It never mutes, resolves or changes anything. |
| Command `watch` | Each placement asks for its own monitor filter and metric query. At most 8 of each are read at once; one nobody has asked for in 10 minutes is dropped. Queries are trimmed to 300 characters and sent URL-encoded. |
| Command `refresh` | **Retry**: reads everything again now. |
| `links` for `https://*.datadoghq.com`, `https://*.datadoghq.eu` and `https://*.ddog-gov.com` | A tapped monitor, incident, SLO or count opens it in Datadog's web app on your site, in your browser. |
| `settings` | Each placement keeps its own look, monitor filter, sections, metric and appearance. |
| `ui` | Dashledge's sizing tokens and states. |

The last good monitors, incidents and SLOs are stored (within the manifest's 256 KiB), so a restart shows them at once, marked stale until Datadog answers. No creator's name or email reaches the view or the storage.

## Limits

- **Monitors:** the first 100 per filter, plus up to 100 triggered ones, so a large org's alerts always show. The counts cover every monitor.
- **Incidents:** the 25 newest active or stable ones.
- **SLOs:** the first 50.
- **Metric:** the first series of the query, at most 120 points.

## Mark, colours and type

The rail and the icon draw an original paw print in Datadog's purple (`#632CA6`). It isn't Datadog's logo, and implies no endorsement. The colours are Datadog's own design tokens, as its public sign-in page's stylesheet defines them; `view/style.css` lists each one.

The view bundles Noto Sans and Roboto Mono (Latin, variable weight, about 70 KB together) in `view/fonts/`, under the SIL Open Font License 1.1 (`view/fonts/OFL-noto-sans.txt`, from [notofonts/latin-greek-cyrillic](https://github.com/notofonts/latin-greek-cyrillic); `view/fonts/OFL-roboto-mono.txt`, from [googlefonts/RobotoMono](https://github.com/googlefonts/RobotoMono)). Views have no network, so the fonts ship with the plugin.

## Changes

- **1.0.0:** First release. Monitor counts and the triggered monitors with how long, or every monitor as a status map; active incidents; SLOs with their error budget; and a metric query as a live reading. Each placement chooses its look, monitor filter and metric, and taps open Datadog on your site.
