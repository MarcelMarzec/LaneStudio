---
title: Junctions
mode: Connect (⇧C)
zoom: '16'
keys: [junction, highway=traffic_signals, highway=stop, highway=give_way, connectivity]
wiki: [Junctions, Tag:junction=roundabout, Key:destination]
---

A junction's surface, stop lines and the paths lanes take across it are worked out from the roads that meet there. Nothing drawn here writes tags.

![The Magic Roundabout in Swindon: five mini-roundabouts round a central ring, each lane led round to its exit](../img/guide/junctions.webp)

## How to use

1. Select a junction's node to see its **Lane connections**: which lane leads into which, and why.
2. If a lane leads the wrong way, check its turn arrows, then connect it in the
   [Connect mode](Connectivity.md) (`⇧C`).
3. Select a road for what follows it: **Look ahead**, **Along the road**, or **Roundabout** on a ring.
4. Set what stops the traffic with **Stop line**, **Give way** or **Signals** in the
   [Markings mode](Crossings-And-Markings.md) (`⇧M`).

### Roundabouts

Selecting a ring segment shows the whole ring, a **turbo** toggle for that segment ([`roundabout=turbo`](https://wiki.openstreetmap.org/wiki/Tag:roundabout=turbo),
`change:lanes=no|no`), the segments still untagged, and the turn restrictions against the six a standard turbo
roundabout needs. Routes leave a roundabout only by the exits the entry lane's arrows point to.

**Section roundabout** splits the ring so each part can carry its own lanes,
as the wiki says to: at every arm, at exits only, or only where it is split already. It lists what happens to each
relation first (a route keeps only the sections it travels, in order; a turn restriction moves to the section beside
its via; others get every section), then **Section it** does it all in one undo and selects the first section.
On a sectioned ring, **Ring sections** says which section this is in travel order, with **Previous section**,
**Next section**, **Same as previous** (that section's lanes and `turn:lanes` copied on) and **Join sections**, which
merges neighbouring sections whose tags and relations all match back into one way.

### Along the road

- **Trace road area** adds the road's carriageway as drawn, round its outer lanes between the junctions, as an
  [`area:highway`](https://wiki.openstreetmap.org/wiki/Key:area:highway) area with the road's own type, and selects it: check it against the imagery before saving.
- On a road drawn as more than one way between junctions, **Select the whole road** selects every way from junction
  to junction, and **Same lanes along the road** sets the selected way's lanes on all of them as one undo (lane
  counts and lane tags, turned to each way's direction; turn arrows and destinations stay with each way). A one-way
  way on a two-way road, or the other way about, is left as it is.

### Look ahead

The roads the selected road leads on to (1 to 10, highlighted on the map), each with its lanes and distance; the
exits at its end (a roundabout's numbered) with a suggested turn and the exit's sign text, written to the selected
lanes only when you click **Turn** or **Destination**; and **Copy lanes to the next road** (lane counts and lane
tags, not turns or destinations).

### Junction field

**Junction** (in "Add field" on a road, in place of iD's) sets [`junction=*`](https://wiki.openstreetmap.org/wiki/Key:junction):
the wiki's `roundabout`, `circular` and `jughandle` first, then values proposals put forward, marked **Proposed** with a
link to the proposal; on a roundabout, its shape too. Each pick changes only its own tag.

| Proposed | Values |
| --- | --- |
| [Junction=intersection](https://wiki.openstreetmap.org/wiki/Proposal:Junction=intersection) | `intersection`: a road inside an intersection; its ends are drawn as one junction |
| [Junction](https://wiki.openstreetmap.org/wiki/Proposal:Junction) (draft) | `slip`, `ramp`, `onramp`, `offramp`, `traffic_circle`, `raindrop`, `braid`, `weave`, `racket`, `leaf` |
| [Roundabout details](https://wiki.openstreetmap.org/wiki/Proposal:Roundabout_details) (draft) | `roundabout:shape=circle\|oval\|dogbone\|square` |

### Line per lane (proposed)

On a selected stop, give way or signals node on one road, **Line per lane** (marked Proposed) says which lanes of the
traffic it faces stop at its line: `stop:lanes=yes|no`, `give_way:lanes=yes|no` or
`traffic_signals:lanes=signal|continuous_green`, lanes from the left, driving
([draft proposal](https://wiki.openstreetmap.org/wiki/Proposal:Per-lane_or_vehicle-based_priority_and_signal_control)).
On a two-way road the node needs `direction=forward|backward`. The line is left off the lanes freed,
read from the node or the junction node up to 30 m back, with or without `:forward`/`:backward`.

## What's drawn

### The junction

- **One junction or several.** Nodes are taken as one junction where the roads' widths overlap, where a road crosses both
  halves of a dual carriageway, where signals stand close together, along a turn restriction's via way, and round a small
  roundabout.
- **Its surface** joins the mouths of the roads meeting there. The kerb and the pavement run round each corner in one curve. It is made of what
  its biggest roads are (`surface=*`).
- **Lane dividers** carry on across it where a road runs straight through with nothing to stop for. Turning lanes have a
  faint dotted line on each side, from zoom 18.
- **Round a roundabout** the dividers follow the ring, past the roads that join it.
- **Which lane leads where** is drawn as lines only in the [Connect mode](Connectivity.md) and when a junction is
  selected.
- **Which exit a lane leads to** comes from a [`type=connectivity`](https://wiki.openstreetmap.org/wiki/Relation:connectivity)
  relation, else `turn:lanes`, else a guess that shares the exits out from left to right. A turn restriction, one-way road or
  closed road takes an exit away.
- **Where one road runs into another**, their lanes line up: a lane gained opens beside its neighbour and a lane lost closes
  into it, over a distance. On a two-way road each direction's lanes join their own: a turn lane opens by the middle line
  unless its arrow turns towards the kerb. A road with `placement` stays where it is mapped.
- A road drawn inside a mapped carriageway area
  ([`area:highway=*`](https://wiki.openstreetmap.org/wiki/Key:area:highway)) is fitted to its outline.

### Stop and give way lines

The line across each approach is what its traffic stops for. The country's rules say how many lines a give way has:

| Tagged | Line (Great Britain) |
| --- | --- |
| [`highway=traffic_signals`](https://wiki.openstreetmap.org/wiki/Tag:highway=traffic_signals) or [`highway=stop`](https://wiki.openstreetmap.org/wiki/Tag:highway=stop) up to 30 m back, facing the traffic (`traffic_signals:direction`, `stop:direction`, `give_way:direction`, else `direction`), or on the junction node | Stop line: continuous |
| [`highway=give_way`](https://wiki.openstreetmap.org/wiki/Tag:highway=give_way) the same way, a mini-roundabout, or entering a roundabout's ring | Give way: two broken lines, and at a `give_way` node a triangle in each lane |
| `highway=stop` with [`stop=minor`](https://wiki.openstreetmap.org/wiki/Key:stop) on the junction node | Stop lines on the lesser roads only |
| Nothing | No line |

### Mini-roundabouts and turning heads

- [`highway=mini_roundabout`](https://wiki.openstreetmap.org/wiki/Tag:highway=mini_roundabout): a circular carriageway ([`diameter=*`](https://wiki.openstreetmap.org/wiki/Key:diameter) or from the roads), the white disc, and a give way
  line on each approach unless one is mapped.
- [`highway=turning_circle|turning_loop`](https://wiki.openstreetmap.org/wiki/Key:highway): the road flares into the head ([`turning_circle=circle|oval|square|hammer|knuckle`](https://wiki.openstreetmap.org/wiki/Key:turning_circle),
  sized by `diameter=*` or twice the road's width), kerb and pavement carried round.
- Mapped areas (`area:highway=turning_circle`, a junction area) replace the drawn head or box, with no kerb or
  pavement of the drawn head inside; the road leading in is drawn up to the area's edge.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| [`junction=roundabout`](https://wiki.openstreetmap.org/wiki/Tag:junction=roundabout), [`junction=circular`](https://wiki.openstreetmap.org/wiki/Tag:junction=circular), [`junction=jughandle`](https://wiki.openstreetmap.org/wiki/Tag:junction=jughandle) | Documented | The ring, or the road through the junction |
| [`highway=mini_roundabout`](https://wiki.openstreetmap.org/wiki/Tag:highway=mini_roundabout), [`highway=turning_circle`](https://wiki.openstreetmap.org/wiki/Tag:highway=turning_circle), [`highway=turning_loop`](https://wiki.openstreetmap.org/wiki/Tag:highway=turning_loop) | Documented | The painted circle, and the turning head |
| [`highway=traffic_signals`](https://wiki.openstreetmap.org/wiki/Tag:highway=traffic_signals), [`highway=stop`](https://wiki.openstreetmap.org/wiki/Tag:highway=stop), [`highway=give_way`](https://wiki.openstreetmap.org/wiki/Tag:highway=give_way) | Documented | The line each approach stops at |
| [`turn:lanes`](https://wiki.openstreetmap.org/wiki/Key:turn:lanes), [`type=connectivity`](https://wiki.openstreetmap.org/wiki/Tag:type=connectivity), [`type=restriction`](https://wiki.openstreetmap.org/wiki/Tag:type=restriction) | Documented | Where each lane leads |
| [`junction=intersection`](https://wiki.openstreetmap.org/wiki/Key:junction) | Proposed | A road inside a junction: its ends are one junction |
| [`stop:lanes`](https://wiki.openstreetmap.org/wiki/Proposal:Per-lane_or_vehicle-based_priority_and_signal_control), [`give_way:lanes`](https://wiki.openstreetmap.org/wiki/Proposal:Per-lane_or_vehicle-based_priority_and_signal_control), [`traffic_signals:lanes`](https://wiki.openstreetmap.org/wiki/Proposal:Per-lane_or_vehicle-based_priority_and_signal_control) | Proposed | The line, lane by lane |

## Not drawn yet

- Traffic islands between the arms of a junction, unless they are mapped as areas.
- The raised dividers of a turbo roundabout.

## See also

- [Direction signs](Direction-Signs.md)
- [Routing](Routing.md)
- [Areas and surfaces](Areas-And-Surfaces.md)
