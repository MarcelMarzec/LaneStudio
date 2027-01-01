---
title: Transit
mode: Transit
keys: [type=route, route=bus, public_transport, route_ref]
wiki: [Public transport, Relation:route master]
---

Bus, tram, train and ferry routes: drawn as lines, and made by clicking their stops.

![The Transit mode, with the lines and stops in view listed in the sidebar](../img/guide/transit-light.webp)

## How to use

Make one route for each direction of a line:

1. Click **Transit** at the top and pick a kind under **New route ▾**.
2. Click its stops in order. The ways between are added for you.
3. Press `Esc`, then fill in its number, operator, `from` and `to`.
4. **Check**.

### The mode's tools

| Tool | Does |
| --- | --- |
| Show lines | Draws the lines and dims the map. On when the mode starts, and put back when it ends |
| Add stops | Click a stop, or an empty place for a new one. Click a stop in the route to remove it |
| Add ways | Click a road further on: the route goes there. `Shift` adds only that one |
| Sort | Stops first, then the ways end to end |
| Check | Opens the route at what is wrong |
| Route master | Joins a line's routes in one `type=route_master` |
| Stop area | Joins a stop's parts in one `public_transport=stop_area` |

The way found is the quickest the vehicle may use, and roads are split where the route leaves them. If none is found, only the
stop is added.

### Timetable fields

In **Add field**: `route_ref` (lines on the sign), `bus_stop:type`, `gtfs:stop_id`, `gtfs:route_id` and `gtfs:trip_id:sample`.

## What's drawn

### Lines on the map

- Click a line or a ringed stop to open it. Roads and their points can't be clicked in this mode.
- Lines on one street run side by side, crossing as little as possible.
- Both directions of a line are one, joined by `type=route_master`, or `ref` with `network` or `operator`.
- Each has its `colour`, a badge with its `ref`, and a white bar at its stops. Click a badge to open it.

**Transit lines** in the Layers pane keeps them on in every mode.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `type=route`, `type=route_master` | Documented | A line's directions, and the line |
| `ref`, `network`, `operator`, `colour` | Documented | Its name and colour |
| `public_transport=platform`, `public_transport=stop_position`, `highway=bus_stop` | Documented | Its stops |
| `public_transport=stop_area` | Documented | Stops that belong together |
| `route_ref`, `gtfs:stop_id`, `gtfs:route_id` | Documented | Signs and timetables |
| `bus_stop:type` | Proposed | A stop's layout |

### Checks

Routes tagged `public_transport:version=2` are checked as JOSM's
[PT_Assistant](https://wiki.openstreetmap.org/wiki/JOSM/Plugins/PT_Assistant) does, except `bus=on_demand`:

| Check | Fix |
| --- | --- |
| No stops, or in the wrong order; ways that don't meet | Sort, or add the missing way |
| Wrong roles; `forward` or `backward` | The right role, or none |
| A stop not tagged as one, off the road, or not passed | — |
| A platform that is a point of the road | Make it a stop position |
| `route_ref` without the route's number | Add it |
| A way the vehicle can't use | — |
| Ways past the first or last stop | Split or take out |
| `from` or `to` naming another stop | — |
| `fixme:relation=order members` | Sort |
