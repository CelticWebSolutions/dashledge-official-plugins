# Where these replies come from

None of these files was recorded from a real Jira site: no Jira credentials were available when the plugin was written. Every file was written by hand from Atlassian's published OpenAPI specs and their response examples, with invented, generic issues (ABC-123, "Fix login timeout…") and the docs' placeholder host `your-domain.atlassian.net`.

| File | Written from |
|---|---|
| `search-mine.json`, `search-mine-page1.json`, `search-mine-page2.json`, `search-reported.json`, `search-watching.json`, `search-sprint.json`, `search-empty.json` | `GET /rest/api/3/search/jql` (`SearchAndReconcileResults`: `issues`, `nextPageToken`, `isLast`; `IssueBean.fields` with `status.statusCategory`, `issuetype`, `priority`, `duedate`, `updated`): https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/#api-rest-api-3-search-jql-get |
| `search-error-jql.json` | Jira's error collection (`errorMessages`, `errors`) returned with HTTP 400 for an invalid search, same page |
| `server-info.json`, `server-info-default.json` | `GET /rest/api/3/serverInfo`: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-server-info/#api-rest-api-3-serverinfo-get |
| `boards.json` | `GET /rest/agile/1.0/board`: https://developer.atlassian.com/cloud/jira/software/rest/api-group-board/#api-rest-agile-1-0-board-get |
| `board-sprints.json`, `board-sprints-none.json`, `agile-error-kanban.json` | `GET /rest/agile/1.0/board/{boardId}/sprint`: https://developer.atlassian.com/cloud/jira/software/rest/api-group-board/#api-rest-agile-1-0-board-boardid-sprint-get |

The specs were read from `https://dac-static.atlassian.com/cloud/jira/platform/swagger-v3.v3.json` and `https://dac-static.atlassian.com/cloud/jira/software/swagger.v3.json` on 2026-11-29. Replace these with recordings from a real site (with personal data stripped) once one is available.
