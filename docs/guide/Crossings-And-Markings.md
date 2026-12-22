# Crossings and markings

Road features on a road node are set with iD's own presets and fields, plus what Lane Studio's drawing reads: a
**Traffic signals** check on crossings ([`crossing:signals`](https://wiki.openstreetmap.org/wiki/Key:crossing:signals), also setting [`crossing=traffic_signals|uncontrolled`](https://wiki.openstreetmap.org/wiki/Key:crossing)),
and **Type** and **Direction Affected** on traffic calming and passing places. The **Markings** mode (`⇧M`, [Modes](Modes.md))
places them, and paints arrows, words, symbols and hatched areas.

Everything on a node follows its direction ([`direction=forward|backward|both`](https://wiki.openstreetmap.org/wiki/Key:direction) or [`traffic_signals:direction`](https://wiki.openstreetmap.org/wiki/Key:traffic_signals:direction)). A stop
or give way with no direction on a two-way road faces the nearest junction along the road.

## Crossings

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

### UK crossings (Highway Code rule 191)

Implied by the crossing, not tagged: a zebra or signal crossing's controlled area has zig-zags along both kerbs and
the centre line on each approach (up to eight 2 m marks, stopping 3 m short of a junction, none if fewer than two
fit), a give way line before a zebra or a stop line before a signal crossing (unless one is mapped near it), and
Belisha beacons at a zebra's ends. Drawn along the road the crossing is on.

### Tactile paving

[`tactile_paving=yes`](https://wiki.openstreetmap.org/wiki/Tag:tactile_paving=yes) on a crossing (or its way): blister paving at each end, red at signals, buff elsewhere; one end
for `partial` or `incorrect`.

## Stop, give way and signals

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

## Traffic calming

On a node (each value of a `;` list, across the lanes `direction` gives or all): hump and dynamic bump (with white
triangles), table, painted table and ramp, bump, mini bumps, rumble strip, cushions, dip and double dip, choker,
chicane, island and painted island, `choked_table`, `choked_island`, `choked_cushion`, `markings` (white bars) and a
flexible delineator (a post in the middle); `yes` a hatched band. Tagged on a road way, it covers that way: table,
painted table, hump, or hatched for rumble strips and the rest.

## Other features on roads

- **Passing places** ([`highway=passing_place`](https://wiki.openstreetmap.org/wiki/Tag:highway=passing_place)): a bay on the side `direction` (or `passing_place=left|right|both`)
  gives, both when untagged.
- **Emergency bays** ([`highway=emergency_bay`](https://wiki.openstreetmap.org/wiki/Tag:highway=emergency_bay) node): an orange layby 100 m long past any hard shoulder; as its own way,
  a one-lane orange road. [`emergency=phone`](https://wiki.openstreetmap.org/wiki/Tag:emergency=phone): an orange box with a handset.
- **Barriers** on roads: gates, bars, steps, wedges and the like across; bollards, blocks, planters, delineators,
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

## Road markings (`road_marking=*`)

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
| Painted symbol | `road_marking=symbol`, [`symbol=bicycle\|pedestrian\|wheelchair\|hov\|airport\|motorway`](https://wiki.openstreetmap.org/wiki/Key:symbol) | The pictogram ([`hov`](https://wiki.openstreetmap.org/wiki/Key:hov) a diamond), [`length`](https://wiki.openstreetmap.org/wiki/Key:length) metres long; other symbols by name |
| Painted traffic sign | `road_marking=traffic_sign`, [`traffic_sign=*`](https://wiki.openstreetmap.org/wiki/Key:traffic_sign) | A speed limit (`GB:670[30]`, or [`maxspeed`](https://wiki.openstreetmap.org/wiki/Key:maxspeed)) as its number in a red ring |

The presets add the wiki's example tags (Box junction: `pattern=crosshatch`, `reason=junction`, `colour=yellow`; Bus stop
marking: `pattern=zigzag`, `reason=bus_stop`). `reason=*` says why a restriction is painted. An area's outline takes
`stroke=solid` or `dashed`; double, shark's teeth and zigzag outlines are drawn as one line.

On the rework branch the new engine draws mapped lines, arrows and area outlines from zoom 16 and the patterns and
arrows from zoom 18, with the region's sizes where the tags give none (a lane divider without `stroke` is the region's
lane line; Great Britain's hatching is 200 mm stripes 3 m apart at 45°). It draws `pattern=zigzag` as zigzag stripes
and `chessboard` as 0.5 m squares (symbols: the wiki gives no sizes), multipolygons with their holes left out,
`dasharray`, banned arrows crossed out, and words painted at a road's nodes (`inscription`, a symbol's name, a painted
speed limit's number) from zoom 18, read along the road. Not drawn by it yet: pictogram symbols (a bicycle, a
wheelchair).

From zoom 18 the new engine also paints crossing nodes on the road as today's renderer does: the band, its
[`crossing:markings`](https://wiki.openstreetmap.org/wiki/Key:crossing:markings) (or `crossing`/`crossing_ref` when
those are missing; a signal crossing takes the region's `signal_crossing`, studs in Great Britain), the island, tactile
paving, and in Great Britain the zigzags (8 each side), the give-way line and Belisha beacons of a zebra. Every
[`traffic_calming`](https://wiki.openstreetmap.org/wiki/Key:traffic_calming) value is drawn across the lanes it
covers (`direction=*` keeps it to one side). A crossing is drawn at the angle its path (`footway=crossing`) crosses the
road, up to 60 degrees off square. Signals stand as a dark head with its three lights at the kerb before each crossing
with signals and at the kerb end of each stop line where a junction has signals.

Legacy values are read but never written: `solid_stop_line`, `dash` (dashed `lane_divider`), `solid_lane_divider`,
`solid_road_edge`, `solid_crossing_edge`, `gore_chevron` (chevrons), `left|right|through` (arrows), `box_junction`.

### Hatched areas and chevrons

Map the painted area as its own area (Add Area → **Chevron area** or **Hatched area**, which add the tags below),
drawn round its outline at whatever width it has:

| Marking | Tags |
| --- | --- |
| Hatched area between lanes (ghost island) | `road_marking=restriction`, `pattern=stripes`, `stroke=solid` (or `dashed` for a broken edge line) |
| Chevrons (between a motorway and a slip road) | `road_marking=restriction`, `pattern=chevron`, `stroke=solid` |
| Lane lines beside it | `change:lanes` on the road ([Lanes](Lanes.md)), or `road_marking=lane_divider` + [`stroke=*`](https://wiki.openstreetmap.org/wiki/Key:stroke) as a way |

[`area:highway=prohibited`](https://wiki.openstreetmap.org/wiki/Tag:area:highway=prohibited) and [`road_marking=hatched|gore_chevron`](https://wiki.openstreetmap.org/wiki/Key:road_marking) are read too (the wiki prefers the tags above).

- Stripes run at 45° to the area; chevrons point back at the traffic coming towards them on the nearest road, as UK
  chevrons do ([`direction=*`](https://wiki.openstreetmap.org/wiki/Key:direction), the way the points face, overrides).
- **Lanes fit round it**: lanes either side of an area between them part as wide as it is mapped. A road beside an
  area that reaches towards another road (chevrons at a slip road) meets its edge: moved away where it would run over
  it, pulled in (up to 4 m) where it stands off, its hard shoulder giving way. Lanes never move sideways more than 1 m
  in 12, easing back to their own line past the area. Drawing only: tags are not changed.
- Left on their own line: lanes under an area painted across the whole road (box junction) or inside one lane
  (keep-clear marking); a roundabout's ring beside the hatching round its middle or chevrons outside it; a road with
  another road between it and the area. At a junction (three arms or more) the move eases to nothing, so lanes meet
  the roads there. Where two areas overlap, lanes move once, for the larger.
- **The same for what the road runs beside**: a road is moved off a traffic island ([`area:highway=traffic_island`](https://wiki.openstreetmap.org/wiki/Tag:area:highway=traffic_island)),
  a kerb line ([`barrier=kerb`](https://wiki.openstreetmap.org/wiki/Tag:barrier=kerb)), a barrier
  ([`barrier=guard_rail|jersey_barrier|cable_barrier|railing|handrail|bollard_row`](https://wiki.openstreetmap.org/wiki/Key:barrier))
  or a pedestrian area ([`highway=pedestrian`](https://wiki.openstreetmap.org/wiki/Tag:highway=pedestrian) or `footway` with `area=yes`,
  [`area:highway=pedestrian|footway`](https://wiki.openstreetmap.org/wiki/Key:area:highway)) or street parking area ([`amenity=parking`](https://wiki.openstreetmap.org/wiki/Tag:amenity=parking) + `parking=street_side|lane`) it would run over, and pulled in to meet a kerb
  line standing off (not an island, barrier, pedestrian or parking area, which may stand back), unless something else lies between.
  A road running on out of another's lanes (a fork, or straight on across a junction) is never pulled in by these
  moves; it keeps inside the kerb lines beside it instead ([Junctions](Junctions.md)). Moving off a kerb never takes a
  road over a road alongside it ([Roadside](Roadside.md#mapped-kerbs-and-islands)).
  Where a kerb steps back within 40 m of one the road is moved off (a layby, a bus bay, parking bays), the road keeps
  its line past it rather than pulling in, and each side's moves are eased as one, so the lanes never step.
  Its kerb there includes cycle lanes and parking on the carriageway. A kerb or barrier well inside the road is left alone.
- **Walls, fences and hedges** ([`barrier=wall|fence|hedge|retaining_wall|city_wall`](https://wiki.openstreetmap.org/wiki/Key:barrier)) usually stand on the
  property line behind the pavement: they move the road only by as far as they cut more than 1.5 m into its lanes.
  Moves of less than 25 cm are left out.
- Crossings, stop lines, zig-zags, signal heads, signs and gantries on a moved road are drawn where the road is drawn.

On the OpenStreetMap wiki: [Key:crossing](https://wiki.openstreetmap.org/wiki/Key:crossing), [Key:traffic_calming](https://wiki.openstreetmap.org/wiki/Key:traffic_calming), [Key:road_marking](https://wiki.openstreetmap.org/wiki/Key:road_marking).
