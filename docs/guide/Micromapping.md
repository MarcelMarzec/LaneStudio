---
title: Micromapping
mode: Every mode
keys: [amenity=parking_space, amenity=loading_dock, capacity]
wiki: [Tag:amenity=parking_space, Tag:amenity=loading_dock]
---

Parking areas, parking spaces, loading docks and copies: many small features drawn, tagged and numbered at once.

![Single parking spaces for HGVs being added beside a street, with their kind, operator and number on the left](../img/guide/micromapping-light.webp)

## How to use

1. Pick a tool beside the map. Duplicate and Align are in the bar at the bottom once something is selected.
2. Say on the left what you are adding: its kind, operator and other tags. They stay set for the next one.
3. Click or drag, as the tables below say. `Enter` adds a row, as one undo step.

### Car parks

| Tool | How |
| --- | --- |
| Parking area | Click two opposite corners, or pick **Corner by corner**. Set `operator`, `access`, `hgv`, `goods` and more first |
| Parking spaces, one at a time | Click: it settles against the last space, a road or a wall. `[` and `]` turn it, `Alt` puts it anywhere |
| Parking spaces, a row | Click the start, the end, then the side. On an aisle it follows the edge |
| Fill with spaces | Select a car park: fills both sides of every aisle |
| Terrace | Select a car park without aisles: cuts it into a row of spaces |
| Mark spaces and docks | Click those already there to set their kind, number or tags |
| Count into capacity | Select a car park: sets `capacity`, `capacity:disabled` and the rest |

- **What they are for** takes several kinds: HGV and Delivery make `parking_space=hgv;delivery`. LGV or van is `goods=designated`.
- Spaces stand at 90°, 60°, 45° or parallel, at the country's size, or 3.5 by 17 m for HGVs. Hold `Shift` and drag from front to back to draw one.
- Rows leave gaps at driveways, paths and buildings. The wheel, `[` and `]` set how many.

### Docks

| Add | How |
| --- | --- |
| One at a time | Click a building's wall |
| A row | Click a wall: the docks go between the corners or nodes either side. Drag for part of a wall, or past its nodes |

- **A parking space in front of each** adds the `amenity=parking_space` a vehicle stands in, out from the wall. Click a dock already there to add its space.
- **A parking area round the row** draws the `amenity=parking` they are in, with its `capacity`. Where there is a car park already, they go in that.
- The spaces and the area have their own tags, and the docks' operator.

Each dock is an `amenity=loading_dock`, or **One point for all of them** with `capacity`. Operator, door, platform height, size and weight limits, `hgv`, `goods` and
`access` go on each.

### Numbers

- **Next number** is the first one, such as `1`, `L6F-09` or `A`. **Then count** adds 1 or 2, or takes 1 or 2 off, each time.
- A dock's number is its `ref`. A space's is `name` when it is painted there, or `ref` when it is the operator's own.
- Docks or spaces selected have **Number up by one** and **Number down by one** in the bar at the bottom.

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
| `amenity=parking`, `amenity=parking_space` | Documented | The car park, and each space with its `name` or `ref` |
| `parking_space`, `capacity`, `capacity:disabled` | Documented | What a space is for, and how many |
| `goods=designated` | Documented | On a space, one for LGVs and vans: `parking_space` has no value for them |
| `amenity=loading_dock`, `door`, `maxheight` | Documented | A dock, its door and limits |
