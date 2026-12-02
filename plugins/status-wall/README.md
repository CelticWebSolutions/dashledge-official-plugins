# Status Wall

The health of the services you rely on, on one wall: GitHub, Cloudflare, AWS, Slack, OpenAI, Claude and more, each with its current status, open incidents and scheduled maintenance, and a drill-down into its components. Pick from 39 built-in services, add any status page of your own, and arrange them in the order you want.

Status Wall reads each service's public status data. It needs no account or key, and it never changes anything.

## What it shows

- **The verdict:** one line for the whole wall, such as **All systems operational** or **2 services have issues**, with a mark in the colour of the worst status, how many services it watches and when they were last checked. Beside it, a tally by status: major outage, partial outage, degraded, maintenance, operational and unavailable.
- **Each service,** in one of three looks (the **Look** setting):
  - **Board:** a tile per service. The roomiest tiles that fit show the status in large type and the open incident, maintenance window or affected components under it. Smaller placements show compact tiles (status beside the name, one line of detail), then chips (name and a status dot). A tile with a problem is tinted in its status colour.
  - **List:** a row per service with its status pill, its open incident or next maintenance, and how old a stale reading is. The full Edge splits a long list into two columns; a narrow one drops the detail column first.
  - **Spotlight:** the worst open problem large, with its latest update, how long it has been going and what it affects; the next three problems below it; and every service as a chip. With nothing wrong it says **All clear**.
- **Details:** tap a service for its open incidents (with the latest update, impact, stage, start and affected components), its maintenance windows, and its components in their groups. Groups with a problem open first, problems at the top; the rest are a tap away.
- **Statuses** are the same for every format: **Operational** (green), **Maintenance** (blue), **Degraded** (amber), **Partial outage** (orange), **Major outage** (red), and **Unavailable** (grey) for a page that couldn't be read.
- **When it doesn't fit:** a board or list that must scroll puts problems first, so none is ever below the fold. Nothing shrinks below its reading size.
- **States:** checking (before the first answer); no services chosen (**Choose services**); a service that couldn't be read (**Unavailable**, with the reason in its details); a stale reading (its age in amber, the last good status kept); the connector stopped (**Retry**).
- **Light and dark:** its own status-board palette in both, following Dashledge's appearance or the **Appearance** setting. Each service is identified by a monogram on its brand colour; no logos are used.

## Settings (per placement)

- **Services:** the services to show, ticked and arranged in order. The list has a search field, groups the built-in services by kind, and lists your own status pages too. The default is GitHub, Cloudflare, Vercel, OpenAI, Claude and Slack.
- **Always show my status pages:** on by default. Every status page you've added shows after the ticked services, even when it isn't ticked.
- **Look:** **Board** (the default), **List** or **Spotlight**.
- **Appearance:** **Automatic** (the default) follows Dashledge; **Light** or **Dark** keeps this placement in one.

## Adding your own status page

Add one with the placement's **Connection → Add**, or on Status Wall's page in **Widgets**. Paste the page's address, such as `https://status.example.com`, choose its kind, and press **Test**. Status Wall reads:

- **Atlassian Statuspage**, and pages that answer like it, such as **incident.io** (`api/v2/summary.json`; for incident.io, its page data at `proxy/<host>` too, since its summary leaves incidents out);
- **Instatus** (`summary.json` and `v2/components.json`);
- **Better Stack** (`index.json`).

**Test** checks the route of the kind you chose. Status Wall then finds the format on its own: if the kind is wrong, it tries the others and remembers the one that works. Dashledge doesn't follow redirects, so use the address the browser shows after the page has loaded (`status.anthropic.com` moved to `status.claude.com`, for example). Up to 20 pages; each is a connection with no credential.

## Built-in services

