---
title: Roadside
mode: Roadside (⇧K)
zoom: '17'
keys: [sidewalk, cycleway, shoulder, bus_bay, verge, median]
wiki: [Sidewalks, Key:cycleway, Key:shoulder, Key:kerb]
---

What runs beside and down the middle of a road: pavements, verges, cycle lanes and tracks, hard shoulders, bus bays,
kerbs and medians.

![A road with pavements, cycle lanes and their symbols along both kerbs](../img/guide/roadside.webp)

## How to use

1. Press `⇧K`, pick what to add, and click the side of each road that has it.
2. For one road, select it and click the **+** outside the kerb.
3. Change what is there in the **Pavement**, **Cycleway**, **Hard shoulder** and **Parking** fields. **Forward** is the side
   beside traffic going along the way.

### The + menu

| Add | Asks for |
| --- | --- |
| Lane | Its type |
| Hard shoulder | Width |
| Pavement | Yes or mapped separately, width |
| Cycleway | Lane, track, shared lane, shared bus lane |
| Parking | Where, how, fee, time limit, zone ([Street parking](Street-Parking.md)) |
| No-waiting lines | Double or single, yellow or red |

### Roadside mode

It also has **Separation** (`cycleway:<side>:separation`) and, under **More**, the pavement's kerb and a median (`median`,
proposed).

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

From the kerb outwards: hard shoulder, cycle lane, parking, bus bay, verge, cycle track, pavement.

### Pavements

| Tag | Drawn |
| --- | --- |
| `sidewalk:<side>=yes` | A pavement, 2 m or `sidewalk:<side>:width` |
| `separate` | Nothing: its own way is drawn (`footway=sidewalk`) |
| `lane` | A lane painted on the road |
| Untagged, where one is expected | A faint strip |
| `sidewalk:<side>:surface`, `sidewalk:<side>:kerb` | Its surface and kerb |

Beside a pavement mapped on its own, the field offers **Set to mapped separately**.

### Cycle lanes and tracks

| Tag | Drawn |
| --- | --- |
| `cycleway:<side>=lane` | A 1.5 m lane inside the kerb |
| `track` | A 2 m track beyond the kerb |
| `shared_lane`, `share_busway` | Cycle symbols in the lane |
| `cycleway:<side>:width` | Its width |
| `cycleway:<side>:lane=exclusive\|advisory\|share_parking\|pictogram` | A solid line, dashed, or none |
| `cycleway:<side>:oneway=yes\|-1\|no` | Arrows |
| `cycleway:<side>:buffer` | A hatched strip |
| `cycleway:<side>:separation` | Posts, kerbs, planters or a fence |
| `cycleway:<side>:surface:colour` | Its colour |

**Upgrade** rewrites the old `cycleway=opposite_lane`, `opposite_track` and `opposite`.

### Hard shoulders

`shoulder`, 2.5 m or `shoulder:<side>:width`. Motorways have one unless tagged otherwise.

### Bus lanes and bus bays

- `bus_bay=left|right|both`: a layby, with BUS STOP painted in the UK.
- `busway:<side>=lane` (old) is drawn, and **Upgrade** makes it a lane of its own.

### Verges and medians

| Tag | Drawn |
| --- | --- |
| `verge=left\|right\|both`, `verge:<side>=yes` | Grass beyond the kerb, 2 m or `verge:<side>:width` |
| `verge:<side>:surface` | Its surface |
| `verge=separate` | Nothing: its own area is drawn |
| `median=stripes` | Stripes between two lines down the middle, 2 m or `median:width` |
| `median=surface`, `median:surface` | A strip of its surface |
| `median=yes` | The two lines |

Between the two carriageways of a street (one-way roads of one name or number, up to 15 m apart) the ground is shaded a
faint green. It is a guess: islands, grass and kerbs mapped there are drawn over it.

### Mapped kerbs and islands

`barrier=kerb` is a pale line, dashed in a colour of its own for each of `kerb=lowered|rolled|flush|no`. With one on each side, **Set width** writes the width
between them.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `sidewalk`, `sidewalk:left`, `sidewalk:both` | Documented | Pavements |
| `cycleway`, `cycleway:left`, `cycleway:both` | Documented | Cycle lanes and tracks |
| `cycleway:left:separation`, `cycleway:left:buffer`, `cycleway:left:oneway` | Documented | What keeps it apart, and its direction |
| `shoulder` | Documented | A hard shoulder |
| `bus_bay` | Documented | A layby for buses |
| `verge` | Documented | A verge |
| `median` | Proposed | What runs down the middle |
| `busway`, `cycleway=opposite_lane` | Deprecated | Read, never written |

## See also

- [Street parking](Street-Parking.md)
- [Areas and surfaces](Areas-And-Surfaces.md)
- [Crossings and markings](Crossings-And-Markings.md)
