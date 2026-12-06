# Victory Lane

American oval racing on the Edge: the IndyCar Series and NASCAR's Cup, O'Reilly Auto Parts and Truck series, from a free public sports feed. There's nothing to connect and no key to enter.

It has three looks, each built like a piece of the speedway:

- **Scoring pylon.** The countdown to the green flag on a cream-and-navy board, the track and the TV, and the starting grid as lit car numbers.
- **Pit board.** While a race runs: the lap and laps to go on black slats, the top six as big door numbers in team paint, the rest of the field, the track's facts and the points.
- **Victory Lane.** After the checkered flag: the winner's podium, the race's laps, cautions and margin, and the points. Once a season is done it crowns the champion and waits for next year's schedule.

By default the look follows the race: the pylon before the green, the pit board while racing and Victory Lane after. The **Look** setting can pin one look instead; each shows every state in its own style.

Drivers you follow are outlined in amber, and the pit board keeps a slat with their position.

It fits every Dashledge layout: the full Edge, a split page and the thin strips. Smaller placements leave out the side panels, then the rest of the field, before the numbers shrink.

## What the data source doesn't give

The free data has no practice or qualifying sessions and no NASCAR stage results, so Victory Lane shows the race's start time and the starting grid instead, and no stages. It has no team colours either: each team gets its own paint chip from a fixed palette, the same every week, so teammates match. They are not the cars' real liveries.

## Settings

Each placement has its own:

- **Series** to show. With more than one, the board shows the one that matters now: a live race first, then a green flag within a day, then the latest result. A switcher on the board shows the others.
- **Look**: Automatic, Pit board, Scoring pylon or Victory Lane.
- **Drivers to follow**, one list per series, filled from that series' points table once Victory Lane has loaded it.

Needs Dashledge 0.13.0 or later.

## Being a good guest

The scores service is free, keyless and undocumented. Victory Lane keeps its requests small:

- It asks the scores service only for the series your Victory Lane placements show. With no Victory Lane on any page, it makes no requests at all. Two placements showing the Cup Series share one request.
- **How often:** every 30 seconds while a race is live, every 2 minutes in the 15 minutes before the green, every 15 minutes on race day, hourly in race week, and twice a day when the next race is more than eight days away or not scheduled yet. Each wait gets up to 20 % random jitter.
- **Car numbers, teams and the track** come from the service's race records: once when a race first shows up, every 30 minutes in the day before its green flag (the starting grid comes from qualifying), once at the green and once after the finish. Points are read every six hours and a few minutes after a race ends.
- **When the service fails:** it waits 1, 2, 5, 10, then 15 minutes, and follows `Retry-After` on 429 and 503.

The service can change or close without notice. If it does, the board stops updating until Victory Lane is updated.

## What it may do

| Grant | Why |
|---|---|
| Connector host `https://site.api.espn.com` | The scoreboards (race, start time, running order, TV) and points tables for the series your placements show, on the timings above. |
| Connector host `https://sports.core.api.espn.com` | The race records: car numbers, teams, makes, the starting grid, the track and the race's laps, cautions and margin. Read when a race appears, every 30 minutes in the day before its green flag, at the green and after the finish. |
| Command `watch` | Each placement tells the connector which series it shows, so it asks for those and no others. |
| Command `refresh` | **Retry** after the service fails: reads the watched series again now. |
| `settings` | Each placement keeps its own series, look and drivers to follow. |
| `settings.choices` | Fills each series' Drivers to follow list from its points table. |
| `ui` | Dashledge's tokens, behind Victory Lane's speedway look. |

The connector stores the last races and points, up to 1 MiB, so a restart shows the board at once.

## Not affiliated

Victory Lane isn't made or endorsed by its data source, INDYCAR, NASCAR or any team. Series, driver and team names are shown as the data source serves them. It ships no logos or marks.

Its type is Futura, DIN Condensed, Rockwell and Avenir Next Condensed, which come with macOS; on Windows and Linux the system's own sans-serif and serif stand in. Nothing is bundled.

## Changes

- **1.0.1:** This page says which type stands in on Windows and Linux.
- **1.0.0:** First release: IndyCar, Cup, O'Reilly and Truck series in three looks.
