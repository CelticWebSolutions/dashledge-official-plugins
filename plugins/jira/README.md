# Jira

The [Jira Cloud](https://www.atlassian.com/software/jira) issues assigned to you that aren't done, grouped by status, beside a second list you choose: what you reported, what you watch, a board's current sprint, or your own JQL. Tap an issue to open it in your browser. It connects to one Jira Cloud site with your Atlassian account email and an API token, which stay in Dashledge. It only reads: it never transitions, assigns, comments on or edits anything.

## What it shows

- **Header:** the mark, the site's name, and My work in figures. The first figure is the reading, such as **7 assigned**, then "2 overdue" in red, "3 due this week" in amber and "3 in progress". A status chip reads **Up to date**, or **Updated 12 min ago** with **Retry** when the data is stale.
- **My work:** issues assigned to you whose status isn't in the Done category, one group per status.
  - Groups follow Jira's status categories: in-progress statuses first (such as In Progress and In Review), then to-do ones (such as To Do and Backlog), the fullest first. Jira has only three categories (To Do, In Progress, Done), so a status like In Review is its own group inside In Progress, with the same colour.
  - Each row shows the issue type as a coloured mark (bug red, story green, task blue, epic purple, sub-task light blue, others grey), the key, the summary, the priority with its arrow, the due date and when it last changed.
  - Overdue issues come first in each group, marked **Overdue · 2 days** in red. Then come issues due today or tomorrow in amber, then by priority, then the most recently changed.
  - Up to 100 issues are read. With more, the count reads "100+".
- **The second list** (a setting):
  - **Reported by me** and **Watching**: issues that aren't done, by status category, then urgency.
  - **Current sprint of a board**: the Scrum board's active sprint, with every issue in it. A bar shows how much is done, in progress and to do, and the line above it says when the sprint ends. Done issues are dimmed at the end.
  - **My own JQL**: any search, under the name you give it. A search Jira refuses shows Jira's reason, with **Edit the search**.
  - **Nothing**: My work fills the placement.
- **Layout:**
  - The full Edge, or any placement 1000 pixels wide or more, shows My work as columns, one per status, with the second list beside them. Up to three columns share the width. More scroll sideways.
  - A smaller placement shows one list at a time, with tabs at the top. My work's statuses stack into one list that scrolls down, and its tab keeps the overdue count.
  - A very narrow placement drops when each issue changed, then the priority's name, before the summary shrinks. A short one keeps one line of summary.
- **States:**
  - Connecting, and no site chosen (with **Choose a site**).
  - Nothing assigned to you. A sprint list waiting for a board, or a JQL list waiting for a search (with a button to the setting).
  - No active sprint, a board without sprints (Kanban) and a site without boards each say so, instead of an error.
  - Jira unavailable, with the reason and **Retry**. A refused token (HTTP 401) also offers **Check connection**, and says tokens expire. An account without permission (HTTP 403) says so, with **Retry**: a new token wouldn't help.
  - Stale data after a failed refresh, or after a restart until Jira answers: the last good lists stay, and the status chip says how old they are.

## Settings (per placement)

- **Beside my work, show:** Reported by me (the default), Watching, Current sprint of a board, My own JQL, or Nothing.
- **Board for Current sprint:** picked from the site's Scrum boards (up to 64, by name), which the widget offers once connected.
- **JQL for My own JQL:** up to 500 characters, such as `project = ABC AND statusCategory != Done ORDER BY priority DESC`.
- **Name for My own JQL:** the list's heading, up to 40 characters. Blank shows "Custom search".
- **In a small placement, show:** My work (the default) or the second list. The other is a tap away.

## Connecting

The connection form in Widget Studio walks you through it, with a link to Atlassian's guide. It needs Dashledge 0.20.1 or later, the first with links.

- **Jira site:** the address you open Jira at, such as `https://your-team.atlassian.net/`. Dashledge keeps only the site's origin, so a pasted board or issue address works too.
- **Atlassian account email:** the email you sign in to Atlassian with.
- **API token:** from [id.atlassian.com → Security → API tokens](https://id.atlassian.com/manage-profile/security/api-tokens). Choose **Create API token**, not **Create API token with scopes**: Atlassian's scoped tokens work only through `api.atlassian.com`, not with your site's address. Tokens expire after the time you pick, at most a year.

**Test** reads `rest/api/3/myself`, which needs a valid email and token. The widget names the site with the name you gave the connection, else the site's title from Jira's server info (left out when it's just "Jira"), else the site's host.

## What it may do

| Grant | Why |
|---|---|
| A connection (`basic` auth: your email and API token) | Reads your Jira site. Dashledge adds them to requests for that address only, so the plugin never sees them. |
| Connector, no other hosts | Reads, all with GET. `rest/api/3/serverInfo` gives the site's title, every 30 minutes. `rest/api/3/search/jql` (Jira's current search API) runs My work and each second list a placement shows, every 2 minutes, up to 100 issues each. For a sprint, `rest/agile/1.0/board/{id}/sprint?state=active` finds the active sprint first. It never sends anything that changes Jira. |
| Command `watch` | A view tells the connector which second list it shows, renewed every 2 minutes. Placements that show the same list share one search. A list nobody renews is dropped about 20 minutes after its last renewal. At most 8 different lists run at once. |
| Command `boards` | Reads `rest/agile/1.0/board?type=scrum` for the board setting, 50 a page up to 64 boards, cached 10 minutes. |
| Command `refresh` | **Retry**: reads everything now, at most every 15 seconds. |
| `links` for `connection` | Opens a tapped issue, `https://<your site>/browse/<KEY>`, in your browser. Only your connection's own site, and only a real issue key. |
| `settings` and `settings.choices` | Each placement keeps its own second list, board, search and first pane. The board setting lists your Scrum boards. |
| `ui` | Dashledge's look: its tokens, panels, rows, buttons and state styles. |

The last good lists are stored, up to 512 KiB, so a restart shows them at once, marked stale until Jira answers. When Jira asks it to slow down (HTTP 429), it waits as long as Jira's `Retry-After` says.

## Icon

The icon and header mark are an original drawing: a checklist on Jira's blue. They aren't Atlassian's logo.

## Changes

- **1.0.0:** First release. My work grouped by status with due dates and overdue flags, beside Reported by me, Watching, a board's current sprint or your own JQL. Tap an issue to open it in the browser.
