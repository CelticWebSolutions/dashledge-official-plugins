# Deuce fixtures

Real ESPN replies, recorded by `scripts/deuce/record.mjs` on 1 December 2026 from
`https://site.api.espn.com/apis/site/v2/sports/tennis/<tour>/scoreboard`. Nothing personal is in them.

| File | Request | What it holds |
|---|---|---|
| `espn/atp-now.json` | `atp/scoreboard` | Between events: the Next Gen ATP Finals (8–14 Dec) with no matches yet, and its defending champion. |
| `espn/wta-now.json` | `wta/scoreboard` | Two WTA 125s (Angers, Quito): finals, a retirement, scheduled matches, TBD sides, doubles. |
| `espn/wta-20260601.json` | `wta/scoreboard?dates=20260601` | Roland Garros (clay) with every draw, plus Birmingham (grass) and Foggia. |
| `espn/atp-20260705.json` | `atp/scoreboard?dates=20260705` | Wimbledon (grass), the whole tournament. |
| `espn/atp-20260903.json` | `atp/scoreboard?dates=20260903` | The US Open (hard), the whole tournament. |
| `espn/atp-20270105.json` | `atp/scoreboard?dates=20270105` | Next season: Brisbane and Hong Kong with no groupings. |

A Grand Slam comes back whole from either tour: 600+ matches across singles, doubles and mixed,
about 1.6 MB (150 KB gzipped). The same competitions, with the same ids, come back from both tours.

None of these replies has a live match, so none carries a point score or the server. The
`--live` mode records the first live reply into `espn/<tour>-live.json`.
