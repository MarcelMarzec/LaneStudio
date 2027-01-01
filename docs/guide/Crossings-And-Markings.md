---
title: Crossings and markings
mode: Markings (6)
zoom: 18
keys: [crossing:markings, crossing:signals, traffic_calming, road_marking]
wiki: [Key:crossing, Key:traffic_calming, Key:road_marking]
---

Crossings, stop lines, signals, traffic calming, and arrows, words and hatching painted on the road.

![A signalled crossroads with studded crossings, tactile paving, stop lines and signal heads](../img/guide/crossings.webp)

## How to use

1. Press `6` and pick what to place, or search **Add Point**, **Add Line** or **Add Area**.
2. Click the road. Draw hatching, chevrons and box junctions as areas.
3. Select it to change it. **Traffic signals** on a crossing sets `crossing:signals` and `crossing` together.
4. **Direction Affected** says which traffic it is for (`direction`, `traffic_signals:direction`). Without it, a stop or give
   way faces the nearest junction.

### Hatched areas and chevrons

| Marking | Tags |
| --- | --- |
| Hatched area (ghost island) | `road_marking=restriction`, `pattern=stripes`, `stroke=solid` or `dashed` |
| Chevrons | `road_marking=restriction`, `pattern=chevron`, `stroke=solid` |

Stripes run at 45° and chevrons point at oncoming traffic, unless `direction` says otherwise.

## What's drawn

### Crossings

| `crossing:markings` | Painted |
| --- | --- |
| `zebra`, `zebra:double`, `zebra:paired`, `zebra:bicolour` | Bars (`crossing:markings:colour`) |
| `lines`, `lines:paired`, `dashes`, `dots` | Along both edges |
| `ladder`, `ladder:skewed`, `ladder:paired` | Lines with bars |
| `surface`, `pictograms` | A coloured surface; symbols |
| `no` | A faint outline |

- Several values (`zebra;dots`) are all painted.
- **Untagged**: `crossing=uncontrolled` or `marked` is a zebra. Signals have lines, or studs in the UK.
  `crossing_ref=tiger` adds a cycle crossing.
- **Foot and cycle parts** (`segregated=yes`): `footway:crossing:markings`, `cycleway:crossing:markings`,
  `cycleway:surface:colour`.
- **Island**: `crossing:island=yes`.
- **Tactile paving**: `tactile_paving=yes`, red at signals, buff elsewhere; one end for `partial` or `incorrect`.
- **In the UK**, zig-zags, give way and stop lines, and Belisha beacons are added. Zig-zags follow the kerbs and the
  centre line round bends, and stop where a junction starts.

### Stop, give way and signals

| Node | Drawn |
| --- | --- |
| `highway=stop` | Stop line and STOP |
| `highway=give_way` | Give way line and triangles |
| `highway=traffic_signals` | Stop line, and a signal head turned to its traffic |
| `traffic_signals=blinker`, `lane_control`, `emergency` | Their own heads |
| `traffic_signals=ramp_meter`, `tram_priority`, `continuous_green` | As other signals |
| `cycleway=asl` | Advanced stop line, green box and cycle symbol |

A line within 10 m of a crossing stands just before it.

### Traffic calming

Every `traffic_calming` value: humps, tables, bumps, cushions, dips, rumble strips, chokers, chicanes, islands (and their
painted and choked kinds), `markings` and delineators. `yes` is a hatched band. On a way, it covers the whole way.

### Other features on roads

| Feature | Tags |
| --- | --- |
| Turning circle, turning loop | `highway=turning_circle`, `highway=turning_loop`, shaped by `turning_circle=*` and `diameter` |
| Passing place | `highway=passing_place`, on the side `direction` gives |
| Emergency bay, phone | `highway=emergency_bay`, `emergency=phone` |
| Barriers | `barrier=*`: on a road as below, or as lines |
| Kerbs | `barrier=kerb`, by `kerb=raised\|lowered\|flush\|rolled\|no` or a height |
| Ford | `ford` on a way or node |

### Barriers on roads

Each is drawn from above, kerb to kerb; on a path it is a badge.

| `barrier=` | Drawn |
| --- | --- |
| `lift_gate` | A red and white boom arm on its machine; two on a wide road or with `lift_gate:type=double` |
| `gate`, `swing_gate`, `sliding_gate`, `wicket_gate`, `lych_gate`, `kissing_gate`, `stile`, `turnstile` | The gate, and the way it swings or slides |
| `sliding_beam`, `height_restrictor`, `barrier_board`, `barricade`, `bar` | Striped beams and boards, or a bar |
| `bollard`, `block`, `planter`, `delineators`, `armadillo`, `tyres`, `tank_trap`, `jersey_barrier` | A row across the road |
| `cycle_barrier`, `motorcycle_barrier` | Hoops, as `cycle_barrier=*` says |
| `toll_booth`, `border_control` | Booths, their roof and booms |
| `cattle_grid`, `bus_trap`, `sump_buster`, `spikes`, `wedge`, `chain`, `rope`, `log`, `debris` | As they look |
| Any other | A plain bar |

### Road markings (`road_marking=*`)

Each has a preset, and is edited in the Painted marking section.

| Marking | `road_marking=` | Drawn from |
| --- | --- | --- |
| Lines | `lane_divider`, `edge_line`, `crossing_edge`, `stop_line` | `stroke=solid`, `dashed`, `double_solid`, `double_dashed`, `zigzag`, `sharks_teeth` |
| Areas | `restriction`, `crossing` | `pattern=stripes`, `crosshatch`, `x`, `chevron`, `zigzag`, `chessboard`, `solid`, `none` |
| Arrow | `arrow` | `arrow=*`; banned turns are crossed out |
| Text | `text` | `inscription=*` |
| Symbol | `symbol` | `symbol=*`, `length`, `colour` |
| Traffic sign | `traffic_sign` | `traffic_sign=*` or `maxspeed`, in a red ring |

- `width`, `dasharray` and `colour` are followed. Untagged, hatching is 0.3 m bars every 1.5 m, and chevrons 0.6 m every 5 m.
- `reason=*` says why (`junction`, `bus_stop`).
- **Read, never written**: `solid_stop_line`, `dash`, `solid_lane_divider`, `solid_road_edge`, `solid_crossing_edge`,
  `gore_chevron`, `hatched`, `box_junction`, `left`, `right`, `through`, and `area:highway=prohibited`.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `crossing`, `crossing:markings`, `crossing:signals` | Documented | The crossing and its paint |
| `crossing:island`, `tactile_paving` | Documented | Refuge and paving |
| `highway=stop`, `highway=give_way`, `highway=traffic_signals` | Documented | Line and signals |
| `traffic_calming` | Documented | Every value |
| `road_marking`, `pattern`, `stroke`, `inscription` | Documented | Paint |
| `cycleway=asl` | Documented | Advanced stop line |
| `highway=passing_place`, `highway=emergency_bay`, `barrier` | Documented | Bays and barriers |

## Not drawn yet

- Double, shark's teeth and zigzag outlines of an area: one line.
- `bicycle_bypass`.
- On roads: `barrier=avalanche_protection`, `horse_jump`, `steeplechase_jump`, `floating_boom`, `furrow` and
  `kent_carriage_gap` have no shape of their own: a plain bar.

## See also

- [Signs](Signs.md)
- [Railways](Railways.md)
