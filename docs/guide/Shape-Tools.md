---
title: Shape tools
mode: Every mode
---

Tools for drawing and reshaping buildings, curves and roads, the same in every mode.

![The Shape menu open, at the right of the tool row](../img/guide/shape-tools-light.webp)

## How to use

1. Open **Draw**, **Shape**, **Split** or **Arrange** at the right of the tool row, or press the tool's key.
2. Click or drag on the map; the footer says what comes next. `Esc` lets go.
3. The mode you were in, its colours and the value picked are still there after.

### Drawing

| Tool | Key | How |
| --- | --- | --- |
| Building | `⇧B` | Click two opposite corners. It lines up with the nearest road or building; hold `Alt` for north, or `Shift` for a third click that turns it. Tagged `building=yes`, or as the building preset used last |
| Arc | `⇧V` | Click the start and the end, move to bend it, click |
| Circle | `⇧Q` | Click the centre, then the edge. The wheel, `[` and `]` set how many nodes (3 to 360) |
| Smooth curve | `⇧N` | Click the points it passes through; drag from one to set how the curve leaves it. Click the last point again (or `Enter`) to finish, the first to close it; `Backspace` takes one back |

An arc or curve started, ended or clicked on a road or node joins it (not with `Alt`). Arcs, circles and curves have no
tags of their own: pick what they are in the sidebar.

### Editing

| Tool | Key | How |
| --- | --- | --- |
| Improve way | `⇧I` | With a way selected, click where its nearest node should be. `Ctrl` adds a node, `Ctrl`+`Alt` takes one away, `Shift` keeps the same node |
| Fillet corner | `⇧F` | Drag a corner inward: it becomes an arc touching both sides, never past the shorter one. At a junction, only the corner dragged |
| Extrude | `⇧E` | Drag a side square to itself: near a corner, the part from the corner to there (an L or a notch); from the middle, all of it. `Ctrl` moves the side, `Alt` makes a new way |
| Split here | `⇧X` | Drag along a road to split out that stretch. In Speed, Limits and Access it takes the value picked, in one undo step. A click splits the road once |
| Terrace | `⇧Y` | Cuts a building with four corners into 2 to 50 strips that share walls, numbered with `addr:housenumber` if you give the first number. A car park (`amenity=parking`) gets `amenity=parking_space` strips inside it |
| Create junction | `⇧Z` | Joins the selected ways where they cross without a shared node; bridges, tunnels and other layers are left alone |
| Scale | `⌥⇧P` | Move to resize the selection about its centre, then click; `Shift` goes in steps of 5% |

- Every edit is one undo step. Ways and nodes keep their ids, history, tags and places in relations.
- A node that has tags, or that another way uses, is not taken away.

## See also

- [Micromapping](Micromapping.md)
- [Menu and search](Menu-And-Search.md)
