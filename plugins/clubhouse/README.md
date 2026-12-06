# Clubhouse

Golf leaderboards on the XENEON EDGE, from a free public sports feed: the PGA Tour, the LPGA Tour, LIV Golf and the DP World Tour. There's nothing to connect and no key to enter.

- **The leaderboard.** Position, score to par, today's round and holes played, with every round's score on the full Edge. Under par is red, as on a course's own board. Players who start on the 10th are marked `*`.
- **The cut line.** Where the cut falls, projected while the cut round is played and settled after it, with how many made it.
- **Players to follow.** Pick them from this week's fields or type their names. They're marked on the board and listed beside it, wherever they play, with "Not in the field" in weeks they don't.
- **Before a round.** The tee sheet: every group's tee time and starting hole, in your computer's time zone.
- **Between events.** For each tour, the next tournament and how long until it starts, or "Season complete" when the tour's schedule for next year isn't out yet.
- **Scorecards.** Tap any player for every hole of every round: birdies circled, eagles circled twice, bogeys boxed.
- **Round status, course and dates.** The tournament, its course or courses, the round and when the next tee time is, the dates, par, yardage, purse and the forecast the scores service gives.

When several tours play at once, the one with golf on the course leads, and tabs switch between them.

It fits every Dashledge layout: the full Edge, a split page, a tile and the thin strips. Small layouts drop the round-by-round scores, then the side panel, before they shrink the board.

## Looks

Each placement picks one:

- **Board:** a hand-operated leaderboard, with a green frame, an ivory board and white number slats.
- **Dusk:** the clubhouse after dark, with brass rules and red chips for scores under par. On the full Edge the board runs in two columns.
- **Yardage book:** cream paper and a pencil-dark ink. On the full Edge a scorecard stays open beside the board, for a player you follow or the leader.

All three use only fonts that ship with macOS: DIN Condensed, Copperplate and Gill Sans for Board; Didot, Baskerville and Avenir Next for Dusk; Futura and Hoefler Text for Yardage book. On Windows and Linux the system's own sans-serif and serif stand in. Clubhouse bundles no fonts and no images.

## Settings

Each placement has its own:

- **Tours** to show.
- **Look**: Board, Dusk or Yardage book.
- **Players to follow**: up to 64 players from the fields of the tours you show, leaders first. A player you pick stays picked in weeks they don't play.
- **More players to follow**: names, separated by commas, for anyone not in that list.

Needs Dashledge 0.13.0 or later.

## Being a good guest

The scores service is free, keyless and undocumented. Clubhouse keeps its requests small:

- It asks the scores service only for the tours your Clubhouse placements show. With no Clubhouse on any page, it makes no requests at all. Two placements showing the PGA Tour share one request.
- **How often:** every 30 seconds while anyone is on the course. Overnight between rounds, at the next round's first tee time, checking at least every two hours. Before an event, every six hours, then hourly on the last day, then each minute from 15 minutes before the first tee. After a final, twice a day, or every two hours once the next event is a day and a half away. Each wait gets up to 20 % random jitter.
- **The schedule** is read only between events, at most twice a day.
- **Scorecards** come from the service's larger scoreboard reply. One read serves every scorecard for a minute while golf is live, and for half an hour otherwise.
- **When the service fails**, Clubhouse waits 1, 2, 5, 10 and then 15 minutes between tries, and honours `Retry-After`. Retry resets it, at most every 30 seconds.
- After a restart, the last board shows at once, and the service is asked only when it's due.

## Grants

| Grant | Why |
|---|---|
| Connector host `https://site.api.espn.com` | The golf leaderboards (`golf/leaderboard`), each tour's schedule and the hole-by-hole scores for scorecards (`golf/<tour>/scoreboard`). |
| `settings` | Each placement's tours, look and players. |
| `settings.choices` | Offers this week's players to the "Players to follow" setting. |
| `ui` | Dashledge's sizing tokens, buttons and loading, empty and error states. |

## Not affiliated

Clubhouse is not made by, endorsed by or affiliated with the scores service, the PGA TOUR, the LPGA, LIV Golf, the DP World Tour or any tournament. It shows no logos, marks or artwork of theirs. Tour and tournament names appear only as the scores service reports them.

## Changes

- **1.0.1:** Says "your computer's time zone" instead of "your Mac's", now that Dashledge also runs on Windows and Linux. Every font in the three looks now falls back to the system's sans-serif, so where macOS's fonts are missing the text stays sans-serif instead of the browser's default serif.
- **1.0.0:** First release.
