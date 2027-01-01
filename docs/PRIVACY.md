---
title: Lane Studio privacy policy
---

Lane Studio is an open source OpenStreetMap editor that runs in your browser. It has no accounts, analytics or tracking
cookies, and is not run by the OpenStreetMap Foundation.

## The website

- **Access logs**: the web server keeps your IP address, the pages requested and your browser's user agent, used only to
  keep the site running.
- **From elsewhere**: the pages load fonts from Google Fonts ([policy](https://policies.google.com/privacy)). The statistics
  map loads its library from [jsDelivr](https://www.jsdelivr.com/) and its tiles from
  [OpenFreeMap](https://openfreemap.org/). Each receives your IP address, and OpenFreeMap the area in view.
- **Statistics**: made from OpenStreetMap's public data. For every changeset saved with Lane Studio, the site's database holds
  its number, username, user id, time, comment, area and what it changed, shown on the map and leaderboard. To have your
  name hidden, use the [contact form](https://marcelmarzec.com/contact).

## The wiki

Plain pages with no accounts or cookies, and nothing loaded from elsewhere. Search runs in your browser, which keeps the theme
you pick, and until you close the tab, which parts of the sidebar are open.

## Storage in your browser

Kept on your device, under keys starting with `lanes_`:

- your settings: what the Preferences and Layers panes are set to, which sections are folded, and the GitHub username you give
  for reports;
- the version you last used, and whether the Report pane's walkthrough was offered;
- edits you have not saved.

Your OpenStreetMap login token is kept under a key named after its server. Clearing the site's data deletes all of this, logs
you out and discards unsaved edits.

## Logging into OpenStreetMap

You log in on openstreetmap.org, under its privacy policy. Lane Studio never sees your password, only a token that lets it
save edits for you.

## Other servers

If you pick another server, your browser fetches the map from it, signs in there and sends your edits there, under its own
privacy policy. No server is contacted until you pick it.

- On [OpenGeofiction](https://opengeofiction.net), background maps, search and territories come from
  `tile.opengeofiction.net`, `tiles06.opengeofiction.net` and `nominatim.opengeofiction.net`, and the map itself from
  `overpass.opengeofiction.net` when `opengeofiction.net` refuses your browser. No aerial imagery, street photo, brand or QA
  service is contacted.
- Kept in your browser for each server: login token, unsaved edits, map position, background and changeset comment. Also the
  server used last, the address and client ID you give, and the road rules picked for a fictional map.

## Changeset information

Each changeset you save carries these public tags, beside what OpenStreetMap records for every edit
([OSMF policy](https://wiki.osmfoundation.org/wiki/Privacy_Policy), [code](../modules/ui/commit.js)):

| Tag | Holds |
| --- | --- |
| `created_by` | `LaneStudio` and its version |
| `host`, `locale` | The page's address and the editor's language |
| `imagery_used` | The imagery shown |
| `changesets_count` | How many changesets you had made before |
| Others | Warnings you saved with, and your progress through the walkthrough |

## Reports

Nothing is sent until you press **Send report**. The report then goes to Lane Studio's server, which opens it as a public
issue on GitHub ([GitHub's Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement)).

- **It holds** what you wrote, the kind of problem, the features and lanes you added, a link to the map where you were, the
  Lane Studio version, the imagery, and your browser's name, version and operating system.
- **Your GitHub username** only if you gave one: the server checks with GitHub that it exists, names you on the issue and
  assigns it to you where it can.
- **To stop floods**, the server counts reports per address as a salted hash of the IP address, deleted each day.
- **Open it on GitHub yourself** opens GitHub's form, to send from your own account.
- **Reports already made** are read from `api.github.com`, at most every ten minutes, while the Report pane is open or reports
  are shown on the map from zoom 12 (on unless turned off in Preferences). GitHub receives your IP address.

## Background imagery and other third-party services

Your browser contacts these directly, each under its own privacy policy:

| Service | When | To avoid it |
| --- | --- | --- |
| OpenStreetMap's API | Loading and saving map data | |
| Imagery and street photo hosts ([list](https://github.com/osmlab/editor-layer-index)) | When you show them | Don't show them |
| [OpenStreetMap's map tiles](https://osmfoundation.org/wiki/Privacy_Policy) | Below zoom 16 | Turn off in the Layers pane |
| A roads overlay's host | Below zoom 16, if the site sets one | |
| [Nominatim](https://nominatim.openstreetmap.org/) | Searching for a place | Don't search |
| [taginfo](https://taginfo.openstreetmap.org/) | Suggesting tags | |
| [OpenStreetMap Calendar](https://osmcal.org/) | After you save: the location, to about a kilometre | |
| [OpenStreetMap wiki](https://wiki.openstreetmap.org/) | iD's own i buttons, and links you follow | Don't press them |
| [Wikidata and Wikimedia Commons](https://foundation.wikimedia.org/wiki/Policy:Privacy_policy) | Logos of brands in view | Turn off Brand logos in the Layers pane |
| [jsDelivr](https://www.jsdelivr.com/terms/privacy-policy-jsdelivr-net) | Tagging presets and indexes | |

## Name Suggestion Index

iD's Name Suggestion Index helps name brands consistently, and can fetch information and logos from third-party sites,
Wikidata and Wikimedia Commons among them. Turn it off in Preferences → Privacy.

## Contact

Questions, or information about you handled wrongly: open an [issue](https://github.com/MarcelMarzec/LaneStudio/issues) or use
the [contact form](https://marcelmarzec.com/contact).

## Changelog

* _2027-Jan-01_ - On OpenGeofiction, the map is read from `overpass.opengeofiction.net` when `opengeofiction.net` refuses your browser.
* _2026-Dec-29_ - Which groups of a road's fields are folded away is stored with your settings.
* _2026-Dec-29_ - The wiki is plain pages, with no accounts, talk pages or cookies: your browser keeps only the theme picked there and the state of the sidebar.
* _2026-Dec-22_ - Lane Studio has a wiki: what it stores about readers, accounts and talk pages is listed under The wiki.
* _2026-Dec-22_ - Whether transit lines, and walking and cycling routes, are drawn on the map (Layers pane) is stored with your settings.
* _2026-Dec-22_ - Lane Studio can edit OpenGeofiction, OpenStreetMap's dev server or a server you give: the one picked is contacted in place of OpenStreetMap, and what is stored for each is listed under Other servers.
* _2026-Dec-22_ - The command palette searches Nominatim only when Search worldwide is picked; what you type, the to-do list and measurements stay in the page and aren't stored.
* _2026-Dec-22_ - Whether gone features are shown (Layers pane) is stored with your settings; the level picked in the level picker is not stored.
* _2026-Dec-22_ - The language of the map's labels chosen in the Preferences pane (yours, English or local names) is stored with your settings.
* _2026-Dec-06_ - Reports are no longer emailed: the server only opens them as GitHub issues, checks the GitHub username you give with GitHub and assigns the report to you where GitHub allows. Reports already made are read from GitHub's API while they are shown on the map too (on unless turned off), and whether they are shown is stored with your settings; there is no longer a setting to be named.
* _2026-Dec-06_ - Reports sent from the Report pane go to Lane Studio's server and become public GitHub issues (or emails), with what is listed under Reports; the server keeps a salted hash of the sender's IP address for a day to limit reports. The pane reads the reports already made from GitHub's API. The GitHub username for reports, whether to be named on them, and whether the Report pane's walkthrough was offered are stored with your settings.
* _2026-Dec-06_ - The lane width chosen in the Preferences pane (0.5× to 1.5×) is stored with your settings.
* _2026-Nov-28_ - The speed unit chosen in the Preferences pane (automatic, mph or km/h) is stored with your settings.
* _2026-Nov-21_ - Below zoom 16, the standard OpenStreetMap map's tiles are loaded from tile.openstreetmap.org; whether this is turned off is stored with your settings.
* _2026-Nov-15_ - The hide road areas and traffic islands setting, added and taken out the same day, is no longer stored.
* _2026-Nov-10_ - The website's statistics keep public changeset data from OpenStreetMap (number, username, time, comment, area and what changed) for changesets made with Lane Studio, and show them on a map and leaderboard; their pages load MapLibre from jsDelivr and map tiles from OpenFreeMap.
* _2026-Nov-08_ - The roads overlay shown when zoomed out can also be set when the site is built. The third-party icons setting moved from iD's Preferences pane to the Preferences pane.
* _2026-Nov-08_ - Whether the Map key's sections and each side's cycle lane details are folded away is stored with your settings. The Measure tool measures in your browser and sends nothing anywhere.

* _2026-Nov-07_ - Whether each side's parking details are folded away is stored with your settings. The i button on Lane Studio's fields shows text built into Lane Studio, so nothing is fetched from the OpenStreetMap wiki until you follow its link (iD's own i buttons still look the field up on the wiki).

* _2026-Nov-01_ - Saving edits asks OpenStreetMap Calendar for mapping events nearby, as iD now does.
* _2026-Nov-01_ - The hide natural features setting is stored with your settings. A site running Lane Studio can name its own roads overlay, whose host then receives the map tiles in view.
* _2026-Oct-28_ - Brand logos are looked up on Wikidata and loaded from Wikimedia Commons (can be turned off); the land use and brand logo settings are stored with your settings.
* _2026-Oct-28_ - Whether Look ahead and Roadside are folded away is stored with your settings.
* _2026-Oct-27_ - The website's pages, now part of this project, load fonts from Google Fonts.
* _2026-Oct-27_ - The version last used and the what's new setting are stored; the changelog is fetched from the site itself.
* _2026-Oct-21_ - Lane Studio's own policy, adapted from [iD's](https://github.com/openstreetmap/iD/blob/develop/PRIVACY.md).
