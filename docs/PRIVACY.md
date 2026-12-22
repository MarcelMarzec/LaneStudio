## Lane Studio Privacy Policy

Lane Studio is an open source OpenStreetMap editor built on [iD](https://github.com/openstreetmap/iD).
You do not need Lane Studio to use or edit OpenStreetMap, and the OpenStreetMap Foundation does not
operate it. You can learn more about OpenStreetMap and the OpenStreetMap Foundation at
[https://www.openstreetmap.org/about](https://www.openstreetmap.org/about) and
[https://wiki.osmfoundation.org/wiki/Main_Page](https://wiki.osmfoundation.org/wiki/Main_Page).
The project's code and issues are at [https://github.com/MarcelMarzec/LaneStudio](https://github.com/MarcelMarzec/LaneStudio).

### The website and source code

The Lane Studio editor runs in your browser: it has no accounts, and its server receives only the reports you choose to send from the Report pane ([Reports](#reports)). The web server that hosts it keeps ordinary access logs (such as your
IP address, the pages and files requested, and your browser's user agent), which are used only to keep
the site running. The pages describing Lane Studio at lanestudio.marcelmarzec.com load their
typefaces from Google Fonts, so Google receives your IP address when one of them opens, under
[Google's privacy policy](https://policies.google.com/privacy); they set no cookies. Their statistics (the front
page's map and `/statistics`) load the MapLibre map library from [jsDelivr](https://www.jsdelivr.com/) and map tiles
from [OpenFreeMap](https://openfreemap.org/), which receive your IP address and the area of the map in view. The
statistics are made on the server from OpenStreetMap's public changeset data: every changeset whose `created_by`
starts with `LaneStudio`, with its number, username, user id, time, comment, area and what it changed, kept in the
site's database and shown on the map and leaderboard. To be left off the leaderboard and have your name hidden there,
use the [contact form](https://marcelmarzec.com/contact). If you interact with the project on GitHub, you do so under
[GitHub's Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

### The wiki

The wiki at lanestudio.marcelmarzec.com/wiki is on the same server and loads nothing from elsewhere. You can read it without
an account. Its cookies are a technical one that lasts ten seconds, one with the text size, width and colours you pick, and
the one that keeps you logged in; your browser also keeps a copy of its scripts. It stores:

- **If you make an account** (only needed for talk pages): your username, your password as a hash, and an email address
  if you give one, used only for password resets and the notices you ask for.
- **If you write on a talk page**: what you write, with your username and the time, for anyone to see and in the page's
  history for good.
- For up to 90 days, the IP address each edit was made from, which only the server's administrator can see, to deal
  with spam.

To have an account closed or a page's text removed, ask as [Contact](#contact) says.

### Storage in your browser

Lane Studio does not set tracking cookies and does not collect analytics. It stores some information
in your browser's local storage so you don't have to re-enter it: your settings (such as lane opacity and lane width,
the map layers shown, whether the what's new menu is shown, whether Lane Studio's sections (Look ahead,
Roundabout, the Map key's sections) and each side's parking and cycle lane details are folded away, whether land use, gone features, brand logos and the OpenStreetMap map when zoomed out are shown, the speed unit and the map labels' language chosen, the GitHub username you give for reports and whether reports are shown on the map), whether the Report pane's walkthrough has been offered, the Lane Studio version you last used
(so the what's new menu shows only what changed since) and edits you have not saved yet, under keys
starting with `lanes_`, and
your OpenStreetMap login token, under a key named after the OpenStreetMap server. This stays on your
device; you can delete it by clearing the site's data in your
browser, which also logs you out and discards unsaved edits.

### Logging into OpenStreetMap

To save edits you must log into your OpenStreetMap account. Logging in happens on openstreetmap.org
(or a login service you choose there) and is governed by its privacy policy; Lane Studio never sees
your password, only a token that lets it save edits on your behalf.

### Other servers

If you switch to another server (OpenGeofiction, OpenStreetMap's dev server or one whose address you give), your browser
fetches the map from it, signs in there and sends your edits there instead, under that server's own privacy policy. On
[OpenGeofiction](https://opengeofiction.net) the background maps, the place search and the look-up of which territory is
in view are its own too (`tile.opengeofiction.net`, `tiles06.opengeofiction.net`, `nominatim.opengeofiction.net`), and no
aerial imagery, street-level photo, brand or QA service is contacted. Your browser keeps, for each server, your login
token, unsaved edits, map position, background and changeset comment; also the server used last, the address and client ID
you give for a server, and the road rules picked for a fictional map. Nothing is contacted on a server you don't pick.

### Changeset information

When you save, Lane Studio uploads your edits to OpenStreetMap with the OpenStreetMap API. Along with
the information recorded for every OpenStreetMap edit, each changeset carries tags that identify the
editor and help quality control: `created_by=LaneStudio <version>`, the page address it was made from
(`host`), the language of the editor (`locale`), the imagery used (`imagery_used`), how many
changesets you had made before (`changesets_count`), any warnings you saved with, and your progress
through iD's walkthrough. See [modules/ui/commit.js](../modules/ui/commit.js) for details. The
[OSMF privacy policy](https://wiki.osmfoundation.org/wiki/Privacy_Policy) governs this data in the
OpenStreetMap database.

### Reports

The Report pane sends a report only when you press **Send report**. It goes to the server at
lanestudio.marcelmarzec.com, which opens it as a public issue on GitHub (labelled `rendering`). A report holds what
you wrote, the kind of problem, the features and lanes you added, a link to the map where you were, the Lane Studio
version, the imagery shown, and your browser's name, version and operating system. It carries your GitHub username
only if you gave one in the Preferences pane: the server asks GitHub whether the name exists, names you on the issue
and assigns it to you where GitHub allows, so GitHub tells you when it changes. Otherwise it carries no name. Issues on
GitHub are public, under [GitHub's Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

To stop a flood of reports, the server counts the reports sent from each address in the day, kept as a hash of the IP
address with a random salt (never the address itself); the salt and the counts are deleted when the day changes. The
web server's access log records the request, as it does any page.

**Open it on GitHub yourself** opens GitHub's form in your browser, to send from your own account. Nothing is sent
until you send it there.

While the Report pane is open, or reports are shown on the map (Preferences pane → **Reports**, on unless turned off)
and you are zoomed in to edit (zoom 12 or more), your browser reads the reports already made from GitHub's API
(api.github.com), at most every ten minutes, so GitHub receives your IP address; nothing else about you is sent with
it.

### Background imagery and other third-party services

Your browser fetches map data from the OpenStreetMap API, and, if you use them, background and
street-level imagery from third-party hosts. Each host's privacy policy governs that use. The
[Editor Layer Index](https://github.com/osmlab/editor-layer-index) lists the imagery sources.
Searching (from the sidebar, or **Search worldwide** in the command palette) uses OpenStreetMap's
[Nominatim](https://nominatim.openstreetmap.org/), and tag suggestions
use [taginfo](https://taginfo.openstreetmap.org/). After you save edits, your browser asks
[OpenStreetMap Calendar](https://osmcal.org/) for mapping events near them, sending the location rounded to two
decimal places (about a kilometre). If you do not wish to interact with these third
parties, do not use these features.

Zoomed out too far to edit (below zoom 16), your browser loads the standard OpenStreetMap map's tiles from
tile.openstreetmap.org, under the [OpenStreetMap Foundation's privacy policy](https://osmfoundation.org/wiki/Privacy_Policy);
this can be turned off in the Layers pane. A site running Lane Studio can set a roads overlay for when zoomed out
(`locatorOverlay`); your browser then asks that host for the map tiles in view.

Lane Studio's changelog, for the what's new menu, is fetched from the site Lane Studio is served from.

The i button on Lane Studio's own fields shows an overview built into Lane Studio; its link opens the
[OpenStreetMap wiki](https://wiki.openstreetmap.org/) in a new tab only when you follow it. The i button on iD's
own fields looks the field up on the wiki's data items when you press it, as iD does.

Brand logos (Layers pane, "Brand logos", on unless turned off) are looked up on
[Wikidata](https://www.wikidata.org/) for the brands (`brand:wikidata=*`) of features in view, and the
logo images loaded from [Wikimedia Commons](https://commons.wikimedia.org/). The Wikimedia Foundation's
[privacy policy](https://foundation.wikimedia.org/wiki/Policy:Privacy_policy) governs that use. Turn the
setting off not to contact them for logos.

Lane Studio fetches some resources (tagging presets and indexes) from the [jsDelivr](https://www.jsdelivr.com/)
content delivery network, governed by its
[privacy policy](https://www.jsdelivr.com/terms/privacy-policy-jsdelivr-net).

### Name Suggestion Index

iD's Name Suggestion Index helps map brand names consistently. It can fetch information and brand
logos from third-party sites, including Wikidata and Wikimedia Commons, governed by their privacy
policies such as [https://foundation.wikimedia.org/wiki/Privacy_policy](https://foundation.wikimedia.org/wiki/Privacy_policy).
You can turn this off in the Preferences pane → Privacy.

### Contact

If you believe information about you has been processed in violation of this policy or applicable
law, or want to ask about it, open an issue at
[https://github.com/MarcelMarzec/LaneStudio/issues](https://github.com/MarcelMarzec/LaneStudio/issues).

### Changelog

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
