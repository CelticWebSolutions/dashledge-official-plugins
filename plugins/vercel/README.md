# Vercel

Your [Vercel](https://vercel.com) deployments as they build and land, with failures flagged, beside each project's production state. It reads every team the access token can see (and an older account's personal projects), through Vercel's REST API at `https://api.vercel.com`. The token stays in Dashledge, and the widget only ever reads.

## What it shows

It's drawn in Geist, Vercel's design system: Geist and Geist Mono type, Geist's gray scale and hairline borders, and Geist's status dots (Ready, Building with a gentle pulse, Error, Queued and Canceled). Like Vercel's dashboard it has a dark theme (a pure black page) and a light one (white): it follows Dashledge's theme unless the placement's **Appearance** picks one.

- **Header:** the triangle, a slash and the account's name, like Vercel's breadcrumb. Then the figures as badges, such as "1 building" and "1 production failing", or "Production healthy". A status chip reads **Building** while something builds, **Up to date**, or **Updated 12 min ago** with **Retry** when the data is stale. When one team refuses the token while others work, the chip says so ("1 team refused the token", or **Team refused** where space is tight) with **Check connection**, and its tooltip names the team. A refused token reads **Token refused**, never Offline.
- **Production**, the project cards: each project as on Vercel's dashboard, with its production domain, the state of its live production deployment, the commit message, how long ago, the branch and the short commit SHA. A build in progress on any branch shows at the foot of its card, with its time so far ticking each second. Failing projects come first, then projects with a build, then the most recently deployed. The deployments list is read more often than projects, so a newer production deployment from it replaces the project's own record. A failed production shows Vercel's error in red.
- **Deployments**, as Vercel's list: what's building or queued first, then the latest 30 production deployments, newest first, or production and preview with the **Recent deployments** setting. Each row shows the project with a **Production** badge or Preview, the status dot and its label with how long the build took (or has taken so far, in mono), the branch and the commit with its short SHA, and how long ago and who deployed it. A failed deployment is flagged in red, with Vercel's error in place of the commit message.
- **Domains:** when any domain's DNS is misconfigured or it isn't verified, a note above the project cards lists it.
- **Tap a card or row** to open the deployment's page in Vercel's dashboard (`https://vercel.com/<team>/<project>/<id>`) in your browser. When Vercel sends no dashboard link and one can't be built, it opens the deployment itself (`https://<deployment>.vercel.app`). The production domain is shown as text only.
- **Layout:**
  - The full Edge, or any placement 1000 pixels wide or more, shows the project cards and the deployments side by side. A narrower pane drops the commit and who deployed from each row.
  - A smaller placement shows one pane, with the other a tap away on the tabs. It opens on **Overview**: builds and failures first, then production's health. **Deployments** is the list.
  - Cards and rows are sized so each pane shows only whole ones. Scrolling snaps to them, a page at a time.
  - A very narrow placement drops the build time and the mark, and its status chip keeps only its coloured dot beside the tabs. A short one slims the header and drops commit lines, except a failure's reason.
- **States:** connecting; no connection (**Connect Vercel**); nothing to show for the placement's choices (**Change what's shown**); Vercel unavailable, with the reason and **Retry** (a refused token offers **Check connection** first); a rate limit, retried after two minutes; and stale data after a failed refresh or a restart, with its age.

## Settings (per placement)

- **Teams:** which of the token's teams to show. The list comes from Vercel (**Check now** looks again). All of them by default.
- **Projects:** which projects to show, up to the 64 most recently updated. All of them by default.
- **Recent deployments:** **Production only** (the default) or **Production and preview**. Anything building or queued shows either way.
- **Appearance:** **Automatic** (the default) follows Dashledge's light or dark theme; **Light** or **Dark** keeps one.

Settings reach only the view. One connector serves every placement on a connection, so it always reads every team, and each placement filters what it shows. Leaving a team out doesn't reduce requests to Vercel: for that, create a token scoped to the teams you want.

## Connecting

Dashledge 0.20.1 or later (it opens pages with the `links` capability). In Widget Studio, add a connection:

- **API address:** `https://api.vercel.com`, the same for everyone.
- **Access token:** in Vercel, open **Account Settings → Tokens** ([vercel.com/account/tokens](https://vercel.com/account/tokens)). Name it, and under **Scope** choose **Full Account** for your account and all its teams, or one team (all its projects, or one). Choose an expiration, click **Create**, and copy the token: Vercel shows it only once. See [Vercel's access tokens guide](https://vercel.com/docs/accounts/access-tokens).

Vercel's tokens can't be made read-only. This widget sends only GET requests. **Test** reads `v2/teams?limit=1`, which fails with HTTP 403 for a refused token. The widget names the connection with the name you gave it, else your Vercel account's name.

## What it may do

| Grant | Why |
|---|---|
| A connection (bearer token) | Reads Vercel's API at `https://api.vercel.com`. Dashledge adds the token as `Authorization: Bearer …` to requests for that address only, so the plugin never sees it. |
| Connector, no other hosts | Every request is a GET. `v2/user` and `v2/teams` find your name and teams, every 10 minutes. `v6/deployments` reads each team's latest 40 deployments every 10 seconds while one builds or waits, else every 60 seconds. `v10/projects` reads projects with their production deployment and production domains every 5 minutes. `v5/domains` and `v6/domains/<name>/config` check up to 20 domains every 30 minutes. A team that refuses the token is skipped without failing the others. It never creates, redeploys, promotes or cancels anything. |
| Command `refresh` | **Retry** and **Check now**: reads everything again now. |
| `links` for `https://vercel.com` and `https://*.vercel.app` | A tapped row opens its deployment in Vercel's dashboard, or the deployment itself, in your browser. |
| `settings` | Each placement keeps its own teams, projects, recent deployments and appearance choices. |
| `settings.choices` | Lists your teams and projects in the placement's settings. |
| `ui` | Dashledge's look: its tokens, panels, rows, buttons and state styles. |

The last good data is stored, so a restart shows it at once, marked stale until Vercel answers. It keeps the newest deployments and most recently updated projects, trimmed to stay well inside the 256 KiB the manifest allows; if Dashledge still refuses it, the reading itself is unaffected. No email address reaches the view or the storage.

## Limits

Each list is one page from Vercel, so a large account shows only part of it:

- **Teams:** the first 10 the token can see (including an older account's personal scope).
- **Deployments:** the latest 40 per team.
- **Projects:** the first 100 per team, as Vercel orders them. The **Projects** setting offers the 64 most recently updated.
- **Domains:** the first 20 per team, and at most 20 checked in all.

For a bigger account, create a token scoped to the teams you want here.

## Mark and type

The header and icon draw a plain triangle, in Vercel's black and white. They aren't Vercel's logo file, and imply no endorsement.

The view bundles Geist and Geist Mono (Latin, variable weight, about 60 KB together) in `view/fonts/`, under the SIL Open Font License 1.1 (`view/fonts/OFL-geist.txt`, from [vercel/geist-font](https://github.com/vercel/geist-font)). Views have no network, so the fonts ship with the plugin.

## Changes

- **1.0.0:** First release. What's building with a live timer, recent deployments with failures flagged, and each project's production state, for every team the token can see. Rows open the deployment in the browser, and each placement chooses its teams, projects and whether previews show.
