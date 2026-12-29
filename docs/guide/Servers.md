---
title: Servers
mode: Every mode
wiki: [OpenGeofiction]
---

Lane Studio edits OpenStreetMap unless you pick another map, such as OpenGeofiction or your own server.

![The Preferences pane, with the server to edit at the top](../img/guide/servers-light.webp)

## How to use

1. Click the server's name at the left of the footer, or open Preferences (`P`) → **Server**.
2. Pick one. With unsaved changes it asks first: **Save, then switch**, **Discard and switch** or **Cancel** (`Esc`).
3. The page loads again on the other map.

| Server | What it is |
| --- | --- |
| OpenStreetMap | The map of the real world |
| [OpenGeofiction](https://wiki.openstreetmap.org/wiki/OpenGeofiction) | The shared map of an invented world |
| OSM dev server | For practice: nothing there reaches the real map |
| **Another server…** | One more running the OpenStreetMap software, by its web address |

### Switching

- Nothing crosses from one map to another. Each server has its own sign-in, unsaved changes, map position, background,
  changeset comment and undo history.
- The page's address names the server (`server=ogf`), so a copied link opens on the right map ([API](../API.md#url-parameters)).
  A link for another server asks before it leaves unsaved changes.
- Next time, Lane Studio opens on the server you used last.

### On OpenGeofiction

The world is invented, so nothing of the real one is shown or asked for:

- **Backgrounds** are OpenGeofiction's own maps: OGF Carto, OGF Topo and CyclOGF. There is no aerial imagery, street-level
  photos, brand suggestions or QA layers.
- **Search** is OpenGeofiction's.
- **Draw roads as in** (Preferences → Server) picks whose lane widths, paint, signs and speed units to draw by: a country with
  its own rules in Lane Studio, or the worldwide ones. It changes the drawing, never the tags.
- **The side traffic keeps to** is the territory's, from [`driving_side`](https://wiki.openstreetmap.org/wiki/Key:driving_side) on
  its boundary; where that isn't tagged, the rules picked decide.

### Saving to another server

Each server only takes edits from applications registered on it. If Lane Studio has none on yours, it says so when you save:

1. On the server's website, open your account's **OAuth 2 applications** and register one.
2. Give it the **Redirect address** shown in Preferences → Server, and permission to modify the map. Leave "Confidential
   application" off.
3. Paste its **Client ID** in Preferences → Server. It stays in your browser.

Someone who builds Lane Studio can set them for everyone: [build settings](../API.md#build-settings).
