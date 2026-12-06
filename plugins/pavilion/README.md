# Pavilion

Live cricket on the XENEON EDGE, drawn like a pavilion scoreboard. The match in play is on a deep green board with hung digit plates. Results are on a cream scorecard, and the rest of the day's cricket is in a ledger beside them. It covers Tests, ODIs and T20 internationals, men's and women's, plus the IPL, the Big Bash, The Hundred, county cricket and the other T20 leagues, from a free public sports feed. There's nothing to connect and no key to enter.

- **The board.** The featured match's total, wickets and overs on hung plates. It also shows:
  - the batters at the crease with runs, balls, fours and sixes, the striker marked;
  - the bowler's figures;
  - the partnership and the last wicket;
  - the run rate.

  It chooses a match you follow first, then the closest live chase, then a live Test, then the latest result.
- **Chases.** For the side batting second: the target, *need 41 from 26 balls*, and the required rate next to the current one. Rain-shortened (DLS) targets and limits are taken as they're revised. The Hundred is counted in balls, as it's played.
- **Tests and first-class cricket.** Day 2 of 5, the session or *Stumps*, each side's innings (*123 & 373*, *564/7d*), and the lead or deficit. Each finished day closes with its close-of-play line.
- **Results.** The result as it's announced (*England won by 7 runs*), the series score, the player of the match, both innings with the top scorer, and a runs-per-over chart with each wicket drawn as a red ball.
- **Elsewhere today.** Every other match you show, live first, then results, then the day's fixtures with local start times. Tap one to put it on the board.
- **Teams to follow.** Pick your teams and their matches lead the board in every competition. A team keeps one ID everywhere in the feed, so Australia is followed in a Test, an ODI and a T20I alike.

It fits every Dashledge layout. On the full Edge it shows the board, the scorecard and the ledger side by side. A split page drops the scorecard, a tile keeps the board, and a thin strip keeps the score line and the batters.

Three looks, chosen per placement:

- **Pavilion**, the default: the green board beside cream scorecard paper and the ledger.
- **Scoreboard**: all green, every other match on a small board of its own.
- **Scorecard**: all cream paper, the score in large printed numerals.

Each look stays the same in Dashledge's light and dark themes.

## Settings

Each placement has its own:

- **Look**: Pavilion (the default), Scoreboard or Scorecard.
- **Cricket to show:**
  - men's Tests, ODIs and T20 internationals;
  - women's internationals;
  - the IPL;
  - the Big Bash (BBL and WBBL);
  - The Hundred;
  - county cricket (County Championship, Vitality Blast, One-Day Cup);
  - other T20 leagues (SA20, PSL, CPL, MLC, ILT20, WPL).

  Men's internationals, the IPL, the Big Bash and The Hundred are on by default. International tours are found as each series starts. Nothing to add.
- **Teams to follow.** The Test nations are always listed. Franchise and county sides join the list once Pavilion has seen them play.
- **Only teams I follow:** just the matches your teams play. With no teams picked, every match shows.
- **Show results:** finished matches stay for the rest of the day.

Needs Dashledge 0.13.0 or later, for dynamic team lists.

## Being a good guest

The scores service is free, keyless and undocumented. Pavilion keeps its requests small:

- **One list for all of cricket.** The service's cricket score panel lists every series playing today, so one request serves every competition and every placement. With no Pavilion on any page, it makes no requests at all.
- **How often:**
  - every 30 seconds while a match you show is live;
  - every 2 minutes in the quarter hour before one starts;
  - every 15 minutes when one starts later today;
  - every 30 minutes otherwise.

  When nothing you show plays in the next week, it checks twice a day. Each wait gets up to 20 % random jitter.
- **Match detail:** the batters, bowler and over-by-over runs are read only for the matches on a board or scorecard that's on screen, two per placement and four in all. It's every 30 seconds while a match is in play, once when it isn't, and not at all when it's off screen.
- **Overnight in a Test:** between days of play the feed still calls a multi-day match live. Pavilion knows stumps from the match itself and treats the night like a wait for a start: nothing every 30 seconds, then every 2 minutes in the quarter hour before the next day's play.
- **Looking ahead:** on a day with nothing to show, it looks at the coming days one at a time, at most once every 12 hours, to say when your cricket is back.
- **When the service fails:** it waits 1, 2, 5, 10, then 15 minutes, and follows `Retry-After` on 429 and 503.

The service can change or close its API without notice. If it does, the scores stop until Pavilion is updated.

## What it may do

| Grant | Why |
|---|---|
| Connector host `https://site.api.espn.com` | The scores service's cricket score panel (`/sports/cricket/scorepanel`) and the featured match's summary (`/sports/cricket/<series>/summary`), on the timings above. |
| Connector host `https://a.espncdn.com` | Where the team badges come from. Pavilion sends nothing there but those requests. |
| Command `watch` | Each placement tells the connector what cricket it shows and which match is on its board, so it reads only that. |
| Command `refresh` | **Retry** after the scores service fails: reads the score panel again now. |
| Command `detail` | Tapping a match in the ledger: reads that match's summary so the board can show it. |
| `images` | Team badges from `a.espncdn.com/i/teamlogos/cricket/500/`. |
| `settings` | Each placement keeps its own competitions, look, teams and choices. |
| `settings.choices` | Fills Teams to follow with the Test nations and the sides Pavilion has seen. |
| `ui` | Dashledge's sizing tokens, behind Pavilion's own look. |

The connector stores the last score panel, the board's match and the teams it has seen, up to 1 MiB, so a restart shows scores at once.

## Not affiliated

Pavilion isn't made or endorsed by the scores service it reads, the ICC, or any board, league or club. Team names and badges belong to their owners and are shown as the service supplies them. The look is a tribute to old manual scoreboards in general, not to any ground's.

Pavilion uses Bodoni 72, Baskerville, DIN Condensed and Copperplate, which come with macOS; on Windows and Linux the system's own serif and sans-serif stand in. It ships no fonts.

## Changes

- **1.0.1:** This page says which type stands in on Windows and Linux.
- **1.0.0:** First release: the pavilion board with batters, bowler and chase, Test days and stumps, results with runs per over, the day's ledger, teams to follow, and three looks (Pavilion, Scoreboard, Scorecard).
