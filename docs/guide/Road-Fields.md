---
title: Road fields
zoom: 18 (editing)
keys: [lanes, maxspeed, overtaking, bridge, tunnel]
wiki: [Key:maxspeed, Key:maxspeed:type, Key:overtaking]
---

What a whole road is: its number of lanes, centre line, speed limit, structure and more, edited in groups under its lanes.

![A selected road with its lanes in the sidebar, and its road fields under them](../img/guide/road-fields-light.webp)

## How to use

1. Select one road. Its fields are in groups under its lanes: **Road**, **Roadside**, **Parking** and **Access**. Click a
   group's name to fold it; it stays folded on the next road. Lane Studio's fields stand in place of iD's for the same tags. With
   several roads selected, iD's own come back, to set one value on all of them.
2. Pick from a field's drop-down, or type: a name, a number (`35`, in the unit used there; `50 km/h` for another) or a short
   name (`nsl`, `urban`, `zone`, `motorway`, `double`, `tunnel`).
3. A field you don't see is in **Add field**. The bin takes its tags off, and **i** says what it is for.

### The fields

| Field | Tags | Shown from the start on |
| --- | --- | --- |
| Number of lanes | [`lanes`](https://wiki.openstreetmap.org/wiki/Key:lanes), `lanes:forward`, `lanes:backward`, [`lanes:both_ways`](https://wiki.openstreetmap.org/wiki/Key:lanes:both_ways) (− and + per direction) | Every road |
| Centre line | [`overtaking`](https://wiki.openstreetmap.org/wiki/Key:overtaking), `overtaking:forward`, `overtaking:backward` | Two-way roads, not slip roads |
| Speed limit | [`maxspeed`](https://wiki.openstreetmap.org/wiki/Key:maxspeed), [`maxspeed:type`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:type), [`source:maxspeed`](https://wiki.openstreetmap.org/wiki/Key:source:maxspeed) | Every road |
| Minimum speed | [`minspeed`](https://wiki.openstreetmap.org/wiki/Key:minspeed) | Motorways |
| Advisory speed | [`maxspeed:advisory`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:advisory) | Once tagged |
| Practical speed | [`maxspeed:practical`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:practical) (the speed the road can really be driven at; its verifiability is disputed on the wiki) | Once tagged |
| Speed limit for lorries | [`maxspeed:hgv`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:hgv) | Once tagged (in place of iD's) |
| Speed limit at times | [`maxspeed:conditional`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:conditional), as `30 @ (Mo-Fr 07:00-17:00)` or `20 mph @ (wet)`: rules to add and order ([Times and conditions](Times-And-Conditions.md)) | Once tagged, or **At times…** in Speed limit |
| Direction sign | [`destination`](https://wiki.openstreetmap.org/wiki/Key:destination) and its subkeys, as the sign reads ([Direction signs](Direction-Signs.md)) | Slip roads, once tagged elsewhere (in place of iD's Destinations) |
| At times or in conditions | Any other `:conditional` tag ([Times and conditions](Times-And-Conditions.md)) | Once tagged |
| Priority on a narrow stretch | [`priority=forward\|backward`](https://wiki.openstreetmap.org/wiki/Key:priority) (the way that has priority; the other gives way) | Once tagged |
| Motorroad | [`motorroad=yes`](https://wiki.openstreetmap.org/wiki/Tag:motorroad=yes) (motor vehicles only) | Trunk, primary and secondary roads, once tagged |
| Junction | [`junction`](https://wiki.openstreetmap.org/wiki/Key:junction), then proposed values marked Proposed, and `roundabout:shape` (proposed) on a roundabout (see [Junctions](Junctions.md#junction-field)) | Once tagged (in place of iD's Junction) |
| Structure | [`bridge`](https://wiki.openstreetmap.org/wiki/Key:bridge), [`tunnel`](https://wiki.openstreetmap.org/wiki/Key:tunnel), [`embankment`](https://wiki.openstreetmap.org/wiki/Key:embankment), [`cutting`](https://wiki.openstreetmap.org/wiki/Key:cutting), [`ford`](https://wiki.openstreetmap.org/wiki/Key:ford), [`covered`](https://wiki.openstreetmap.org/wiki/Key:covered), [`layer`](https://wiki.openstreetmap.org/wiki/Key:layer) | Once tagged (in place of iD's Structure) |
| Pavement, Cycleway, Hard shoulder, Parking | Per side, see [Roadside](Roadside.md) and [Street parking](Street-Parking.md) | Pavements where expected, parking on residential and living streets, shoulders on motorways and trunk roads |
| Position of the way | [`placement`](https://wiki.openstreetmap.org/wiki/Proposal:Placement), `placement:forward`, `placement:backward`, `placement:start`, `placement:end`: where the way is drawn on the road, also set by dragging the way line in Lanes along the road (see [Lanes](Lanes.md#where-the-way-is-on-the-road-placement)) | Once tagged |
| Active traffic management | [`active_traffic_management`](https://wiki.openstreetmap.org/wiki/Key:active_traffic_management), [`maxspeed:variable`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:variable) | Motorways, or once tagged |

### Centre line

Dashed (`overtaking=yes`), double white line solid on the forward or backward side (`overtaking:forward=no`,
`overtaking:backward=no`), or double solid (`overtaking=no`). Also set by clicking a side of the line on the map,
or from the lane beside it. **Lorries overtaking** sets `overtaking:hgv=no|yes` where lorries differ.

### Speed limits

**Units**: speeds are shown and set in the unit the country's road signs use (country-coder, as in iD): mph in the UK,
the US and a few others, written `30 mph`; km/h elsewhere, written as a bare number (`50`), as
[Key:maxspeed](https://wiki.openstreetmap.org/wiki/Key:maxspeed) says. The Preferences pane's **Speed unit** sets mph or km/h
everywhere instead. A value tagged in the other unit is shown as tagged.

| Offered | Values |
| --- | --- |
| Roundels | mph: 10 to 70; km/h: 20 to 140; any number typed |
| No number | `none` (no limit, as on German motorways), `walk` (walking pace) |
| Limit types of the road's country | Below; other countries' as the wiki's Key:maxspeed lists them (`PL:urban` 50, `DE:motorway` none, `FR:zone30` 30…); any `CC:zoneNN` is NN |
| Minimum speed | Blue roundels, in the same unit |
| Advisory, practical speed | A plate: mph 10 to 60, km/h 10 to 100 |

- A country's limit type writes its limit as `maxspeed` and the type in `source:maxspeed` (as most communities do), in
  `maxspeed:type` in the UK, or wherever the road has its type already (`maxspeed=RU:urban` itself in Russia and
  Romania).
- UK limit types (wiki: [Key:maxspeed:type](https://wiki.openstreetmap.org/wiki/Key:maxspeed:type)), each setting its type and limit:

  | Sign | Writes |
  | --- | --- |
  | National limit, single carriageway | [`maxspeed:type=GB:nsl_single`](https://wiki.openstreetmap.org/wiki/Tag:maxspeed:type=GB:nsl_single), 60 mph |
  | National limit, dual carriageway | `GB:nsl_dual`, 70 mph |
  | Motorway | `GB:motorway`, 70 mph |
  | Restricted road (street lights) | `GB:nsl_restricted`, 30 mph |
  | 20 mph zone | `GB:zone20`, 20 mph |

- A plain number drops the type. UK [`source:maxspeed`](https://wiki.openstreetmap.org/wiki/Key:source:maxspeed) types are written as `maxspeed:type`;
  `maxspeed=national` alone is read by the kind of road.
- Under the signs: the lower national limit for towing, buses and HGVs.
- A lane's own limit (`maxspeed:lanes`, `minspeed:lanes`) is set in the Lanes section; lanes without one follow the
  road. [`maxspeed:forward`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:forward) and [`maxspeed:backward`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:backward) are read per direction.

### Structure

| Choice | Writes |
| --- | --- |
| Bridge, Viaduct | [`bridge=yes`](https://wiki.openstreetmap.org/wiki/Tag:bridge=yes), [`bridge=viaduct`](https://wiki.openstreetmap.org/wiki/Tag:bridge=viaduct); `layer=1` when no layer is tagged |
| Tunnel, Building passage | [`tunnel=yes`](https://wiki.openstreetmap.org/wiki/Tag:tunnel=yes), [`tunnel=building_passage`](https://wiki.openstreetmap.org/wiki/Tag:tunnel=building_passage); `layer=-1` when none is tagged |
| Embankment, Cutting, Ford, Covered | `embankment=yes`, `cutting=yes`, [`ford=yes`](https://wiki.openstreetmap.org/wiki/Tag:ford=yes), [`covered=yes`](https://wiki.openstreetmap.org/wiki/Tag:covered=yes) |
| None | Removes them, and the layer the bridge or tunnel set |

The Layer row under it sets `layer` on a bridge or in a tunnel.

### Active traffic management

| Scheme | Writes |
| --- | --- |
| None | Removes the scheme (a variable limit stays) |
| Controlled | `active_traffic_management=yes`, `maxspeed:variable=yes` |
| All lanes running | Also `shoulder=no` |
| Dynamic hard shoulder | Also a variable lane (`access:lanes=…\|variable`) on the driving side; one-way roads only |

**Variable speed limit** sets `maxspeed:variable=yes` or the reasons ticked.

A motorway is drawn with a 2.5 m hard shoulder on the driving side unless that side is tagged ([`shoulder=*`](https://wiki.openstreetmap.org/wiki/Key:shoulder)) or a
lane is the running hard shoulder.

## What's drawn

- The number of lanes, the centre line and the structure are drawn on the road ([Lanes](Lanes.md),
  [Areas and surfaces](Areas-And-Surfaces.md#structures)).
- Speed limits colour the roads in the [Speed mode](Speed-And-Limits.md), and are painted where they change ([Signs](Signs.md#speed-limits-on-the-road)).
- A managed road has dotted blue edges and a board naming its scheme; a road with only `maxspeed:variable` has the board.

### Road facts

What a road's tags say that its lanes don't show is written on a board at the middle of each section from zoom 18
(with a bridge's name, where it has one); a road whose tags add nothing gets none:

| Tags | Written |
| --- | --- |
| [`living_street=yes`](https://wiki.openstreetmap.org/wiki/Key:living_street), [`bicycle_road=yes`](https://wiki.openstreetmap.org/wiki/Key:bicycle_road), `cyclestreet=yes` | living street, cycle street |
| [`4wd_only`](https://wiki.openstreetmap.org/wiki/Key:4wd_only), `ice_road`, `winter_road` | 4WD only, ice road, winter road |
| `toll:hgv`, `toll:hov`, `toll:designated`, [`priority_road`](https://wiki.openstreetmap.org/wiki/Key:priority_road) | tolls for those vehicles; priority road |
| [`passing_places`](https://wiki.openstreetmap.org/wiki/Key:passing_places), `side_road`, `frontage_road`, `is_sidepath`, `verge`, `dual_carriageway=no` | as tagged |
| [`tracktype`](https://wiki.openstreetmap.org/wiki/Key:tracktype) on a track, `potholes`, `smoothness` (bad or worse), `lit=no`, `lit:perceived` | grade, potholes, roughness, unlit |
| [`divider`](https://wiki.openstreetmap.org/wiki/Key:divider), `central_island:traversable` | what runs down the middle |
| `oneway:bicycle`, `:motorcycle`, `:moped`, `:mofa`, `:taxi`, `:foot`, `:boat` | which vehicles go both ways or the other way |
| `trolley_wire`, [`embedded_rails`](https://wiki.openstreetmap.org/wiki/Key:embedded_rails), `surface:middle`, `sett:style`, `surface:colour=rainbow` | overhead wires, rails in the road, the surface |
| [`oneway:type`](https://wiki.openstreetmap.org/wiki/Key:oneway:type), [`traffic`](https://wiki.openstreetmap.org/wiki/Key:traffic), [`access_control`](https://wiki.openstreetmap.org/wiki/Key:access_control) (not a motorway's `full`), [`traffic_intervention`](https://wiki.openstreetmap.org/wiki/Key:traffic_intervention) | why it is one way, vehicles a day, access control, modal filter or school street |
| [`access_sign`](https://wiki.openstreetmap.org/wiki/Key:access_sign) (`:cycling`, `:foot`), [`bicycle:physical`](https://wiki.openstreetmap.org/wiki/Key:bicycle:physical), `cycleway=proposed` | a landowner's sign, whether it can be cycled, a proposed cycle lane |
| [`incline:across`](https://wiki.openstreetmap.org/wiki/Key:incline:across), [`surface:grade`](https://wiki.openstreetmap.org/wiki/Key:surface:grade), [`surface:material`](https://wiki.openstreetmap.org/wiki/Key:surface:material), `service=driveway_link`, `parking_access`, `slipway` | the slope across, the surface, the service road's use |
| [`driving_side`](https://wiki.openstreetmap.org/wiki/Key:driving_side) | the side, which also lays the road's lanes out for that side |

Paths say the same of themselves at their middle from zoom 19, with what they are for ([`footway=residential`](https://wiki.openstreetmap.org/wiki/Tag:footway=residential),
`footway=service`, [`bridleway=*`](https://wiki.openstreetmap.org/wiki/Key:bridleway), `path=climbing_access`, [`pedestrian=crossing`](https://wiki.openstreetmap.org/wiki/Key:pedestrian), [`bicycle:designated:type=mtb`](https://wiki.openstreetmap.org/wiki/Key:bicycle:designated:type)).

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| [`maxspeed`](https://wiki.openstreetmap.org/wiki/Key:maxspeed), [`maxspeed:forward`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:forward), [`maxspeed:backward`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:backward) | Documented | The limit, in the country's unit |
| [`maxspeed:type`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:type), [`source:maxspeed`](https://wiki.openstreetmap.org/wiki/Key:source:maxspeed) | Documented | What kind of limit it is |
| [`maxspeed:advisory`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:advisory), [`maxspeed:hgv`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:hgv), [`maxspeed:conditional`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:conditional), [`minspeed`](https://wiki.openstreetmap.org/wiki/Key:minspeed) | Documented | Other limits, each a field of its own |
| [`overtaking`](https://wiki.openstreetmap.org/wiki/Key:overtaking), `overtaking:forward`, `overtaking:backward` | Documented | The centre line |
| [`bridge`](https://wiki.openstreetmap.org/wiki/Key:bridge), [`tunnel`](https://wiki.openstreetmap.org/wiki/Key:tunnel), [`layer`](https://wiki.openstreetmap.org/wiki/Key:layer), [`embankment`](https://wiki.openstreetmap.org/wiki/Key:embankment), [`cutting`](https://wiki.openstreetmap.org/wiki/Key:cutting), [`ford`](https://wiki.openstreetmap.org/wiki/Key:ford), [`covered`](https://wiki.openstreetmap.org/wiki/Key:covered) | Documented | The Structure field |
| [`active_traffic_management`](https://wiki.openstreetmap.org/wiki/Key:active_traffic_management), [`maxspeed:variable`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:variable) | Documented | The scheme on a managed road |
| [`roundabout:shape`](https://wiki.openstreetmap.org/wiki/Proposal:Roundabout_details) | Proposed | Offered on a roundabout, marked Proposed |

## Not drawn yet

- What divides a road (`divider=solid_line`, `dashed_line`): said on its facts; the centre line follows `overtaking`.

## See also

- [Roadside](Roadside.md)
- [Street parking](Street-Parking.md)
- [Times and conditions](Times-And-Conditions.md)
