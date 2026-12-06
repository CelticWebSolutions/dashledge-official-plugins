# Crease

Live lacrosse on the XENEON EDGE: the Premier Lacrosse League (PLL), the National Lacrosse League (NLL), and NCAA men's and women's college lacrosse, from a free public sports feed. There's nothing to connect and no key to enter.

- **The featured game.** The game that matters most right now, big: a team you follow that's live, else the best-ranked live game, else the next game today, else the latest result. Both scores, the game clock and quarter (overtime as OT, 2OT…, halftime and the breaks between quarters by name), and the score quarter by quarter.
- **Results and fixtures.** The day's other games beside it: live first, then upcoming with their start time and TV, then results. On a day with nothing left, the league's next game day.
- **Rankings.** College games show each ranked team's number. The college poll (Inside Lacrosse) sits beside the games: rank, record and the week's move.
- **Standings.** For the PLL and NLL: wins, losses and goal difference.
- **Two-point goals.** The feed has no two-point stat, so Crease counts them only where it can see them: in the titles of a finished game's highlight clips ("fires in a 2 point goal"). That game's card gets a **2PT** chip, and its clips are marked. A live game never shows a two-point count.
- **Highlights.** Tap a game for its score by quarter, venue and crowd, and its highlight clips, played right there with controls sized for a finger.
- **Teams you follow.** Pick your teams and their games lead, with a star, and are marked in the standings and the poll.
- **Between seasons.** When a league's season is over, the last game of the season, the final poll, and when the league is back if the schedule is out.

It fits every Dashledge layout: the full Edge, a split page, a tall column and the thin strips. Small frames leave out whole pieces (the poll, the standings, the clips, the other games) before they shrink the score.

## Three looks

Pick one per placement with **Look**:

- **Night Crease** (the default): a night game on carbon navy. The crease, the circle round the goal, frames the live score; net mesh at the panel's edges; lacrosse-ball orange for live.
- **Sideline Paper**: a spring college Saturday in print. Warm paper and black ink, the field's markings as hairlines, each team's colour as a slanted slab under its name, the poll in two columns.
- **Stick**: box lacrosse, loud. Each team in its own colour as a full slab cut on the slant, the score set into it, the clock and quarters in the dark between them; lime for live.

## Settings

Each placement has its own:

- **Leagues** to show. The PLL and the NLL by default.
- **Look**: Night Crease, Sideline Paper or Stick.
- **Side panel**: Automatic (the poll beside a college game, standings beside a pro one), Standings, College poll, or None. It shows only where the placement has room.
- **Show results**: finished games stay until the next game day.
- **Teams to follow**, one list per league. The PLL's and NLL's come from the feed's team lists. The feed lists no college teams, so the college lists fill from the poll and the games Crease has seen.
- **Only teams I follow**: just your teams' games. With no teams picked, every game shows.

Needs Dashledge 0.13.0 or later, for highlight clips and dynamic team lists.

## Being a good guest

The scores come from a free, keyless and undocumented public sports feed. Crease keeps its requests small:

- It asks only for the leagues your Crease placements show. With no Crease on any page, it makes no requests at all. Two placements showing the NLL share one request.
- **How often:** every 30 seconds while a game is live, every 2 minutes in the 15 minutes before a start, every 15 minutes when games are later today, hourly otherwise, and twice a day between seasons. Each wait gets up to 20 % random jitter.
- **When the feed fails:** it waits 1, 2, 5, 10, then 15 minutes, and follows `Retry-After` on 429 and 503.
- **Standings and polls** are read only while one is on screen, at most every 6 hours, and once more a few minutes after a game in that league ends.
- **Highlights** for the board's reel: one summary per finished game, read once. A tapped game's summary is kept for 10 minutes, or 25 seconds while it's live.
- **Team lists** for Teams to follow are fetched once a week.

The feed's owner can change or close it without notice. If it does, the scores stop until Crease is updated.

## What it may do

| Grant | Why |
|---|---|
| Connector host `https://site.api.espn.com` | Per-league scoreboards, team lists, standings, college polls and game summaries. It asks only for the leagues your placements show, on the timings above. |
| Connector hosts `https://a.espncdn.com` and `https://espnmedia-cdn.akamaized.net` | Where the team logos, highlight posters and clips below come from. Crease sends nothing to them but those requests. |
| Command `watch` | Each placement tells the connector which leagues, side panels and highlight reels it shows, so it asks for those and no others. |
| Command `refresh` | **Retry** after the feed fails: reads the watched leagues again now, at most every 30 seconds. |
| Command `detail` | Opening a game: reads that game's summary for its clips. |
| `images` | Team logos for the PLL, NLL and college teams from `a.espncdn.com`, and highlight posters from `espnmedia-cdn.akamaized.net`. |
| `media` | Highlight clips (`.mp4`) from `espnmedia-cdn.akamaized.net`, played in the game detail. |
| `settings` | Each placement keeps its own leagues, look, side panel, results and teams. |
| `settings.choices` | Fills each league's Teams to follow list. |
| `ui` | Dashledge's sizing tokens, behind Crease's own looks. |

The connector stores team lists, standings, polls, the newest highlights and the last scoreboards, up to 1 MiB, so a restart shows scores at once.

## Not affiliated

Crease isn't made or endorsed by the feed's owner, the PLL, the NLL, the NCAA, Inside Lacrosse or any team. Team names, logos and highlight clips belong to their owners and are shown as the feed serves them. Crease draws no league or team marks of its own.

Crease uses Avenir Next, Avenir Next Condensed and Futura, which come with macOS; on Windows and Linux the system's own sans-serif stands in. It ships no fonts.

## Changes

- **1.0.1:** The README says which fonts stand in on Windows and Linux, now that Dashledge also runs there.
- **1.0.0:** First release: the PLL, NLL and NCAA men's and women's lacrosse; the featured game with its quarters, results and fixtures, college rankings and polls, standings, highlights with two-point goals marked, teams to follow, the off-season, and three looks (Night Crease, Sideline Paper and Stick).
