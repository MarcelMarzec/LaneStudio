---
title: Crossings and markings
mode: Markings (⇧M)
zoom: 18 (painted words from 19)
keys: [crossing:markings, crossing:signals, traffic_calming, road_marking]
wiki: [Key:crossing, Key:traffic_calming, Key:road_marking]
---

What is painted on or built across a road: crossings, stop and give way lines, signals, traffic calming, arrows, words and hatching.

![A signalled crossroads with studded crossings, tactile paving, stop lines and signal heads](../img/guide/crossings.webp)

## How to use

1. Press `⇧M` for the Markings mode and pick what to place.
2. Click a road where it stands. A crossing, stop line, give way, signals or calming becomes a node of the road; an arrow,
   word or symbol its own feature; hatching, chevrons and box junctions are drawn as an area.
3. Select it to change its details. A **Traffic signals** check on crossings sets `crossing:signals` and
   `crossing=traffic_signals|uncontrolled` together.
4. **Direction Affected** says which traffic it is for
   ([`direction=forward|backward|both`](https://wiki.openstreetmap.org/wiki/Key:direction), or `traffic_signals:direction`). With none
   on a two-way road, a stop or give way faces the nearest junction.

Everything here has a preset too: search **Add Point**, **Add Line** or **Add Area**.

### Hatched areas and chevrons

Map the painted area as its own area (Add Area → **Chevron area** or **Hatched area**, which add the tags below),
drawn round its outline at whatever width it has:

| Marking | Tags |
| --- | --- |
| Hatched area between lanes (ghost island) | `road_marking=restriction`, `pattern=stripes`, `stroke=solid` (or `dashed` for a broken edge line) |
| Chevrons (between a motorway and a slip road) | `road_marking=restriction`, `pattern=chevron`, `stroke=solid` |
| Lane lines beside it | `change:lanes` on the road, or `road_marking=lane_divider` + [`stroke=*`](https://wiki.openstreetmap.org/wiki/Key:stroke) as a way |

[`area:highway=prohibited`](https://wiki.openstreetmap.org/wiki/Tag:area:highway=prohibited) and [`road_marking=hatched|gore_chevron`](https://wiki.openstreetmap.org/wiki/Key:road_marking) are read too (the wiki prefers the tags above).

- Stripes run at 45° to the area ([`direction=*`](https://wiki.openstreetmap.org/wiki/Key:direction), the way they run, overrides); chevrons point back at the traffic coming towards them on the nearest road, as UK
  chevrons do ([`direction=*`](https://wiki.openstreetmap.org/wiki/Key:direction), the way the points face, overrides).

## What's drawn

### Crossings

Painted by [`crossing:markings`](https://wiki.openstreetmap.org/wiki/Key:crossing:markings) (on a node or a crossing way):

| Value | Painted |
| --- | --- |
| `zebra`, `zebra:double`, `zebra:paired`, `zebra:bicolour` | Bars; two zebras; paired bars; alternate bars in [`crossing:markings:colour`](https://wiki.openstreetmap.org/wiki/Key:crossing:markings:colour) (red untagged) |
| `lines`, `lines:paired`, `dashes`, `dots` | Lines along both edges |
| `ladder`, `ladder:skewed`, `ladder:paired` | Lines with bars |
| [`surface`](https://wiki.openstreetmap.org/wiki/Key:surface), `pictograms` | A coloured surface; symbols |
| `no`, untagged unmarked | Nothing (a faint outline) |
| Several (`zebra;dots`) | All of them |

A crossing way takes the crossing tags of its node on the road, where the wiki puts them; its own win. A segregated
foot and cycle crossing (`path=crossing` with `segregated=yes`) is painted part by part: `footway:crossing:markings`
and `cycleway:crossing:markings`, else `crossing:markings` on the foot part (the second of two, `zebra;dots`, on the
cycle part), and `cycleway:surface:colour` colours the cycle part (a red cycle crossing).

With no markings tagged: [`crossing=uncontrolled`](https://wiki.openstreetmap.org/wiki/Tag:crossing=uncontrolled) or `marked` is a zebra; a crossing with signals has lines, or in
the UK two rows of studs (pelican, puffin, toucan, pegasus, by [`crossing_ref`](https://wiki.openstreetmap.org/wiki/Key:crossing_ref) too); `crossing_ref=tiger` is a zebra
with a cycle crossing beside it. `crossing:island=yes` adds a refuge; signals add a head for each direction.

#### UK crossings (Highway Code rule 191)

Implied by the crossing, not tagged: a zebra or signal crossing's controlled area has zig-zags along both kerbs and
the centre line on each approach (up to eight 2 m marks, stopping 3 m short of a junction, none if fewer than two
fit), a give way line before a zebra or a stop line before a signal crossing (unless one is mapped near it), and
Belisha beacons at a zebra's ends. Drawn along the road the crossing is on.

#### Tactile paving

[`tactile_paving=yes`](https://wiki.openstreetmap.org/wiki/Tag:tactile_paving=yes) on a crossing (or its way): blister paving at each end, red at signals, buff elsewhere; one end
for `partial` or `incorrect`.

### Stop, give way and signals

| Node | Drawn |
| --- | --- |
| [`highway=stop`](https://wiki.openstreetmap.org/wiki/Tag:highway=stop) | Stop line, STOP painted on each approach lane |
| [`highway=give_way`](https://wiki.openstreetmap.org/wiki/Tag:highway=give_way) | Give way line and triangles |
| [`highway=traffic_signals`](https://wiki.openstreetmap.org/wiki/Tag:highway=traffic_signals) | Stop line and signal head; on a junction node, a line on every approach |
| [`traffic_signals=blinker`](https://wiki.openstreetmap.org/wiki/Tag:traffic_signals=blinker), `lane_control` | Their own heads, no stop line |
| [`traffic_signals=emergency`](https://wiki.openstreetmap.org/wiki/Tag:traffic_signals=emergency) | Two red lamps |
| [`traffic_signals=ramp_meter`](https://wiki.openstreetmap.org/wiki/Tag:traffic_signals=ramp_meter), `tram_priority`, `continuous_green` | As other signals |
| [`cycleway=asl`](https://wiki.openstreetmap.org/wiki/Tag:cycleway=asl) (with [`direction`](https://wiki.openstreetmap.org/wiki/Key:direction)) | Advanced stop line: the cycles' line, the traffic's 5 m before it, the green box and a cycle symbol |

A line on a pedestrian crossing, or up to 10 m past one, stands just before the crossing.

### Traffic calming

On a node (each value of a `;` list, across the lanes `direction` gives or all): hump and dynamic bump (with white
triangles), table, painted table and ramp, bump, mini bumps, rumble strip, cushions, dip and double dip, choker,
chicane, island and painted island, `choked_table`, `choked_island`, `choked_cushion`, `markings` (white bars) and a
flexible delineator (a post in the middle); `yes` a hatched band. Tagged on a road way, it covers that way: table,
painted table, hump, or hatched for rumble strips and the rest.

### Other features on roads

- **Turning circles and loops** ([`highway=turning_circle`](https://wiki.openstreetmap.org/wiki/Tag:highway=turning_circle), [`turning_loop`](https://wiki.openstreetmap.org/wiki/Tag:highway=turning_loop)): the shape
  [`turning_circle=*`](https://wiki.openstreetmap.org/wiki/Key:turning_circle) gives (oval, square, hammer, knuckle), `diameter` across; a loop has its island.
- **Passing places** ([`highway=passing_place`](https://wiki.openstreetmap.org/wiki/Tag:highway=passing_place)): a bay on the side `direction` (or `passing_place=left|right|both`)
  gives, both when untagged.
- **Emergency bays** ([`highway=emergency_bay`](https://wiki.openstreetmap.org/wiki/Tag:highway=emergency_bay) node): an orange layby 100 m long past any hard shoulder; as its own way,
  a one-lane orange road. [`emergency=phone`](https://wiki.openstreetmap.org/wiki/Tag:emergency=phone): an orange box with a handset.
- **Barriers** on roads: gates, bars, steps, wedges and the like across, lift gates and height
  restrictors as a red and white boom; bollards, blocks, planters, delineators,
  armadillos, tyres and tank traps as posts; cattle grids. On paths, any barrier is a marker. As lines: fences, walls,
  guard rails, jersey barriers, hedges, berms, delineators, bollards and the rest at their width. Not drawn on roads
  yet: `avalanche_protection`, `horse_jump`, `steeplechase_jump`, `floating_boom`, `furrow`, `kent_carriage_gap`,
  `yes`, and values the wiki leaves undescribed (`boom`, `fenced_wall`, `vehicle_arresting`…).
- **Kerbs** ([`barrier=kerb`](https://wiki.openstreetmap.org/wiki/Tag:barrier=kerb)): styled by [`kerb=raised|lowered|flush|rolled|no`](https://wiki.openstreetmap.org/wiki/Key:kerb), or a height (`kerb=0.12`, `4 cm`):
  flush up to 1 cm, lowered up to 3 cm.
- **Fords**: a ford way is water; a ford node a band of water across the road.

Every feature here has a preset in Add Point or Add Line: iD's, or Lane Studio's where iD has none (dynamic bump,
choked and painted tables, islands and cushions, ramp, calming markings, flexible delineator; flashing, emergency,
ramp meter, tram priority and continuous green signals; bars, debris, barrier boards, sump busters, delineators,
armadillos, parking locks and bumpers, and other barriers the wiki documents).

### Road markings (`road_marking=*`)

Every marking the wiki lists has a preset: search Add Point, Add Line or Add Area for it. Each is drawn from [`stroke`](https://wiki.openstreetmap.org/wiki/Key:stroke)
(or `stroke:left|right`), [`pattern`](https://wiki.openstreetmap.org/wiki/Key:pattern), [`width`](https://wiki.openstreetmap.org/wiki/Key:width), [`dasharray`](https://wiki.openstreetmap.org/wiki/Key:dasharray), [`colour`](https://wiki.openstreetmap.org/wiki/Key:colour), [`arrow`](https://wiki.openstreetmap.org/wiki/Key:arrow), [`symbol`](https://wiki.openstreetmap.org/wiki/Key:symbol) and [`inscription`](https://wiki.openstreetmap.org/wiki/Key:inscription), edited in
the Painted marking section:

| Preset | Tags | Drawn |
| --- | --- | --- |
| Lane line, Edge line, Crossing edge, Stop line (line) | [`road_marking=lane_divider\|edge_line\|crossing_edge\|stop_line`](https://wiki.openstreetmap.org/wiki/Key:road_marking) | `stroke=solid`, `dashed`, `double_solid`, `double_dashed`, `zigzag` |
| Shark's teeth | [`road_marking=stop_line`](https://wiki.openstreetmap.org/wiki/Tag:road_marking=stop_line), `stroke=sharks_teeth` | Triangles pointing right of the way |
| Stop line (on a road's node) | `road_marking=stop_line`, [`direction=forward\|backward`](https://wiki.openstreetmap.org/wiki/Key:direction) | Across the lanes it faces |
| Hatched area, Chevron area, Box junction, Bus stop marking, Crossed-out area, Crossing marking area | [`road_marking=restriction\|crossing`](https://wiki.openstreetmap.org/wiki/Key:road_marking) on a closed way ([`area=yes`](https://wiki.openstreetmap.org/wiki/Tag:area=yes)) or multipolygon | `pattern=stripes`, `crosshatch`, `x` (corner to corner), `chevron`, `zigzag` (end to end), `chessboard`, `solid`, `none` (outline only); holes (islands) left out |
| Painted arrow | `road_marking=arrow`, a way from base to tip | Each [`arrow=*`](https://wiki.openstreetmap.org/wiki/Key:arrow) value (`through;right`, `merge_to_left`…); banned turns (`no_right_turn`, `no_u_turn`) crossed out |
| Painted text | `road_marking=text`, [`inscription=*`](https://wiki.openstreetmap.org/wiki/Key:inscription) | The words, read along the road or `direction` |
| Painted symbol | `road_marking=symbol`, [`symbol=bicycle\|pedestrian\|wheelchair\|hov\|airport\|motorway`](https://wiki.openstreetmap.org/wiki/Key:symbol) | The pictogram ([`hov`](https://wiki.openstreetmap.org/wiki/Key:hov) a diamond), [`length`](https://wiki.openstreetmap.org/wiki/Key:length) metres long (2 untagged), in its `colour`; other symbols by name |
| Painted traffic sign | `road_marking=traffic_sign`, [`traffic_sign=*`](https://wiki.openstreetmap.org/wiki/Key:traffic_sign) | A speed limit (`GB:670[30]`, or [`maxspeed`](https://wiki.openstreetmap.org/wiki/Key:maxspeed)) as its number in a red ring |

The presets add the wiki's example tags (Box junction: `pattern=crosshatch`, `reason=junction`, `colour=yellow`; Bus stop
marking: `pattern=zigzag`, `reason=bus_stop`). `reason=*` says why a restriction is painted. An area's outline takes
`stroke=solid` or `dashed`; double, shark's teeth and zigzag outlines are drawn as one line.

Mapped lines, arrows and outlines are drawn from zoom 16, patterns and words from 18. Where the tags give no
size: hatching is 0.3 m bars every 1.5 m, chevrons 0.6 m thick every 5 m.

Legacy values are read but never written: `solid_stop_line`, `dash` (dashed `lane_divider`), `solid_lane_divider`,
`solid_road_edge`, `solid_crossing_edge`, `gore_chevron` (chevrons), `left|right|through` (arrows), `box_junction`.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| [`crossing`](https://wiki.openstreetmap.org/wiki/Key:crossing), [`crossing:markings`](https://wiki.openstreetmap.org/wiki/Key:crossing:markings), [`crossing:signals`](https://wiki.openstreetmap.org/wiki/Key:crossing:signals) | Documented | What kind of crossing, and its paint |
| [`crossing:island`](https://wiki.openstreetmap.org/wiki/Key:crossing:island), [`tactile_paving`](https://wiki.openstreetmap.org/wiki/Key:tactile_paving) | Documented | Its refuge and its blister paving |
| [`highway=stop`](https://wiki.openstreetmap.org/wiki/Tag:highway=stop), [`highway=give_way`](https://wiki.openstreetmap.org/wiki/Tag:highway=give_way), [`highway=traffic_signals`](https://wiki.openstreetmap.org/wiki/Tag:highway=traffic_signals) | Documented | The line and what stands beside it |
| [`traffic_calming`](https://wiki.openstreetmap.org/wiki/Key:traffic_calming) | Documented | Humps, tables, cushions, islands and the rest |
| [`road_marking`](https://wiki.openstreetmap.org/wiki/Key:road_marking), [`pattern`](https://wiki.openstreetmap.org/wiki/Key:pattern), [`stroke`](https://wiki.openstreetmap.org/wiki/Key:stroke), [`inscription`](https://wiki.openstreetmap.org/wiki/Key:inscription) | Documented | Paint mapped on its own |
| [`cycleway=asl`](https://wiki.openstreetmap.org/wiki/Tag:cycleway=asl) | Documented | An advanced stop line |
| [`highway=passing_place`](https://wiki.openstreetmap.org/wiki/Tag:highway=passing_place), [`highway=emergency_bay`](https://wiki.openstreetmap.org/wiki/Tag:highway=emergency_bay), [`barrier`](https://wiki.openstreetmap.org/wiki/Key:barrier) | Documented | Bays and barriers |

## Not drawn yet

- Double, shark's teeth and zigzag outlines of a painted area: one line.
- The way past traffic calming for bicycles (`bicycle_bypass`).

## See also

- [Signs](Signs.md)
- [Railways](Railways.md)
