---
title: Getting started
zoom: '16'
wiki: [ID, Tagging for the renderer]
---

Lane Studio is iD with the road drawn lane by lane: this page says where everything is.

![The editor: modes along the top, the sidebar on the left, the map with its lanes, and the Layers pane on the right with the column of icon buttons over its edge](../img/guide/getting-started-light.webp)

## How to use

1. Open **Help** (`H`) → **Start the walkthrough**. It shows the lanes, modes, roadside, tools and panes in a few minutes;
   click a chapter at the bottom to go straight to it.
2. Zoom to 18 or closer on a road you know, and click a lane.
3. Pick a [mode](Modes.md) in the top bar for the job in hand, or press `⌘K` (Ctrl+K) and type what you want to do.
4. **Save** as in iD. Tag what is on the ground, not what makes the drawing look right.

### The screen

- **Along the top**: the [modes](Modes.md) (Select, Draw, Lanes, Roadside, Markings, Signs, Speed, Limits, Access, Connect, Route,
  Transit, Relations), undo, redo and **Save**. The tools of the mode you are in are over the map.
- **On the left, what you edit**: with nothing selected, search, the mode's panel and the roads in view. For a selected
  road, top to bottom: what it is and its issues; the [**Lanes**](Lanes.md); its fields in groups
  (**Road**, **Roadside**, **Parking**, **Access**: [Road fields](Road-Fields.md)), each folding under its name;
  **Along the road** or **Look ahead** ([Junctions](Junctions.md)); its tags. A junction's own panel comes first.
