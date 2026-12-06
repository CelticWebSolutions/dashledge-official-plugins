# Siren

Australian rules football on the XENEON EDGE: every AFL match from a free public sports feed, scored the way footy scores it. There's nothing to connect and no key to enter.

- **The board.** The match that matters most right now: a club you follow while it plays, else the closest live match, else your club's next or last match. Goals, behinds and points in big figures, as 12.10 (82), with the quarter, the clock, the margin and a quarter-by-quarter line.
- **The worm.** The margin through the match, a step for every goal and behind.
- **The round.** Every match in the round with its kick-off in your computer's time zone, its score in play or at full time, and its venue. Finals carry their names: Wildcard, Qualifying, Elimination, Semi, Preliminary and Grand Final.
- **The ladder.** Wins, percentage and premiership points, with lines under 6th (straight into the finals) and 10th (the wildcard round).
- **Match detail.** Tap a match for each quarter, every score with the player and time, the team stats (disposals, inside 50s, clearances, tackles, contested possessions, goal accuracy) and the leaders.
- **The off-season.** The days until the first bounce, last season's premiers, the Round 1 fixtures and the final ladder.

It fits every Dashledge layout. On smaller placements, Siren leaves out whole pieces rather than shrinking the score: first the ladder, then the round, then the worm and quarters.

The feed doesn't carry the AFLW, so Siren shows the AFL only.

## Looks

Each placement picks one:

- **Big Ground** (the default): the members' scoreboard. A black board with white figures, club plates in their colours and the points in amber.
- **The Oval**: a night match from the top deck. Each club stands at its own end of the ground.
- **Match-day Record**: the printed program. Cream stock and serif scores.

Each look keeps its own colours whatever Dashledge's theme: Big Ground and The Oval are dark, and the Match-day Record is light.

## Settings

Each placement has its own:

- **Look**, as above.
- **Clubs to follow.** Their matches lead the board, and they're marked in the round and on the ladder.
- **Only clubs I follow.** Just your clubs' matches. With no clubs picked, every match shows.
- **Show the ladder**, where the placement has room for it.

Needs Dashledge 0.13.0 or later.

## Being a good guest

The scores service is free, keyless and undocumented. Siren keeps its requests small:

- It asks the scores service only while a Siren placement is on a page. With none, it makes no requests at all. Every placement shares the same requests.
- **How often:**
  - every 30 seconds while a match is live;
  - every 2 minutes in the 15 minutes before a bounce;
  - every 15 minutes when matches are later today;
  - hourly otherwise;
  - twice a day in the off-season.

  Each wait gets up to 20 % random jitter.
- **Goals and behinds** are in each match's summary, not the scoreboard. Siren reads a live match's summary with each live poll, and a finished match's once, then keeps it.
- **The ladder** is read every 6 hours, and again a few minutes after a match finishes. The club list is read once a week.
- **When the scores service fails:** it waits 1, 2, 5, 10, then 15 minutes, and follows `Retry-After` on 429 and 503.

The scores service can change or close without notice. If it does, the scores stop until Siren is updated.

## What it may do

| Grant | Why |
|---|---|
| Connector host `https://site.api.espn.com` | The scores service's AFL scoreboard, match summaries, ladder and club list, on the timings above. |
| Connector host `https://a.espncdn.com` | Where the club crests come from. Siren sends nothing there but those requests. |
| Command `watch` | Each placement tells the connector it's on screen and whether it shows the ladder, so Siren asks the scores service only then. |
| Command `refresh` | **Retry** after the scores service fails: reads the scores again now. |
| Command `detail` | Opening a match: reads that match's summary from the scores service. |
| `images` | Club crests from `a.espncdn.com`, including the versions for dark backgrounds. |
| `settings` | Each placement keeps its own look, clubs, filter and ladder choice. |
| `settings.choices` | Fills **Clubs to follow** from the scores service's club list. |
| `ui` | Dashledge's tokens, behind Siren's own looks. |

The connector stores the club list, the ladder, the round and finished matches' scoring, up to 1 MiB. A restart then shows scores at once.

## Not affiliated

Siren isn't made or endorsed by the AFL, its clubs or the data source. Club names and crests belong to their owners and are shown as the data source serves them. The ball, posts and boards are Siren's own drawings. Futura, Avenir Next and Bodoni 72 ship with macOS; on Windows and Linux the system's own sans-serif and serif stand in. Siren bundles no fonts.

## Changes

- **1.0.1:** This page says kick-offs show in your computer's time zone, and which type stands in on Windows and Linux.
- **1.0.0:** First release. AFL scores in goals.behinds (total), the quarter, the clock and the margin. Each round's fixtures, the ladder with its finals lines, a margin worm, match detail, clubs to follow and the off-season. Three looks: Big Ground, The Oval and Match-day Record.
