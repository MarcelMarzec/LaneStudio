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
