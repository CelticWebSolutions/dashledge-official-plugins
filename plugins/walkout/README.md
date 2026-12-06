# Walkout

Fight night on the XENEON EDGE, laid out like a fight poster. UFC and PFL cards from a free public sports feed: the countdown to the next event, the card in running order, the bout in progress, and every result with its method. There's nothing to connect and no key to enter.

- **Poster.** Before an event, the main event's two fighters face off under their names, records and weight class, with a countdown to the first bout, the date, venue and broadcast, and the card in order: main card, then prelims (and early prelims when the card has them), with the main event and co-main marked.
- **Live.** While a bout is on, it takes the stage: the round with a marker for each scheduled round, the time last reported in the round, the results so far and the bouts still to come.
- **Results.** After an event, every bout with its winner and method: KO/TKO, submission, unanimous, split or majority decision, DQ, no contest or draw, with the round and time, or the three judges' cards for a decision.
- **Tale of the tape.** For the main event: height, reach, age, stance, KO and submission wins, with the edge marked.
- **Hide results.** Covers winners, methods and the records that would give them away until you tap a bout, for nights you watch later.

When both promotions have an event, a live one comes first, then the sooner one; buttons switch between them. It fits every Dashledge layout: the full Edge shows the whole card, a featured tile shows the face-off with the next bouts, a third of a page shows the face-off and countdown, and the strips keep the headliners' names with the countdown or the live round.

## Settings

Each placement has its own:

- **Promotions**: UFC, PFL or both.
- **Show prelims**: list the preliminary bouts as well as the main card.
- **Hide results**: cover winners and methods until a bout is tapped.

Needs Dashledge 0.13.0 or later.

## Being a good guest

The scores service Walkout reads is free, keyless and undocumented. Walkout keeps its requests small:

- It asks the scores service only for the promotions your Walkout placements show. With no Walkout on any page, it makes no requests at all. Two placements showing the UFC share one request.
- **How often:** every 30 seconds while a bout is live, every 2 minutes from an hour before the first bout until the card ends, every 15 minutes the day before, hourly in fight week, every 6 hours further out or once a card is over, and twice a day when no event is scheduled. Each wait gets up to 20 % random jitter.
- **When the service fails:** it waits 1, 2, 5, 10, then 15 minutes, and follows `Retry-After` on 429 and 503.
- The last finished card is read once after it ends and kept.
- A fighter's tale of the tape is read only for bouts a placement shows it for, and kept for a week.

The service can change or close its API without notice. If it does, the cards stop until Walkout is updated.

## What it may do

| Grant | Why |
|---|---|
| Connector host `https://site.api.espn.com` | The UFC and PFL scoreboards (`/apis/site/v2/sports/mma/…`) and fighter profiles for the tale of the tape (`/apis/common/v3/sports/mma/athletes/…`). It asks only for the promotions your placements show, on the timings above. |
| Connector host `https://a.espncdn.com` | Where the fighter photos and flags below come from. Walkout sends nothing to it but those requests. |
| Command `watch` | Each placement tells the connector which promotions it shows and whose tale of the tape it needs, so it asks the scores service for those and no others. |
| Command `refresh` | **Retry** after the scores service fails: reads the watched promotions again now. |
| `images` | Fighter headshots and country flags from `a.espncdn.com`. A fighter without a photo gets a drawn silhouette. |
| `settings` | Each placement keeps its own promotions, prelims and hidden results. |
| `ui` | Dashledge's sizing, behind Walkout's fight-night look. |

The connector stores the latest cards and the fighters' tale-of-the-tape figures, up to 1 MiB, so a restart shows the card at once.

## Look and fonts

Walkout's look is its own: near-black, red and blue corners, gold for billing. It uses no promotion's logos, marks or artwork. Its type is macOS's own: Avenir Next Condensed for names, DIN Condensed for numbers and SF for the rest. On Windows and Linux the system's own sans-serif stands in. Nothing is bundled or downloaded.

## Not affiliated

Walkout isn't made or endorsed by the data source, the UFC or the PFL. Fighter names, photos and records belong to their owners and are shown as the data source serves them.

## Changes

- **1.0.1:** This page says which type stands in on Windows and Linux.
- **1.0.0:** First release: the poster with countdown and running order, live rounds, results by method with judges' cards, the tale of the tape, and hidden results.
