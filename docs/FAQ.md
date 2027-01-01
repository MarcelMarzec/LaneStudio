---
title: Lane Studio FAQ
---

## Editing

**Do my edits go to the real OpenStreetMap?**
Yes, once you log in and save. To practise, take the walkthrough (`H`), or pick the dev server ([Servers](guide/Servers.md)).

**Does it change tags I didn't edit?**
No. Lining lanes up is only drawing.

**Where are iD's Lanes, Speed Limit, Sidewalks and Street Parking fields?**
Lane Studio's replace them for one road ([Road fields](guide/Road-Fields.md)). Select several roads and iD's come back.

**How do I set speed limits?**
In the Speed mode (`8`), or the [Speed limit field](guide/Road-Fields.md#speed-limits).

**How do I set a road's width?**
Type it in the Width field, or drag the kerbs in the [Lanes mode](guide/Lanes.md#lanes-mode). `width` is kerb to kerb.

**How do I tag yellow lines, parking bays, and pay and display?**
Click the **+** at the kerb ([Street parking](guide/Street-Parking.md)).

**How do I change which lane leads where?**
In the Connect mode (`J`, [Connectivity](guide/Connectivity.md)).

**Can I link to a lane?**
Yes: select it and copy the address.

## What you see

**Why are lanes not drawn?**
They appear from zoom 17, and lines and arrows from 18. A road without `lanes` gets the usual number for its type.

**Lanes don't line up, or a route goes the wrong way. Is the data wrong?**
Often. Check `turn:lanes`, connectivity relations and turn restrictions. If the tags are right, [report it](guide/Reporting.md)
(the flag at the top right). Don't change correct tags to fix the drawing.

**Why does a motorway have a hard shoulder I didn't tag?**
Motorways are presumed to have one. Tag `shoulder=no` if not.

**What do the colours mean?**
Press `⌥K` for the Map key.

**How do I hide land use without hiding car parks?**
Layers pane (`U`) → Map Features → untick **Land use, car parks kept**.

**Why are there no roads when I zoom out?**
Map data loads from zoom 16.

**Why is there no imagery?**
Click **Imagery not loading** in the footer to try again, or pick another background (`B`).

**How do I report bad imagery?**
Bing: Bing Maps → Feedback. Esri: the
[Imagery Map Feedback tool](https://www.arcgis.com/home/item.html?id=ebdfa4146680410bb952c7d532ea5407).

**Can I change the colours?**
Preferences sets lane opacity, and the theme follows your system. Extensions can change the variables in
`css-lanes/05_theme.css`.

## About Lane Studio

**Which countries does it work for?**
All, with traffic on either side. [Where it works](LANES.md#where-it-works) lists those whose own rules are drawn.

**How do I follow my report?**
Add your GitHub username in Preferences → **Reports**.

**How many people use it?**
See the [statistics](https://lanestudio.marcelmarzec.com/statistics).

**Can I use it offline, or with my own server?**
Not offline. Pick your own server in Preferences ([Servers](guide/Servers.md)), or build it in
([API](API.md#build-settings)).

**What is the window after an update?**
What's new since your last visit. Turn it off under About in Preferences.
