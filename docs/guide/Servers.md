---
title: Servers
mode: Every mode
wiki: [OpenGeofiction]
---

Edit another map instead of OpenStreetMap, such as OpenGeofiction or your own server.

![The Preferences pane, with the server to edit at the top](../img/guide/servers-light.webp)

## How to use

1. Click the server's name in the footer, or open Preferences (`P`) → **Server**.
2. Pick one. With unsaved changes, choose **Save, then switch**, **Discard and switch** or **Cancel**.

| Server | What it is |
| --- | --- |
| OpenStreetMap | The real world |
| [OpenGeofiction](https://wiki.openstreetmap.org/wiki/OpenGeofiction) | An invented world |
| OSM dev server | For practice: nothing reaches the real map |
| **Another server…** | One running OpenStreetMap's software |

### Switching

- Each server keeps its own sign-in, unsaved changes, position and history. The first time, the dev server opens where you were.
- The address names the server (`server=ogf`), so links open on the right map.
- Lane Studio opens on the last server you used.
- **Nothing is mapped here** over the map means the server answered and has nothing there. The dev server is mostly empty.

### On OpenGeofiction

- It opens on a view of the whole region: zoom in on a place, or search for one, to load its roads.
- OpenGeofiction refuses many browsers to keep crawlers out. The map is then read from its
  [Overpass](https://wiki.openstreetmap.org/wiki/Overpass_API) copy, a few minutes behind, so what you have just saved takes a
  while to show. Preferences → Server says when.
- Backgrounds and search are OpenGeofiction's own. There is no aerial imagery, photos or brand suggestions.
- **Draw roads as in** picks the country whose lanes, signs and units to draw by.
- The side traffic keeps to comes from the territory's `driving_side`.

### Saving to another server

A server only takes edits from applications registered on it. If Lane Studio isn't:

1. On that server, open your account's **OAuth 2 applications** and register one.
2. Give it the **Redirect address** in Preferences → Server and permission to modify the map. Leave "Confidential
   application" off.
3. Paste its **Client ID** in Preferences → Server.

Your own copy of Lane Studio can set these for everyone: [build settings](../API.md#build-settings).
