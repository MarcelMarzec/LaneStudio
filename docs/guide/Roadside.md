# Roadside

Pavement, Cycleway, Hard shoulder and Parking are fields in iD's Fields section with a **Forward** and a
**Backward** dropdown. Forward is the side beside traffic going along the way (the way's left where traffic keeps
left); the tags stay `:left` and `:right`.

## The + menu

With a road selected, a **+** stands outside each kerb on the map (or use **Add to the roadside** in the Lanes
section). Pick a side and what to add, fill in its tags, and **Add** writes it as one undo step:

| Add | Asks for |
| --- | --- |
| Lane | Its type, beside the kerb |
| Hard shoulder | Width |
| Pavement | Yes or mapped separately, width |
| Cycleway | Lane, track, shared lane, shared bus lane |
| Parking | Where, how cars park, fee, time limit, zone ([Street parking](Street-Parking.md)) |
| No-waiting lines | Double or single yellow, double or single red, times for a single line |

What a side already has is ticked; picking it changes it.

## Roadside mode

**Roadside** (`⇧K`, [Modes](Modes.md)) puts a pavement, cycle lane or track, parking, no-waiting lines, bus bay, hard
shoulder or verge on the side of the road you click, one road after another. **Separation** sets what keeps a cycleway
apart (`cycleway:<side>:separation`); under **More**, the pavement's kerb and a painted or surfaced median (`median`, a
proposed tag).

## In the new engine

On the rework branch the new engine draws the roadside too, kerb outwards, at the same widths as today: hard
shoulder, cycle lane buffer (striped) and cycle lane (solid line, or the warning line where `advisory`), parking, bus
bay, cycle track, pavement. A side tagged `separate` draws no pavement on the road; an untagged side of a road that
usually has one is drawn faintly. A tagged `width` is shared by the lanes once the cycle lanes and parking on the road
have theirs. The kerb is a thin grey line where something lies beyond it, dashed where `sidewalk:<side>:kerb` is
lowered, flush or no; a pavement's `sidewalk:<side>:surface` colours its outer edge as a path's surface does. Where two
roads with pavements on the facing sides meet at a junction, the pavement turns the corner with the kerb. Cycle lanes
and tracks get an arrow every 40 m the way cyclists ride them (`cycleway:<side>:oneway`; none where two-way). What keeps a cycle lane apart from the lanes
(`cycleway:<side>:separation`) is drawn on its line: bollards, flex posts and panels as dots, a kerb or bumps grey,
planters green, a fence or guard rail a thin grey line. Kerbs mapped as their own ways (`barrier=kerb`) are a grey line,
dashed where `kerb=lowered|flush|no`.

## Pavements

| Tag | Drawn |
| --- | --- |
| `sidewalk:<side>=yes` | A pavement, 2 m until `sidewalk:<side>:width` |
| `separate` | Nothing (mapped as its own way) |
| `lane` | A pedestrian lane painted on the road, inside the kerb |
| Untagged on streets that expect one | A hatched strip |
| `sidewalk:<side>:surface` | Its surface |
| `sidewalk:<side>:kerb` | Its kerb: lowered, flush or rolled |

A pavement mapped separately beside the road offers **Set to mapped separately** (or warns of double mapping). On the
rework branch the new engine draws footways, paths, cycleways and bridleways at their `width` from zoom 18 (2 m, a
path 1.5 m, a bridleway 2.5 m, a path for walking and cycling alike 2.5 m when untagged), a pavement mapped as its own
way (`footway=sidewalk`) in the pavement's colour, so a side tagged `separate` still shows its pavement.

## Cycle lanes and tracks

| Tag | Drawn |
| --- | --- |
| `cycleway:<side>=lane` | A lane on the road, inside the kerb, with a white line beside the lanes and a cycle symbol every 40 m |
| `track` | A track beyond the kerb |
| `shared_lane` | Cycle symbols with chevrons in the outer lane |
| `share_busway` | Cycle symbols in the bus lane |
| `cycleway:<side>:width` | Its width (lane 1.5 m, track 2 m until tagged) |

Where a slip road parts off the outer lanes at a slight angle and carries a cycle lane on along the same kerb, the
cycle lane is drawn round across the junction from one road into the other. It is not drawn through an ordinary turn
or on along the same road (by `name` or `ref`) across a crossroads.

Each side's details fold under the Cycleway field:

| Detail | Tag | Drawn |
| --- | --- | --- |
| Line beside it | `cycleway:<side>:lane=exclusive\|advisory\|share_parking\|pictogram` | Solid, dashed (advisory, shared with parking), or none (pictograms only; new engine) |
| Cycles go | `cycleway:<side>:oneway=yes\|-1\|no` | Cycle symbols pointing that way (both ways for `no`) |
| Buffer | `cycleway:<side>:buffer=yes\|<width>` | A hatched strip |
| Kept apart by | `cycleway:<side>:separation` | Bollards, posts, a kerb, planters, panels |
| Colour | `cycleway:<side>:surface:colour` | Green, red, blue |

The old `cycleway=opposite_lane` (and `opposite_track`, `opposite`) on a one-way road is one contraflow lane;
**Upgrade** rewrites it as `cycleway:<side>=lane` + `cycleway:<side>:oneway=-1` + `oneway:bicycle=no`.

## Hard shoulders

[`shoulder=*`](https://wiki.openstreetmap.org/wiki/Key:shoulder) (or per side), drawn 2.5 m wide until `shoulder:<side>:width`. Clicking one selects its road and marks
the field. Motorways have one unless tagged otherwise ([Road fields](Road-Fields.md#active-traffic-management)).

## Bus lanes and bus bays

- [`bus_bay=left|right|both`](https://wiki.openstreetmap.org/wiki/Key:bus_bay) (on the stretch of road beside it): a layby the kerb goes round, with the yellow
  BUS STOP box in the UK.
- Bus lanes tagged the old way (`busway:<side>=lane`) are drawn beside the lanes; the Number of lanes field offers to
  **Upgrade** them to lanes of their own (`bus:lanes=designated`, on the kerb side).

## Mapped kerbs and islands

[`barrier=kerb`](https://wiki.openstreetmap.org/wiki/Tag:barrier=kerb) lines on both sides give the kerb-to-kerb width, with **Set width** (Lanes section); traffic islands
on the road are counted there.

- **Drawn between them**: where kerb lines run both sides of a road with no width tagged (`width`,
  `width:carriageway`, `est_width`, `width:lanes`), its lanes are drawn up to 20% narrower or 15% wider, and moved, to
  fill the road between them (seven 3.65 m lanes between kerbs 23.9 m apart are drawn 3.4 m wide). Drawing only.
- **Street parking areas** ([`amenity=parking`](https://wiki.openstreetmap.org/wiki/Tag:amenity=parking) + [`parking=street_side|lane`](https://wiki.openstreetmap.org/wiki/Tag:parking=street_side)) beside the road count as a kerb: the
  lanes stop at the bay's near edge (proezd Apakova, Moscow: four lanes between the other carriageway and a bay).
- **Roads alongside**: two roads mapped closer than their lanes are wide (the two halves of a dual carriageway) each
  give way by half the overlap, narrowing between a kerb and the other road, so neither's lanes lie over the other's.

On the OpenStreetMap wiki: [Sidewalks](https://wiki.openstreetmap.org/wiki/Sidewalks), [Key:cycleway](https://wiki.openstreetmap.org/wiki/Key:cycleway), [Key:shoulder](https://wiki.openstreetmap.org/wiki/Key:shoulder), [Key:kerb](https://wiki.openstreetmap.org/wiki/Key:kerb).
