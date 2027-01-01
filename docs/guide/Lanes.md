---
title: Lanes
mode: Lanes (4)
zoom: 16 (lines and arrows from 18, labels from 19)
keys: [lanes, turn:lanes, change:lanes, width:lanes, placement]
wiki: [Lanes, Key:lanes, Key:turn, Proposal:Placement]
---

Every lane is drawn where its tags put it, at its width. Click one to edit it.

![A large signalled junction drawn lane by lane, with turn arrows and stop lines](../img/guide/lanes.webp)

## How to use

1. Select a road, then click a lane on the map or in the sidebar. `Shift`-click adds lanes; `[` and `]` step across.
2. Set its fields. **Add field** has the rest.
3. To change many lanes, press `4`, pick **Paint** and what to paint, and click lanes.
4. `Delete` removes the selected lanes, never the road.

### Lanes mode

| Tool | Does |
| --- | --- |
| Select lanes | Click lanes to edit them |
| Paint | Pick a lane type, arrows, a line or a value, then click lanes. The panel says what a click does |
| Width | Drag lane lines and kerbs, or type widths, from zoom 18 (see [Widths](#widths)) |
| Place | Drag the lanes onto the imagery (`placement`) |
| Add lane, Remove lane | Beside the selected lane, or on the right |
| Lane section here | Splits the road where its lanes change |

`Esc` lets go of a tool. Lanes are joined across junctions in [Connectivity](Connectivity.md).

### A lane's fields

- **Always shown**: direction, arrows, lane change, speed limit, type, access, width, position, and any other `*:lanes` tag.
- **In Add field**: minimum speed, direction sign (from the start on main roads), size and weight limits, surface, width at
  each end, toll and payment.
- **At times**: rules such as `no @ (Mo-Fr 07:00-10:00)` for access and speed ([Times and conditions](Times-And-Conditions.md)).
- **Lines**: click a line between lanes to cycle dashed, solid and crossable one way (`change:lanes`), or use **Paint**: the line
  a click changes lights up. **Solid on one side** is solid for the traffic on the side you click.
- **Share a lane**: the address keeps the selection (`#id=w108897351&lane=1,2`), counted from the left.

### An example

A two-way road with a right-turn lane, its way drawn down the centre line:

```tags
highway=primary
lanes=3
lanes:forward=2
lanes:backward=1
turn:lanes:forward=left;through|right
placement:forward=right_of:2
```

## What's drawn

### Lane types

| Drawn as | Tags |
| --- | --- |
| Bus lane (red) | `bus:lanes=designated`, `highway=busway`, `bus_guideway` |
| Taxi, PSV lane (amber) | `taxi:lanes`, `psv:lanes` |
| HOV lane (small diamonds) | `hov:lanes` |
| Cycle lane (green) | `bicycle:lanes=designated`, `cycleway:lanes=lane` |
| Pedestrian lane (sand) | `foot:lanes` |
| Variable lane (amber stripes) | `access:lanes=variable` |
| No access (white stripes) | `access:lanes=no`, `motor_vehicle:lanes=no`, open to nobody else |

- A lane closed to general traffic but open to one kind (`access:lanes=no` and `bus:lanes=yes`) counts as theirs.
- `surface:colour` and `surface:colour:lanes` show in their colour.
- In Great Britain, BUS LANE, BUS STOP and cycle symbols are painted (`cycleway=share_busway`, `cycleway=shared_lane` too).

### No `lanes` tag

Two lanes, or one on a one-way road. One lane both ways on a track, a driveway or other minor `service=*`, and a service road
that is `narrow=yes` or under 4.5 m.

### Turn arrows

- From `turn:lanes`. A blank value takes `turn:bus:lanes` (or psv, taxi, bicycle), then the road's own `turn`.
- `merge_to_left` and `merge_to_right` mark a lane that ends.
- **More turn arrows** has `slide_left|right` (the lane shifts over) and `next_left|right` (turn at the junction after).
- One-way roads have small direction arrows.
- Arrows stand behind the stop line and repeat along the approach. `left;through` is one arrow with two heads.

### Lines between lanes

| Line | Tags |
| --- | --- |
| Dashed, or solid where crossing is banned | `change:lanes` (fainter when untagged) |
| Double solid centre line | `overtaking=no` |
| Solid on one side | `overtaking=forward\|backward`, `overtaking:forward\|backward=no` |
| Hazard warning line | `overtaking=caution` |
| The centre line as painted | `divider=dashed_line\|solid_line\|double_solid_line\|no` |
| None | `lane_markings=no`, or no `lanes` tag |

Click a side of the centre line to ban or allow overtaking there.

Lines are the same size on screen in every country and at every zoom. The country decides the rest: yellow between directions in
the United States, yellow edge lines in Ireland, and one or two give way lines. The **Region** pane lists its rules' real sizes.

### Labels (zoom 19)

- **Each lane**: its destination and sign, speed limit, HGV rules, size and weight limits, and tolls.
- **The middle lane**: the road's HGV limit, advised speed and HGV overtaking ban.
- **The road's `ref`**: [plates in its country's style](Signs.md#road-numbers), from zoom 16.

### Contraflow lanes

Tag a bus lane against a one-way road as the [Bus lanes](https://wiki.openstreetmap.org/wiki/Bus_lanes) page shows: `oneway=yes`,
`oneway:bus=no`, `lanes:forward`, `lanes:backward` and `bus:lanes:backward=designated`. `oneway:psv=no` and
`lanes:psv:backward=1` are read too. Without a type, the lane is drawn as a bus or PSV lane.

### Values counting cycle lanes

`lanes` counts motor traffic only. A `*:lanes` tag with extra values for lanes marked `cycleway:lanes=lane` is read past them,
and kept as tagged.

### Widths

- `width`, `width:carriageway` and `est_width` are **kerb to kerb**, with cycle lanes and parking inside.
- Lanes share what `width:lanes` leaves.
- **Different at each end**, in the Width tool, gives the road and its lanes a width at the start (S) and the end (E) of the way.
  They change evenly between, and a lane of `0` opens from nothing: `width:lanes:end=||0` closes the third.
- To widen part of a road, split it there first (**Lane section here**).
- A kerb dragged near a mapped one snaps to it, unless [snapping](Shape-Tools.md#snapping) is off.
- Untagged lanes: 3.65 m on motorways, trunk and primary roads, 3.5 m secondary, 3.25 m tertiary and unclassified, 2.75 m
  residential and service, 2.4 m living streets. Guessed edges are fainter.

### Where the way is on the road (placement)

The way runs down the middle of the road unless `placement` says otherwise. The orange line in **Lanes along the road** shows
where: drag its handle and it snaps to lane edges and middles. **Different at each end** gives it two handles.

| Tag | The way runs |
| --- | --- |
| `placement=middle_of:2` | Down the middle of lane 2 |
| `placement=left_of:1`, `right_of:1` | Along an edge of lane 1 |
| `placement:forward=left_of:1` | On a two-way road, counting only that direction's lanes |
| `placement=transition` | Across, between the roads at either end |
| `placement:start`, `placement:end` | Differently at each end |

Where it changes, the lanes move across gradually and a gained lane opens from nothing. Signs, crossings, names and road
numbers move with them.

Lanes count from the left, **looking along the way** (even with `oneway=-1`). Issues flags values that don't fit the road.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `lanes`, `lanes:forward`, `lanes:backward`, `lanes:both_ways` | Documented | How many lanes, each way |
| `turn:lanes`, `turn` | Documented | Arrows, and where lanes lead |
| `change:lanes`, `overtaking` | Documented | The lines |
| `width:lanes`, `width`, `width:carriageway` | Documented | Widths |
| `width:start`, `width:end`, `width:lanes:start`, `width:lanes:end` | Proposed | Widths at each end ([the proposal](https://wiki.openstreetmap.org/wiki/Proposal:Suffix_start_and_end)); a direction goes first (`width:lanes:forward:start`) |
| `placement` | Documented | Where the way runs |
| `bus:lanes`, `psv:lanes`, `bicycle:lanes`, `access:lanes` | Documented | Type and colour |
| `maxspeed:lanes`, `destination:lanes` | Documented | The label |
| `lane_markings=no` | Documented | No painted lines |

## Not drawn yet

- Values that hold at times (`bus:lanes:conditional`) colour the lane but aren't on its label.
- Turbo roundabouts have no raised dividers.

## See also

- [Junctions](Junctions.md)
- [Connectivity](Connectivity.md)
- [Checks](Checks.md)
