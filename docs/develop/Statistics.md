---
title: Statistics
---

The website's front page map and `/statistics` count every changeset whose `created_by` starts with `LaneStudio`. A cron job
collects them into a database and writes the files the pages read.

## How it works

| Step | What | Where |
| --- | --- | --- |
| Find | Reads OpenStreetMap's [changeset feed](https://planet.openstreetmap.org/replication/changesets/) from where it stopped | `replication.php` |
| Read the edits | From the API: objects, tag keys and lane ways changed, and the length of road edited | `details.php` |
| Country | From the borders iD uses, at the changeset's centre | `countries.php`, `countries.json` |
| Write | `data/statistics.json` (figures) and `data/changesets.geojson` (the map's points) | `snapshot.php` |
| Show | The figures, map, chart, lists and leaderboard, with a note when they are over 3 hours old | `view.php`, `statistics.php`, `index.php`, `assets/js/statistics.js` |

- These are in `LanesWebsite/includes/statistics/` unless named otherwise.
- `collect.php` runs the steps for about 4 minutes, with a lock against overlapping runs. The first runs catch up from the
  `start` day: a few hours for a month.
- The database (MySQL, MariaDB or SQLite) has two tables, made on the first run: `ls_changesets`, and `ls_meta` for how far
  the feed is read.

## Setting it up on the server (cPanel)

1. **Deploy the website**, so the files are there.
2. **Database:** cPanel → **MySQL Databases** → create a database (`lanestudio`) and a user, then **Add User To Database** with
   **ALL PRIVILEGES**. cPanel puts your account name in front of both (`CPANELUSER_lanestudio`).
3. **Settings:** in **File Manager**, copy `includes/statistics/config.example.php` to `config.php` and fill in the database
   name, user and password. Never commit it; deploys leave it alone.
4. **Run it once** in cPanel's **Terminal**. It prints how many changesets it found:

   ```sh
   php ~/public_html/lanestudio.marcelmarzec.com/includes/statistics/collect.php
   ```
5. **Cron job:** cPanel → **Cron Jobs** → once per five minutes (`*/5 * * * *`), with your account name and the PHP path the
   page shows:

   ```sh
   /usr/local/bin/php /home/CPANELUSER/public_html/lanestudio.marcelmarzec.com/includes/statistics/collect.php --quiet
   ```

## When the figures stop updating

Run the collector by hand, as in step 4.

| It prints | Means |
| --- | --- |
| `Call to undefined function …` | An extension is off: turn it on in cPanel → **Select PHP Version** → **Extensions**. It needs `curl`, `simplexml`, `zlib` and `pdo_mysql` (or `nd_pdo_mysql`) |
| `could not find driver` | `pdo_mysql` is off |
| An error about the database | A wrong name, user or password in `config.php`, or the database is down |
| `Another run is still going`, for over 10 minutes | A run is stuck: stop its process |
| `Wrote the statistics` | The collector works: check the cron job is there and its PHP path |

Nothing is lost while it is stopped: the next run carries on.

## Options and settings

| `collect.php` option | Does |
| --- | --- |
| `--quiet` | Prints nothing unless something goes wrong |
| `--time=SECONDS` | How long a run may take (240) |
| `--snapshot` | Only writes the data files again |
| `--changeset=ID` | Adds one changeset by its number (if made with Lane Studio) |

| `config.php` setting | Is |
| --- | --- |
| `dsn`, `username`, `password` | The database (PDO) |
| `start` | The first day to collect, used once when the database is empty |
| `hidden_users` | OpenStreetMap user ids (`uid`) shown as "A mapper" and left off the leaderboard, for anyone who asks |

## Trying it locally

```sh
cp LanesWebsite/includes/statistics/config.example.php LanesWebsite/includes/statistics/config.php
# set 'dsn' => 'sqlite:' . __DIR__ . '/statistics.sqlite' and a recent 'start' day
php LanesWebsite/includes/statistics/collect.php
cd LanesWebsite && php -S localhost:8000 router.php
```

After updating `@rapideditor/country-coder`, run `node scripts/build_statistics_countries.js` to rebuild `countries.json`.
