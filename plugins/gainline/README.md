# Gainline

Live rugby on the XENEON EDGE, union and league in one widget, from a free public sports feed. There's nothing to connect and no key to enter.

- **The match.** The featured match fills the left of the Edge: both teams, the score in heavy numerals, the clock, and each side's tally of tries, conversions, penalties and drop goals. In league, drop goals are field goals.
- **The field.** Below the score, the match runs left to right as the length of a pitch, from kick-off past half-time to 80'. Tries stand up as posts, with the scorer and the minute. Conversions and penalties are small marks and cards are cards. Home scores sit above the halfway line and away scores below it.
- **Sin-bins.** A yellow card counts down its 10 minutes with ten chalk marks and the minute the player is back on. A red card stays on the field.
- **The round.** Every match in your competitions: live matches first, then the ones still to come, then results. Each competition is its own group, and a live match shows its clock and any player in the sin-bin.
- **The table.** The featured competition's table: played, won, points difference, bonus points and points. Tap a competition's name to see its table. Pool competitions such as the Champions Cup show their pools.
- **Match detail.** Tap a match for its full scoring timeline by half, both line-ups with the bench, and the ground.
- **Teams you follow.** Pick your teams and their matches lead the round, with a mark in the table. The feed gives a team one ID in every competition, so following Leinster marks them in the URC and the Champions Cup.
- **Out of season,** a competition says when it's back. When the next season's fixtures aren't out yet, it says it's between seasons.

It fits every Dashledge layout. The full Edge shows the match, the round and the table side by side. Smaller tiles keep the match and leave out the table, then the round, before the numbers shrink.

## Looks

Each placement picks its own look:

- **Chalk** (the default): a dark winter ground with chalk lines. The try line runs down the Edge with the posts on it, the numerals are heavy and condensed, and live is ember orange.
- **Clubhouse:** oxblood and gold leaf, like the honours board in a clubhouse bar. Names are in a heavy slab serif, and the table hangs as the board.
- **Programme:** cream paper and navy ink, like a matchday programme, with a red rule. It's light only, so it stays light when Dashledge is dark.

Every look uses fonts that ship with macOS: Avenir Next Condensed, DIN Condensed, SuperClarendon, Rockwell, Copperplate and Futura. On Windows and Linux the system's own sans-serif and serif stand in. Gainline bundles no fonts.

## Settings

Each placement has its own:

- **Competitions.** Union: the Six Nations, the Rugby Championship, the Rugby World Cup, Test matches, the Premiership, the United Rugby Championship, Top 14, Super Rugby Pacific, the Champions Cup and the Challenge Cup. League: the NRL. The Six Nations, Premiership, URC and NRL are on by default. The feed doesn't carry the Super League, so Gainline can't show it.
- **Look:** Chalk, Clubhouse or Programme.
- **Show results:** finished matches stay on for two days after kick-off. Older results never show, even when the feed still lists a competition's last round months later.
- **Teams to follow:**
  - one list each for the Premiership, URC, Top 14, Super Rugby and NRL;
  - one list of nations, taken from the Six Nations and the Rugby Championship.

  Each list fills once Gainline has loaded that competition.
- **Only teams I follow:** just the matches your teams play. With no teams picked, every match shows.

Needs Dashledge 0.13.0 or later, for the dynamic team lists.

## Being a good guest

The feed is free, keyless and undocumented. Gainline keeps its requests small:

- **Only what's on screen.** Gainline asks the feed only for the competitions your Gainline placements show. With no Gainline on any page, it makes no requests. Two placements showing the Premiership share one request.
- **How often:**
  - every 30 seconds while a match is live;
  - every 2 minutes in the 15 minutes before kick-off;
  - every 15 minutes when matches are later today;
  - hourly otherwise;
  - twice a day when the competition's next match day is more than 8 days away, as between seasons.

  Each wait gets up to 20 % random jitter.
- **When the feed fails:** it waits 1, 2, 5, 10, then 15 minutes, and follows `Retry-After` on 429 and 503.
- **Tables** are read only while one is on screen: at most every 6 hours, and once more a few minutes after a match in that competition ends.
- **Team lists,** for Teams to follow, are fetched once a week.
- **Match details** are read only when you open one, and kept for 25 seconds while the match is live and 10 minutes otherwise.

The feed can change or close without notice. If it does, the scores stop until Gainline is updated.

## What it may do

| Grant | Why |
|---|---|
| Connector host `https://site.api.espn.com` | Scoreboards, team lists, tables and match summaries, for the competitions your placements show, on the timings above. |
| Connector host `https://a.espncdn.com` | Where the team crests below come from. Gainline sends nothing there but those requests. |
| Command `watch` | Each placement tells the connector which competitions and tables it shows, so it asks the feed for those and no others. |
| Command `refresh` | **Retry** after the feed fails: reads the watched competitions again now, at most every 30 seconds. |
| Command `detail` | Opening a match: reads that match's line-ups. |
| `images` | Team crests from `a.espncdn.com/i/teamlogos/rugby/teams/500/`. While a crest loads, or when one is missing, a plate with the team's initials takes its place. |
| `settings` | Each placement keeps its own competitions, look, results and teams. |
| `settings.choices` | Fills the Teams to follow lists with the teams the feed lists for each competition. |

## Not affiliated

Gainline is not made by, endorsed by or affiliated with the feed's owner, World Rugby, the NRL or any competition, union, league or club it shows. Team crests are the feed's images, loaded at run time. No logos or marks ship with the plugin. Competition and team names belong to their owners.

## Changes

- **1.0.1:** The README says which fonts stand in on Windows and Linux, now that Dashledge also runs there.
- **1.0.0:** First release. Live rugby union and the NRL, with tries, kicks, sin-bins, tables, line-ups, teams to follow, and three looks: Chalk, Clubhouse and Programme.
