---
title: Shape tools
mode: Every mode
---

Draw and reshape buildings, curves and roads, in any mode.

![A road selected: the strip of drawing tools beside the map, and the bar of tools that work on it](../img/guide/shape-tools-light.webp)

## How to use

1. Click the tool's icon beside the map, or press its key. Terrace, Create junction and Scale are in the bar at the bottom once
   something they work on is selected.
2. Click or drag. The footer says what comes next.
3. `Esc` goes back to the mode you were in.

### Drawing

| Tool | Key | How |
| --- | --- | --- |
| Building | `Q` | Click two opposite corners. It lines up with what is near; `Alt` for north, `Shift` for a third click that turns it |
| Arc | | Click the start and end, bend it, click |
| Circle | `O` | Click the centre, then the edge. The wheel sets how many nodes |
| Smooth curve | `C` | Click the points it passes through. `Enter` finishes, `Backspace` takes one back |

A letter that is iD's too does iD's job where that fits what is selected.

Arcs and curves join a road you start or end on, and a building's corners the buildings you click. Pick what they are in the sidebar.

### Snapping

With snapping on, what you draw or drag joins the points and lines it reaches: the two share a node and move together from then
on. Elsewhere it settles square, parallel or in line with what is near; dashed lines show why.

- **Turn it off or on**: `K`, the magnet above the drawing tools, or **Snapping on** in the bar along the bottom. All three work half way
  through a line.
- **Off**: points go exactly where you put them and join nothing. The magnet is struck through and the bar says **Snapping off** in
  orange.
- **For a moment**: hold `Alt` for the other way.
- It is on again each time you open the editor.
- Features that are hidden (boundaries, at first) can't be joined to: show them in **Layers**.

### Editing

| Tool | Key | How |
| --- | --- | --- |
| Improve way | `F` | Click where the nearest node should be. `Ctrl` adds one, `Ctrl`+`Alt` removes one |
| Fillet corner | | Drag a corner inward to round it |
| Extrude | `E` | Drag a side outward. `Ctrl` moves it, `Alt` makes a new way |
| Split here | `X` | Drag along a road to split out that stretch, or click to split once |
| Terrace | | Cuts a building into 2 to 50, numbered with `addr:housenumber`, or a car park into spaces |
| Create junction | | Joins the selected ways where they cross on the same level |
| Scale | | Move to resize, then click. `Shift` for steps of 5% |

Each edit is one undo step, and ids, tags and relations are kept.

## See also

- [Micromapping](Micromapping.md)
- [Menu and search](Menu-And-Search.md)
