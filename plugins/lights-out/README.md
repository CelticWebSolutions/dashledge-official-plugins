# Lights Out

Formula 1 on the XENEON EDGE, in the look of F1's timing graphics: a countdown to the next session, the weekend's schedule, a timing tower of the latest results and both championships. It uses free public data: a sports feed for the sessions and Jolpica for results and standings. There's nothing to connect and no key to enter.

## What it shows

- **Weekend.** A large countdown to the next session, with its day and time in your time zone and where it's on. Beside it is the weekend's schedule, from Practice 1 (or the Sprint sessions) to the race: sessions that have finished are marked done, the next one is red, and one under way shows **LIVE**. The championship's top ten sits alongside.
- **Results.** The latest race as a timing tower: position, the team's colour, the driver's code, the gap to the winner or how many laps down, **DNF**, the fastest lap in purple and the points scored. A card names the winner, the fastest lap and who gained most places. **Qualifying** shows Q1, Q2 and Q3 times, the gap to pole and who went out in each round. Jolpica can take a day or two to publish times: until then the order shows without them.
- **Standings.** Every driver and every team, with their points and a bar in the team's colour.
- **Between races and out of season.** The next race, its circuit and how many days away it is, with the calendar ahead. When the next season's calendar isn't published yet, it says so.
- **Layout.** The full Edge shows the rail and three panes side by side. A smaller placement shows one view at a time, with the others a tap away; the smallest shows only the countdown.
- **States.** Loading, a data source unavailable (with **Retry**), and stale data, which stays up with its age.

## Settings

Each placement has its own:

- **Appearance**: Automatic (the default) follows Dashledge's appearance. Dark is F1's broadcast look and Light is its website's.
- **Show where to watch**: the channel or service the sessions feed lists for each session. It lists US coverage only, so outside the US it may not match yours.
- **Hide results until tapped**: for watching a session later. Results and standings stay covered until you tap them.

## Being a good guest

The sessions feed is a free, keyless public sports feed. Jolpica, the community successor to the Ergast F1 API, is free and asks clients to stay under 4 requests a second and 500 an hour. Lights Out keeps its requests small:

- With no Lights Out on any page, it makes no requests at all. Every placement shares the same requests.
- **The sessions feed** (sessions and where to watch): every 30 seconds while a session is live, every 2 minutes in the hour before one, every 15 minutes on a race weekend, every 6 hours otherwise and daily out of season.
- **Jolpica** (calendar, results and standings): the calendar daily, results and standings after each session ends, then every 30 minutes until the times are published, and every 6 hours otherwise.
- Every wait gets up to 20 % random jitter. Failures back off, and a `Retry-After` reply is honoured.

## What it may do

| Grant | Why |
| --- | --- |
| Connector host `https://site.api.espn.com` | The sessions feed's F1 scoreboard: the weekend's sessions, whether one is live, and where each is on. |
| Connector host `https://api.jolpi.ca` | Jolpica's F1 data: the season's calendar, race and qualifying results, and driver and team standings. |
| Connector host `https://a.espncdn.com` | Where the Formula 1 logo below comes from. |
| Command `watch` | Each placement tells the connector it's on screen, so it asks for data only while one is. |
| Command `refresh` | **Retry** after a source fails: reads it again now. |
| `images` | The Formula 1 logo the sessions feed serves with its F1 data (`a.espncdn.com/i/teamlogos/leagues/500/`). Lights Out doesn't ship it. |
| `settings` | Each placement keeps its own appearance, where-to-watch and spoiler choices. |
| `ui` | Dashledge's sizing tokens, behind the F1 look. |

## Credits

- The look follows Formula 1's timing graphics and website: F1 red, carbon black and warm white surfaces, team colours on every row and a chequered accent. Team colours are those OpenF1 publishes for the season.
- The type is [Titillium Web](https://fonts.google.com/specimen/Titillium+Web), under the SIL Open Font License (`view/fonts/OFL-titillium-web.txt`). Formula 1 used it before its own typeface.
- Data from a free public sports feed and [Jolpica](https://github.com/jolpica/jolpica-f1).

## Not affiliated

Lights Out is not made by, endorsed by or affiliated with Formula 1, the FIA, Formula One Management or any team. F1, FORMULA 1 and the F1 logo are trademarks of Formula One Licensing B.V. The logo shown is the one the sessions feed serves with its F1 data.

## Changes

- **1.0.0:** First release: the weekend countdown and schedule with where to watch, race and qualifying timing towers, driver and team standings, the next race out of season, light and dark looks, and a spoiler-free option.