- **On the right, everything else**, one panel at a time, opened by iD's column of icon buttons down the edge (point
  at one for its name) or by its key:
  **Layers** (`B`: see below), **Map key** (`K`, what every colour and symbol means), **Route**, **Why** (where each lane's
  drawing comes from), **Region** (the country's rules, [Tools](Tools.md#region-pane)), **Issues** (`I`), **Report** (`Alt+K`),
  **Preferences** (`P`) and **Help** (`H`). The map makes room for it, and the same button or key closes it.
- **Right-click** the map for what can be done there, and `⌘K` (Ctrl+K) to find anything by name or look up a tag
  ([Right-click menu and search](Menu-And-Search.md)).
- **What's new**: after an update, a menu lists what changed since your last visit (turn it off under About).

Every Lane Studio field is built like iD's: a bin (removes its tags), undo (back to the last save) and an **i**
button (a short overview and a link to the wiki page). Rarely needed fields wait in **Add field**.

### Settings (Preferences pane, `P`)

| Setting | Does |
| --- | --- |
| Server | The map you edit: OpenStreetMap, OpenGeofiction, OSM's dev server or your own ([Servers](Servers.md)) |
| Lane surface opacity | 35% by default; 100% opaque, 0% invisible. iD's wireframe (`W`) hides lane surfaces and the areas Lane Studio fills (street parking, platforms, traffic calming…), leaving their outlines and markings; `W` again brings them back at this setting |
| Lane width | Draws every lane 0.5× to 1.5× its width (1× by default, in steps of 0.05), to line the lanes up with the markings on the imagery; only the drawing changes, never the tags |
| Map labels | The words on the map: **Yours**, in your language (`name:<language>`, then [`name:en`](https://wiki.openstreetmap.org/wiki/Key:name:en), then [`name`](https://wiki.openstreetmap.org/wiki/Key:name)), **English** (`name:en`, then `name`) or **Local** (`name`, as signed there). Search also finds a feature by its [`alt_name`](https://wiki.openstreetmap.org/wiki/Key:alt_name), [`old_name`](https://wiki.openstreetmap.org/wiki/Key:old_name), [`official_name`](https://wiki.openstreetmap.org/wiki/Key:official_name) or [`short_name`](https://wiki.openstreetmap.org/wiki/Key:short_name) |
| Privacy | iD's third-party icons setting (iD's Preferences pane is left out) |
| About | What's new, and links to the website, the [OpenStreetMap wiki page](https://wiki.openstreetmap.org/wiki/Lane_Studio), the [forum post](https://community.openstreetmap.org/t/introducing-lane-studio-a-visual-lane-editor-for-openstreetmap-built-on-id/150572), the GitHub repository, privacy policy and contact page |

### Layers pane (`B`)

One pane for what the map shows, in iD's design; `U` opens it at Map Features.

| Section | Does |
| --- | --- |
| Backgrounds, Overlays | iD's imagery and overlays |
| View | **Everything**; **Streets** (nature, land use, power lines and boundaries hidden); **Transit** (bus, tram, train and ferry [lines](Transit.md#lines-on-the-map) over a dimmed map; buildings, indoor, pistes and aerialways hidden too); **Rail and water** (railways, water and traffic roads alone); **Past and future** (everything, gone features too). None is ticked once groups are changed one by one |
| Style Options | iD's area fill (wireframe `W`, partial, full) and highlight edits |
| Map Features | iD's groups, each with how many are in view, then **Natural features** ([`natural=*`](https://wiki.openstreetmap.org/wiki/Key:natural) alone), **Land use, car parks kept** ([`landuse=*`](https://wiki.openstreetmap.org/wiki/Key:landuse) alone) and **Gone features** (off by default: `demolished:*`, `removed:*`, `razed:*`, `destroyed:*`, `dismantled:*`, `was:*` with nothing there now, or `railway=razed`; [Lifecycle prefix](https://wiki.openstreetmap.org/wiki/Lifecycle_prefix)) |
| Lane Studio | **iD's lines and points under lanes** (untick to leave Lane Studio's drawing alone, still clickable; `⇧W`); **Transit lines** ([routes as lines](Transit.md#lines-on-the-map)); **Walking and cycling routes** ([with their waymarks](Relations.md#routes)); **Brand logos** (a shop's logo in place of its marker from zoom 17: [`brand:wikidata=*`](https://wiki.openstreetmap.org/wiki/Key:brand:wikidata), its Wikidata logo (P8972 or P154) from Wikimedia Commons); **OpenStreetMap map when zoomed out** (fades in below zoom 16, not over a background that is already one) |
| Data Layers, Photo Overlays | iD's OSM data, notes, issues, custom data and street-level photos |
| Display Options, Imagery Offset | iD's brightness, contrast, sharpness and imagery offset |

The footer lists each hidden group as a chip (**Hidden:** Points (361) …); click one to show it again. Groups iD hides
while there are too many open the pane instead.

On iD's map, disused things ([`disused:*`](https://wiki.openstreetmap.org/wiki/Key:disused:)) are drawn faded and
abandoned ones ([`abandoned:*`](https://wiki.openstreetmap.org/wiki/Key:abandoned:)) faint, as they are still there.

### Level picker

While indoor features with levels are in view ([Simple Indoor Tagging](https://wiki.openstreetmap.org/wiki/Simple_Indoor_Tagging)),
a column of buttons at the map's top left picks one level, top first: only that level's rooms, areas, corridors, walls,
doors and entrances are drawn. It reads [`level`](https://wiki.openstreetmap.org/wiki/Key:level) lists and ranges
(`0;1`, `-2-32`), [`repeat_on`](https://wiki.openstreetmap.org/wiki/Key:repeat_on) and names each level by an
`indoor=level`'s [`level:ref`](https://wiki.openstreetmap.org/wiki/Key:level:ref). **All** shows every level.

## What's drawn

### Zoom levels

| Zoom | Drawn |
| --- | --- |
| below 16 | Nothing can be edited: the standard OpenStreetMap map fades in over the imagery from 16 to 15 |
| 17 | Lanes, pavements, footways, railways, mapped areas, brand logos |
| 18 | Lane lines, turn arrows, crossings, stop and give way lines, sleepers, parking bays; editing starts |
| 19 | Lane labels, painted words (STOP, BUS LANE), give way triangles, parking badges |

### Vertices

iD's grey points on ways show only where they matter: tagged nodes, way ends and where ways meet. Below zoom 18,
fences, hedges and other ways that aren't roads, railways or waterways show none. A selected way shows them all.

### Memory

Long sessions stay as quick as the start: once more than 400 areas of map data are loaded, those more than three
screens from the view are let go, and load again when you come back. Nothing you edited, deleted, selected or can
undo or redo is ever let go. The **Memory** info panel (`⌘I`, then `⌘⇧Y`, or under Data Layers in the Layers pane)
shows what is loaded, kept and let go.

## See also

- [Lanes](Lanes.md)
- [Shape tools](Shape-Tools.md)
- [Reporting](Reporting.md)
