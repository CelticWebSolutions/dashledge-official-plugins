# CrowdSec

Live attacks on your servers from [CrowdSec](https://www.crowdsec.net), on the XENEON EDGE. One widget, three views. Switch between them with the tabs on the widget, or let them take turns.

- **Threat map.** A dot-matrix world. Every place that attacked you in the chosen hours glows, sized and colored by how often it attacked. Comets fly from each source to your server, and a live feed lists each attack: IP, country, network, scenario and whether it is banned.
- **Global thermonuclear war.** A Cold War missile-warning board. Each attack is a launch tracked across a vector map to your server. Launches from IPs CrowdSec has banned are shot down short of the target, and the rest strike it. A DEFCON level shows how the last hour compares with the day before it, from 5 (quiet) to 1 (sustained attack). A teletype logs every track.
- **Intel.** The top countries, scenarios and attacking IPs, attacks over time, and every IP banned right now, with an **Unban** that asks you to tap twice.

Brand-new attacks launch the moment Dashledge sees them, marked **LAUNCH DETECTED** on the war board. Between them, both maps replay attacks from the chosen hours, marked **TRACK**, so the screen shows the shape of your day.

## Connecting

Needs Dashledge 0.12.2 or later. CrowdSec refuses a machine sign-in without a `name/version` User-Agent, which earlier versions of Dashledge didn't send.

The widget reads the CrowdSec **Local API** (LAPI) as a CrowdSec *machine*. A bouncer key isn't enough: bouncers can read decisions, but not the alerts that hold the attacker's location.

1. On the CrowdSec host, add a machine for Dashledge:

   ```sh
   cscli machines add dashledge --password 'a-long-password'
   # In Docker:
   docker exec crowdsec cscli machines add dashledge --password 'a-long-password'
   ```

   Don't reuse your agent's own machine.
2. Make the Local API reachable from your computer. It listens on `127.0.0.1:8080` by default. Set `api.server.listen_uri: 0.0.0.0:8080` in `config.yaml`, or publish port 8080 from the container.
3. In Dashledge, add a connection with the Local API's address, such as `http://crowdsec.local:8080/`, and the machine name and password.

Locations come from CrowdSec's GeoIP enrichment (`crowdsecurity/geoip-enrich`, installed with the default collections). Alerts without coordinates appear at the middle of their country.

## Settings

| Setting | What it does |
| --- | --- |
| Show | The view the widget opens on, or **Take turns** |
| Minutes per view when taking turns | How long each view stays when taking turns |
| Name on the map | Your server's label. Left blank, the connection's name |

## Where your server is

Attacks fly to your server's city. At first the widget guesses it from this computer's time zone, so America/New_York lands on New York, and says so next to the location. To change it, tap the location on any view: the chip on the map, the button in Intel, or **TARGET** on the war board. Type a city on Dashledge's keyboard, such as `Buffalo` or `Springfield, IL`, or a US ZIP code such as `14201`, and tap the right one. Matches appear as you type, and a typo such as `Bufalo` or the first digits of a ZIP code are enough; on Dashledge 0.13.0 and earlier, tap Search to see them. Paste `latitude, longitude` instead for an exact spot. After you choose, you can give the place your own name, such as `Home lab`, which the map, Intel and the war board show instead of the town; keep the town's name to skip it. The choice belongs to the CrowdSec connection, so every placement of it agrees. The cities and ZIP codes ship with the widget, so the search never goes online. A ZIP code lands on the Census Bureau's point for it, which is close enough for the map but isn't an address.
| Attacks from the last | Hour, 6 hours or 24 hours |
| Announce DEFCON changes aloud | Says the new DEFCON level in your Dashledge voice while the war board is on screen. Needs Dashledge's voice, which is on the Mac only for now. Off by default |

## What it may do

| Grant | Why |
| --- | --- |
| Sign-in to `v1/watchers/login` with the machine name and password | LAPI's alerts need a machine's token. Dashledge signs in and keeps the token; the widget never sees either |
| Connector | Reads alerts every 10 seconds (the last 30 minutes), the whole 24 hours every 10 minutes, and the active bans every minute. It reaches only your Local API: no other hosts |
| Command `refresh` | **Retry** after a failure |
| Command `unban` | **Unban** in Intel: `DELETE v1/decisions?ip=…` on your Local API |
| Command `set-home` | Remembers your server's city for this connection, in the widget's own storage. It sends nothing anywhere |
| `keyboard` | Typing a city to search for, and your own name for it |
| `settings` | The settings above, per placement |
| `speech` | DEFCON announcements, only when you turn them on |
| `ui` | Dashledge's stylesheet |

Every read sends `include_capi=false`, so the community blocklist's alerts stay out of the map and the reply stays small.

## Credits

The world map and the list of cities are generated from [Natural Earth](https://www.naturalearthdata.com) (public domain), the map by way of [world-atlas](https://github.com/topojson/world-atlas). The time-zone guess uses the [tz database](https://www.iana.org/time-zones)'s `zone1970.tab`, and ZIP codes the US Census Bureau's [2024 Gazetteer](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html) of ZIP Code Tabulation Areas, both public domain. The war board's type is [VT323](https://fonts.google.com/specimen/VT323) (SIL Open Font License). Inspired by [crowdsec-threat-map](https://github.com/kabelsalatundklartext/crowdsec-threat-map-docker); no code is shared with it.

## Changes

- **1.4.1:** Says "this computer" instead of "this Mac", now that Dashledge also runs on Windows and Linux: the time zone button and the connection steps. The spoken DEFCON option says it needs Dashledge's voice, which is on the Mac only for now.
- **1.4.0:** CrowdSec is now a Dashledge plugin, `plugin.dashledge.crowdsec`, built in Dashledge's official plugins.
- **1.3.0:** Search for your server's place as you type, on Dashledge 0.14.0 or later: matches appear while you type, forgive a typo, and the first digits of a US ZIP code list the codes. After choosing, you can give the place your own name, such as Home lab. Older Dashledge still lists matches after Search.
- **1.2.2:** The war board runs at full speed on the Edge again; 1.2.1 had slowed it to about one frame a second.
- **1.2.1:** The war board no longer freezes now and then on the Edge.
- **1.2.0:** Type a US ZIP code, such as 14201, to place your server.
- **1.1.0:** No more coordinates in settings: the widget starts from this Mac's time zone, and you choose your server's city by typing it on the widget. The war board puts its status in one column and gives the map the full height.
- **1.0.0:** First release: threat map, war board with DEFCON, and Intel with Unban.
