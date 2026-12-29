---
title: Lanes
mode: Lanes (⇧L)
zoom: 16 (lines and arrows from 18, labels from 19)
keys: [lanes, turn:lanes, change:lanes, width:lanes, placement]
wiki: [Lanes, Key:lanes, Key:turn, Proposal:Placement]
---

Every lane of a road is drawn where its tags put it, at its width, and can be clicked and edited there.

![A large signalled junction drawn lane by lane, with turn arrows and stop lines](../img/guide/lanes.webp)

## How to use

1. Select a road, then click one of its lanes, on the map or in **Lanes along the road** in the sidebar. `Shift`-click adds
   lanes; `[` and `]` step left and right.
2. Set the lane's direction, arrows, type, speed limit, access or width in the fields under it. **Add field** has the rest.
3. To give one value to many lanes, press `⇧L` for the Lanes mode, pick **Paint** and a value, and click lanes.
4. `Delete` removes the selected lanes, never the road.

### Lanes mode

**Lanes** (`⇧L`) in the top bar:

| Tool | Does |
| --- | --- |
| Select lanes | Click lanes to edit them |
| Paint | Pick a key and value in the sidebar (lane type, turn arrows, lane change, speed limit, access, surface, width), then click lanes to give it to them |
| Width | Drag lane lines and kerbs; writes `width:lanes` in metres. Handles stand across the selected road (zoom 18 and closer) on its lane edges as drawn; a kerb keeps the other kerb in place, snaps to a mapped kerb (`barrier=kerb`, `area:highway`) and writes `placement` where the way line then sits on another lane edge or middle |
| Place | Drag the selected road's lanes to where they are on the imagery (`placement`) |
| Add lane, Remove lane | Beside the selected lane (else on the right of the road); the selected lanes |
| Lane section here | Click a road where its lanes change: it is split there, ready for each part's own lanes |

`Esc` lets go of a tool, then goes back to Select. Lane connections across junctions have a mode of their own:
[Connectivity](Connectivity.md).

### A lane's fields

- The address links to the selected lanes: `#id=w108897351&lane=1,2` opens the way with lanes 1 and 2 picked, counted
  left to right along the way as in **Lanes along the road**; without `lane`, it links to the whole way.
- The selected lanes' fields: direction, turn arrows, lane change and overtaking, speed limit, lane type,
  destination (motorways, trunk and primary roads), access, width, position (move left or right), and every other
  `*:lanes` tag on the road. **Whole road** lets go of the lanes.
- In **Add field** until tagged: minimum speed; the sign's road number, street, European road number, arrow,
  country and symbol (`destination:ref|street|int_ref|arrow|country|symbol:lanes`); width limit, height, weight,
  surface; width at the way's start and end (`width:lanes:start|end`, drawn widening or narrowing evenly); toll and
  payment (`toll:lanes`, `payment:cash:lanes`, `payment:cards:lanes`); more turn arrows.
- **Access at times** and **Speed limit at times**: the lane's `:conditional` values as rules ([Times and conditions](Times-And-Conditions.md)), `value @ (condition)`
  (`no @ (Mo-Fr 07:00-10:00)`), several separated by semicolons; written into `access:lanes:conditional` or
  `maxspeed:lanes:conditional`, one list per condition.
- Click a line between two lanes to cycle it: dashed, solid, crossable one way, the other way (`change:lanes`).
- **Lane change and overtaking** knows what is beside a lane: another lane (`change:lanes`), the centre line
  (overtaking, `overtaking:forward|backward`) or the kerb (nothing to change into).
- Lane fields work like iD's: type or pick a suggestion; fixed lists are dropdowns; "Multiple Values" when the
  selected lanes differ.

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

