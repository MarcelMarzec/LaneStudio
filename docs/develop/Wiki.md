# The wiki

Lane Studio's wiki is a MediaWiki at [lanestudio.marcelmarzec.com/wiki](https://lanestudio.marcelmarzec.com/wiki/Main_Page),
the software the OpenStreetMap wiki uses. Its pages are written from `docs/`: edit the documents, never the wiki.

## How a page gets there

```mermaid
%% alt: A change to docs/ is checked by the tests, merged into the main branch, turned into wikitext and pictures by build_mediawiki.js, and the changed pages are sent to the wiki by LaneStudioBot
flowchart LR
  A[Change in docs/] --> B[Tests and dry run]
  B --> C[Merged into main]
  C --> D[build_mediawiki.js: wikitext and pictures]
  D --> E[LaneStudioBot sends the pages that changed]
```

| Part | Where |
| --- | --- |
| Which page each document is | `scripts/wiki_tree.js` |
| Documents to wikitext, and sending it | `scripts/build_mediawiki.js` (needs pandoc) |
| Pictures of the editor | `scripts/wiki_pictures.js`, from the list in `scripts/wiki_pictures.json` |
| Mermaid diagrams, and roads drawn from `tags` blocks | `scripts/wiki_diagrams.js`, `scripts/tag_diagrams.js` |
| Templates, styles and the sidebar | `wiki/pages/` |
| MediaWiki's settings, and the script that installs it | `wiki/settings.php`, `wiki/setup.php` |
| Publishing | the **Publish the wiki** workflow, on every change to `docs/` on main, by hand, or from the deploy |

Pages are read-only except for the bot and administrators. Talk pages are open to anyone with an account.

## The pictures stay as the editor is

Each deploy of the editor takes the guide's pictures again. Those that look different go in a pull request, *The guide's
pictures, taken again*: look at them and merge it.

## The monthly check of the OpenStreetMap wiki

The **Check the OpenStreetMap wiki** workflow runs early on the 1st of each month, or by hand (`scripts/wiki_check.js`):

| Reads | For |
| --- | --- |
| The pages of every tag Lane Studio draws, and the lane pages | The tags, values, statuses and examples that changed since the last check (`docs/tags/wiki-revisions.json`) |
| The proposals whose tags it offers | A change of status |
| taginfo's counts for the lane keys | A value mapped 1,000 times that isn't drawn, a documented one going out of use |
| The lane pages' examples | Test cases (`test/spec/lanes/fixtures/tags/wiki_lanes.json`) |

It opens an issue labelled `tagging change` for each lane page whose tags changed, and one pull request with the
[report](../tags/Wiki-Check.md), Tag coverage read afresh and the examples. To finish it:

1. In the report, replace each **To look at** with what Lane Studio did about it, and close its issue.
2. If the examples' test fails, see that Lane Studio reads the new ones as their pages say, then run
   `LANES_WRITE_FIXTURES=1 npx vitest run test/spec/lanes/model/wiki_examples.ts`.
3. Merge it.

Both need the repository's setting **Settings → Actions → General → Allow GitHub Actions to create and approve pull
requests**. Between checks, watch the core lane pages on the OpenStreetMap wiki to hear of a change by email.

## Try it

```sh
node scripts/build_mediawiki.js --out /tmp/wiki
```

writes every page and picture to a folder and lists what is wrong: a link, heading or picture that isn't there, a tag the
OpenStreetMap wiki doesn't have in an example, a picture without alt text. The checks run it on every pull request.

`npm run wiki:pictures` takes the guide's pictures again on a built checkout; `-- --only lanes,signs` takes some.

## Setting it up

Once, on the web host (PHP 8.3 or later):

1. In cPanel's **MySQL Databases**, make a database and a user with all privileges on it.
2. In cPanel's **Terminal**:

   ```sh
   mkdir -p ~/lanestudio-wiki && cd ~/lanestudio-wiki
   curl -fsSLO "https://raw.githubusercontent.com/MarcelMarzec/LaneStudio/mm/lane-studio-main/wiki/{setup,settings}.php"
   php setup.php
   ```

   It asks for the database, and a name and password for your account. It installs MediaWiki in `/w/`, with its pages at
   `/wiki/`, and makes LaneStudioBot.
3. Save the password it prints as the repository's secret `WIKI_BOT_PASSWORD`. A lost one is replaced with
   `php setup.php --new-bot-password`.

Without a database server recent enough (MariaDB 10.11 or MySQL 5.7), `WIKI_DB_TYPE=sqlite php setup.php` keeps the pages
in a file outside the website. Without a Terminal, give the answers as environment variables in a cron job; the script's
first lines list them.

## Updating MediaWiki

1. Set `MEDIAWIKI` and `MEDIAWIKI_SHA256` in `wiki/setup.php` to the new release, checking its signature, and
   `POPUPS_COMMIT` to the latest commit of Popups' branch for it. The wiki stays on the long-term release (1.47, supported
   until November 2029) and takes its security updates.
2. Back up the database in cPanel.
3. Download both files and run `setup.php` again. It leaves pages, accounts and pictures alone.
