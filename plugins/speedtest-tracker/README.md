# Speedtest Tracker

Your internet speed, from [Speedtest Tracker](https://github.com/alexjustesen/speedtest-tracker): the latest download, upload and ping, and a chart of the last day or week. It connects to one Speedtest Tracker (1.2 or later, with its API v1) with an API token, which stays in Dashledge.

## What it shows

It looks like Speedtest Tracker's own dashboard: a dark Filament panel with stat cards, Inter type, and each metric in the colour Speedtest Tracker's charts give it (download sky blue, upload violet, ping green). Amber, Speedtest Tracker's brand colour, is kept for **Run a test now**; red marks what's unhealthy.

- **The latest test**, first and largest, the way a speed-test result reads:
  - **Download** and **Upload** as two equal hero cards, the unit beside the label and the number huge under it (Gbps from 1000 Mbps). Under each, the chart window's average for comparison.
  - **Ping**, **Jitter** and **Packet loss** (when Ookla reports it) as smaller readings in a card beneath, then the Speedtest server, its location and when the test ran, in your time zone.
  - A figure below what you expect turns red, with "Below 900 Mbps" in place of the average.
  - When the newest test failed or is still running, the reading stays on the last completed test, with a line saying what happened.
- **History:** a chart of the last 24 hours or 7 days.
  - Download in sky blue over a light wash, against the left scale. Upload in violet against its own scale on the right, so a 40 Mbps upload doesn't lie flat under a 900 Mbps download. Each scale's labels take its line's colour.
  - The expected speeds are dashed lines, results below them are red dots, and failed tests are red ticks along the foot. A gap of more than three scheduled tests breaks the line.
  - Above it: the window's average ping, how many tests ran, and how many failed or were below what you expect.
- **Status badge:**
  - **Tested 20 min ago**, in green.
  - **Testing now** while Speedtest Tracker runs a test. The result cards dim, a bar sweeps along their foot and a line under them says a test is running.
  - **Last test failed**, with Speedtest Tracker's reason in the line under the reading.
  - **No test for 5 hours** when the newest result is older than twice the schedule.
  - **Updated 3 min ago** with **Retry** when Speedtest Tracker stopped answering, so what's shown is old. The reason shows under the reading. When the token was refused, the button reads **Check connection** instead, and Run a test now steps aside.
- **Run a test now** (optional, off by default). It asks for a second tap, because a test fills your connection for about half a minute: the button reads **Tap again to run** while a five-second fuse burns down along its foot. It then reads **Started**, then **Testing…** with a spinner while the test runs, and stays off for five minutes after one starts. If Speedtest Tracker refuses it, the reason shows under the reading. Every animation is transform or opacity on flat colour, and stops with Reduce motion.
- **Layout:**
  - On the full Edge, or any placement 1100 pixels wide or more, the latest test and the chart sit side by side.
  - A narrower placement puts the result cards above the chart. One of three on a split page shows the two hero cards over a short chart.
  - A strip or a small split shows just Download and Upload, with the time of the test under them.
- **States:**
  - Connecting, and no server chosen (with **Choose a server**).
  - No tests yet (with **Check again**), and a first test that's running or failed.
  - Speedtest Tracker unavailable, with the reason and **Retry**. A refused token, or one without Read results, also offers **Check connection**.
  - An older Speedtest Tracker without API v1 is named as that.

## Settings (per placement)

- **Chart:** the last 24 hours (the default) or the last 7 days.
- **Expected download (Mbps)** and **Expected upload (Mbps):** results below them are marked. At 0 (the default) the widget uses Speedtest Tracker's own thresholds, from its **Settings → Thresholds**, when they're on.
- **Tests run:** how often Speedtest Tracker tests, for the overdue check. **Work it out from the results** (the default) takes the usual gap between scheduled tests. Until there are a few, a result counts as overdue after two days.
- **Show Run a test now:** off by default. It needs a token with **Run speedtest** ticked.

## Connecting

The connection form in Widget Studio walks you through it: where to find the address and the token, with a link to Speedtest Tracker's API guide. Dashledge 0.10.0 or later.

1. The **Speedtest Tracker URL** is the address you open it at, such as `http://tower.local:8765/`. On Unraid it's the WebUI address of the speedtest-tracker container.
2. In Speedtest Tracker, sign in as an admin and open **Settings → API Tokens** (`/admin/api-tokens`), then choose **Create API token**.
3. Tick **Read results** under **Abilities**. Add **Run speedtest** if you want the Run a test now button. Leave **Expires at** empty, or choose a date.
4. Copy **Your token** into the **API token** field. Speedtest Tracker shows it only once.

**Test** reads `api/v1/stats`, which answers only with a token that can read results, even before the first test.

Speedtest Tracker sends times without a time zone, in its `APP_TIMEZONE`. That's UTC unless you set it, which its docs suggest only for a database that doesn't default to UTC. Your local time belongs in `DISPLAY_TIMEZONE`. The widget reads the times as UTC, so with another `APP_TIMEZONE` its ages and chart are off by the difference.

## What it may do

| Grant | Why |
|---|---|
| A connection (`Authorization: Bearer` token) | Reads your Speedtest Tracker. Dashledge adds the token to requests for that address only, so the plugin never sees it. |
| Connector, no other hosts | It reads one route, `api/v1/results`, newest first. Once a minute it asks for the newest result, every 10 seconds while a test runs. Every 10 minutes, and whenever a new result appears, it reads the last 7 days (up to 500 results a page, and a second page only while still inside the week; a server whose `API_MAX_RESULTS` is lower gets its own page size, up to 10 pages). It saves the newest results that fit its storage, so the widget isn't blank after a restart. It keeps the time, status, download, upload, ping, jitter, packet loss, server name and location, and Speedtest Tracker's threshold results, plus, for the newest result only, your internet provider's name and the latency under load each way. It drops the rest of each result, including your external and internal IP address and MAC address, before anything reaches the view or storage. |
| Command `refresh` | **Retry** and **Check again**: reads the newest result and the history now. |
| Command `run` | **Run a test now**: one `POST api/v1/speedtests/run`, only after the second tap. The connector refuses while a test runs and repeats it at most every 5 minutes. A token without Run speedtest gets HTTP 403, and the widget says so. |
| `settings` | Each placement keeps its own chart window, expected speeds, schedule and Run a test now. |
| `ui` | Dashledge's look: its tokens, panels, buttons and state styles. |

One connector serves every placement on a connection. Placement settings reach only the view, so the connector always reads the full week and each view filters it. The last good results are stored, up to 256 KiB, so a restart shows them at once, marked as old until Speedtest Tracker answers.

## Fonts

The view bundles [Inter](https://github.com/rsms/inter) 400 and 600 (Latin subset, WOFF2), Filament's default typeface, under the SIL Open Font License 1.1. The licence is in `view/fonts/OFL-inter.txt`.

## Changes

- **1.0.0:** First release. The latest download, upload and ping, with jitter, packet loss and server, beside a chart of the last 24 hours or 7 days. It marks results below your expected speeds, or Speedtest Tracker's own thresholds, and tells a failed, running, overdue or unreachable test apart. It can also run a test on request.
