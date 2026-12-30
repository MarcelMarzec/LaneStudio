---
title: Shape tools
mode: Every mode
---

Draw and reshape buildings, curves and roads, in any mode.

![The Shape menu open, at the right of the tool row](../img/guide/shape-tools-light.webp)

## How to use

1. Open **Draw**, **Shape**, **Split** or **Arrange** at the right of the tool row, or press the tool's key.
2. Click or drag. The footer says what comes next.
3. `Esc` goes back to the mode you were in.

### Drawing

| Tool | Key | How |
| --- | --- | --- |
| Building | `⇧B` | Click two opposite corners. It lines up with what is near; `Alt` for north, `Shift` for a third click that turns it |
| Arc | `⇧V` | Click the start and end, bend it, click |
| Circle | `⇧Q` | Click the centre, then the edge. The wheel sets how many nodes |
| Smooth curve | `⇧N` | Click the points it passes through. `Enter` finishes, `Backspace` takes one back |

Arcs and curves join a road you start or end on. Pick what they are in the sidebar.

### Editing

| Tool | Key | How |
| --- | --- | --- |
| Improve way | `⇧I` | Click where the nearest node should be. `Ctrl` adds one, `Ctrl`+`Alt` removes one |
| Fillet corner | `⇧F` | Drag a corner inward to round it |
| Extrude | `⇧E` | Drag a side outward. `Ctrl` moves it, `Alt` makes a new way |
| Split here | `⇧X` | Drag along a road to split out that stretch, or click to split once |
| Terrace | `⇧Y` | Cuts a building into 2 to 50, numbered with `addr:housenumber`, or a car park into spaces |
| Create junction | `⇧Z` | Joins the selected ways where they cross on the same level |
| Scale | `⌥⇧P` | Move to resize, then click. `Shift` for steps of 5% |

Each edit is one undo step, and ids, tags and relations are kept.

## See also

- [Micromapping](Micromapping.md)
- [Menu and search](Menu-And-Search.md)
