# Scorebug

Live scores on the XENEON EDGE, styled like the score graphic in the corner of a broadcast. NFL, NBA, WNBA, NHL, MLB, FBS college football and Division I men's and women's college basketball, from a free public sports feed. There's nothing to connect and no key to enter.

- **Ticker.** Every game in team colours with logos, scores, the period and clock, who has the ball, the down and distance, and the red zone. Live games come first, then upcoming, then finals. A score that just changed flashes. Pause it with the button at its end.
- **Spotlight.** On a full page or a big tile, the closest late games in large type above the ticker, taking turns every 10 seconds.
- **Game detail.** Tap any game for its line score, game leaders with headshots, win probability, scoring plays, broadcasts and the venue, the betting line, each team's last five games, injuries and the season series. Matchup art comes from [Game Thumbs](https://github.com/sethwv/game-thumbs).
- **Favorite teams.** Pick your teams and their games lead: a Favorites group at the front of the ticker and column, a gold star by the team, and the first spotlight while they play.
- **Highlights.** Game highlights play right in the detail, with controls sized for a finger. Dashledge downloads a clip once and keeps it for the rest of the game's day.

It fits every Dashledge layout: the full Edge, a split page, a tall column and the thin strips.

## Settings

Each placement has its own:

- **Leagues** to show. New placements show the NFL, NBA, NHL and MLB; turn on the WNBA, college football or men's and women's college basketball here.
- **College games**: just games with a Top 25 team (the default), or every game. It applies to college football and both college basketball leagues.
- **Show final scores**.
- **Favorite teams**, one list per league. Pro leagues list every team once Scorebug has loaded that league. College lists the teams playing today, ranked teams first. A team you picked stays picked on days it doesn't play. A favorite's college game shows even when the placement shows only Top 25 games.
- **Only my favorites' games**: just the games your favorite teams play. With no favorites picked, every game shows.

Needs Dashledge 0.13.0 or later, for highlight clips and art kept through game day.

## Being a good guest

The scores come from a free, keyless and undocumented public sports feed, and Game Thumbs is a community server. Scorebug keeps its requests small:

- It asks only for the leagues your Scorebug placements show. With no Scorebug on any page, it makes no requests at all. Two placements showing the NFL share one request.
- **How often:** every 30 seconds while a game is live, every 2 minutes in the 15 minutes before a start, every 15 minutes when games are later today, hourly otherwise, and twice a day out of season. Each wait gets up to 20 % random jitter.
- **When the feed fails:** it waits 1, 2, 5, 10, then 15 minutes, and follows `Retry-After` on 429 and 503.
- Team lists, used to name teams for Game Thumbs and for the Favorite teams lists, are fetched once a week.
- Game Thumbs is asked for one image per game, only when you open that game. Dashledge keeps it until the end of the game's day.

The feed's owner can change or close it without notice. If it does, the scores stop until Scorebug is updated.

## What it may do

| Grant | Why |
|---|---|
| Connector host `https://site.api.espn.com` | Per-league scoreboards, team lists and game summaries. It asks only for the leagues your placements show, on the timings above. |
| Connector hosts `https://a.espncdn.com`, `https://espnmedia-cdn.akamaized.net` and `https://game-thumbs.swvn.io` | Where the images and clips below come from. Scorebug sends nothing to them but those requests. |
| Command `watch` | Each placement tells the connector which leagues it shows, so it asks for those and no others. |
| Command `refresh` | **Retry** after the feed fails: reads the watched leagues again now. |
| Command `detail` | Opening a game: reads that game's summary. |
| `images` | Team logos and headshots from `a.espncdn.com`, highlight posters from `espnmedia-cdn.akamaized.net`, and one matchup image per opened game from Game Thumbs. |
| `media` | Highlight clips (`.mp4`) from `espnmedia-cdn.akamaized.net`, played in the game detail. |
| `settings` | Each placement keeps its own leagues, college games, final scores and favorite teams. |
| `settings.choices` | Fills each league's Favorite teams list with that league's teams, from the feed's team list or today's college games. |
| `ui` | Dashledge's tokens, behind Scorebug's broadcast look. |

The connector stores team lists and the last scoreboards, up to 1 MiB, so a restart shows scores at once and team lists are fetched weekly.

## Not affiliated

Scorebug isn't made or endorsed by the feed's owner, the leagues or Game Thumbs. Team names, logos and highlight clips belong to their owners and are shown as the feed serves them.

Barlow Condensed is by Jeremy Tribby, under the SIL Open Font License (`view/fonts/OFL-barlow-condensed.txt`). Game Thumbs is by @sethwv, under the MIT License.

## Changes

- **1.3.1:** The widget, its settings and this page no longer name the data provider.
- **1.3.0:** The WNBA and Division I women's college basketball. Both are off until you turn them on under Leagues, each with its own Favorite teams list: every WNBA team, and the women's college teams playing today, ranked first. Women's college games follow the College games setting. A league between seasons no longer shows its last final for months: it says so and checks twice a day.
- **1.2.0:** Favorite teams. Pick teams per league; their games lead the ticker, the column and the spotlight, with a gold star, and a favorite's college game shows even when the placement shows only Top 25 games. An option shows only your favorites' games. Needs a new grant, `settings.choices`, to list each league's teams.
- **1.1.2:** In the column, every card's status takes the same width, so the scores line up. In a game's detail, nothing runs past its panel: a line score too wide for its space leaves out its earliest periods (keeping the latest and the total), and long info chips end in an ellipsis.
- **1.1.1:** Three-digit scores shrink to fit the featured card, so they no longer run over the team logos.
- **1.1.0:** Scorebug is now a Dashledge plugin, `plugin.dashledge.scorebug`, built in Dashledge's official plugins.
- **1.0.2:** The highlight layer stays hidden until a clip plays, so the view never turns black.
- **1.0.1:** A placement leases its leagues only once its settings arrive.
- **1.0.0:** First release: the ticker, spotlight, game detail and highlights.
