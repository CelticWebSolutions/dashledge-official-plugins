# Sideout

NCAA volleyball on the XENEON EDGE, from a free public sports feed. Live matches set by set, the AVCA Top 25, the NCAA tournament bracket and the teams you follow. There's nothing to connect and no key to enter.

- **The featured match.** The closest live match fills the court: the points in the current set in big digits, three pips for the sets each team has won, the set-by-set score, and a callout on set point and match point.
- **Match rail.** Every other match, live first, then upcoming with start time and TV, then results.
- **Top 25.** The AVCA coaches' poll, with each team's record and how far it moved this week.
- **Bracket.** During the NCAA tournament: each round with its dates, the round being played, and the seeded matchups.
- **Following.** Pick your teams and their matches lead, even when the main scoreboard leaves them out.
- **Match detail.** Tap a match for its set-by-set table, venue, TV and highlight clips.

It fits every Dashledge layout: the full Edge, a split page, a tall column and the thin strips. Small placements keep the featured match and leave the rest out.

### Looks

Pick one per placement under **Look**:

- **Hardwood** (the default): a maple court under the arena lights, white court lines, the net between the two teams.
- **Sand**: a bright beach court with a navy rope boundary.
- **Arena Night**: a dark broadcast court, each team on its own colour, the net standing between them.

Each look has one palette of its own, so Dashledge's light and dark theme don't change it. Sand is the light one.

## Settings

Each placement has its own:

- **Leagues**: NCAA Women, NCAA Men or both. The men's season runs January to May; out of season Sideout says when it's back.
- **Look**.
- **Side panel** on the full Edge: Automatic (the bracket during the NCAA tournament, the Top 25 the rest of the season), Top 25, Bracket or Teams I follow. Its tabs show the others for a while.
- **Show results**.
- **Teams to follow**, one list per league: ranked teams first, then teams Sideout has seen play. A team you picked stays picked.
- **Only teams I follow**.

Needs Dashledge 0.13.0 or later, for highlight clips.

## What the data source doesn't carry

- **Who's serving.** The feed has no serve or play-by-play for volleyball, so Sideout doesn't show one.
- **Pro and beach leagues.** The feed covers only NCAA women's and men's volleyball.
- **Every match.** The main scoreboard lists a selection of matches each day. Matches your teams play are fetched from their own schedules.

## Being a good guest

The scores service is free, keyless and undocumented. Sideout keeps its requests small:

- It asks the scores service only for the leagues your Sideout placements show. With no Sideout on any page, it makes no requests at all. Two placements showing the same league share one request.
- **How often:** every 30 seconds while a match is live, every 2 minutes in the 15 minutes before first serve, every 15 minutes when matches are later today, hourly otherwise, and twice a day out of season. Each wait gets up to 20 % random jitter.
- **When the service fails:** it waits 1, 2, 5, 10, then 15 minutes, and follows `Retry-After` on 429 and 503.
- The Top 25 is read twice a day and each followed team's schedule every three hours. A followed team's match that the scoreboard leaves out is read once a minute while it's on. The bracket's days are read only while a placement shows the bracket: each day once after it's played, days to come twice a day.

The service can change or close without notice. If it does, the scores stop until Sideout is updated.

## What it may do

| Grant | Why |
|---|---|
| Connector host `https://site.api.espn.com` | The scores service's volleyball scoreboards, rankings, followed teams' schedules and match summaries, only for the leagues your placements show, on the timings above. |
| Connector hosts `https://a.espncdn.com` and `https://espnmedia-cdn.akamaized.net` | Where the team logos, highlight posters and clips below come from. Sideout sends nothing to them but those requests. |
| Command `watch` | Each placement tells the connector which leagues, panels and teams it shows, so it asks the scores service for those and no others. |
| Command `refresh` | **Retry** after the scores service fails: reads the watched leagues again now. |
| Command `detail` | Opening a match: reads that match's summary from the scores service. |
| `images` | Team logos from `a.espncdn.com` and highlight posters from `espnmedia-cdn.akamaized.net`. |
| `media` | Highlight clips (`.mp4`) from `espnmedia-cdn.akamaized.net`, played in the match detail. |
| `settings` | Each placement keeps its own leagues, look, results and teams. |
| `settings.choices` | Fills each league's Teams to follow list with the poll's teams and teams seen on the scoreboards. |
| `ui` | Dashledge's sizing tokens, behind Sideout's court looks. |

The connector stores the teams it has seen, rankings, followed teams' schedules, bracket days and the last scoreboards, up to 1 MiB, so a restart shows scores at once.

## Not affiliated

Sideout isn't made or endorsed by the data source, the NCAA or the AVCA. Team names, logos and highlight clips belong to their owners and are shown as the data source serves them. The looks use only fonts that ship with macOS; on Windows and Linux the system's own sans-serif stands in.

## Changes

- **1.0.1:** This page says which type stands in on Windows and Linux.
- **1.0.0:** First release: live NCAA volleyball set by set, the AVCA Top 25, the NCAA bracket, teams to follow, highlights, and Hardwood, Sand and Arena Night looks.
