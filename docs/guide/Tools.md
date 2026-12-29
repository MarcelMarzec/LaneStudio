---
title: Tools
mode: Every mode
---

The panes on the right that explain what you see: the Map key, Why, Region and Route.

![The Map key pane open beside the map, naming each colour and line](../img/guide/tools-light.webp)

## How to use

1. Press `K` for the **Map key**: every colour, line, symbol and surface on the map beside what it means.
2. Click **?** for **Why**, then point at a lane to see which tag each part of its drawing came from.
3. Click the country in the footer for **Region**, the rules the map is drawn by there.

### Why

- **Point at a lane**: where its count, direction, width, arrows and position came from, each with the tag it was read
  from (linked to its wiki page) or marked **guess** where no tag says.
- **Shade guesses**: lanes with a guessed count, width or position in amber.
- **Compare**: a divider across the map, with the way Lane Studio drew lanes before on its left and the way it draws them
  now on its right. Drag it, or use the arrow keys on it.
- **Place the way on the map**: with a road selected, a rail across it with a tick at every lane edge and middle the
  way line can be on ([`placement`](https://wiki.openstreetmap.org/wiki/Proposal:Placement)); drag the handle, click a
  tick, or use the arrow keys, Home and End; Delete takes the tag off. It writes the same tags as Position of the way.

### Region pane

The rules the map is drawn by where the map is: the country's side of the road, lane widths, each
painted line's width, marks and gaps, road number shields and the restriction signs it knows (Great Britain's from
the [UK sign table](https://wiki.openstreetmap.org/wiki/Road_signs_in_the_United_Kingdom)), the speeds the router
guesses by road class and the limit each road or zone type (`GB:nsl_single`, `DE:urban`) sets, and who may use a road with no access tags (no bicycles on motorways), each with its source. A
country with no profile yet says so and gets plain lines.

### Route pane

The Route mode's panel beside the map, so a route and its guidance stay in view while you select and edit
its roads.

### Proposed tags in the tag editor

The Tags list's key and value suggestions end with the keys and values proposals put forward for things on or beside
the street, after the documented ones, each marked **Proposed** with its proposal's status (draft, proposed, voting,
inactive); the tooltip names the proposal and links to it. They are only suggestions: no preset adds a proposed tag. Lane Studio's own lane and roadside drop-downs end with the
same proposed values, and the Lane tags check doesn't call a proposed `turn:lanes` value unknown.
The list is [Proposed tags](../tags/Tags-Proposed.md) (rendered and could be), rebuilt with Tag coverage.

## See also

- [Checks](Checks.md)
- [Reporting](Reporting.md)
