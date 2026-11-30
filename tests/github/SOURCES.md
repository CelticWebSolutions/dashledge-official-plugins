# Where these replies come from

## Recorded from github.com (REST API version 2022-11-28, GraphQL API), then scrubbed

Recorded read-only on 2026-11-30 with the `gh` CLI from a real account with a classic token. Before saving, every login, organization, repository, branch, person, pull request and run title, commit SHA, ETag, avatar and account or repository ID was replaced with a placeholder (`octo-dev`, `octo-org/gizmos`, "Add caching to the search endpoint", …), keeping the structure, states, numbers and timestamps. Only the fields the plugin reads were kept, and only rate-limit, ETag, poll-interval and content-type headers.

| File | Request |
|---|---|
| `user.json` | `GET /user` |
| `orgs.json` | `GET /user/orgs` |
| `repos.json` | `GET /user/repos?sort=pushed&affiliation=owner,organization_member` (8 of them) |
| `repos-collaborator.json` | `GET /user/repos?sort=pushed&affiliation=collaborator` (4 of them) |
| `runs-gadgets.json`, `runs-widgets.json`, `runs-gizmos.json` | `GET /repos/{owner}/{repo}/actions/runs?per_page=20`. Three runs were really in progress. |
| `failures-*.json` | `GET /repos/{owner}/{repo}/actions/runs?status=failure&created=>=…&per_page=10` |
| `runs-not-modified.json` | The same runs read again with `If-None-Match`: a real `304 Not Modified`. |
| `notifications.json` | `GET /notifications?per_page=50`, cut to 12 notifications with only their reason, type and repository. |
| `graphql.json` | The plugin's GraphQL query (`search` for review requests, your pull requests and assigned issues, with `statusCheckRollup`). The account had no review requests. |

## Derived from the recordings

- `graphql-review.json`: `graphql.json` with four of its recorded pull requests reused as review requests, given other authors (`mona`, `hubot`, `teammate-1`) and review decisions, and an assigned-issue count of 3. The account had no review requests to record.
- `graphql-empty.json`: `graphql.json` with both searches empty.
- `graphql-sso.json`: `graphql.json` with one pull request `null` and a SAML `FORBIDDEN` error beside the data, as GitHub sends for an organization whose SSO the token isn't authorized for. The error's wording is from [Authorizing a personal access token for use with SAML single sign-on](https://docs.github.com/en/enterprise-cloud@latest/authentication/authenticating-with-saml-single-sign-on/authorizing-a-personal-access-token-for-use-with-saml-single-sign-on).
- In the tests, a GitHub Enterprise Server is the same replies with `https://github.com/` rewritten to the server's address, and a fixed failure is a recorded failure with a later successful copy.

## Written from GitHub's docs

- `rate-limited.json` (403 with `x-ratelimit-remaining: 0`) and `secondary-limit.json` (429 with `Retry-After`): [Rate limits for the REST API](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) and [Best practices: handle rate limit errors](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#handle-rate-limit-errors-appropriately).
- `bad-credentials.json` (401): [Troubleshooting the REST API](https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api).
- `notifications-forbidden.json` (403 for a fine-grained token): [Notifications](https://docs.github.com/en/rest/activity/notifications#list-notifications-for-the-authenticated-user), which fine-grained tokens can't use.
