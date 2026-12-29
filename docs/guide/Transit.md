---
title: Transit
mode: Transit (⇧T)
keys: [type=route, route=bus, public_transport, route_ref]
wiki: [Public transport, Relation:route master]
---

Bus, tram, train and ferry routes: seen as lines on the map, and made by clicking their stops.

![The Transit mode, with the lines and stops in view listed in the sidebar](../img/guide/transit-light.webp)

## How to use

A route is one direction of a line ([version 2](https://wiki.openstreetmap.org/wiki/Public_transport#Service_routes)): its
stops in order, then the ways it runs along. Press `⇧T` for the Transit mode, then make one for each direction:

1. **New route ▾**: bus, tram, underground, train or ferry.
2. Click its stops in the order they are served. From the second on, the ways between are added too.
3. `Esc` when done, then fill in its number, operator, `from` and `to`.
4. **Check**.

### The mode's tools

| Tool | What it does |
| --- | --- |
| Show lines | Draws the lines, dims the rest of the map, and hides buildings, nature and land use |
| Add stops | Click a stop, or an empty place for a new one (`public_transport=platform`, with `highway=bus_stop` for buses). Click a stop in the route to take it out |
| Add ways | Click a road or track further on: the route goes there by those between. `Shift` adds only the one clicked |
| Sort | Stops first, in the order they are passed, then the ways end to end |
| Check | Opens the route at what is wrong with it, or says it is right |
| Route master | Puts the line's routes (same number, network and operator, sharing a stop or way), or those selected, in one [`type=route_master`](https://wiki.openstreetmap.org/wiki/Relation:route_master) |
| Stop area | Puts the stops selected, or the one selected and those of its name within 200 m, in one [stop area](https://wiki.openstreetmap.org/wiki/Tag:public_transport=stop_area) |

- The way found is the quickest its vehicle may use: one-way roads, access and turn restrictions for buses, tracks of
  the right kind for the rest. It passes a stop on the side traffic keeps to, unless that is much longer.
- A road the route leaves part way along is split there, and the other relations it is in are kept right.
- Where no way is found, only the stop is added. A road may be missing, not loaded, or tagged as closed to buses.

### Fields of a stop

In **Add field** on a stop: **Lines on the Sign** (`route_ref`), **Stop Layout**
([`bus_stop:type`](https://wiki.openstreetmap.org/wiki/Proposal:Key:bus_stop:type), a draft proposal) and **Timetable
Stop ID** ([`gtfs:stop_id`](https://wiki.openstreetmap.org/wiki/Key:gtfs:stop_id)). A route has **Timetable Route ID**
([`gtfs:route_id`](https://wiki.openstreetmap.org/wiki/Key:gtfs:route_id)) and **Timetable Trip ID**
([`gtfs:trip_id:sample`](https://wiki.openstreetmap.org/wiki/Key:gtfs:trip_id:sample)).

## What's drawn

### Lines on the map

**Show lines**, or **Transit lines** in the Layers pane, draws every bus, tram, train
and ferry route ([`type=route`](https://wiki.openstreetmap.org/wiki/Relation:route)) as a transit map does:

- Lines sharing a street run side by side, in the order that makes them cross least where they part.
- Both directions and all variants of a number are one line: the routes of one `type=route_master`, or with the same
  `ref` and `network` (else `operator`).
- A line has its route's [`colour`](https://wiki.openstreetmap.org/wiki/Key:colour), or its kind's where none is tagged.
- A white bar crosses the lines that call at a stop.
- Badges give each line's `ref`, where it ends and along the way. Click one to open the line.
- The route that is open is drawn even with the layer off, over the others; a route master shows all its routes.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| [`type=route`](https://wiki.openstreetmap.org/wiki/Tag:type=route), [`type=route_master`](https://wiki.openstreetmap.org/wiki/Key:type) | Documented | A line's directions, and the line |
| [`ref`](https://wiki.openstreetmap.org/wiki/Key:ref), [`network`](https://wiki.openstreetmap.org/wiki/Key:network), [`operator`](https://wiki.openstreetmap.org/wiki/Key:operator), [`colour`](https://wiki.openstreetmap.org/wiki/Key:colour) | Documented | What a line is called, and its colour |
| [`public_transport=platform`](https://wiki.openstreetmap.org/wiki/Tag:public_transport=platform), [`public_transport=stop_position`](https://wiki.openstreetmap.org/wiki/Tag:public_transport=stop_position), [`highway=bus_stop`](https://wiki.openstreetmap.org/wiki/Tag:highway=bus_stop) | Documented | Its stops |
| [`public_transport=stop_area`](https://wiki.openstreetmap.org/wiki/Tag:public_transport=stop_area) | Documented | Stops that belong together |
| [`route_ref`](https://wiki.openstreetmap.org/wiki/Key:route_ref), [`gtfs:stop_id`](https://wiki.openstreetmap.org/wiki/Key:gtfs:stop_id), [`gtfs:route_id`](https://wiki.openstreetmap.org/wiki/Key:gtfs:route_id) | Documented | What a stop's sign says, and timetable numbers |
| [`bus_stop:type`](https://wiki.openstreetmap.org/wiki/Proposal:Key:bus_stop:type) | Proposed | A stop's layout |

### Checks

The Relations rule checks routes tagged
[`public_transport:version=2`](https://wiki.openstreetmap.org/wiki/Key:public_transport:version) as the wiki asks, with
the tests of JOSM's [PT_Assistant](https://wiki.openstreetmap.org/wiki/JOSM/Plugins/PT_Assistant). Buses on demand
(`bus=on_demand`) have no fixed way and are left out.

| Check | Fix |
| --- | --- |
| No stops; stops listed after the ways, or not in the order they are passed | —; Sort |
| `forward` or `backward` roles, which one direction doesn't need | Take them off |
| A stop position whose role isn't `stop`, a platform whose role isn't `platform` | The right role |
| A stop that isn't tagged as one; a stop position not on a road or track | — |
| A `public_transport=platform` that is a point of the road | Make it a stop position |
| A stop the route doesn't pass | — |
| A stop whose [`route_ref`](https://wiki.openstreetmap.org/wiki/Key:route_ref) lacks the route's number | Add it |
| A way its vehicle can't use, one being built, or a one-way road gone along the wrong way | — |
| Ways that go on before the first stop or past the last | Split the way there, or take it out |
| A first or last stop that isn't on the first or last way | — |
| `from` or `to` naming another of its stops | — |
| Ways that don't meet | Sort, or add the one way between them |
| `fixme:relation=order members` | Sort, and take the tag off |

Not checked, as the wiki doesn't ask for them: a stop position for every platform, and a stop area for every stop.
PT_Assistant's tests against timetables and GPX tracks need data Lane Studio doesn't have.
