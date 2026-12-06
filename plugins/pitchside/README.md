# Pitchside

Live football on the XENEON EDGE, drawn like a floodlit touchline: pitch green, chalk markings and a stadium scoreboard in the centre circle. It covers the Premier League, LaLiga, Bundesliga, Serie A, Ligue 1, MLS, the Champions League and the Europa League, from a free public sports feed. There's nothing to connect and no key to enter.

- **Ticker.** One match to a line, home side first: crests, the score on scoreboard panels, the match clock with stoppage time (`90'+2'`), the latest scorer and red cards. Live matches come first, then upcoming, then results. A goal flashes. Pause it with the button at its end.
- **Spotlight.** On a full page or a big tile, the closest live matches on a pitch above the ticker, each side's scorers in its own half, taking turns every 10 seconds. Before kick-off it shows each club's form (WWDLW).
- **Match detail.** Tap any match for its timeline of goals, cards and substitutions, both formations and starting elevens, the match stats (possession, shots, shots on target, corners, fouls), the venue and attendance, and the latest commentary.
- **Highlights.** Match highlights play right in the detail, with controls sized for a finger.
- **Table.** Tap a league's name for its table: position, played, won, drawn, lost, goal difference and points, with the Champions League, European and relegation places marked in colour. The Champions League shows its league-phase table.
- **Clubs you follow.** Pick your clubs and their matches lead, with a gold star, in the ticker, the column, the spotlight and the table. A club has one ID in every competition, so a club you follow in its league is marked in Europe too.
- **Football or soccer.** The wording follows your choice: *football, match, fixtures, table, kick-off, full time* by default, or *soccer, game, schedule, standings, start time, final*.

It fits every Dashledge layout: the full Edge, a split page, a tall column and the thin strips.

## Settings

Each placement has its own:

- **Leagues** to show. The Premier League and the Champions League by default.
- **Wording**: Football (UK), the default, or Soccer (US).
- **Show results**: finished matches stay in the ticker for the rest of the day.
- **Clubs to follow**, one list per domestic league, filled once Pitchside has loaded that league.
- **Only clubs I follow**: just the matches your clubs play. With no clubs picked, every match shows.

Needs Dashledge 0.13.0 or later, for highlight clips and dynamic club lists.

## Being a good guest

The scores come from a free, keyless and undocumented public sports feed. Pitchside keeps its requests small:

- It asks only for the leagues your Pitchside placements show. With no Pitchside on any page, it makes no requests at all. Two placements showing the Premier League share one request.
- **How often:** every 30 seconds while a match is live, every 2 minutes in the 15 minutes before kick-off, every 15 minutes when matches are later today, hourly otherwise, and twice a day between seasons. Each wait gets up to 20 % random jitter.
- **When the feed fails:** it waits 1, 2, 5, 10, then 15 minutes, and follows `Retry-After` on 429 and 503.
- **Tables** are read only while one is on screen, at most every 6 hours, and once more a few minutes after a match in that league ends.
- **Club lists**, for Clubs to follow, are fetched once a week.

The feed's owner can change or close it without notice. If it does, the scores stop until Pitchside is updated.

## What it may do

| Grant | Why |
|---|---|
| Connector host `https://site.api.espn.com` | Per-league scoreboards, club lists, tables and match summaries. It asks only for the leagues your placements show, on the timings above. |
| Connector hosts `https://a.espncdn.com` and `https://espnmedia-cdn.akamaized.net` | Where the crests, highlight posters and clips below come from. Pitchside sends nothing to them but those requests. |
| Command `watch` | Each placement tells the connector which leagues and tables it shows, so it asks for those and no others. |
| Command `refresh` | **Retry** after the feed fails: reads the watched leagues again now. |
| Command `detail` | Opening a match: reads that match's summary. |
| `images` | Club crests and league logos from `a.espncdn.com`, and highlight posters from `espnmedia-cdn.akamaized.net`. |
| `media` | Highlight clips (`.mp4`) from `espnmedia-cdn.akamaized.net`, played in the match detail. |
| `settings` | Each placement keeps its own leagues, wording, results and clubs. |
| `settings.choices` | Fills each league's Clubs to follow list with that league's clubs, from the feed's club list. |
| `ui` | Dashledge's sizing tokens, behind Pitchside's own look. |

The connector stores club lists, tables and the last scoreboards, up to 1 MiB, so a restart shows scores at once.

## Not affiliated

Pitchside isn't made or endorsed by the feed's owner or any league or club. Club names, crests and highlight clips belong to their owners and are shown as the feed serves them.

Pitchside uses DIN Condensed and Avenir Next Condensed, which come with macOS; on Windows and Linux the system's own sans-serif stands in. It ships no fonts.

## Changes

- **1.0.2:** This page says which type stands in on Windows and Linux.
- **1.0.1:** The widget, its settings and this page no longer name the data provider.
- **1.0.0:** First release: the ticker, spotlight, match detail with highlights, league tables, clubs to follow, and Football or Soccer wording.
