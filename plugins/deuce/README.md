# Deuce

Live ATP and WTA tennis on the Edge, from a free public sports feed, drawn like the tournament itself: the court in its surface's colour, an umpire's scoreboard and the order of play court by court. There's nothing to connect and no key to enter.

- **Live matches.** Sets with tiebreak points, the current set's games, and who's winning. The game score (15, 30, 40, AD) and the serve ball show when the feed sends them for a match. Otherwise the board shows sets and games only.
- **The big board.** One match on a large umpire's scoreboard. It shows a followed player's live match first, then the show court's (Centre Court, Arthur Ashe, Philippe-Chatrier, Rod Laver…), then the closest. In Centre Court and Scoreboard, tap any match to put it on the big board, and tap it again to let Deuce choose. The Draw sheet is for reading, not tapping.
- **Order of play.** Each court's live match, what follows it with start times, and its results. Grand Slams include men's, women's and, if you choose, doubles and mixed.
- **Tournament and round.** The tournament, its city and dates, its surface, and the round being played today.
- **Results.** Winner first, as tennis writes them (`6-7(5) 7-6(2) 6-3`), with retirements (`ret.`) and walkovers (`w/o`).
- **Players to follow.** Their matches lead, their names are marked, and a Following line says who's on court now, who plays next and when, and who's through.
- **Between tournaments.** The tour's next tournament, its dates, how many days off it is, and the defending champion.
- **The court's colour.** Clay, grass, indoor or hard, from the tournament. Change it per placement if you prefer one colour.

## Three looks

Each placement picks its own **Look**:

- **Centre Court** (the default): the court in its surface's colour, with static court lines. The big board sits on the court, and the order of play runs in columns beside it.
- **Scoreboard**: the hand-operated boards beside a court. One board for each live court, up to four across the Edge, with cream name plates and number tiles.
- **Draw sheet**: the printed results sheet. Paper and ink in the system serif, with a masthead in the surface's colour. It stays light by design, like paper, whatever Dashledge's theme.

Every look fits every Dashledge layout. On the full Edge you get the board plus the order of play, or four boards, or three columns. A split page drops the third column. A tall tile keeps one match and what's next on its court. The strips keep the board alone.

## Settings

Each placement has its own:

- **Look**: Centre Court, Scoreboard or Draw sheet.
- **Tours**: ATP (men), WTA (women), or both. A Grand Slam comes from either.
- **Include doubles**: off by default.
- **Players to follow**: up to 64 singles players from this week's draws, seeds first, plus anyone you already follow. A player you follow stays picked between tournaments.
- **Only players I follow**: shows only your players' matches. With nobody picked, every match shows.
- **Show results**: finished matches stay on for a day.
- **Court colour**: follows the tournament, or always hard, clay, grass or indoor.

Needs Dashledge 0.13.0 or later, for Players to follow.

## Where the data comes from

A free, keyless public scoreboard for each tour, at the one host in the grants table below. Deuce reads nothing else.

- **Surface.** The feed doesn't say which surface a tournament is played on. Deuce keeps a fixed table of the 2026 calendar's clay, grass and indoor events, by the feed's tournament id. A tournament not in the table shows as a hard court. `scripts/deuce/calendar.mjs` lists the year's tournaments to keep the table current.
- **Point score and server.** No reply recorded so far has carried them. Deuce reads them only when the feed sends them, and shows nothing in their place otherwise.
- **The round, not the day.** The feed's tournament calendar counts qualifying, so Deuce heads the day with the round most matches play ("Quarterfinals") rather than a day number.

## Being a good guest

The feed is free, keyless and undocumented. Deuce keeps its requests small:

- It asks only for the tours that your Deuce placements on screen show. With no Deuce on any page, it makes no requests at all. Two placements showing the WTA share one request.
- **How often:**
  - every 30 seconds while a match is live;
  - every 2 minutes in the 15 minutes before the next start;
  - every 15 minutes when play is later today;
  - hourly during a tournament;
  - twice a day when the next tournament is more than 8 days off.

  Each wait gets up to 20 % random jitter.
- **When the feed fails:** it waits 1, 2, 5, 10, then 15 minutes, and follows `Retry-After` on 429 and 503. **Retry** asks again at most every 30 seconds.
- A Grand Slam reply holds the whole tournament, about 150 KB compressed. Deuce keeps only yesterday's, today's and tomorrow's matches, plus every live one.

The feed's owner can change or close it without notice. If it does, the scores stop until Deuce is updated.

## What it may do

| Grant | Why |
|---|---|
| Connector host `https://site.api.espn.com` | The ATP and WTA scoreboards. Deuce asks only for the tours your placements show, on the timings above. |
| Command `watch` | Each placement tells the connector which tours it shows, so it asks for those and no others. |
| Command `refresh` | **Retry** after the feed fails: reads the watched tours again now. |
| `settings` | Each placement keeps its own look, tours, doubles, players, results and court colour. |
| `settings.choices` | Fills Players to follow with the singles players in this week's draws. |
| `ui` | Dashledge's loading state and scale tokens behind Deuce's own look. |

The connector stores the last scoreboard for each tour, up to 1 MiB, so a restart shows scores at once. A stored scoreboard is used only if it is under 12 hours old.

## Fonts

Deuce bundles no fonts. It uses fonts that ship with macOS: DIN Condensed and DIN Alternate for boards and digits, Avenir Next for text, and the system serif (New York) for the Draw sheet. On Windows and Linux the system's own sans-serif and serif stand in.

## Not affiliated

Deuce isn't made or endorsed by the feed's owner, the ATP, the WTA, the ITF or any tournament. It shows no logos or marks. Player and tournament names are shown as the feed serves them.

## Changes

- **1.0.1:** The README says which fonts stand in on Windows and Linux, now that Dashledge also runs there.
- **1.0.0:** First release: live matches, the order of play, results, players to follow and the next tournament, in three looks (Centre Court, Scoreboard and Draw sheet), with the court in each tournament's surface colour.
