# AdGuard Home

Whether [AdGuard Home](https://adguard.com/adguard-home/overview.html) is protecting your network, at a glance, with its queries and blocks over the last 24 hours, the domains it blocks most, the clients asking most, its upstreams and the latest queries. **Pause** turns protection off for 1 minute, 10 minutes or an hour, and the switch pauses it for the shortest of those or turns it back on. It reads AdGuard Home's own API (`/control`) with your AdGuard Home username and password, which stay in Dashledge. Add a second AdGuard Home, such as a backup, and the widget shows both together.

## What it shows

It looks like AdGuard Home's own dashboard, laid out for a touch display, in a light and a dark design that follow Dashledge's appearance (or the **Appearance** setting). The **Look** setting picks between AdGuard Home 1.0's dashboard and the classic one most servers showed up to 0.107.

- **Protection**, noticed first: AdGuard Home's big title and its switch, green while protecting.
  - The line beside it says **Blocking ads and trackers**, **Paused · back on in 9:41** in amber, counting down to when AdGuard Home turns protection back on by itself, or **Protection is off** in red.
  - **Pause for 1 min / 10 min / 1 hour** while it protects (the durations are a setting), and **Resume** while it's paused or off. Tapping the switch while protecting pauses for the shortest of this placement's durations, so a stray tap can't leave the network unprotected; AdGuard Home turns protection back on by itself. While it's paused or off (turned off in AdGuard Home), the switch turns it back on.
  - In a narrow header the pause buttons fold into one **Pause** button that opens them, as AdGuard Home's own menu beside the switch does.
- **The four cards** of AdGuard Home's dashboard: **DNS queries**, **Blocked ads**, **Blocked threats** and **Blocked adult websites**, each with its figure, its share of all queries in its colour and a sparkline over the period.
- **DNS queries:** a chart of queries and blocked queries per hour (or per day, when AdGuard Home keeps statistics for longer than a week), with the **Average processing time** under it.
- **Top blocked domains** and **Top clients:** each with its count, its share and AdGuard Home's thin bar. A client shows the name you gave it in AdGuard Home over its address.
- **Upstreams:** each upstream AdGuard Home is set to use, with how many queries it answered, its share and its average response time. A green dot means it answered in the period; amber, that none of its answers were counted yet. Upstreams for one domain only say so (**for home.arpa**).
- **Query log:** the latest queries, newest first: the time, the domain, the client, and AdGuard Home's verdict (**Processed**, **Blocked**, **Rewritten**, **Allowed**), with blocked rows tinted as AdGuard Home's log tints them.
- **Several servers:** with two or more connections the figures, chart and lists add up, the log merges, and each server gets a chip in the header with its own state. **Pause**, **Resume** and the switch act on every server, and say which one didn't make the change. When one is paused and another isn't, the switch sits halfway and the line says **1 of 2 protecting**.
- **Layout:**
  - The full Edge shows everything: the cards over the upstreams, the chart, both top lists and the query log.
  - Narrower, the tabs **Statistics**, **Top** and **Query log** in the header show one pane at a time. Statistics keeps the cards beside (or over) the chart; Top shows both lists, and the upstreams when there's room.
  - A short strip puts the four cards in a row. The smallest tile shows the four figures without sparklines.
  - Rows that don't fit whole are left out, and pieces of the header that don't fit (the server chips, the state line, the status words, then the title) are left out rather than squeezed. While protection is paused or off, its line stays longest.
- **States:**
  - Connecting, and no AdGuard Home chosen (with **Choose AdGuard Home**).
  - A refused username or password, with **Check connection**. AdGuard Home locks an address out for 15 minutes after five wrong passwords, and then refuses the right one too, so the widget stops asking that server after one refusal until you press **Retry**. It remembers the refusal for those 15 minutes, so a relaunch or a page turned away and back doesn't ask again.
  - An address that isn't AdGuard Home, with **Check connection**, and AdGuard Home not answering, with **Retry**.
  - Statistics or the query log turned off in AdGuard Home, said so, and an empty new server.
  - Stale data after a failed refresh or a restart: the last good data stays, faded, and the header says how old it is. With several servers, the one that isn't answering is named and the others carry on.

## Settings (per placement)

- **Look:** **AdGuard Home** (the default), the dashboard of AdGuard Home 1.0, or **Classic**, the dashboard of AdGuard Home 0.107 and earlier, with its blue, red, green and yellow charts.
- **Appearance:** **Automatic** (the default) follows Dashledge's light or dark appearance; **Light** or **Dark** keeps this placement in one.
- **Pause buttons:** 1 minute, 10 minutes, 1 hour, or any of them. All three by default.
- **Top list length:** 3 to 10 rows per list, room permitting. The default is 5.
- **In a small placement, show:** **Statistics** (the default), **Top blocked and clients** or **Query log**.

## Connecting

Dashledge 0.10.0 or later. In Widget Studio, add a connection with:

- **AdGuard Home address:** the address you open its web interface at, such as `http://192.168.1.2/` or `http://adguard.local:3000/`. If it's served under a path behind a reverse proxy, include the path. Use `http://` on your own network, or `https://` only when this computer trusts AdGuard Home's certificate.
- **Username** and **Password:** the ones you sign in to AdGuard Home with, chosen in its setup wizard. Type the password carefully: five wrong tries lock this computer out of AdGuard Home for 15 minutes.

**Test** reads `control/status`. Add up to four AdGuard Home connections to a placement; the first is the primary.

## What it may do

| Grant | Why |
|---|---|
| Connections (HTTP basic auth) | Reads your AdGuard Home servers. Dashledge adds the username and password to requests for each connection's own address only, so the plugin never sees them. |
| Connector, no other hosts | It reads, one request at a time per server: `control/status` every 10 seconds, `control/querylog?limit=20` every 15 seconds, `control/stats` every 30 seconds, and `control/dns_info`, `control/clients`, `control/stats/config` and `control/querylog/config` every 5 minutes. It backs off from 15 seconds to 5 minutes when a server doesn't answer, and stops asking a server that refuses the password until **Retry**, remembering the refusal across restarts for AdGuard Home's 15-minute lockout. It reaches nothing but your AdGuard Home servers. |
| Command `refresh` | **Retry**: reads everything again now, including a server that refused the password. |
| Commands `pause` and `resume` | **Pause** sends `POST control/protection` with `{"enabled": false, "duration": N}`, where N is only 60000, 600000 or 3600000 milliseconds, so AdGuard Home turns protection back on by itself. **Resume** sends `{"enabled": true}`. The switch sends one of the two. The connector never turns protection off without a duration and sends nothing else that changes AdGuard Home. |
| `settings` | Each placement keeps its own look, appearance, pause buttons, list length and first pane. |
| `ui` | Dashledge's kit: its buttons and state styles, restyled in AdGuard Home's colours. |

The last good data is stored, up to 128 KiB, so a restart shows it at once, marked stale until AdGuard Home answers. Only the client names the top list needs are kept.

## Credits

- Type: [Rubik](https://github.com/googlefonts/rubik) by The Rubik Project Authors, which AdGuard Home 1.0 uses, subset to Latin (`view/fonts/rubik-*-latin.woff2`, regular, medium and bold, about 16 KB each), under the SIL Open Font License 1.1 (`view/fonts/OFL-rubik.txt`). The Classic look uses the system font, as AdGuard Home 0.107 did.
- Colours: AdGuard Home's own, from its source ([AdguardTeam/AdGuardHome](https://github.com/AdguardTeam/AdGuardHome)): the product green, greys, red, orange and purple of `client_v2/src/common/styles/colors`, and for Classic the page, card and status colours of `client/src/components/App/index.css` and `client/src/helpers/constants`. `view/style.css` lists each value and its source.
- The icon is the plugin's own drawing, not AdGuard's logo.

AdGuard is a trademark of AdGuard Software Ltd. This plugin is not made by or affiliated with AdGuard; it borrows only AdGuard Home's name, its words and its colours.

## Changes

- **1.0.1:** Connection help and the refused-password message say "this computer" instead of "this Mac", now that Dashledge also runs on Windows and Linux.
- **1.0.0:** First release. Protection with Pause for 1 minute, 10 minutes or an hour, Resume and the switch; AdGuard Home's four cards, a queries chart and the average processing time; top blocked domains and clients, upstreams and the query log; several servers summed in one placement; AdGuard Home 1.0 and Classic looks, each light and dark.
