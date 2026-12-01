# Vercel

Your [Vercel](https://vercel.com) deployments as they build and land, with failures flagged, beside each project's production state. It reads every team the access token can see (and an older account's personal projects), through Vercel's REST API at `https://api.vercel.com`. The token stays in Dashledge, and the widget only ever reads.

## What it shows

- **Header:** a drawn triangle mark, "Vercel" and the account's name. Then the figures, such as "1 building · 1 production failing · 6 projects", or "Production healthy". A status chip reads **Building** while something builds (with a breathing dot), **Up to date**, or **Updated 12 min ago** with **Retry** when the data is stale. When one team refuses the token while others work, the chip says so ("1 team refused the token", or **Team refused** where space is tight) with **Check connection**, and its tooltip names the team. A refused token reads **Token refused**, never Offline.
- **Deployments**, noticed first:
  - **Building now:** a card for each deployment that's building, queued or initializing, on any target. Its reading is the build's time so far, ticking each second. It also shows the project, Production or Preview, the commit's first line, the branch and who deployed it. Up to three cards share the width.
  - **Recent:** the latest 30 production deployments, newest first, or production and preview with the **Recent deployments** setting. Each row shows the state (Ready, Error, Canceled), the project, Production or Preview, the branch, the commit message, who deployed it, how long ago, and how long the build took.
  - A failed deployment is flagged in red across its row, with Vercel's error in place of the commit line.
- **Projects:** each project with its latest production deployment's state, age, branch and commit. Failing projects come first, then building ones, then the most recently deployed. The deployments list is read more often than projects, so a newer production deployment from it replaces the project's own record.
- **Domains:** when any domain's DNS is misconfigured or it isn't verified, a box above the projects lists it.
- **Tap a row or card** to open the deployment's page in Vercel's dashboard (`https://vercel.com/<team>/<project>/<id>`) in your browser. When Vercel sends no dashboard link and one can't be built, it opens the deployment itself (`https://<deployment>.vercel.app`).
- **Layout:**
  - The full Edge, or any placement 1000 pixels wide or more, shows deployments and projects side by side. Narrower than the full Edge, rows drop who deployed.
  - A smaller placement shows one pane, with the other a tap away on the tabs. It opens on deployments, or on projects when production is failing and nothing builds.
  - A very narrow placement keeps each state's dot, and drops the build time, target and branch. A short one slims the header and drops commit lines.
- **States:** connecting; no connection (**Connect Vercel**); nothing to show for the placement's choices (**Change what's shown**); Vercel unavailable, with the reason and **Retry** (a refused token also offers **Check connection**); a rate limit, retried after two minutes; and stale data after a failed refresh or a restart, with its age.

## Settings (per placement)

- **Teams:** which of the token's teams to show. The list comes from Vercel (**Check now** looks again). All of them by default.
- **Projects:** which projects to show, up to the 64 most recently updated. All of them by default.
- **Recent deployments:** **Production only** (the default) or **Production and preview**. Anything building or queued shows either way.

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
| Connector, no other hosts | Every request is a GET. `v2/user` and `v2/teams` find your name and teams, every 10 minutes. `v6/deployments` reads each team's latest 40 deployments every 10 seconds while one builds or waits, else every 60 seconds. `v10/projects` reads projects with their production deployment every 5 minutes. `v5/domains` and `v6/domains/<name>/config` check up to 20 domains every 30 minutes. A team that refuses the token is skipped without failing the others. It never creates, redeploys, promotes or cancels anything. |
| Command `refresh` | **Retry** and **Check now**: reads everything again now. |
| `links` for `https://vercel.com` and `https://*.vercel.app` | A tapped row opens its deployment in Vercel's dashboard, or the deployment itself, in your browser. |
| `settings` | Each placement keeps its own teams, projects and recent deployments choice. |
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

## Mark

The header and icon draw a plain triangle and a status dot, in Vercel's black and white. They aren't Vercel's logo file, and imply no endorsement.

## Changes

- **1.0.0:** First release. What's building with a live timer, recent deployments with failures flagged, and each project's production state, for every team the token can see. Rows open the deployment in the browser, and each placement chooses its teams, projects and whether previews show.
