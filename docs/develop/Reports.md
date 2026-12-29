---
title: Reports
---

The editor's Report pane ([Reporting](../guide/Reporting.md)) sends each report to the website's `/report`
(`LanesWebsite/report.php`), which opens it as an issue on GitHub with the site's token: reporters need no account or
token, only their GitHub username in the Lane Studio settings to be assigned or named.

## How it works

| Step | What | Where |
| --- | --- | --- |
| Write | The report's title and text, laid out as the issue form lays out its answers; adding a lane of a road already added joins its lanes (`addFeature`) | `modules/lanes/core/report.ts` |
| Draft | The report being written, the reports read from GitHub, sending, the settings (`lanes-report-github`, `lanes-report-map`) | `modules/lanes/core/lane_reports.ts` |
| Send | Posts `{ title, body, kind, github }` as JSON to `reportUrl` (default: `/report` on lanestudio.marcelmarzec.com, none elsewhere). Without a username it first asks (a yellow warning): add one, or send without | `core/lane_reports.ts`, `ui/pane_report.ts` |
| Check | POST only, from a page on the same site (`Origin`), a title of 5–150 and text of 20–20 000 characters, a known kind; at most 5 an hour and 20 a day from one address | `LanesWebsite/report.php` |
| Name | The username is looked up (`GET /users/{name}`): only a name GitHub knows is added as `### Reported by @name`, which subscribes them | `report.php` |
| Open | An issue on `repository` (MarcelMarzec/LaneStudio), labelled `rendering`, assigned to `assignee` (MarcelMarzec); `@name` in someone's text doesn't notify anyone | `report.php` |
| Assign | The reporter is added with `POST /issues/{n}/assignees`. GitHub silently leaves out anyone without access to the repository, so the answer, `{ issue, url, assigned, named }`, says which happened | `report.php` |
| List | The `rendering` issues are read from GitHub's public API when the pane opens or pins are shown (10 minutes cached), and matched to features by their links (`id=w1&lane=2`) and ids (`w123`) | `core/report.ts`, `core/lane_reports.ts` |
| Map | Pins for the reports (at the first feature loaded, else the map link), from zoom 12, and the draft's features outlined in red while the pane is open, over iD's data | `modules/lanes/svg/reports.ts` |

Without `/report` (a copy on another site, or `reportUrl: null`), or when sending fails, the pane opens GitHub's issue
form (`.github/ISSUE_TEMPLATE/rendering_report.yaml`) filled in. The form's field `id`s and options must match
`reportBody` and `reportKindNames`.

The rate limit keeps a hash of the sender's address with a random salt in `includes/report/limits.json`; the salt and
the counts are thrown away when the day changes.

## Setting it up on the server

1. **Make the label**: on GitHub, Issues → Labels → **New label** `rendering`.
2. **Make a token**: github.com → Settings → Developer settings → **Fine-grained tokens** → Generate. Repository
   access: **Only select repositories** → LaneStudio. Permissions: **Issues: Read and write**. Set an expiry and note it.
3. **Give the site its settings**: cPanel → **File Manager** → `public_html/includes/report/` → copy
   `config.example.php` to `config.php` and paste the token into `github_token`. `config.php` stays on the server:
   it is never committed, and deploys leave it and `limits.json` alone.
4. **Deploy the website** (the **Deploy LaneStudio to server** workflow, **website**).
5. **Try it**: in the editor, Report pane → send a test report. It should come back with a link to the new issue.

Without a token the server answers 503 and the editor offers GitHub's form. A token that has expired shows in the
server's error log as `Lane Studio report: GitHub refused the issue`, and the editor offers the form.

## Trying it locally

```sh
cd LanesWebsite && php -S 127.0.0.1:8099 router.php
```

and start the editor with `reportUrl: 'http://127.0.0.1:8099/report'`, served from the same host and port (the origin
check), or post to it with `curl -H 'Origin: http://127.0.0.1:8099'`. Without `config.php` it answers 503.
