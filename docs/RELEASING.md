---
title: Releasing Lane Studio
---

Every commit is a version; a deploy ships the version the branch is at.

## Every commit

1. Checks pass: `npm run lint`, `npx tsc`, `npm run test:once`, and `npm run test:engine` on the rework (the
   **Check the rework** workflow runs them all on its pushes, and the speed harness against the commit before).
2. The version is the commit's date, `YY.MM.DD` (`26.10.21`), then `r2`, `r3` … for later commits that day, counted
   across both branches, `mm/lane-studio-main` and `mm/lane-studio-rework`, so a version is never made twice. Set it in
   `modules/lanes/version.ts` only. It shows as `v26.10.21` and is written as `created_by=LaneStudio 26.10.21`.
3. Add its section at the top of [CHANGELOG.md](CHANGELOG.md): `# YY.MM.DD`, the date (`##### 2026-Oct-21`), then
   what changed under `####` headings. The what's new menu shows it.
4. Commit with the version first in the title (`v26.10.21: what changed`) and push.

The full rules are in [CLAUDE.md](../CLAUDE.md); `test/spec/lanes/version.ts` checks them.

## One-time setup

1. **OAuth 2 application** on openstreetmap.org (My Account → OAuth 2 applications): redirect URI
   `https://<domain>/editor/land.html`; confidential **no** (PKCE, no secret); permissions: read and modify user
   preferences, modify the map, read GPS traces, modify notes. Register one on the dev server too to test there.
   To let people save to OpenGeofiction, register one there the same way.
2. **GitHub** (Settings → Secrets and variables → Actions): variable `OSM_CLIENT_ID` (public by design), and
   optionally `OGF_CLIENT_ID` and `OSM_DEV_CLIENT_ID` (OpenGeofiction and the dev server; without them people give their
   own in Preferences), `LOCATOR_OVERLAY_URL` and `LOCATOR_OVERLAY_CREDIT` (a roads tile layer for zoomed-out views, whose
   terms allow it); secrets
   `FTP_SERVER`, `FTP_LANES_USERNAME` and `FTP_LANES_PASSWORD` (an account opening in `/editor/`),
   `FTP_ROOT_USERNAME` and `FTP_ROOT_PASSWORD` (one opening at the web root).

## Deploying

1. Actions → **Deploy LaneStudio to server** → Run workflow, and what to deploy: the editor, the website, the wiki or
   all three. It builds `mm/lane-studio-main` only; the rework branch is never deployed before the switch.
   - The editor: `npm run all` packages `dist-lanes/` (`index.html`, `land.html`, `dist/`, `.htaccess`), uploaded to
     `/editor/`. The code and styles are loaded with a stamp of their contents, and Lane Studio's strings and changelog with
     its version, so visitors get the new version, and its text, at once.
   - The rework's copy of the workflow also installs Rust and wasm-bindgen (`.github/actions/setup-engine/`), so after
     the switch `npm run all` builds the engine too: `lane_engine_worker.js` and `lane_engine_bg.wasm` in `dist/`.
   - The website (`LanesWebsite/`: overview, statistics, changelog, privacy) goes to the web root with the current
     changelog, under its own upload record so it never deletes the editor. The statistics' `config.php` and the
     `data/` files the collector writes stay on the server untouched.
2. Check: the footer shows the version, you can log in, a test changeset says `created_by=LaneStudio YY.MM.DD`,
   and the map on `/statistics` shows its changesets.

By hand: set `ID_API_CONNECTION_URL`, `ID_API_CONNECTION_API_URL` and `ID_API_CONNECTION_CLIENT_ID`, run
`npm run all` (on the rework, with Rust set up: [Running locally](develop/Running-Locally.md#rust-for-the-engine)), and
upload `dist-lanes/` (with its `.htaccess`) to `/editor/`.

## The website

`LanesWebsite/` is a PHP site: `index.php`, `statistics.php`, `changelog.php` (renders the changelog),
`privacy_policy.php`, `report.php` (reports from the editor's Report pane), `error.php`, `includes/` (settings,
header, footer, icons, Markdown, the statistics, the reports' settings) and `assets/`. Run it with `php -S localhost:8000 router.php` in that folder.

Its `.htaccess` sends the site's own Content-Security-Policy, replacing any the host sends from a parent folder: it
allows jsDelivr (MapLibre), OpenFreeMap and Google Fonts, and no inline scripts (page scripts go in `assets/js/`).
The editor's `.htaccess` sends none. When the website loads something from a new host, add it there.

The statistics need a database and a cron job on the server, set up once: [Statistics](develop/Statistics.md).
Reports need a GitHub token (or a mailbox) on the server, set up once: [Reports](develop/Reports.md). Deploys leave
`includes/statistics/config.php`, `includes/report/config.php` and `includes/report/limits.json` alone.

## The wiki

The wiki at `/wiki/` is `docs/` as a Starlight site ([The wiki](develop/Wiki.md)). The **Publish the wiki** workflow builds
it and uploads what changed with the website's FTP account, on every push to main that changes `docs/` and from the deploy.
Its `.htaccess`, written by the build, sends a Content-Security-Policy of its own that allows nothing from elsewhere. The
old GitHub wiki's pages are signposts to the new addresses, written by `scripts/build_wiki.js`.

Two workflows open pull requests of their own, each a version like any commit (`scripts/new_version.js`): the deploy, with
the guide's pictures that changed, and the monthly check of the OpenStreetMap wiki. Look at them and merge them
([The wiki](develop/Wiki.md#the-monthly-check-of-the-openstreetmap-wiki)).

## Taking in a new iD version

Merge the iD release tag (or `develop`) into a branch off `mm/lane-studio-main`, resolve conflicts in the hooked files
([Code map](develop/Code-Map.md#id-hooks)), run `npm ci` and `npm run all`, run the checks, and look at a few junctions
and roundabouts before merging. On the rework, take `npm run golden:screens -- --out test/golden/before` first and compare
with `--against` after: a screen that changed shows markup of iD's that moved under the restyle.
