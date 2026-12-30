---
title: Getting started
zoom: '16'
wiki: [ID, Tagging for the renderer]
---

Lane Studio is iD, with the road drawn lane by lane.

![The editor: modes along the top, the sidebar on the left, the map with its lanes, and the Layers pane on the right with the icon buttons over its edge](../img/guide/getting-started-light.webp)

## How to use

1. Press `H` and **Start the walkthrough**. It takes a few minutes.
2. Zoom to 18 or closer on a road you know, and click a lane.
3. Pick a [mode](Modes.md) along the top, or press `⌘K` (Ctrl+K) and type what you want to do.
4. **Save** as in iD. Tag what is on the ground, not what makes the drawing look right.

### The screen

| Part | Holds |
| --- | --- |
| Along the top | The [modes](Modes.md), search, undo and **Save**. The mode's tools are over the map |
| Sidebar, on the left | The mode's panel and the roads in view; for a road, its [lanes](Lanes.md), [fields](Road-Fields.md) and tags |
| Panes, on the right | One at a time, from the icon buttons or a key: **Layers** (`B`), **Preferences** (`P`), **Map key** (`K`), **Why**, **Region** and **Route** ([Tools](Tools.md#region-pane)), then iD's |
| Right-click, `⌘K` | What can be done here, and [search](Menu-And-Search.md) |

Each field has a bin, undo and an **i** button. Rare fields are in **Add field**.

### Moves you didn't mean

When something goes 20 metres or more, or a very quick press moves a point, a bar over the map asks whether you meant it. Its old
place is dashed on the map.

- **Move back** undoes it.
- **Keep** leaves it, and doesn't ask about that feature again. Carrying on editing keeps it too.

### Settings (Preferences pane, `P`)

| Setting | Does |
| --- | --- |
| Server | Picks the map you edit ([Servers](Servers.md)) |
| Surface opacity | Fades roads, paths, water, the ground and buildings together: 35% by default. `W` hides lane surfaces altogether |
| Lane width | Draws lanes 0.5× to 1.5× as wide. Tags don't change |
| Map labels | **Yours** (your language), **English**, or **Local**, as signed there |
| Editing | Turns off asking about large or quick moves |
| Privacy | iD's third-party icons |
| About | What's new, and links ([OpenStreetMap wiki](https://wiki.openstreetmap.org/wiki/Lane_Studio), [forum](https://community.openstreetmap.org/t/introducing-lane-studio-a-visual-lane-editor-for-openstreetmap-built-on-id/150572)) |

### Layers pane (`B`)

| Section | Does |
| --- | --- |
| Backgrounds, Overlays | iD's imagery |
| View | **Everything**, **Streets**, **Transit** ([lines](Transit.md#lines-on-the-map)), **Rail and water**, or **Past and future** |
| Style Options | iD's area fill and highlighted edits |
| Map Features | iD's groups, and natural features, land use and gone features (`demolished:*`, `razed:*`, `removed:*`…) |
| Lane Studio | iD's lines under lanes (`⇧W`), transit lines, [walking and cycling routes](Relations.md#routes), brand logos (`brand:wikidata`), and OpenStreetMap's map when zoomed out |
| Data Layers, Photo Overlays | iD's notes, issues, custom data and photos |
| Display Options, Imagery Offset | iD's |

The footer shows each hidden group: click it to bring it back. `disused:*` things are faded and `abandoned:*` ones faint.

### Level picker

Where indoor levels are mapped ([Simple Indoor Tagging](https://wiki.openstreetmap.org/wiki/Simple_Indoor_Tagging)), buttons at
the top left show one level at a time, from `level`, `repeat_on` and `level:ref`.

## What's drawn

### Zoom levels

| Zoom | Drawn |
| --- | --- |
| Below 16 | OpenStreetMap's standard map |
| 17 | Lanes, pavements, railways, mapped areas |
| 18 | Lines, arrows, painted words, crossings, signs, badges and parking bays; editing starts |
| 19 | Labels, give way triangles, parking badges |
| 20 | What else a sign's or badge's tags say, written under it |

### Vertices

A way's points show only where they matter. Select the way to see them all.

### Memory

After more than 400 areas of map data, those furthest away are let go and load again when you return. Your edits never are. The
**Memory** panel (`⌘I`, then `⌘⇧Y`) shows what is held.

## See also

- [Lanes](Lanes.md)
- [Shape tools](Shape-Tools.md)
- [Reporting](Reporting.md)
