---
title: Relations
mode: Relations
keys: [type, route, network, osmc:symbol]
wiki: [Relation, Types of relation]
---

A relation ties features together: a bus route, a turn ban, the edge of a wood with a hole in it.

![The Relations mode, listing the relations in view by type](../img/guide/relations-light.webp)

## How to use

1. Click **Relations** at the top. The sidebar lists the relations in view: click one to open it.
2. To make one, select its features and pick a type under **New relation ▾**.
3. **Add on map**, then click members. `Esc` when done.
4. **Check gaps** finds where a route's ways don't meet. **Sort** puts them end to end.

### New relations

| Group | Types |
| --- | --- |
| Areas | [Area with holes or pieces](https://wiki.openstreetmap.org/wiki/Relation:multipolygon), [boundary](https://wiki.openstreetmap.org/wiki/Relation:boundary) |
| Routes | [Transport, walking, cycle, riding and road routes](https://wiki.openstreetmap.org/wiki/Relation:route), [route master](https://wiki.openstreetmap.org/wiki/Relation:route_master), [superroute](https://wiki.openstreetmap.org/wiki/Relation:superroute) |
| Stops | Stop area, stop area group (easier in [Transit](Transit.md)) |
| Junctions and signs | [Turn restriction](https://wiki.openstreetmap.org/wiki/Relation:restriction), [lane connections](https://wiki.openstreetmap.org/wiki/Relation:connectivity), [direction sign](https://wiki.openstreetmap.org/wiki/Relation:destination_sign), [camera](https://wiki.openstreetmap.org/wiki/Relation:enforcement), [traffic mirror](https://wiki.openstreetmap.org/wiki/Relation:traffic_mirror) |
| Other | [Site](https://wiki.openstreetmap.org/wiki/Relation:site), [river or stream](https://wiki.openstreetmap.org/wiki/Relation:waterway), or **Another type…** |

One that is greyed out says what to select first. For a turn, select the road from, then the road to.

### Members

The list and the map show the same numbers.

| To | Do |
| --- | --- |
| Change a role | Pick one: the wiki's roles for that type come first |
| Move a member | Drag its number, or `Alt` with `↑` `↓` |
| Take one out | The bin, or click it on the map |
| Add what is selected | **Add selected**, or the right-click menu |

An added feature goes where it fits in the order, with a role from its own tags.

### Order and gaps

- **Next gap** goes to each gap. *Meets the way before part way along* means a way needs splitting.
- **Sort** shows the new order first: **Apply order** or **Cancel**. It works on routes, areas, boundaries and rivers.
- **Load members** fetches members not on the map yet.

### Junctions and cameras

Each has a field with a row per role: **Pick**, then click the road or point.

| Relation | The field |
| --- | --- |
| Turn restriction | The ban, the turn, who it holds for (`restriction:hgv`), `except`, and [times](Times-And-Conditions.md) |
| Lane connections | A table of lanes. Dragging is easier, in Connect mode (`J`) |
| Camera | What it enforces, and the limit |
| Direction sign | The [sign builder](Direction-Signs.md) |

### Routes

- Every tag on the wiki's [list for routes](https://wiki.openstreetmap.org/wiki/Relation:route#Tags) has a field.
- **Waymark** (`osmc:symbol`): pick the background, figures and text from pictures.
- **Walking and cycling routes** in the Layers pane draws them with their waymarks. Click a badge to open one.
- Ways with the role `alternative`, `excursion`, `approach`, `connection` or `link` don't count as gaps.

## What's drawn

- The open relation's members, lit up and numbered.
- Walking, cycling and riding routes, in their colour with a waymark.
- Public transport, as [lines](Transit.md#lines-on-the-map).

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `type=route`, `route`, `network`, `ref` | Documented | A route, its kind and number |
| `type=route_master`, `type=superroute` | Documented | Routes gathered into one |
| `osmc:symbol` | Documented | A waymark |
| `type=multipolygon`, `type=boundary` | Documented | Areas with holes or pieces |
| `type=restriction`, `type=connectivity`, `type=enforcement`, `type=destination_sign` | Documented | Junctions, cameras and signs |
| `type=site`, `type=waterway`, `type=public_transport` | Documented | Sites, rivers and stops |

## See also

- [Transit](Transit.md)
- [Times and conditions](Times-And-Conditions.md)
- [Checks](Checks.md)