| Drawn as | When |
| --- | --- |
| Bus, PSV, taxi, HOV, cycle, pedestrian lane | `designated` in [`bus:lanes`](https://wiki.openstreetmap.org/wiki/Key:bus:lanes), [`psv:lanes`](https://wiki.openstreetmap.org/wiki/Key:psv:lanes), `taxi:lanes`, `hov:lanes`, [`bicycle:lanes`](https://wiki.openstreetmap.org/wiki/Key:bicycle:lanes), `foot:lanes`; or closed to general traffic ([`access`](https://wiki.openstreetmap.org/wiki/Key:access), [`motor_vehicle`](https://wiki.openstreetmap.org/wiki/Key:motor_vehicle) or `vehicle:lanes=no`) and `yes` for that traffic; `cycleway:lanes=lane` |
| Variable lane (running hard shoulder) | `access:lanes=variable` |
| No access (hatched) | Closed to general traffic and open to none of the above |
| Bus lane | Every lane of a busway or guided busway ([`highway=busway`](https://wiki.openstreetmap.org/wiki/Tag:highway=busway), `bus_guideway`) |
| Bus or PSV lane | A lane against a one-way road with no type, where only buses (`oneway:bus=no`) or PSVs (`oneway:psv=no`) may go that way |

Bus lanes are red, taxi and PSV lanes amber, cycle lanes green and
pedestrian lanes sand. A coloured surface (`surface:colour:lanes`, or the road's `surface:colour`) shows in its colour. From zoom 18 there are white
stripes over a lane with no access, amber stripes over a variable lane and diamonds along an HOV lane.

In Great Britain, BUS LANE is painted in bus lanes and BUS STOP in bus bays. A cycle symbol is painted down cycle lanes and bus
lanes shared with cycles ([`cycleway=share_busway`](https://wiki.openstreetmap.org/wiki/Tag:cycleway=share_busway)), with chevrons in a shared lane
([`cycleway=shared_lane`](https://wiki.openstreetmap.org/wiki/Tag:cycleway=shared_lane)).

Making such a lane general traffic again opens its access too.

### Lanes when none are tagged

Two lanes, one each way (a one-way road: one). One lane shared both ways on a track, an escape lane, a driveway,
alley, drive-through, fuel station lane or emergency access road ([`service=*`](https://wiki.openstreetmap.org/wiki/Key:service)), or a service road tagged
`narrow=yes` or narrower than 4.5 m.

### Turn arrows and blank values

- Arrows from `turn:lanes`. A lane with a blank value takes the road's plain key, as the wiki says: [`turn`](https://wiki.openstreetmap.org/wiki/Key:turn),
  `turn:forward` or `turn:backward` (routing follows them too). A blank lane first takes a vehicle's
  own arrows (`turn:bus:lanes`, `turn:psv:lanes`, `turn:taxi:lanes`, `turn:bicycle:lanes`).
- `merge_to_left` and `merge_to_right` mark the lane that ends; `slight_*` are not merges.
- Rare values (under **More turn arrows**): `slide_left|right` (a lane shifting over: straight on, stepping
  sideways) and `next_left|right` (turn at the junction after next: straight on at this one).
- One-way roads have small direction arrows on their lanes (iD's arrows on the way are hidden).

### Lines between lanes

- Same direction: dashed, or solid where `change:lanes` says no crossing; untagged lines are fainter. A UK bus lane
  has a wide solid line beside it; a variable lane a solid one.
- Between directions: a dashed centre line; `overtaking=no` a double solid line; [`overtaking=forward|backward`](https://wiki.openstreetmap.org/wiki/Key:overtaking) or
  `overtaking:forward|backward=no` a double line solid on the side that may not overtake. Click a side of the centre
  line on the map to ban or allow that side overtaking.
- [`lane_markings=no`](https://wiki.openstreetmap.org/wiki/Tag:lane_markings=no): lanes without painted lines.

The lines are painted by the country's rules, at their real width, with their dashes measured on the ground. In Great Britain, from the Traffic Signs Manual:

| Line | Up to 40 mph | Over 40 mph (or a motorway or trunk road with no `maxspeed`) |
| --- | --- | --- |
| Lane line | 100 mm, 1 m marks, 5 m gaps | 2 m marks, 7 m gaps |
| Centre line | 100 mm, 2 m marks, 4 m gaps | 3 m marks, 6 m gaps |
| Hazard warning line ([`overtaking=caution`](https://wiki.openstreetmap.org/wiki/Key:overtaking)) | 100 mm, 4 m marks, 2 m gaps | 6 m marks, 3 m gaps |
| Double white lines | 150 mm each, 175 mm apart; the broken one 1 m marks, 5 m gaps | the same |
| Bus lane line | 250 mm, continuous | the same |
| Edge line (motorways only) | 200 mm, continuous | the same |
| Turn arrows (`turn:lanes`, from zoom 18) | 4 m long, in the lane near its end | 6 m long |

Arrows are drawn as plain symbols, one per value in the lane (`left;through` draws two); `none` draws none. Lanes the tags don't count (no `lanes`) get no lines between them unless `lane_markings=yes`. Each road is drawn by the rules
of the country it is in (Great Britain's also cover Northern Ireland, the Isle of Man and the Channel Islands); a country
with no profile yet gets plain thin lines and 3 m lanes. In Ireland, from its Traffic Signs Manual, chapter 7:

| Line | Up to 80 km/h | Over 80 km/h (or a motorway or national primary road with no `maxspeed`) |
| --- | --- | --- |
| Lane line (RRM 003A) | 100 mm, 3 m marks, 9 m gaps | the same |
| Centre line | 100 mm, 3 m marks, 3 m gaps | 150 mm, 3 m marks, 9 m gaps |
| Warning line ([`overtaking=caution`](https://wiki.openstreetmap.org/wiki/Key:overtaking)) | 100 mm, 3 m marks, 1 m gaps | 150 mm, 4 m marks, 2 m gaps |
| Edge line (motorways and national roads) | yellow, 150 mm, 2 m marks, 2 m gaps; continuous on motorways | the same |
| Yield line | one broken line, 200 mm, 1 m marks, 1 m gaps | the same |
| Turn arrows | 3.6 m | 5 m |

Austria (from its Bodenmarkierungsverordnung), Belgium (Flanders' 2025 circular on road markings), Germany (the RMS),
France (the IISR, 7th part), Spain (its 2025 catalogue of road markings) and Italy (the Codice della Strada's
regulation, articles 138 and 144) are drawn by their own rules
too: in Germany lane lines are 120 mm, 3 m marks and 6 m gaps, on the Autobahn 150 mm, 6 m and 12 m, with 500 mm
stop lines and a single broken Wartelinie; in France lane lines are 3 m marks and 10 m gaps with a single broken
cédez-le-passage line and hatching sloped 2 along for 1 across; in Austria 3 m and 3 m in towns and 6 m and 12 m on motorways; in Spain 2 m and 5.5 m in towns and 5 m and 12 m on
autopistas, with 400 mm stop and give-way lines; in Italy 3 m and 3 m up to 50 km/h and 4.5 m and 7.5 m on motorways,
its give-way line a row of triangles pointing at the traffic (from zoom 18); in Belgium 2.5 m marks and 10 m gaps,
150 mm wide (200 mm on motorways), with give-way triangles too; in the United States (the MUTCD) lines between the
two directions are yellow and lane lines white, 10 ft marks and 30 ft gaps, 4 in wide (6 in on freeways), with
12 in stop lines and yield triangles. Road numbers take their country's colours where
they are sourced: Germany's Autobahn white on blue and Bundesstraßen black on yellow, Italy's autostrade white on
green and other numbered roads white on blue, Spain's motorways white on blue, Austria's B roads white on blue;
elsewhere (and France and Belgium for now) black on white.

### Labels (zoom 19)

Along each lane, behind its arrows: where it leads (`destination:lanes`, `destination:ref:lanes`, in `destination:colour:lanes`),
the sign's arrow and symbol, its own speed limit, lorry bans and crawler lanes (`hgv:lanes`), height, width and weight limits,
tolls and ways to pay. The middle lane of each direction carries the road's lorry limit, advised speed and lorry overtaking ban.

A road's `ref` is a shield from zoom 16, in its country's colours. Labels never overlap: the more important one is kept.

### Contraflow lanes on one-way roads

A one-way road with a lane against its traffic, such as a contraflow bus lane, is tagged as the
[Bus lanes](https://wiki.openstreetmap.org/wiki/Bus_lanes) page shows: `oneway=yes`, `oneway:bus=no` (or
`oneway:psv=no`), `lanes` counting every lane, `lanes:forward` and `lanes:backward` for each direction, and the
lane's users on it, as `bus:lanes:backward=designated`. A lane against the traffic counted by who may use it
(`lanes:psv:backward=1` or `lanes:bus:backward=1`, as on Mytnaya Street, Moscow) is read the same way.

- Its lanes are drawn and edited as a two-way road's, each direction with its own count.
- The roadside follows the one-way traffic: a contraflow cycle lane and a plain `shoulder=yes` stay where they were.
- A contraflow lane with no type of its own is drawn as a bus lane where only buses may go against the road
  (`oneway:bus=no`), or a PSV lane (`oneway:psv=no`); its Lane type shows the hint. Pick the type to tag it.

### Values counting cycle lanes

`lanes` counts motor traffic's lanes only. A `*:lanes` tag with a value for each cycle lane too (marked
`cycleway:lanes=lane`, as the [Lanes](https://wiki.openstreetmap.org/wiki/Lanes) page allows) is read onto the lanes
past the cycle lanes, and kept as tagged.

### Widths

- [`width`](https://wiki.openstreetmap.org/wiki/Key:width) (or [`width:carriageway`](https://wiki.openstreetmap.org/wiki/Key:width:carriageway), or [`est_width`](https://wiki.openstreetmap.org/wiki/Key:est_width)) is the carriageway **kerb to kerb** (wiki: [Key:width](https://wiki.openstreetmap.org/wiki/Key:width)): cycle
  lanes and parking on the road are inside it. The lanes share what is left, after any `width:lanes` they have.
- Untagged lanes use UK widths: 3.65 m on motorways, trunk and primary roads, 3.5 m secondary, 3.25 m tertiary and
  unclassified, 2.75 m residential and service, 2.4 m living streets. A guessed width draws fainter edges.

### Where the way is on the road (placement)

The road is drawn round its way line: down the middle, unless [`placement`](https://wiki.openstreetmap.org/wiki/Proposal:Placement)
says otherwise. The orange line across **Lanes along the road** (Lanes section) shows where the way runs (dashed: no tag).

- **Drag its handle** under the lanes, or click the rail: it snaps to each lane's edges and middle and writes the tag.
  Arrow keys, Home and End move it; Delete takes the tag off.
- **Different at each end** gives a start handle (S, under the lanes) and an end handle (E, over them); **Same at both
  ends** joins them again.
- The **Position of the way** field (in Add field) offers the same places by name, and `transition`.

Or tag it:

| Tag | The way runs |
| --- | --- |
| none | Down the middle of the road |
| `placement=middle_of:2` | Down the middle of lane 2 |
| `placement=left_of:1`, `right_of:1` | Along the left or right edge of lane 1 (`right_of:1` is `left_of:2`) |
| `placement:forward=left_of:1` | Two-way roads: counting only the forward (or `:backward`) lanes, looking the way they go |
| `placement=transition` | Across the road, between the roads either side: drawn joining their kerbs in straight lines |
| `placement:start`, `placement:end` | Each end, changing evenly between (also `placement:forward:start`…) |

- Lanes count from 1 on the left, **looking along the way**, whichever way traffic goes (`oneway=-1` too).
- A transition (or an end with no placement of its own) meets the road joining there kerb to kerb, with the lane lines
  running on. A lane gained or lost along it opens or closes beside the kerb that moves out or in. A slip road's
  transition at a fork starts on the lane it leaves from, as at any fork.
- A road with `placement` is never shifted to line its lanes up with the road it joins.
- Issues flags values the wiki does not have, lanes the road does not have, and a plain `placement=left_of:*`
  on a two-way road.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| [`lanes`](https://wiki.openstreetmap.org/wiki/Key:lanes), `lanes:forward`, `lanes:backward`, [`lanes:both_ways`](https://wiki.openstreetmap.org/wiki/Key:lanes:both_ways) | Documented | How many lanes, each way |
| [`turn:lanes`](https://wiki.openstreetmap.org/wiki/Key:turn:lanes), [`turn`](https://wiki.openstreetmap.org/wiki/Key:turn) | Documented | Arrows, and where the lanes lead at a junction |
| `change:lanes`, [`overtaking`](https://wiki.openstreetmap.org/wiki/Key:overtaking) | Documented | The lines between lanes, and down the middle |
| `width:lanes`, [`width`](https://wiki.openstreetmap.org/wiki/Key:width), [`width:carriageway`](https://wiki.openstreetmap.org/wiki/Key:width:carriageway) | Documented | Each lane's width, and the road's from kerb to kerb |
| [`placement`](https://wiki.openstreetmap.org/wiki/Key:placement) | Documented | Where the way runs across the lanes |
| [`bus:lanes`](https://wiki.openstreetmap.org/wiki/Key:bus:lanes), [`psv:lanes`](https://wiki.openstreetmap.org/wiki/Key:psv:lanes), [`bicycle:lanes`](https://wiki.openstreetmap.org/wiki/Key:bicycle:lanes), `access:lanes` | Documented | The lane's type and colour |
| `maxspeed:lanes`, `destination:lanes` | Documented | On the lane's label |
| [`lane_markings=no`](https://wiki.openstreetmap.org/wiki/Tag:lane_markings=no) | Documented | Lanes with no painted lines |

## Not drawn yet

- Lane values that hold at times (`bus:lanes:conditional`) change the lane's colour, but aren't written on its label.
- Turbo roundabouts are drawn from their lane tags like any ring, with no raised dividers.

## See also

- [Junctions](Junctions.md)
- [Connectivity](Connectivity.md)
- [Checks](Checks.md)
