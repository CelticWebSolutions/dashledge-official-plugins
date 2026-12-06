# Pi-hole

Whether your [Pi-hole](https://pi-hole.net) is blocking, at a glance, with its last 24 hours in figures and as a chart, the domains it blocks most and the clients asking most. A **Pause** button turns blocking off for a few minutes. It connects to one Pi-hole 6 or later through its REST API (`/api`), with an app password that stays in Dashledge.

## What it shows

It keeps Pi-hole's identity (its name and mark, its raspberry red, green for permitted and red for blocked queries, and its own words for the blocking state) in a modern design of its own rather than Pi-hole's AdminLTE dashboard: calm neutral cards with hairline borders, one strong reading, and colour only where it means something. It has a light and a dark design, matching Dashledge's appearance (or the **Appearance** setting), laid out for a touch display.

- **Header:** Pi-hole's mark and name, the server's name, and a status pill: **Live**, **Updated 3 min ago** when the data is stale, or the problem in short (**Password refused**, **Unreachable**, **No free session**) with **Retry** or **Fix**.
- **Blocking**, noticed first: a card with Pi-hole's word for the state, in its colour, beside a large switch. The card takes a faint wash of the same colour.
  - **Active** in green, the switch on.
  - **Paused** in amber, with **Resumes in 4:32** counting down to when Pi-hole turns blocking back on by itself.
  - **Disabled** in red when it was turned off with no timer, and **Failed** (a DNS server failure) or **Unknown** as Pi-hole reports them.
  - While blocking is on, **Disable blocking for** offers **5 min** and **30 min** (the durations are a setting). Tapping the switch does the same for the shortest one. While it's off, **Enable blocking** turns it back on, and so does the switch.
- **The readings**, in one quiet card divided by hairlines: **Total queries** (with the active clients), **Queries blocked**, **Percentage blocked** with a fine bar for the share, and, quieter, **Domains on lists** (with when the lists were last updated), all in tabular digits. They fade while the data is stale.
- **Queries:** a slim stacked bar every 10 minutes over 24 hours, permitted in green over blocked in red, scaled to the busiest bar, which the chart labels.
- **Top blocked domains** and **Top clients:** ranked, each with its count and a fine bar against the first. A client shows its address beside its name when there's room. Rows that don't fit whole are left out.
- **Layout:**
  - The full Edge (1800 pixels wide or more) shows blocking beside the readings, then the chart and both lists.
  - Narrower, the lists move to a **Top lists** tab in the header, and **Blocking** shows the blocking card beside three readings over the chart; domains on lists are left out. Below 1000 pixels the blocking card goes across the top, over the three readings and the chart.
  - A short strip puts the switch and its buttons beside two readings, the blocked queries and the share blocked. A small split keeps the share blocked alone, and leaves out the state's detail and any button that doesn't fit rather than squeeze them.
- **States:**
  - Connecting, and no Pi-hole chosen (with **Choose a Pi-hole**).
  - A wrong password, a Pi-hole asking for a two-factor code, a Pi-hole with no password, and one that needs a password: each says so, with **Check connection**.
  - No free sessions on Pi-hole, and Pi-hole unreachable, each with **Retry**.
  - An address that isn't Pi-hole 6 (such as Pi-hole 5, which has no `/api`), with **Check connection**.
  - Empty lists: nothing blocked, no queries, or names hidden by Pi-hole's privacy level.
  - Stale data after a failed refresh or a restart: the last good data stays, faded, and the status pill says how old it is.

## Settings (per placement)

- **Pause buttons:** 5 minutes, 30 minutes, 1 hour, or any of them. The default is 5 and 30.
- **Top list length:** 3 to 10 rows per list, room permitting. The default is 6.
- **In a small placement, show:** **Blocking and the chart** (the default) or **Top blocked and clients**.
- **Appearance:** **Automatic** (the default) follows Dashledge's light or dark appearance; **Light** or **Dark** keeps this placement in the light or dark design.

## Connecting

Dashledge 0.10.0 or later. In Widget Studio, add a connection:

- **With a password (most Pi-holes):** the **Pi-hole address**, such as `http://pi.hole/`, and an **App password**. Create one in Pi-hole under **Settings → Web interface / API** (switch the page to **Expert** if you don't see it) with **Configure app password**, then **Enable new app password**. An app password works with two-factor sign-in turned on; your ordinary password works too when it isn't.
- **Without a password:** for a Pi-hole with no password set.

Only the address's origin is used, so `http://pi.hole/admin/` works as well. Use `http://` on your own network, or `https://` only when this computer trusts Pi-hole's certificate. A Pi-hole served under a path behind a reverse proxy isn't supported.

Dashledge signs in for the plugin: it posts the password to `api/auth`, keeps the session id Pi-hole returns, and sends it as `X-FTL-SID` on later requests. Neither the password nor the session reaches the plugin. One session serves every placement on the connection, and each request keeps it alive. **Test** reads `api/dns/blocking` and always signs in afresh, so each Test holds one of Pi-hole's sessions until it expires (30 minutes by default).

## What it may do

| Grant | Why |
|---|---|
| A connection (sign-in to `api/auth`, session in `X-FTL-SID`) | Reads your Pi-hole. Dashledge signs in and adds the session to requests for that address only, so the plugin never sees the password or the session. |
| Connector, no other hosts | It reads five routes, one at a time, and Pause and Resume wait for a read in flight, so Pi-hole never gets two requests from it at once and Dashledge signs in once: `api/dns/blocking` and `api/stats/summary` every 15 seconds, and `api/history`, `api/stats/top_domains?blocked=true&count=10` and `api/stats/top_clients?count=10` every minute. It backs off from 15 seconds to 5 minutes when Pi-hole doesn't answer or refuses the password. It reaches nothing but your Pi-hole. |
| Command `refresh` | **Retry**: reads everything again now. |
| Commands `pause` and `resume` | **Pause** sends `POST api/dns/blocking` with `{"blocking": false, "timer": N}`, where N is only 300, 1800 or 3600 seconds, so Pi-hole turns blocking back on by itself. **Resume blocking** sends `{"blocking": true, "timer": null}`. The connector refuses any other duration and sends nothing else that changes Pi-hole. |
| `settings` | Each placement keeps its own pause buttons, list length and first pane. |
| `ui` | Dashledge's kit: its rows, buttons and state styles, restyled in Pi-hole's colours. |

The last good data is stored, up to 64 KiB, so a restart shows it at once, marked stale until Pi-hole answers.

## Credits

- Type: [Inter](https://rsms.me/inter/) by The Inter Project Authors, its variable Latin subset (`view/fonts/inter-var-latin.woff2`, 38 KB), under the SIL Open Font License 1.1 (`view/fonts/OFL-inter.txt`).
- Colours: the raspberry red of the plugin's own icon; permitted green and blocked red from Pi-hole's web interface ([pi-hole/web](https://github.com/pi-hole/web), `pi-hole.css` and `default-dark.css`); the paused amber from AdminLTE 2, which Pi-hole builds on. The surfaces, greys and layout are this plugin's own.

Pi-hole is a registered trademark of Pi-hole LLC. This plugin is not made by or affiliated with the Pi-hole project; it borrows only Pi-hole's name, its state words and the colours that carry meaning.

## Changes

- **1.0.1:** The connection form and this page say "this computer" instead of "this Mac", since Dashledge runs on Windows and Linux too.
- **1.0.0:** First release. Blocking on, paused or off first, the share blocked, queries and blocks over 24 hours, a 24-hour chart, the top blocked domains and clients, gravity's size and age, and Pause and Resume, in a modern light and dark design that keeps Pi-hole's identity.
