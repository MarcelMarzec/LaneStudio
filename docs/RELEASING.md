---
title: Releasing Lane Studio
---

Every commit is a version; a deploy ships the version the branch is at.

## Every commit

1. Run the checks: `npm run lint`, `npx tsc`, `npm run test:once`, and `npm run test:engine` on the rework.
2. Set the version in `modules/lanes/version.ts`: the date, `YY.MM.DD`, then `r2`, `r3`… for later commits that day, counted
   across `mm/lane-studio-main` and `mm/lane-studio-rework`.
3. Add its section at the top of [CHANGELOG.md](CHANGELOG.md). The what's new menu shows it.
4. Commit with the version first (`v26.10.21: what changed`) and push. **Check the rework** runs the checks and times the
   commit.

[CLAUDE.md](../CLAUDE.md) has the full rules, and `test/spec/lanes/version.ts` checks them.

## One-time setup

1. **OAuth 2 application** on openstreetmap.org (My Account → OAuth 2 applications), and the same on the dev server and
   OpenGeofiction if people should save there:
   - redirect URI `https://<domain>/editor/land.html`;
   - confidential: **no**;
   - permissions: read and modify user preferences, modify the map, read GPS traces, modify notes.
2. **GitHub** (Settings → Secrets and variables → Actions):

   | Name | Kind | Holds |
   | --- | --- | --- |
   | `OSM_CLIENT_ID` | Variable | The application's client ID (public) |
   | `OGF_CLIENT_ID`, `OSM_DEV_CLIENT_ID` | Variable, optional | The same for OpenGeofiction and the dev server |
   | `LOCATOR_OVERLAY_URL`, `LOCATOR_OVERLAY_CREDIT` | Variable, optional | A roads tile layer for zoomed-out views |
   | `FTP_SERVER` | Secret | The FTP host |
   | `FTP_LANES_USERNAME`, `FTP_LANES_PASSWORD` | Secret | An account opening in `/editor/` |
   | `FTP_ROOT_USERNAME`, `FTP_ROOT_PASSWORD` | Secret | An account opening at the web root |

3. **On the server**: a database and cron job for the [statistics](develop/Statistics.md), and a GitHub token for the
   [reports](develop/Reports.md).

## Deploying

Actions → **Deploy LaneStudio to server** → Run workflow, and pick what to deploy. It builds `mm/lane-studio-main` only.

| Part | From | Goes to |
| --- | --- | --- |
| Editor | `npm run all`, which fills `dist-lanes/` | `/editor/` |
| Website | `LanesWebsite/` and the changelog | The web root |
| Wiki | `docs/` ([The wiki](develop/Wiki.md)) | `/wiki/` |

Then check that the footer shows the version, you can log in, a test changeset says `created_by=LaneStudio YY.MM.DD`, and
`/statistics` shows it.

**By hand**: set `ID_API_CONNECTION_URL`, `ID_API_CONNECTION_API_URL` and `ID_API_CONNECTION_CLIENT_ID`, run `npm run all`
(the rework needs [Rust](develop/Running-Locally.md#rust-for-the-engine)), and upload `dist-lanes/` with its `.htaccess`.

## The website

A PHP site: a file per page, `includes/` (settings, header, footer) and `assets/`. Run it with
`php -S localhost:8000 router.php` in `LanesWebsite/`.

- Its `.htaccess` sends a Content-Security-Policy: add any new host it loads from there. Page scripts go in `assets/js/`, as
  inline ones are refused.
- Deploys never touch `includes/statistics/config.php`, `includes/report/config.php`, `includes/report/limits.json` or the
  collector's `data/`.

## The wiki

**Publish the wiki** builds it and uploads what changed on every push to main that touches `docs/`, and from the deploy. The
deploy (new guide pictures) and the monthly check of the OpenStreetMap wiki open pull requests of their own: look at them and
merge them ([The wiki](develop/Wiki.md#the-monthly-check-of-the-openstreetmap-wiki)).

## Taking in a new iD version

1. Merge the iD release tag into a branch off `mm/lane-studio-main`, and resolve conflicts in the
   [hooked files](develop/Code-Map.md#id-hooks).
2. Run `npm ci`, `npm run all` and the checks, and look at a few junctions and roundabouts.
3. On the rework, run `npm run golden:screens -- --out test/golden/before` first, and compare with `--against` after.
