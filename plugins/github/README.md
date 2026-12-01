# GitHub

The pull requests waiting on your review, your own open pull requests with their checks, and the GitHub Actions runs going now or failed lately, across your account and your organizations. Every row opens its page on GitHub with a tap. It connects to GitHub.com or GitHub Enterprise Server with a personal access token, which stays in Dashledge.

It looks like GitHub: Primer's own colours in GitHub's light and dark themes, its bordered Boxes with a muted header, Counters, outlined Labels and the grey Draft state label, the coral UnderlineNav for tabs, branch names in GitHub's monospace style, and Octicons for pull requests, checks and runs. It follows Dashledge's light or dark appearance, or the **Appearance** setting.

## What it shows

- **Header:** the plugin's mark and "GitHub / your account", as GitHub's breadcrumb, then what needs you as labels, such as **3 to review**, **1 failing**, **2 running** and **4 failed runs**. A status label reads **Live** while a run is going, **Up to date**, **Updated 12 min ago** with **Retry** when the data is stale, or **Rate limited** while GitHub's rate limit holds.
- **Waiting on your review** (noticed first): how many pull requests ask for your review, as the pane's reading (**25+** when GitHub has more than the 25 it reads), then each one, newest activity first. A row shows the pull request icon (green when open, grey for a draft), the title with its checks after it (a green tick, a red cross or an amber dot, or nothing without checks), the repository, number and author, any labels (**Draft**, **Conflicts**, **Changes requested**, **Approved**, **Review required**) and how long since it changed.
- **Your pull requests:** the same rows, ordered by what needs you: failing checks first, then conflicts, then changes requested, then the rest, drafts last. GitHub's "still checking" mergeability isn't shown as a conflict.
- **Actions:** runs going now (queued, waiting and running, with an amber ring that turns while one runs), with how long they've been running in whole minutes, then the runs that failed in the window you chose (a red cross), with when they failed and how long they took. Each row shows the workflow and run title, the repository, the branch in GitHub's branch-name style and who started it. The Box header counts what's running and what failed in the window. A failure that a later run of the same workflow on the same branch fixed is left out.
- **Counts** under Actions: assigned issues and unread notifications, each opening its page on GitHub. With connections on GitHub.com and an Enterprise Server, each site gets its own pair, named by its host and opening its own pages.
- **Tap a row** to open the pull request or run in your browser.
- **Whole rows only:** each list's rows are sized so a whole number of them fills it, and a swipe pages by whole rows.
- **Layout:**
  - The full Edge, or any placement 1600 pixels wide or more, shows the three panes side by side.
  - From 1000 to 1600 pixels, review requests stay, and tabs switch between your pull requests and Actions.
  - A smaller placement shows one pane, with the others on tabs at the top. Badges, the run time, a pull request's age and the actor drop before titles shrink. A placement 500 pixels tall or more gives a long title two lines; a short one keeps single-line rows and lists failed runs before running ones.
- **States:**
  - Connecting, and no connection (with **Choose a connection**).
  - Nobody waiting on you, no open pull requests, and nothing running or failed.
  - GitHub unavailable or the token refused, with **Retry** and **Check connection**.
  - Stale data after a failed refresh, or after a restart until GitHub answers: the last good data stays, and the chip says how old it is.
  - An organization that needs the token authorized for SAML single sign-on: its pull requests are missing, and a note says so.
  - A repository whose runs can't be read while others can: a note under Actions names it, and the rest stay current. A repository that's gone, forbidden or behind SSO is asked again hourly. Actions fails only when no repository can be read.

## Settings (per placement)

- **Accounts and organizations:** whose pull requests and runs to show. The list fills in from your account, your organizations and the owners of your repositories once GitHub answers. All of them by default.
- **Include repositories you only contribute to:** also read Actions runs from repositories where you're a collaborator but not an owner or organization member. Off by default.
- **Show failed runs from the last:** 6 hours, 24 hours (the default), 3 days or 7 days.
- **Show assigned issues and notifications:** the two counts under Actions. On by default.
- **Appearance:** **Automatic** (the default) follows Dashledge's light or dark appearance; **Light** or **Dark** keeps this placement in GitHub's light or dark theme.
- **In a small placement, show:** the pane a small placement opens on. **Whatever needs you first** (the default) opens on review requests if any, else your pull requests if one is failing or conflicting, else Actions if something is running or failed.

## Connecting

Add a connection in Widget Studio. The form explains it, with a link to GitHub's guide. Dashledge 0.20.1 or later, the first with links.

