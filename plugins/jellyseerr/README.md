# Jellyseerr

The media requests waiting for your answer in [Jellyseerr](https://docs.seerr.dev), [Seerr](https://docs.seerr.dev) or [Overseerr](https://overseerr.dev), with their posters and **Approve** and **Decline** buttons. Recent requests and their status sit beside them, with the request counts in the header. It connects to one server with its API key, which stays in Dashledge. Seerr is the project Jellyseerr and Overseerr merged into. It answers the same API, so connect it as **Jellyseerr / Seerr**.

## What it shows

- **Header:** the mark, the product's name and the server's name. Then the counts from the server: **Pending** in the accent colour, then **Approved**, **Processing** and **Available**. A status chip reads **3 waiting** (with a breathing dot) while requests wait for an answer, **All answered** when none do, or **Updated 12 min ago** with **Retry** when the data is stale.
- **Waiting for approval:** a card for each pending request, newest first, as the product lists them.
  - Each card shows the poster, what was asked for ("Movie", or "Series · Seasons 1–3"), a **4K** badge for a 4K request, the title and year, who asked, and how long ago.
  - **Approve** and **Decline** fill the foot of the card. Decline asks first: the first tap turns the pair into **Keep** and **Yes, decline**, which goes back by itself after 6 seconds. A change in flight shows "Approving…" and holds both buttons. A refused change shows the server's reason on the card. A done one shows "Approved Inception" over the list.
  - Up to three cards share the width. More scroll sideways, the next one fading in at the edge. Past 50 pending, the caption says how many more wait in the product.
- **Recent requests:** the 20 requests that changed most recently and aren't pending. Each row shows the poster, title, year, type, 4K, who asked and when it changed. A status pill gives the product's own words, in its colours: **Available** or **Partly available** (green), **Processing** (blue), **Approved**, **Declined** or **Failed** (red), **Removed** or **Blocklisted**.
- **Layout:**
  - The full Edge, or any placement 1000 pixels wide or more, shows pending and recent side by side. With nothing pending, recent gets most of the width.
  - A smaller placement shows one, with the other a tap away on the tabs at the top. The pending count rides on its tab, and the other counts step aside.
  - A tall, narrow placement stacks the cards. A short one slims the header and the cards.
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
| Connector host `https://image.tmdb.org` | Posters. Jellyseerr and Overseerr give each title a TMDB poster path, and the view loads it from TMDB's image server at 300 pixels wide. The connector itself never fetches from TMDB. No key or anything about you goes to TMDB, only the poster's path. |
| Reads on the connection, all `GET` | `api/v1/request/count`, `api/v1/request?filter=pending` and `api/v1/request?sort=modified` every minute. `api/v1/settings/public` (the Application Title) and `api/v1/status` (the version) every 30 minutes. `api/v1/movie/{id}` or `api/v1/tv/{id}` once per title, for its name, year and poster path. It never reads `settings/main`, which holds the API key, or the user routes, which hold email addresses. |
| Command `approve` | **Approve**: sends `POST api/v1/request/{id}/approve`. The connector refuses any request it doesn't list as pending, and one request takes one change at a time. For Overseerr, which would overwrite an answer someone else already gave, it first reads `GET api/v1/request/{id}` and sends nothing unless the request is still pending. An answered request stays off the list until a read that started after the answer. |
| Command `decline` | **Decline**, after the view asks you to confirm: sends `POST api/v1/request/{id}/decline`, with the same checks. |
| Command `refresh` | **Retry**: reads everything again now, and tries again the titles that failed. |
| `images` for `https://image.tmdb.org/t/p/w300/*` | The posters above, only in TMDB's own path shape (`/abc123.jpg`). Any other path the server sends is dropped. |
| `settings` | Each placement keeps its own first pane and whether it shows the buttons. |
| `ui` | Dashledge's look: its tokens, panels, rows, buttons and state styles. |

Requesters appear by display name. Where the product falls back to an email address, only the part before the `@` reaches the view. Emails, avatars, tokens and folders never do. One connector serves every placement on a connection. The last good lists are stored so a restart shows them at once, marked stale until the server answers. Titles are stored with them, and a title nobody has listed for 30 days is forgotten. Storage stays within 256 KiB.

## Changes

- **1.0.0:** First release. Pending requests as cards with posters, 4K and who asked, with Approve and a confirmed Decline. Beside them, recent requests with their status and the request counts. Pending and recent sit side by side on the Edge, or a tap apart in a small placement. It works with Jellyseerr, Seerr and Overseerr.
