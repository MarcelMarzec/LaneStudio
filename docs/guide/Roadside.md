---
title: Roadside
mode: Roadside (⇧K)
zoom: '17'
keys: [sidewalk, cycleway, shoulder, bus_bay]
wiki: [Sidewalks, Key:cycleway, Key:shoulder, Key:kerb]
---

What runs along each side of a road: pavements, cycle lanes and tracks, hard shoulders, bus bays and kerbs.

![A road with pavements, cycle lanes and their symbols along both kerbs](../img/guide/roadside.webp)

## How to use

1. Press `⇧K` for the Roadside mode, pick what to add, then click the side of each road that has it.
2. For one road, select it and click the **+** outside the kerb. Pick what to add, fill in its tags, and **Add** writes it as
   one undo step.
3. Change what is there in the **Pavement**, **Cycleway**, **Hard shoulder** and **Parking** fields. **Forward** is the side
   beside traffic going along the way (the way's left where traffic keeps left); the tags stay `:left` and `:right`.

### The + menu

The same is under **Add to the roadside** in the Lanes section.

| Add | Asks for |
| --- | --- |
| Lane | Its type, beside the kerb |
| Hard shoulder | Width |
| Pavement | Yes or mapped separately, width |
| Cycleway | Lane, track, shared lane, shared bus lane |
| Parking | Where, how cars park, fee, time limit, zone ([Street parking](Street-Parking.md)) |
| No-waiting lines | Double or single yellow, double or single red, times for a single line |

What a side already has is ticked; picking it changes it.

### Roadside mode

**Separation** sets what keeps a cycleway
apart (`cycleway:<side>:separation`); under **More**, the pavement's kerb and a painted or surfaced median (`median`, a
proposed tag).

### An example

A cycle track on the left and a pavement on both sides:

```tags
highway=secondary
lanes=2
sidewalk=both
cycleway:left=track
cycleway:left:width=2
```

## What's drawn

From the kerb outwards: hard shoulder, a cycle lane's buffer, cycle lane, parking, bus bay, cycle track, pavement. The kerb is
a thin grey line, dashed where it is lowered or flush. Where two roads with pavements on the facing sides meet, the
pavement turns the corner with the kerb.

### Pavements

| Tag | Drawn |
| --- | --- |
| `sidewalk:<side>=yes` | A pavement, 2 m until `sidewalk:<side>:width` |
| `separate` | Nothing (mapped as its own way) |
| `lane` | A pedestrian lane painted on the road, inside the kerb |
| Untagged on streets that expect one | A faint strip |
| `sidewalk:<side>:surface` | Its surface |
| `sidewalk:<side>:kerb` | Its kerb: lowered, flush or rolled |

A pavement mapped separately beside the road offers **Set to mapped separately** (or warns of double mapping). A pavement
mapped as its own way (`footway=sidewalk`) is drawn in the same colour, so a side tagged `separate` still shows it.

### Cycle lanes and tracks

| Tag | Drawn |
| --- | --- |
| `cycleway:<side>=lane` | A lane on the road, inside the kerb, with a white line beside the lanes and an arrow every 40 m the way cyclists ride |
| `track` | A track beyond the kerb |
| `shared_lane` | Cycle symbols with chevrons in the outer lane |
| `share_busway` | Cycle symbols in the bus lane |
| `cycleway:<side>:width` | Its width (lane 1.5 m, track 2 m until tagged) |

Each side's details fold under the Cycleway field:

| Detail | Tag | Drawn |
| --- | --- | --- |
| Line beside it | `cycleway:<side>:lane=exclusive\|advisory\|share_parking\|pictogram` | Solid, dashed (advisory, shared with parking), or none (pictograms only) |
| Cycles go | `cycleway:<side>:oneway=yes\|-1\|no` | Arrows pointing that way (none for `no`, two ways) |
| Buffer | `cycleway:<side>:buffer=yes\|<width>` | A hatched strip |
| Kept apart by | `cycleway:<side>:separation` | Bollards, flex posts and panels as dots; a kerb or bumps grey; planters green; a fence or guard rail a thin grey line |
| Colour | `cycleway:<side>:surface:colour` | Green, red, blue |

The old `cycleway=opposite_lane` (and `opposite_track`, `opposite`) on a one-way road is one contraflow lane;
**Upgrade** rewrites it as `cycleway:<side>=lane` + `cycleway:<side>:oneway=-1` + `oneway:bicycle=no`.

### Hard shoulders

[`shoulder=*`](https://wiki.openstreetmap.org/wiki/Key:shoulder) (or per side), drawn 2.5 m wide until `shoulder:<side>:width`. Clicking one selects its road and marks
the field. Motorways have one unless tagged otherwise.

### Bus lanes and bus bays

- [`bus_bay=left|right|both`](https://wiki.openstreetmap.org/wiki/Key:bus_bay) (on the stretch of road beside it): a layby the kerb goes round, with the yellow
  BUS STOP box in the UK.
- Bus lanes tagged the old way (`busway:<side>=lane`) are drawn beside the lanes; the Number of lanes field offers to
  **Upgrade** them to lanes of their own (`bus:lanes=designated`, on the kerb side).

### Mapped kerbs and islands

- Kerbs mapped as their own ways ([`barrier=kerb`](https://wiki.openstreetmap.org/wiki/Tag:barrier=kerb)) are a pale line;
  lowered, rolled, flush and missing ones (`kerb=lowered|rolled|flush|no`) are dashed, each in its own colour, as are a
  pavement's (`sidewalk:<side>:kerb`). With one on both sides, **Set width** in the Lanes section writes the width between
  them, and traffic islands on the road are counted there.
- A tagged `width` is shared by the lanes once the cycle lanes and parking on the road have theirs.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| [`sidewalk`](https://wiki.openstreetmap.org/wiki/Key:sidewalk), [`sidewalk:left`](https://wiki.openstreetmap.org/wiki/Key:sidewalk:left), [`sidewalk:both`](https://wiki.openstreetmap.org/wiki/Key:sidewalk:both) | Documented | Pavements, per side |
| [`cycleway`](https://wiki.openstreetmap.org/wiki/Key:cycleway), [`cycleway:left`](https://wiki.openstreetmap.org/wiki/Key:cycleway:left), [`cycleway:both`](https://wiki.openstreetmap.org/wiki/Key:cycleway:both) | Documented | Cycle lanes and tracks, per side |
| `cycleway:left:separation`, `cycleway:left:buffer`, [`cycleway:left:oneway`](https://wiki.openstreetmap.org/wiki/Key:cycleway:left:oneway) | Documented | What keeps a cycleway apart, and which way it runs |
| [`shoulder`](https://wiki.openstreetmap.org/wiki/Key:shoulder) | Documented | A hard shoulder |
| [`bus_bay`](https://wiki.openstreetmap.org/wiki/Key:bus_bay) | Documented | A layby for buses |
| [`verge`](https://wiki.openstreetmap.org/wiki/Key:verge) | Documented | Said on the road's facts, not drawn yet |
| [`median`](https://wiki.openstreetmap.org/wiki/Proposal:Flush_highway_median) | Proposed | What runs down the middle |
| `busway`, [`cycleway=opposite_lane`](https://wiki.openstreetmap.org/wiki/Key:cycleway) | Deprecated | Read, never written: **Upgrade** rewrites them |

## See also

- [Street parking](Street-Parking.md)
- [Areas and surfaces](Areas-And-Surfaces.md)
- [Crossings and markings](Crossings-And-Markings.md)