| GitHub | Developer tools | `https://www.githubstatus.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| GitLab | Developer tools | `https://api.status.io` | status.io (`api.status.io/1.0/status/<page>`) |
| Bitbucket | Developer tools | `https://bitbucket.status.atlassian.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| npm | Developer tools | `https://status.npmjs.org` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Docker | Developer tools | `https://www.dockerstatus.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| CircleCI | Developer tools | `https://status.circleci.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Sentry | Developer tools | `https://status.sentry.io` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Postman | Developer tools | `https://status.postman.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Grafana Cloud | Developer tools | `https://status.grafana.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Vercel | Hosting and cloud | `https://www.vercel-status.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Netlify | Hosting and cloud | `https://www.netlifystatus.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Cloudflare | Hosting and cloud | `https://www.cloudflarestatus.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| DigitalOcean | Hosting and cloud | `https://status.digitalocean.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Heroku | Hosting and cloud | `https://status.heroku.com` | Heroku (`api/v4/current-status`) |
| Fly.io | Hosting and cloud | `https://status.flyio.net` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Render | Hosting and cloud | `https://status.render.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Supabase | Hosting and cloud | `https://status.supabase.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| MongoDB Cloud | Hosting and cloud | `https://status.mongodb.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| HashiCorp | Hosting and cloud | `https://status.hashicorp.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Google Cloud | Hosting and cloud | `https://status.cloud.google.com` | Google Cloud (`incidents.json`) |
| AWS | Hosting and cloud | `https://health.aws.amazon.com` | AWS Health (`public/currentevents`, UTF-16) |
| OpenAI | AI | `https://status.openai.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Claude | AI | `https://status.claude.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Slack | Work | `https://slack-status.com` | Slack (`api/v2.0.0/current`) |
| Jira | Work | `https://jira-software.status.atlassian.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Confluence | Work | `https://confluence.status.atlassian.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Trello | Work | `https://trello.status.atlassian.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Linear | Work | `https://linearstatus.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Notion | Work | `https://www.notion-status.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Figma | Work | `https://status.figma.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Zoom | Work | `https://www.zoomstatus.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Dropbox | Work | `https://status.dropbox.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Box | Work | `https://status.box.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| 1Password | Work | `https://status.1password.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Tailscale | Work | `https://status.tailscale.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Discord | Communication | `https://discordstatus.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Twilio | Communication | `https://status.twilio.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Reddit | Communication | `https://www.redditstatus.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |
| Shopify | Commerce | `https://www.shopifystatus.com` | Statuspage (`api/v2/summary.json`; incident.io pages also `proxy/<host>`) |

Left out after checking, on 2 December 2026: **Datadog** (its status page reads an internal API, with no public feed), **Stripe** (its public status endpoints stopped updating in February 2024) and **PagerDuty** (no public status feed found).

## What it may do

| Grant | Why |
|---|---|
| Connector hosts: the 38 status page hosts in the table above and `https://api.status.io` | Reads each built-in service's public status data with `GET`, only for services a placement shows: about every 3 minutes, backing off to 15 minutes after failures, at most 6 at a time. A service nobody has asked for in 15 minutes is no longer read. |
| Connections (up to 20, no credential) | Your own status pages. Dashledge lets the connector reach only the addresses you saved. |
| Command `watch` | A placement asks for the services it shows, every 4 minutes while it's on screen; **Retry** asks again at once. |
| `settings`, `settings.choices` | The settings above. The view offers the Services list: the built-in services and your saved pages. |
| `ui` | Dashledge's kit: sizes, buttons and states. |
| Storage (up to 512 KiB) | The last reading of each watched service, so a restart shows them at once; the format each of your pages answered in. |

It needs Dashledge 0.29.0 or later: that release allows 48 connector hosts, lets a placement use its saved connections without choosing one, and gives ordered, searchable lists in settings.

Not made by or affiliated with any of the services it shows. Their names and brand colours identify their status only.

## Changes

- **1.0.0:** First release: 39 built-in services in Statuspage, incident.io, status.io, Slack, Heroku, Google Cloud and AWS formats; your own Statuspage, incident.io, Instatus and Better Stack pages; Board, List and Spotlight looks in light and dark.
