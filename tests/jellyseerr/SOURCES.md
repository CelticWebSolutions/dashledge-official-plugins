# Where these replies come from

No test talks to a server. The replies here come from two places.

## Recorded from a real server

From a Seerr server, v3.5.2 (it reports `"version":"3.5.2"`), on 2026-11-29. Only unauthenticated `GET` routes were read. No API key was used, and nothing was changed.

| File | Route | Changes before committing |
|---|---|---|
| `status.json` | `api/v1/status` | none |
| `settings-public.json` | `api/v1/settings/public` | `applicationTitle` replaced with "Jellyseerr (recorded)". `applicationUrl`, `jellyfinExternalHost`, `jellyfinForgotPasswordUrl` and `vapidPublic` emptied, and `plexClientIdentifier` zeroed. |
| `count-401.json` | `api/v1/request/count` with no key | none: the server's real refusal |

## Written from the API docs and source

These routes need the API key, which wasn't available, so they were written from the published API and the source that serves it. The titles and TMDB IDs are public films and series. The users (`alex`, `sam`, `jordan@example.com`) and dates are invented.

- **API docs:** [Overseerr API](https://api-docs.overseerr.dev/) and its source [`overseerr-api.yml`](https://github.com/sct/overseerr/blob/develop/overseerr-api.yml), plus Seerr's [`seerr-api.yml`](https://github.com/seerr-team/seerr/blob/develop/seerr-api.yml). They give `MediaRequest`, `MediaInfo`, `User`, `PageInfo`, `MovieDetails`, `TvDetails` and the `/request/count` reply.
- **Source:** the docs leave out some fields the plugin reads. These come from the source:
  - a request's `type`, `seasons` and `isAutoRequest`;
  - the media's `mediaType` and `status4k`;
  - the user's `displayName`;
  - the status numbers.

  They are in [`server/entity/MediaRequest.ts`](https://github.com/seerr-team/seerr/blob/develop/server/entity/MediaRequest.ts), [`server/entity/Media.ts`](https://github.com/seerr-team/seerr/blob/develop/server/entity/Media.ts), [`server/entity/User.ts`](https://github.com/seerr-team/seerr/blob/develop/server/entity/User.ts), [`server/constants/media.ts`](https://github.com/seerr-team/seerr/blob/develop/server/constants/media.ts) (and [Overseerr's](https://github.com/sct/overseerr/blob/develop/server/constants/media.ts), which has no BLOCKLISTED) and [`server/routes/request.ts`](https://github.com/seerr-team/seerr/blob/develop/server/routes/request.ts).

| File | Route |
|---|---|
| `request-count.json`, `request-count-empty.json` | `api/v1/request/count` |
| `requests-pending.json` | `api/v1/request?take=50&skip=0&filter=pending&sort=added` |
| `requests-recent.json` | `api/v1/request?take=30&skip=0&filter=all&sort=modified` |
| `requests-empty.json` | either list, with nothing in it |
| `details/movie-*.json`, `details/tv-*.json` | `api/v1/movie/{tmdbId}`, `api/v1/tv/{tmdbId}`, trimmed. `movie-680.json` carries a deliberately bad `posterPath`. |

## Recording real ones

`scripts/record-jellyseerr.sh` reads the same routes from your own server with your key, scrubs names and emails, and writes them to `tests/jellyseerr/recorded/`. Then the last test in `tests/jellyseerr.test.mjs` runs over them. It only reads: it sends `GET` requests and nothing else.
