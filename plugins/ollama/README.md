# Ollama

What your [Ollama](https://ollama.com) servers have in memory right now, and what they have installed. Each loaded model shows its size, how much of it sits on the GPU and how much in system memory, its context length and when Ollama unloads it, counting down. **Stop** unloads a model and **Keep loaded** keeps it until you stop it. Add one connection per machine, up to eight: a GPU box, a workstation, this computer.

## What it shows

It comes in three looks, a per-placement **Look** setting, all in Ollama's plain black-and-white identity, light and dark:

- **Dashboard** (the default) is laid out like Dashledge's oMLX widget, for one server at a time:
  - **Memory**, the hero: what is loaded in large rounded numerals (**60 GB loaded · 47 GB on GPU · 12 GB in memory**), a bar split by model with each model's GPU part solid and its system-memory part faint, a legend that also lists models unloaded in the last hour, and **Loaded · last hour**: a stacked chart, one step a minute, with each load and unload marked and the latest named where they fit. Until a few minutes are in, it says the hour is filling in rather than drawing a sliver.
  - **Resident models:** each loaded model with an icon for what it does (chat, vision, embedding, tools, thinking), its size, **100% GPU · 8K ctx**, and a ring counting down to its unload (**Kept** for a kept model). A model that served a request in the last 90 seconds rises to the top, marked **Active**. Tap one for **Keep loaded** and **Stop**.
  - **Tiles:** installed models and their disk use, the largest context loaded, the last request seen, and Ollama's version.
  - The header says **Active · 1 model**, **3 loaded** or **Idle**. With several servers, a chip per server picks which one shows; when they don't fit, one chip shows the current server and a tap moves to the next. **Overview** and **Models** tabs switch to the installed list.
  - Smaller placements drop the tiles, then the chart and legend, then the icons and sizes; the smallest keeps the memory reading and bar.

- **Library** draws models the way ollama.com lists them: the name in a rounded face with its tag quieter (`gemma3:27b`), small square pills for capabilities (indigo), the parameter size (blue), quantization (grey) and cloud models (cyan), and black pill-shaped buttons.
- **Terminal** draws them as `ollama ps` and `ollama list` print them, in the system monospace: `NAME ID SIZE PROCESSOR CONTEXT UNTIL` with Ollama's own wording (`100% GPU`, `48%/52% CPU/GPU`, `4 minutes from now`, `Forever`, `Stopping...`), and `NAME ID SIZE MODIFIED`. Each server's tables sit under a prompt line with its name and `# ollama version is 0.12.6`. Stop and Keep are `[stop]` and `[keep]`.

The pieces:

- **Header:** the plugin's mark, Ollama, the server's name and version (or how many servers), and a status: **Live**, **1 of 3 not answering**, **Not answering · seen 10 minutes ago**, or **Token refused**, with **Retry** or **Fix**.
- **Running**, noticed first. Each loaded model is a card with its name, its size in memory in large tabular digits, a bar of its GPU share (solid) against its CPU share (grey), and underneath: **100% GPU** or **52% GPU · 48% CPU**, its context (**8K context**), its family, and **Unloads in 4:17**, counting down every second, or **Kept loaded** for a model loaded with `keep_alive: -1`. With several servers each has its own group, headed by its name, version and **2 loaded · 48 GB**; on the full Edge the groups sit side by side.
- **Models:** every installed model, newest first by default, with indigo pills for what it can do (**tools**, **thinking**, **vision**, **embedding**) when Ollama reports it, with its size on disk, family and **Updated 2 days ago**, and a green **Running** mark on the ones loaded now. A cloud model says **In the cloud** instead of a size.
- **Stop and Keep loaded:** **Stop** takes a second tap within four seconds (it reads **Tap to stop**), since unloading drops whatever the model was doing. **Keep loaded** isn't offered for a model already kept or one past its expiry. While Ollama works, the button reads **Stopping…** and the server's other buttons wait. A failure says why under the list.
- **Layout:**
  - The full Edge shows Running beside Models.
  - Narrower, **Running** and **Models** become tabs in the header (**ps** and **list** in the Terminal look), each with its count; the setting **In a small placement, show** picks which comes first.
  - As a group narrows, the family goes first, then the context, the quantization pill and **Keep loaded**, then the pills and the processor line, never the name, the size or the countdown. The Terminal tables drop ID, then CONTEXT, then PROCESSOR and `[keep]`, then SIZE, and at the narrowest show the time left as a clock (`4:17`).
  - A list longer than its pane scrolls and ends after the last whole row.
- **States:**
  - Connecting, and no server chosen (with **Choose servers**).
  - Nothing loaded (**Nothing loaded. Ollama loads a model when an app asks for one.**, or `# nothing loaded`) and nothing installed.
  - A server that doesn’t answer, a refused bearer token, and an address that isn’t Ollama: in its own group when there are several (in the Terminal look, `Error: could not connect to ollama server at …`), or across the whole widget for one, with **Retry** and **Check connection**. An unreachable server asks whether Ollama is running and listening on the network (`OLLAMA_HOST=0.0.0.0`).
  - Stale: after a restart or a failed read, the last good reading stays, faded, and says when the server was last seen. Stop and Keep are hidden until it answers again.

## Settings (per placement)

- **Look:** **Dashboard** (the default), **Library** or **Terminal**.
- **In a small placement, show:** **Loaded models** (the default) or **Installed models**.
- **Installed models by:** **Most recently changed** (the default), **Size, largest first** or **Name**.
- **Stop and Keep buttons:** on by default. Off, the widget only reads.
- **Appearance:** **Automatic** (the default) follows Dashledge's light or dark appearance; **Light** or **Dark** keeps this placement in one.

### What Ollama can and can't tell

Ollama's API reports what is loaded and installed, not traffic. It has no tokens per second, request counts, queue or cache figures, and no total GPU memory, so the widget shows none of them. Two readings come from watching instead:

- **The hour** is the connector's own: a sample of `/api/ps` each minute, with loads and unloads where models appear and disappear. It starts when Dashledge does and survives a restart.
- **Active** comes from Ollama's keep-alive timer, which every request restarts: when a model's unload time jumps forward between two reads, it just served a request. A model kept loaded (`keep_alive: -1`) has no timer, so its requests can't be seen.

## Connecting

Dashledge 0.10.0 or later. In Widget Studio, add a connection for each machine:

- **Ollama URL:** the address Ollama listens on, such as `http://192.168.1.20:11434/`. A path is kept, for Ollama served under one behind a reverse proxy.
- **Bearer token:** leave it empty for plain Ollama, which has no password. Fill it in only when a reverse proxy in front of Ollama asks for `Authorization: Bearer …`. Dashledge adds it to requests for that address only.

Ollama answers only its own machine at first. To reach it from this computer:

- With the Ollama app on a Mac or Windows PC, open its **Settings** and turn on **Expose Ollama to the network**.
- On Linux, run `sudo systemctl edit ollama.service`, add `Environment="OLLAMA_HOST=0.0.0.0"` under `[Service]`, then `sudo systemctl restart ollama`.
- Anywhere else, set `OLLAMA_HOST=0.0.0.0` where `ollama serve` starts. See Ollama's FAQ, [How do I configure Ollama server?](https://docs.ollama.com/faq#how-do-i-configure-ollama-server).

**Test** reads `api/version`.

## What it may do

| Grant | Why |
|---|---|
| Connections, up to 8 (optional bearer token) | Reads each Ollama server. A token, when given, goes only to that server's address, and the plugin never sees it. |
| Connector, no other hosts | Per server: `GET api/ps` every 5 seconds, `GET api/tags` every minute and `GET api/version` every 10 minutes. A server that doesn't answer is tried less often, up to once a minute. It reaches nothing but your Ollama servers. |
| Command `refresh` | **Retry**: reads every server again now, installed models included. |
| Commands `stop` and `keep` | **Stop** sends `POST api/generate` with only `{"model": …, "keep_alive": 0}`, which unloads the model; **Keep loaded** sends `{"model": …, "keep_alive": -1}`. The connector sends them only for a model that server listed as loaded in its latest reply, one at a time per server; Keep reads `api/ps` again just before and refuses a model that is gone or past its expiry, since keeping one Ollama no longer holds would load it. So the widget can never load a model or run a prompt. |
| `settings` | Each placement keeps its own look, first pane, sort, buttons and appearance. |
| `ui` | Dashledge's kit, under Ollama's own colours and type. |

The last good reading of each server and its hour are stored, up to 256 KiB, so a restart shows them at once, marked stale until the server answers.

## Credits

- The Dashboard's layout follows Dashledge's own oMLX widget.
- Colours, type and shapes from ollama.com's stylesheet (Tailwind's neutral scale, the size pill's `#ddf4ff` and blue-600, cyan for cloud models) and the Ollama app's open-source interface ([ollama/ollama](https://github.com/ollama/ollama), `app/ui`) for the dark greys, green and red. The rounded face is the system's SF Pro Rounded, as ollama.com asks for, and on Windows and Linux the system's own sans-serif stands in; the Terminal look uses the system monospace. Nothing is bundled.
- The Terminal look's wording follows the `ollama` CLI (`cmd/cmd.go`, `format/bytes.go`, `format/time.go`).
- The mark is the plugin's own drawing, not Ollama's llama.

Ollama is a trademark of Ollama, Inc. This plugin is not made by or affiliated with Ollama; it borrows only Ollama's name, its words and its plain black-and-white look.

## Changes

- **1.0.1:** This page says "this computer" instead of "this Mac", and which type stands in on Windows and Linux.
- **1.0.0:** First release. Loaded models per server with their size, GPU and CPU split, context and unload countdown, installed models with capabilities, size, family and age, Stop and Keep loaded, several servers per placement, and three looks, Dashboard (memory over the last hour, resident models with activity, tiles), Library and Terminal, each light and dark.
