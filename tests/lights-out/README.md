# Lights Out: recorded replies

Real replies recorded on 2026-12-01, between the Qatar Grand Prix (round 22) and the Abu Dhabi Grand Prix (round 23, the 2026 final). Nothing personal is in them: ESPN and Jolpica are keyless, and these are public results.

| File | URL |
| --- | --- |
| `espn-scoreboard-20261201.json` | `https://site.api.espn.com/apis/site/v2/sports/racing/f1/scoreboard`: the Qatar weekend, every session final. |
| `espn-scoreboard-abu-dhabi.json` | `…/scoreboard?dates=20261204-20261206`: the Abu Dhabi weekend, every session scheduled, with no competitors yet. |
| `espn-scoreboard-singapore-sprint.json` | `…/scoreboard?dates=20261009-20261011`: a sprint weekend (FP1, SS, SR, Qual, Race). |
| `espn-scoreboard-las-vegas.json` | `…/scoreboard?dates=20261120-20261122`: Las Vegas, final. |
| `jolpica-current.json` | `https://api.jolpi.ca/ergast/f1/current.json`: the 2026 calendar, 23 rounds. |
| `jolpica-next.json` | `…/current/next.json`: Abu Dhabi. |
| `jolpica-last-results.json` | `…/current/last/results.json`: Qatar race. |
| `jolpica-last-qualifying.json` | `…/current/last/qualifying.json`: Qatar qualifying, in order but with no Q1–Q3 times yet. |
| `jolpica-2026-21-qualifying.json` | `…/2026/21/qualifying.json`: Las Vegas qualifying, with times. |
| `jolpica-2026-21-results.json` | `…/2026/21/results.json`: Las Vegas race. |
| `jolpica-2026-17-sprint.json` | `…/2026/17/sprint.json`: Singapore sprint. |
| `jolpica-driverstandings.json` | `…/current/driverstandings.json`: after round 22. |
| `jolpica-constructorstandings.json` | `…/current/constructorstandings.json`: after round 22. Red Bull and McLaren are tied on 456. |
| `jolpica-2027.json` | `…/2027.json`: empty, since the 2027 calendar isn't published. |

ESPN names drivers differently from Jolpica ("Kimi Antonelli" against "Andrea Kimi Antonelli"), and its rows carry no team, which is why the connector joins them by name. A session in progress hasn't been recorded yet: the tests make one from the Abu Dhabi reply. Record a real one during a live session and add it here.
