---
title: Road fields
zoom: 18 (editing)
keys: [lanes, maxspeed, overtaking, bridge, tunnel]
wiki: [Key:maxspeed, Key:maxspeed:type, Key:overtaking]
---

What the whole road is, edited under its lanes: lanes, centre line, speed limit, structure and more.

![A selected road with its lanes in the sidebar, and its road fields under them](../img/guide/road-fields-light.webp)

## How to use

1. Select one road. (With several, iD's own fields come back, to set one value on all.)
2. Pick from a drop-down, or type a number or short name (`35`, `50 km/h`, `nsl`, `zone`, `double`).
3. Click a group's name (**Road**, **Roadside**, **Parking**, **Access**) to fold it.
4. Other fields are in **Add field**. The bin removes the tags, and **i** explains the field.

### The fields

| Field | Tags | Shown on |
| --- | --- | --- |
| Number of lanes | `lanes`, `lanes:forward`, `lanes:backward`, `lanes:both_ways` | Every road |
| Centre line | `overtaking`, `overtaking:forward`, `overtaking:backward` | Two-way roads |
| Speed limit | `maxspeed`, `maxspeed:type`, `source:maxspeed` | Every road |
| Minimum speed | `minspeed` | Motorways |
| Advisory, practical speed | `maxspeed:advisory`, `maxspeed:practical` (disputed on the wiki) | Once tagged |
| Speed limit for lorries | `maxspeed:hgv` | Once tagged |
| Speed limit at times | `maxspeed:conditional` ([Times and conditions](Times-And-Conditions.md)) | Once tagged, or **At times…** |
| Direction sign | `destination` and its subkeys ([Direction signs](Direction-Signs.md)) | Slip roads |
| At times or in conditions | Any other `:conditional` tag | Once tagged |
| Priority on a narrow stretch | `priority=forward\|backward` | Once tagged |
| Motorroad | `motorroad=yes` | Once tagged |
| Junction | `junction`, `roundabout:shape` ([Junctions](Junctions.md#junction-field)) | Once tagged |
| Structure | `bridge`, `tunnel`, `embankment`, `cutting`, `ford`, `covered`, `layer` | Once tagged |
| Pavement, Cycleway, Hard shoulder, Parking | Per side ([Roadside](Roadside.md), [Street parking](Street-Parking.md)) | Where expected |
| Width at each end | `width:start`, `width:end` ([Lanes](Lanes.md#widths)) | Once tagged |
| Position of the way | `placement` and its subkeys ([Lanes](Lanes.md#where-the-way-is-on-the-road-placement)) | Once tagged |
| Active traffic management | `active_traffic_management`, `maxspeed:variable` | Motorways |

### Centre line

Dashed (`overtaking=yes`), solid on one side (`overtaking:forward=no`, `overtaking:backward=no`) or double solid
(`overtaking=no`). **Lorries overtaking** sets `overtaking:hgv`. You can also click the line on the map.

### Speed limits

Speeds are in the unit of the country's signs: `30 mph` in the UK and US, a bare `50` for km/h. **Speed unit** in Preferences
changes it.

| Offered | Values |
| --- | --- |
| Roundels | 10 to 70 mph, 20 to 140 km/h, or any number typed |
| No number | `none` (no limit), `walk` |
| Limit types | The country's, as the wiki lists them (`PL:urban`, `DE:motorway`, `FR:zone30`…) |

A limit type writes its number in `maxspeed` and its type in `source:maxspeed` (`maxspeed:type` in the UK). In the UK:

| Sign | Writes |
| --- | --- |
| National limit, single carriageway | `maxspeed:type=GB:nsl_single`, 60 mph |
| National limit, dual carriageway | `GB:nsl_dual`, 70 mph |
| Motorway | `GB:motorway`, 70 mph |
| Restricted road (street lights) | `GB:nsl_restricted`, 30 mph |
| 20 mph zone | `GB:zone20`, 20 mph |

- A plain number drops the type. `maxspeed=national` alone is read by the kind of road.
- `maxspeed:forward` and `maxspeed:backward` are read. A lane's own limit is set in the Lanes section.

### Structure

| Choice | Writes |
| --- | --- |
| Bridge, Viaduct | `bridge=yes`, `bridge=viaduct`, with `layer=1` if untagged |
| Tunnel, Building passage | `tunnel=yes`, `tunnel=building_passage`, with `layer=-1` if untagged |
| Embankment, Cutting, Ford, Covered | `embankment=yes`, `cutting=yes`, `ford=yes`, `covered=yes` |

### Active traffic management

| Scheme | Writes |
| --- | --- |
| Controlled | `active_traffic_management=yes`, `maxspeed:variable=yes` |
| All lanes running | Also `shoulder=no` |
| Dynamic hard shoulder | Also `access:lanes=…\|variable` (one-way roads) |

A motorway has a 2.5 m hard shoulder unless `shoulder` says otherwise.

## What's drawn

- Lanes, centre line and structure, on the road ([Lanes](Lanes.md), [Structures](Areas-And-Surfaces.md#structures)).
- Speed limits, in the [Speed mode](Speed-And-Limits.md) and [painted where they change](Signs.md#speed-limits-on-the-road).
- Dotted blue edges and a board on a managed road.

### Road facts

From zoom 18, a board on the road says what its lanes can't show:

| About | Tags |
| --- | --- |
| Kind of road | `living_street=yes`, `bicycle_road=yes`, `cyclestreet=yes`, `priority_road`, `side_road`, `frontage_road`, `is_sidepath`, `dual_carriageway=no` |
| Condition | `4wd_only`, `ice_road`, `winter_road`, `tracktype`, `potholes`, `smoothness`, `lit=no`, `lit:perceived` |
| Tolls | `toll:hgv`, `toll:hov`, `toll:designated` |
| Layout | `passing_places`, `verge`, `divider`, `central_island:traversable`, `incline:across`, `driving_side` |
| Exceptions to one-way | `oneway:type`, `oneway:bicycle`, `:motorcycle`, `:moped`, `:mofa`, `:taxi`, `:foot`, `:boat` |
| Surface | `trolley_wire`, `embedded_rails`, `surface:middle`, `sett:style`, `surface:colour=rainbow`, `surface:grade`, `surface:material` |
| Traffic and access | `traffic`, `access_control`, `traffic_intervention`, `access_sign`, `bicycle:physical`, `cycleway=proposed` |
| Service roads | `service=driveway_link`, `parking_access`, `slipway` |

Paths have them from zoom 19, with their use (`footway=residential`, `footway=service`, `bridleway=*`, `path=climbing_access`,
`pedestrian=crossing`, `bicycle:designated:type=mtb`).

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `maxspeed`, `maxspeed:forward`, `maxspeed:backward` | Documented | The limit |
| `maxspeed:type`, `source:maxspeed` | Documented | The kind of limit |
| `maxspeed:advisory`, `maxspeed:hgv`, `maxspeed:conditional`, `minspeed` | Documented | A field each |
| `overtaking`, `overtaking:forward`, `overtaking:backward` | Documented | The centre line |
| `bridge`, `tunnel`, `layer`, `embankment`, `cutting`, `ford`, `covered` | Documented | Structure |
| `active_traffic_management`, `maxspeed:variable` | Documented | The scheme |
| `roundabout:shape` | Proposed | Offered on a roundabout |

## Not drawn yet

- What divides a road (`divider=solid_line`, `dashed_line`): only on its facts.

## See also

- [Roadside](Roadside.md)
- [Street parking](Street-Parking.md)
- [Times and conditions](Times-And-Conditions.md)
