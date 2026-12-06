# Reports

The editor's Report pane ([Reporting](../guide/Reporting.md)) sends each report to the website's `/report`
(`LanesWebsite/report.php`), which opens it as an issue on GitHub, or emails it.

## How it works

| Step | What | Where |
| --- | --- | --- |
| Write | The report's title and text, laid out as the issue form lays out its answers | `modules/lanes/core/report.ts` |
| Send | The pane posts `{ title, body, kind, github }` as JSON to `reportUrl` (default: `/report` on lanestudio.marcelmarzec.com, none elsewhere) | `modules/lanes/ui/pane_report.ts` |
| Check | POST only, from a page on the same site (`Origin`), a title of 5–150 and text of 20–20 000 characters, a known kind; at most 5 an hour and 20 a day from one address | `LanesWebsite/report.php` |
| Open | An issue on MarcelMarzec/LaneStudio, labelled `rendering`, assigned to MarcelMarzec; `@name` in someone's text doesn't notify anyone; the reporter is added as `### Reported by @name` only when they gave a username and ticked **Name me** | `report.php` |
| Else email | Without a token, or when GitHub refuses, the report is emailed to `rendering@lanestudio.marcelmarzec.com` | `report.php` |
| List | The pane reads the `rendering` issues from GitHub's public API when it opens (10 minutes cached), and matches them to features by their links (`id=w1&lane=2`) and ids (`w123`) | `core/report.ts`, `ui/pane_report.ts` |

Without `/report` (a copy on another site, or `reportUrl: null`) the pane opens GitHub's issue form
(`.github/ISSUE_TEMPLATE/rendering_report.yaml`) filled in, or an email. The form's field `id`s and options must match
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
4. **Email** (used without a token, or when GitHub can't be reached): cPanel → **Email Accounts** → make
   `rendering@lanestudio.marcelmarzec.com` (or a forwarder) and the `from` address in `config.php`
   (`reports@lanestudio.marcelmarzec.com`), so the mail isn't taken for spam.
5. **Deploy the website** (the **Deploy LaneStudio to server** workflow, **website**).
6. **Try it**: in the editor, Report pane → send a test report. It should come back with a link to the new issue.

A token that has expired, or a missing label, shows in the server's error log as `Lane Studio report: GitHub refused
the issue`; the report is emailed meanwhile.

## Trying it locally

```sh
cd LanesWebsite && php -S 127.0.0.1:8099 router.php
```

and start the editor with `reportUrl: 'http://127.0.0.1:8099/report'`, served from the same host and port (the origin
check), or post to it with `curl -H 'Origin: http://127.0.0.1:8099'`. Without `config.php` and a mail server it
answers 503.
