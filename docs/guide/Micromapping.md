---
title: Micromapping
mode: Every mode
keys: [amenity=parking_space, amenity=loading_dock, capacity]
wiki: [Tag:amenity=parking_space, Tag:amenity=loading_dock]
---

Car parks, docks and rows: many small features drawn, numbered and lined up at once. Roads and lanes never move.

![The Draw menu open over a street, with its tools for car parks and docks](../img/guide/micromapping-light.webp)

## How to use

1. Open **Draw** or **Arrange** at the right of the tool row, in any mode, and pick a tool.
2. **Row of spaces**: click where the row starts and ends, then the side it is on.
3. **Docks along a wall**: drag along part of a building's side.
4. Each is one undo step.

### Car parks

Car parks stay one [`amenity=parking`](https://wiki.openstreetmap.org/wiki/Tag:amenity=parking) area, with an
[`amenity=parking_space`](https://wiki.openstreetmap.org/wiki/Tag:amenity=parking_space) area in it for each space.

| Tool | How |
| --- | --- |
| Row of spaces | Click where the row starts and ends, then the side it is on. On an aisle or road, it runs along its edge (both sides if you like); elsewhere, such as a kerb, along your line. With a road selected, it runs along all of it. The tool stays on for the next row. Also in Roadside, under **Parking** |
| Fill with spaces | With a car park selected: both sides of every aisle in it ([`service=parking_aisle`](https://wiki.openstreetmap.org/wiki/Tag:service=parking_aisle), else its other service roads) |
| Mark spaces | Click spaces to mark them ([`parking_space`](https://wiki.openstreetmap.org/wiki/Key:parking_space)`=disabled`, `parent`, `charging`, `delivery`, `motorcycle`, `staff`), again to unmark. **Number** writes the painted number in `name`, counting up |
| Count into capacity | With a car park selected: sets [`capacity`](https://wiki.openstreetmap.org/wiki/Key:capacity) to the spaces mapped in it, and `capacity:disabled`, `:parent`, `:charging`, `:women`, `:motorcycle` and `:bus` |

- **Spaces stand at** 90°, 60°, 45° or parallel. They start at the country's size: 2.4 × 4.8 m in the UK and Ireland
  (2 × 6 m parallel), 9 × 18 ft in the United States and Canada, 2.5 × 5 m elsewhere. Type another, or hold `Shift` to
  drag the length.
- The wheel, `[` and `]` or **Number of spaces** set how many. Rows leave gaps at driveways, paths, crossings, buildings
  and other spaces.
- **First painted number** counts up along the row (`1`, `L6F-09`, `A`), and on into the next.

### Docks along a wall

Click a building's side, or drag along part of it; the wheel, `[` and `]` set how many; `Enter` adds them. Each is an
[`amenity=loading_dock`](https://wiki.openstreetmap.org/wiki/Tag:amenity=loading_dock) point on the outline, numbered
with `ref` from the end you clicked. **One point for all of them** adds a single one with `capacity`. The door, platform
and vehicle limits typed go on every dock, and are kept for the next wall:
[`door`](https://wiki.openstreetmap.org/wiki/Key:door), `door:height`, `door:width`, `dock:height`, `maxheight`,
`maxlength`, `maxweight`.

### Copies, and lining up

| Tool | How |
| --- | --- |
| Duplicate in a row | Move to set how far apart, then click. Copies follow the feature's own sides and settle edge to edge, sharing nodes (not with `Alt`). **Count up** numbers `name`, `ref` and `addr:housenumber`; without it copies have no `ref` or house number |
| Align and space | Lines the selection up with the first feature selected, by an edge or the middle, with even gaps or even middles. Not for roads, railways or anything joined to something else |

### Snapping guides

While you draw a line, an area or a shape, the point settles where it is square or parallel to the last side, the nearest
road or building, in line with a building's side, on a lane's edge, or as far on as one of the last two sides. Dashed
lines show why. Hold `Alt` to draw without them.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| [`amenity=parking`](https://wiki.openstreetmap.org/wiki/Tag:amenity=parking), [`amenity=parking_space`](https://wiki.openstreetmap.org/wiki/Tag:amenity=parking_space) | Documented | The car park, and each space in it |
| [`parking_space`](https://wiki.openstreetmap.org/wiki/Key:parking_space), [`capacity`](https://wiki.openstreetmap.org/wiki/Key:capacity), [`capacity:disabled`](https://wiki.openstreetmap.org/wiki/Key:capacity:disabled) | Documented | What a space is for, and how many there are |
| [`amenity=loading_dock`](https://wiki.openstreetmap.org/wiki/Tag:amenity=loading_dock), [`door`](https://wiki.openstreetmap.org/wiki/Key:door), [`maxheight`](https://wiki.openstreetmap.org/wiki/Key:maxheight) | Documented | A dock, its door and its limits |
