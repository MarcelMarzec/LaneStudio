---
title: Junctions
mode: Connect (J)
zoom: '16'
keys: [junction, highway=traffic_signals, highway=stop, highway=give_way, connectivity]
wiki: [Junctions, Tag:junction=roundabout, Key:destination]
---

A junction's surface, stop lines and lane paths are worked out from the roads that meet. Drawing them writes no tags.

![The Magic Roundabout in Swindon: five mini-roundabouts round a central ring, each lane led round to its exit](../img/guide/junctions.webp)

## How to use

1. Select a junction's node to see its **Lane connections**: which lane leads where, and why.
2. If one is wrong, check the turn arrows, then connect it in [Connect mode](Connectivity.md) (`J`).
3. Set **Stop line**, **Give way** or **Signals** in [Markings mode](Crossings-And-Markings.md) (`6`).

### Roundabouts

Select part of the ring:

- **turbo** tags it `roundabout=turbo` and `change:lanes=no|no`.
- **Section roundabout** splits the ring at every arm, or at exits only, so each part has its own lanes. It is one undo, and
  relations are kept right.
- **Previous section**, **Next section** and **Same as previous** go round the ring. **Join sections** merges parts that match.

### Along the road

- **Trace road area** adds the road's outline as `area:highway`. Check it against the imagery.
- **Select the whole road** selects every way between two junctions.
- **Same lanes along the road** copies the lanes to them all, but not arrows or destinations.

### Look ahead

The next 1 to 10 roads, with their lanes, distance, exits and a suggested turn. **Turn** and **Destination** write to the
selected lanes. **Copy lanes to the next road** copies counts and lane tags.

### Junction field

`junction=roundabout`, `circular` and `jughandle`, then values from proposals, marked **Proposed**:

| Proposal | Values |
| --- | --- |
| [Junction=intersection](https://wiki.openstreetmap.org/wiki/Proposal:Junction=intersection) | `intersection` |
| [Junction](https://wiki.openstreetmap.org/wiki/Proposal:Junction) (draft) | `slip`, `ramp`, `onramp`, `offramp`, `traffic_circle`, `raindrop`, `braid`, `weave`, `racket`, `leaf` |
| [Roundabout details](https://wiki.openstreetmap.org/wiki/Proposal:Roundabout_details) (draft) | `roundabout:shape=circle\|oval\|dogbone\|square` |

### Line per lane (proposed)

On a stop, give way or signals node, **Line per lane** says which lanes stop: `stop:lanes`, `give_way:lanes` or
`traffic_signals:lanes`
([draft proposal](https://wiki.openstreetmap.org/wiki/Proposal:Per-lane_or_vehicle-based_priority_and_signal_control)). A
two-way road also needs `direction`.

## What's drawn

### The junction

- **One or several**: nodes make one junction where roads overlap, cross a dual carriageway, share signals or ring a small
  roundabout.
- **Where a lane leads**: from a `connectivity` relation, else `turn:lanes`, else a guess from left to right. Turn restrictions
  and one-way roads take exits away.
- **Where roads join**: each direction's lanes line up. A gained lane opens beside its neighbour, by the middle line unless its
  arrow turns to the kerb, and a lost one closes. A road with `placement` stays put.
- **Straight on**: a road past a junction lines up with the one before it, and a dual carriageway's kerbs run on from the
  road it splits from.

- **Its surface**: what its biggest roads are made of, with the kerb and pavement in one curve round each corner. Two roads
  parting at a narrow angle have a rounded nose between them. Kerbs open out
  onto a roundabout, and follow a [mapped area](Areas-And-Surfaces.md#mapped-road-areas) where one covers the junction.
- **Lane dividers** carry on where a road runs straight through with nothing to stop for, and round a roundabout's ring. Turning
  lanes have no line.
- **Lines from lane to lane** show only in [Connect mode](Connectivity.md) and when a junction is selected.

### Stop and give way lines

| Tagged, on the junction or up to 30 m back | Line in Great Britain |
| --- | --- |
| `highway=traffic_signals`, `highway=stop` | Solid |
| `highway=give_way`, or entering a roundabout | Two broken lines; at a `give_way` node, a triangle in each lane |
| `highway=stop` with `stop=minor` | Solid, on the lesser roads |
| Nothing | None |

### Mini-roundabouts and turning heads

- `highway=mini_roundabout`: a ring, a white disc and give way lines.
- `highway=turning_circle`, `highway=turning_loop`: shaped by `turning_circle=*`.
- `diameter` sizes both. A mapped area replaces them.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `junction=roundabout`, `junction=circular`, `junction=jughandle` | Documented | The ring, or the road through |
| `highway=mini_roundabout`, `highway=turning_circle`, `highway=turning_loop` | Documented | The circle or turning head |
| `highway=traffic_signals`, `highway=stop`, `highway=give_way` | Documented | The line |
| `turn:lanes`, `type=connectivity`, `type=restriction` | Documented | Where lanes lead |
| `junction=intersection` | Proposed | A road inside a junction |
| `stop:lanes`, `give_way:lanes`, `traffic_signals:lanes` | Proposed | The line, lane by lane |

## Not drawn yet

- Traffic islands between a junction's arms, unless mapped as areas.
- A turbo roundabout's raised dividers.

## See also

- [Direction signs](Direction-Signs.md)
- [Routing](Routing.md)
- [Areas and surfaces](Areas-And-Surfaces.md)
