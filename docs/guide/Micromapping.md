---
title: Micromapping
mode: Every mode
keys: [amenity=parking_space, amenity=loading_dock, capacity]
wiki: [Tag:amenity=parking_space, Tag:amenity=loading_dock]
---

Parking spaces, docks and rows: many small features drawn, numbered and lined up at once.

![The strip of tools beside a street, with Row of spaces pointed at](../img/guide/micromapping-light.webp)

## How to use

1. Pick a tool beside the map. Duplicate and Align are in the bar at the bottom once something is selected.
2. Click or drag, as the tables below say.
3. The wheel, `[` and `]` set how many. Each row is one undo step.

### Car parks

| Tool | How |
| --- | --- |
| Row of spaces | Click the start, the end, then the side. On an aisle it follows the edge |
| Fill with spaces | Select a car park: fills both sides of every aisle |
| Mark spaces | Click spaces to set `parking_space` (`disabled`, `parent`, `charging`…). **Number** counts up in `name` |
| Count into capacity | Select a car park: sets `capacity`, `capacity:disabled` and the rest |

- Spaces stand at 90°, 60°, 45° or parallel, at the country's size. Hold `Shift` to drag the length.
- Rows leave gaps at driveways, paths and buildings.
- **First painted number** counts up along the row (`1`, `L6F-09`, `A`).

### Docks along a wall

Click a building's side, or drag along part of it, then `Enter`. Each dock is an `amenity=loading_dock` numbered with `ref`, or
**One point for all of them** with `capacity`. Doors and limits go on each: `door`, `door:height`, `door:width`,
`dock:height`, `maxheight`, `maxlength`, `maxweight`.

### Copies, and lining up

| Tool | How |
| --- | --- |
| Duplicate in a row | Move to set the spacing, then click. **Count up** numbers `name`, `ref` and `addr:housenumber` |
| Align and space | Lines the rest up with the first feature selected. Not for roads or railways |

### Snapping guides

As you draw, points settle square, parallel or in line with what is near; dashed lines show why. Hold `Alt` to turn this off.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `amenity=parking`, `amenity=parking_space` | Documented | The car park, and each space |
| `parking_space`, `capacity`, `capacity:disabled` | Documented | What a space is for, and how many |
| `amenity=loading_dock`, `door`, `maxheight` | Documented | A dock, its door and limits |
