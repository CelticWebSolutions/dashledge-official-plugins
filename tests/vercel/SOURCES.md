# Where these replies come from

**Recorded** from Vercel's REST API on 2026-11-29 with Vercel CLI 68.0.0 (`vercel api <route> --raw`), read-only GETs only, for one Hobby team, then scrubbed by a script. Every team, project, user and Git name, email, URL, domain, commit SHA, commit message, branch name and ID was replaced with a neutral placeholder (`acme`, `storefront`, `sam-dev`, `example-1.com`, `team_test0001`, …), and timestamps were shifted so the newest deployment was created 5 minutes before the tests' clock (2026-11-27 19:00 UTC). Fields the widget doesn't read, and anything account-specific (billing, invite codes, avatars, OIDC claims, verification records, aliases), were dropped.

| File | Route | Notes |
|---|---|---|
| `teams.json` | `GET /v2/teams` | Two teams, trimmed to id, slug, name, dates and role. |
| `deployments.json` | `GET /v6/deployments?limit=20` | 20 deployments of one project: 19 `READY` (production and preview) and 1 `ERROR`. The error message was replaced with a generic build failure. |
| `projects.json` | `GET /v10/projects?limit=20` | 6 projects, trimmed to id, name, framework, dates and `targets.production`. |
| `domains.json` | `GET /v5/domains?limit=20` | 4 domains. |
| `domain-config.json` | `GET /v6/domains/<name>/config` | One domain's DNS config (`misconfigured: false`). |

**Written from the recorded shape**, not recorded: `user.json` (`GET /v2/user`), with invented values and an example email so a test can check no email reaches the view.

**Derived in `tests/vercel.test.mjs`** from recorded deployments, because nothing was building at the time: `BUILDING`, `QUEUED` and `CANCELED` deployments (state changed, `ready` cleared), a newer failed production deployment, a misconfigured domain (`misconfigured: true`), production aliases on three projects (a custom domain, the project-level `alias` list with a preview entry, and junk that must be dropped), a commit SHA that isn't hex, an account without `defaultTeamId`, the second team's empty replies, and the error replies (401, 403, 429, 503, an HTML page, no answer). Their shapes follow https://vercel.com/docs/rest-api.
