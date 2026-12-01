# Jellyseerr

The media requests waiting for your answer in [Jellyseerr](https://docs.seerr.dev), [Seerr](https://docs.seerr.dev) or [Overseerr](https://overseerr.dev), with their posters and **Approve** and **Decline** buttons. Recent requests and their status sit beside them, with the request counts in the header. It connects to one server with its API key, which stays in Dashledge. Seerr is the project Jellyseerr and Overseerr merged into. It answers the same API, so connect it as **Jellyseerr / Seerr**.

## What it shows

- **Header:** the plugin's mark, the product's name and the server's name. Then the counts from the server, each with a dot in its badge colour: **Pending** (yellow), **Approved** and **Processing** (indigo) and **Available** (green). A status badge reads **3 waiting** in Jellyseerr's yellow (with a breathing dot) while requests wait for an answer, **All answered** in green when none do, or **Updated 12 min ago** with **Retry** when the data is stale.
- **Pending Requests:** Jellyseerr's request card for each pending request, newest first, as the product lists them.
  - Each card lays the title's backdrop under Jellyseerr's own dark fade, with the poster on the right. It shows the year, the title, who asked and how long ago, the seasons as badges for a series ("+2" when they don't fit), and the status badge, **Pending** or **4K Pending**.
  - Jellyseerr's green **Approve** and red **Decline** fill the foot of the card. Decline asks first: the first tap turns the pair into **Keep** and **Yes, decline**, which goes back by itself after 6 seconds. A change in flight shows "Approving…" and holds both buttons. A refused change shows the server's reason on the card. A done one shows "Approved Inception" beside the heading.
  - As many whole cards as fit share the width, three on the Edge. More scroll sideways a card at a time and always come to rest whole. The heading gives the count, and past 50 pending, how many more wait in the product.
- **Recent Requests:** the 20 requests that changed most recently and aren't pending, as Jellyseerr's request rows, with the backdrop strip on the left. Each row shows the poster, year, title, type, who asked and when it changed. A status badge gives the product's own words and colours, with "4K" before them for a 4K request: **Available** or **Partially Available** (green), **Processing** or **Approved** (indigo), **Declined**, **Failed**, **Deleted** or **Blocklisted** (red). Only whole rows show, and more scroll a row at a time.
- **Layout:**
  - The full Edge, or any placement 1000 pixels wide or more, shows pending and recent side by side. With nothing pending, recent gets most of the width.
  - A smaller placement shows one, with the other a tap away on the tabs at the top. The pending count rides on its tab, and the other counts step aside.
  - A tall, narrow placement stacks the cards. A short one slims the header and the cards, and a strip keeps the title, who asked and the buttons.
  - Posters keep their space, with the title's initial, while they load or when TMDB has none. A title the server couldn't look up shows as "Movie (TMDB 123)" until a later read finds it.
- **States:** connecting; no server chosen (with **Choose a server**); nothing waiting; no recent requests; the server unavailable, with its reason and **Retry** (a refused API key also offers **Check connection**); and stale data after a failed refresh, or after a restart until the server answers. The last good lists stay on screen, and the status chip says how old they are.

## Settings (per placement)

- **In a small placement, show:** which pane a small placement opens on. **Pending while any wait** (the default) opens on pending when a request waits, else on recent.
- **Show Approve and Decline:** on by default. Turn it off for a placement that only shows requests.

## Connecting

The connection form walks you through it, with a link to the product's guide. Dashledge 0.10.0 or later.

Choose **Jellyseerr / Seerr** or **Overseerr**, then enter the address you open it at, such as `http://jellyseerr.local:5055/`. Include a URL base if you serve it under one. Enter the **API key**: sign in as an admin, open **Settings → General**, and copy the API Key at the top of the page. **Test** reads `api/v1/request/count`, which needs the key. A wrong key fails with HTTP 401 or 403. The key acts as the server's admin, so it can approve and decline. The widget names the server with the name you gave the connection, else the product's **Application Title**.

## What it may do

| Grant | Why |
|---|---|
| A connection (`X-Api-Key` header), as Jellyseerr / Seerr or Overseerr | Reads your server. Dashledge adds the key to requests for that address only, so the plugin never sees it. |
| Connector host `https://image.tmdb.org` | Posters and backdrops. Jellyseerr and Overseerr give each title a TMDB poster and backdrop path, and the view loads them from TMDB's image server at 300 pixels wide. The connector itself never fetches from TMDB. No key or anything about you goes to TMDB, only the image's path. |
| Reads on the connection, all `GET` | `api/v1/request/count`, `api/v1/request?filter=pending` and `api/v1/request?sort=modified` every minute. `api/v1/settings/public` (the Application Title) and `api/v1/status` (the version) every 30 minutes. `api/v1/movie/{id}` or `api/v1/tv/{id}` once per title, for its name, year, poster path and backdrop path. It never reads `settings/main`, which holds the API key, or the user routes, which hold email addresses. |
| Command `approve` | **Approve**: sends `POST api/v1/request/{id}/approve`. The connector refuses any request it doesn't list as pending, and one request takes one change at a time. For Overseerr, which would overwrite an answer someone else already gave, it first reads `GET api/v1/request/{id}` and sends nothing unless the request is still pending. An answered request stays off the list until a read that started after the answer. |
| Command `decline` | **Decline**, after the view asks you to confirm: sends `POST api/v1/request/{id}/decline`, with the same checks. |
| Command `refresh` | **Retry**: reads everything again now, and tries again the titles that failed. |
| `images` for `https://image.tmdb.org/t/p/w300/*` | The posters and backdrops above, only in TMDB's own path shape (`/abc123.jpg`). Any other path the server sends is dropped. |
| `settings` | Each placement keeps its own first pane and whether it shows the buttons. |
| `ui` | Dashledge's sizing tokens (scale and tap size). The view draws its own Jellyseerr look over the kit. |

Requesters appear by display name. Where the product falls back to an email address, only the part before the `@` reaches the view. Emails, avatars, tokens and folders never do. One connector serves every placement on a connection. The last good lists are stored so a restart shows them at once, marked stale until the server answers. Titles are stored with them, and a title nobody has listed for 30 days is forgotten. Storage stays within 256 KiB.

## Look

The view follows Jellyseerr's own interface, which is dark only, so the widget is dark only too: it keeps Jellyseerr's gray-900 page whatever Dashledge's light or dark theme, and has no Appearance setting.

- **Colours:** Jellyseerr's, which are Tailwind CSS's default palette (MIT): gray-800 cards on a gray-900 page, the indigo-to-purple accent of its sidebar on the selected tab, and the colours of its status badges and Approve and Decline buttons. Each value and its source in Jellyseerr's code is listed at the top of `view/style.css`.
- **Type:** Inter, Jellyseerr's typeface. The view bundles Inter's variable Latin subset in `view/fonts/`, under the SIL Open Font License 1.1 (`view/fonts/OFL-inter.txt`, from [rsms/inter](https://github.com/rsms/inter)). Views have no network, so the font ships with the plugin.
- **Icons:** the check and cross on Approve and Decline are from [Heroicons](https://heroicons.com) (MIT), the set Jellyseerr uses.
- **Mark:** the header and icon draw the plugin's own mark. It isn't Jellyseerr's logo, and the plugin uses no Jellyseerr artwork.

This plugin is not made by, affiliated with or endorsed by the Seerr team, the makers of Jellyseerr and Overseerr. Jellyseerr, Overseerr and Seerr are their names.

## Changes

- **1.0.0:** First release. Pending requests as cards with posters, 4K and who asked, with Approve and a confirmed Decline. Beside them, recent requests with their status and the request counts. Pending and recent sit side by side on the Edge, or a tap apart in a small placement. It works with Jellyseerr, Seerr and Overseerr. Drawn in Jellyseerr's own dark look: its request cards over the title's backdrop, its status badges and its green Approve and red Decline.
