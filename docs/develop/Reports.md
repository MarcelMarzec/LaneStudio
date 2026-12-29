---
title: Reports
---

The editor's Report pane ([Reporting](../guide/Reporting.md)) sends each report to the website's `/report`, which opens it as an
issue on GitHub with the site's own token.

## How it works

| Step | What | Where |
| --- | --- | --- |
| Write | Lays out the title and text as the issue form does | `modules/lanes/core/report.ts` |
| Draft and send | Posts `{ title, body, kind, github }` to `reportUrl`, after a warning when there is no username | `modules/lanes/core/lane_reports.ts`, `ui/pane_report.ts` |
| Check | A POST from a page on the same site (`Origin`), a title of 5–150 and text of 20–20 000 characters, a known kind; at most 5 an hour and 20 a day from an address | `LanesWebsite/report.php` |
| Name | A username GitHub knows is added as `### Reported by @name`. No other `@name` notifies anyone | `report.php` |
| Open | An issue labelled `rendering` on `repository`, assigned to `assignee` | `report.php` |
| Assign | The reporter too. GitHub silently leaves out people without access, so the answer (`{ issue, url, assigned, named }`) says what happened | `report.php` |
| List | Reads the `rendering` issues from GitHub's API (cached 10 minutes), matched to features by their links and ids | `core/report.ts`, `core/lane_reports.ts` |
| Map | Pins from zoom 12, and the draft's features outlined in red | `modules/lanes/svg/reports.ts` |

- With no `/report`, or when sending fails, the pane opens GitHub's form
  (`.github/ISSUE_TEMPLATE/rendering_report.yaml`). Its field `id`s and options must match `reportBody` and
  `reportKindNames`.
- The rate limit's counts and salted address hashes are in `includes/report/limits.json`, thrown away daily.

## Setting it up on the server

1. **Label**: on GitHub, Issues → Labels → **New label** `rendering`.
2. **Token**: GitHub → Settings → Developer settings → **Fine-grained tokens** → Generate. Access: **Only select
   repositories** → LaneStudio. Permissions: **Issues: Read and write**. Note when it expires.
3. **Settings**: in cPanel's **File Manager**, copy `includes/report/config.example.php` to `config.php` and paste the token
   into `github_token`. Never commit it; deploys leave it alone.
4. **Deploy** the website, and send a test report from the editor.

Without a token the server answers 503 and the editor offers GitHub's form. An expired one shows in the server's error log as
`Lane Studio report: GitHub refused the issue`.

## Trying it locally

```sh
cd LanesWebsite && php -S 127.0.0.1:8099 router.php
```

Start the editor from the same host and port with `reportUrl: 'http://127.0.0.1:8099/report'`, or post with
`curl -H 'Origin: http://127.0.0.1:8099'`.
