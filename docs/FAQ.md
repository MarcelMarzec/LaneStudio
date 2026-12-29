---
title: Lane Studio FAQ
---

**What is Lane Studio?**
A lane and road editor for OpenStreetMap built on [iD](https://github.com/openstreetmap/iD). Roads are drawn lane by
lane at their real width, and edited where they are drawn; everything else works as in iD.

**Do my edits go to the real OpenStreetMap?**
Yes, once you log in and save, as changesets tagged `created_by=LaneStudio <version>`. Until then they stay in your
browser. To practise, take the walkthrough (Help → Start the walkthrough), or use a development build on the dev
server ([Running locally](develop/Running-Locally.md)).

**Why are lanes not drawn?**
Lanes appear from zoom 17, lines and arrows from 18. A road without [`lanes`](https://wiki.openstreetmap.org/wiki/Key:lanes) is drawn with the usual number for its
type, so tag it to get it right.

**The lanes at a junction don't line up, or a route goes the wrong way. Is the data wrong?**
Often: lanes line up from `turn:lanes`, connectivity relations and turn restrictions, and the Route mode shows what
Lane Studio reads. If the tags are right, report it from the Report pane (`Alt+K`): pick the kind of problem, add the
roads or lanes, say what is wrong and send it ([Reporting](guide/Reporting.md)). Don't change correct tags to fix the
drawing: other maps and routers read them too.

**Has this already been reported? How do I follow my report?**
The Report pane lists the reports made for what is in view or selected, open or fixed, each linked to its issue on
GitHub, and pins them on the map with a tools icon. To be told when yours changes, add your GitHub username in the
Preferences pane → **Reports**: your reports are assigned to you, or name you where GitHub can't assign you. No GitHub
token is needed.

**Can I link to a lane?**
Yes: select it and copy the address. `#id=w108897351&lane=1,2` opens the way with lanes 1 and 2 picked, counted
left to right along the way; without `lane` it is the whole way.

**Does Lane Studio change tags I didn't edit?**
No. Lining up and tapers are drawing only; tags change only when you edit, one undo step each.

**Which countries does it work for?**
It has been built around UK roads and their limits; support for other countries will come later. It edits roads
anywhere, with left- and right-hand traffic. Lane widths, sign pictures, shields, roundels, crossing zig-zags, level
crossings and railway signals follow UK practice; elsewhere signs are a plate with their code. Speeds are in the
unit the country's road signs use (mph or km/h, or the one set in the Preferences pane), with the country's limit
types (`PL:urban`, `DE:motorway`…) where the wiki lists them.

**How many people use Lane Studio, and where?**
The website's [statistics](https://lanestudio.marcelmarzec.com/statistics) map every changeset saved with it, with
the latest ones, figures and a leaderboard, updated every few minutes from OpenStreetMap's changeset feed.

**What do the colours and symbols mean?**
Open the Map key pane (`K`).

**How do I set speed limits?**
Use the Speed mode (`⇧S`, [Speed and Limits](guide/Speed-And-Limits.md)), or the road's Speed limit field
([Road fields](guide/Road-Fields.md#speed-limits)).

**How do I set a road's width?**
Type it in iD's Width field, or drag the lane lines and kerbs with Width in the Lanes mode ([Lanes](guide/Lanes.md#lanes-mode)).
[`width`](https://wiki.openstreetmap.org/wiki/Key:width) is kerb to kerb, parking and cycle lanes on the road included. iD's Measurement panel
(Ctrl+Shift+M) measures a selected line.

**Where did the Measure tool go?**
It was taken out; its place in the top bar is the Connect mode.

**Which lane leads where at a junction, and how do I change it?**
Use the Connect mode (`⇧C`, [Connectivity](guide/Connectivity.md)): blue lines are worked out from the turn arrows,
orange ones come from `type=connectivity` relations. Click a lane, then the lanes it leads into. Add a relation only
where the arrows and lane counts don't already say it.

**Where are iD's Lanes, Speed Limit, Sidewalks and Street Parking fields?**
Replaced by Lane Studio's for one selected road ([Road fields](guide/Road-Fields.md)). Select several roads and iD's
come back.

**How do I tag yellow lines, parking bays and pay and display?**
Use the + at the kerb: **No-waiting lines** or **Parking** ([Street parking](guide/Street-Parking.md)).

**How do I hide land use without hiding car parks?**
Layers pane (`U`) → Map Features → untick **Land use, car parks kept** (iD's Land Use Features hides car parks too).

**Does it slow down after panning around for a long time?**
No: map data more than three screens away is let go once a lot is loaded, and loads again when you come back. Your
edits are never let go. The Memory info panel (`⌘⇧Y`) shows it ([Getting started](guide/Getting-Started.md#memory)).

**Why are there no roads when I zoom out?**
Data loads from zoom 16, and Mapbox serves iD's Locator Overlay only to iD's own sites. A site sets its own roads
overlay with `locatorOverlay` or the `ID_LOCATOR_OVERLAY_URL` build setting ([API](API.md#build-settings)); the
deploy workflow reads it from the `LOCATOR_OVERLAY_URL` variable.

**Why does a motorway have a hard shoulder I didn't tag?**
Motorways are presumed to have one. Tag `shoulder=no`, or use Active traffic management.

**Are railways drawn?**
Yes, with track, level crossings, platforms and signals ([Railways](guide/Railways.md)).

**What is the window after an update?**
What's new since your last visit. Turn it off under About in the Preferences pane.

**Why is there no imagery?**
The footer says when it is still loading. If it says **Imagery not loading**, click that to try again, or pick another
background in the Layers pane (`B`).

**How do I report bad imagery?**
Bing: Bing Maps → Feedback → Report a map problem. Esri: the
[Imagery Map Feedback tool](https://www.arcgis.com/home/item.html?id=ebdfa4146680410bb952c7d532ea5407).

**Can I change the colours?**
The Preferences pane sets lane opacity and hides iD's lines; the theme follows your system. The rest is CSS
variables (`css-lanes/05_theme.css`), so restyling extensions work.

**Can I use it offline, or with my own OSM server?**
Not offline. Your own server, or OpenGeofiction: pick it in Preferences (`P`) → Server ([Servers](guide/Servers.md)). To make it
the build's own, build with `ID_API_CONNECTION_URL`, `ID_API_CONNECTION_API_URL` and
`ID_API_CONNECTION_CLIENT_ID` ([API](API.md#build-settings)).