- **GitHub.com:** leave the address as `https://api.github.com/`. **Test** reads `user`.
  - **A classic token covers you and every organization.** Create it at **Settings → Developer settings → Personal access tokens → Tokens (classic)** with `repo` and `read:org`. `workflow` isn't needed: it only lets a token change workflow files, and this widget only reads. If an organization uses SAML single sign-on, choose **Configure SSO** beside the token and authorize it for that organization.
  - **A fine-grained token covers one resource owner only** (you, or one organization). Give it **All repositories** and read-only **Pull requests**, **Actions**, **Commit statuses** and **Issues**. Add one connection per owner: a placement combines up to four, and lists a pull request two tokens both see once. Fine-grained tokens can't read notifications, so that count needs a classic token.
- **GitHub Enterprise Server:** the address you open the server at, such as `https://github.example.com/`. Only its origin is used: the widget reads `api/v3/` and `api/graphql` under it, and opens pages on it. **Test** reads `api/v3/user`.

The widget names the account with the name you gave the connection, else your GitHub login.

## How it reads GitHub

Everything is read-only, one request at a time per connection, and only while a placement is on screen.

- **Pull requests:** one GraphQL query every minute (`search` for `review-requested:@me`, `author:@me` and the count of `assignee:@me` issues, with each pull request's checks rollup, mergeability and review decision). It costs about one point of GitHub's 5,000 an hour.
- **Account:** `user` and `user/orgs` every 30 minutes.
- **Repositories:** `user/repos?sort=pushed` every 10 minutes. When a placement names owners, also `user/repos?affiliation=owner` for you and `orgs/{org}/repos?sort=pushed` for each named organization (up to 8 per connection), so newer repositories of other owners can't crowd them out. Runs are read for the 10 most recently pushed repositories of the owners asked for.
- **Runs:** each of those repositories' latest 20 runs, every 30 seconds while one of its runs is going, else every 3 minutes. Its failures since the start of the window's first day, every 5 minutes.
- **Notifications:** `notifications` no more often than GitHub's `X-Poll-Interval` (a minute).
- Every REST read sends the last reply's ETag, so an unchanged reply is a `304`, which doesn't count against the rate limit.
- A rate-limit reply holds that connection until GitHub's `x-ratelimit-reset`, or for its `Retry-After`; **Retry** doesn't override it. Below 100 requests left, only pull requests are read until the reset.

## What it may do

| Grant | Why |
|---|---|
| Up to four connections (`Authorization: Bearer` token) | Reads your GitHub. Dashledge adds each token to requests for its own connection only, so the plugin never sees it. The address is the origin (`https://api.github.com`, or your Enterprise Server). |
| Connector, no other hosts | Reads the routes above, all read-only: the GraphQL query is a `query`, never a mutation. It reaches nothing but your connections. |
| Command `watch` | Each placement says what it shows (owners, the failure window, contributed repositories) every two minutes. The connector reads the union of what's asked and stops when nobody asks. |
| Command `refresh` | **Retry**: reads everything now, at most every 15 seconds, never past a rate limit. |
| `links` for `https://github.com` and the connection | Opens a pull request, run, your assigned issues or your notifications in the browser, from a tap. GitHub.com pages are on `https://github.com`; an Enterprise Server's are on its own origin. |
| `settings` and `settings.choices` | Each placement keeps its own owners, window, counts and first pane. The owners list is offered from what GitHub reports. |
| `ui` | Dashledge's kit: its rows, buttons and state styles, restyled in Primer's colours. |

The last good pull requests, counts, and the chosen repositories' running runs and unfixed failures are stored, so a restart shows them at once, marked stale until GitHub answers. Only the fields the view shows are kept, about 15 KB per connection with typical data, far under the 512 KiB allowed. It's written only when something changed, at most once a minute, and runs of a repository no placement has asked about for 30 minutes are dropped.

## Icon

The icon is an original drawing of a pull request (two branches joining), not GitHub's logo. No GitHub mark appears in the view.

## Credits

- Colours: GitHub's Primer design system, its functional light and dark tokens from [`@primer/primitives`](https://github.com/primer/primitives) (MIT); the Label and branch-name shapes from [Primer CSS](https://github.com/primer/css) (MIT). Each value and its source is listed at the top of `view/style.css`.
- Icons: [Octicons](https://github.com/primer/octicons) by GitHub (MIT): pull request, draft pull request, check, x, dot, x-circle, issue and bell. The running and queued rings are this plugin's own.
- Type: [Inter](https://rsms.me/inter/) by The Inter Project Authors, its variable Latin subset (`view/fonts/inter-var-latin.woff2`, 38 KB), under the SIL Open Font License 1.1 (`view/fonts/OFL-inter.txt`). GitHub's own Mona Sans isn't bundled; Inter stands in for Primer's system font stack.

GitHub and Octicons are trademarks of GitHub, Inc. This plugin is not made by or affiliated with GitHub; it borrows only GitHub's openly licensed colours and icons.

## Changes

- **1.0.0:** First release. Review requests, your pull requests with their checks, and Actions runs going or failed, from GitHub.com or Enterprise Server, each opening on GitHub with a tap, in GitHub's own Primer look, light and dark, with an Appearance setting.
