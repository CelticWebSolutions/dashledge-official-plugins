# Deuce

Live ATP and WTA tennis on the Edge, from ESPN. There's nothing to connect and no key to enter.

## What it may do

| Grant | Why |
|---|---|
| Connector host `https://site.api.espn.com` | ESPN's ATP and WTA scoreboards. It asks only for the tours your placements show. |
| Command `watch` | Each placement tells the connector which tours it shows. |
| Command `refresh` | **Retry** after ESPN fails. |
| `settings` | Each placement keeps its own look, tours and players. |
| `settings.choices` | Fills Players to follow with the singles players in this week's draws. |
| `ui` | Dashledge's tokens and states. |

## Not affiliated

Deuce isn't made or endorsed by ESPN, the ATP, the WTA or any tournament.

## Changes

- **1.0.0:** First release.
