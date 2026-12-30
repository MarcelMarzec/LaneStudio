---
title: Areas and surfaces
zoom: '16'
keys: [surface, area:highway, bridge, barrier, highway=construction]
wiki: [Key:area:highway, Proposal:Street area, Key:surface]
---

The ground round the lanes: surfaces, paths, mapped road areas, buildings, bridges, walls, fences and hedges.

![Pavements, footpaths and a paved island round a junction, each in its own surface](../img/guide/areas.webp)

## How to use

1. Set a road's or path's **Surface** and **Width** in its fields; the drawing follows as you pick.
2. To map a road's outline, select the road and use **Trace road area** (**Along the road** in the sidebar, or the right-click
   menu). Check it against the imagery before saving.
3. For anything else, search **Add Area** (Road Area, Footway Area, Traffic Island, Cycleway, Path, Pedestrian street, Steps…)
   or **Add Line** (walls, fences, hedges).

## What's drawn

### Surfaces

[`surface=*`](https://wiki.openstreetmap.org/wiki/Key:surface) (and [`surface:lanes`](https://wiki.openstreetmap.org/wiki/Key:surface:lanes)) changes how carriageways, lanes, paths and areas look: asphalt, concrete, paving,
setts, gravel and wooden planks (as textures from zoom 18), unpaved, sand, grass, metal. [`surface:colour`](https://wiki.openstreetmap.org/wiki/Key:surface:colour) (or `surface:colour:lanes`) colours a
lane, road or cycleway, such as a red bus lane. A pavement expected along a street but not mapped is hatched.

Where surfaces overlap, only the one on top shows. A bridge is on top of the road below it (`layer=*`), and a street on top of its drives. **Surface opacity** in Preferences (`P`) fades them all together.

### Paths

Footways, paths, cycleways, steps and pedestrian streets are drawn from zoom 16 at their width ([`width`](https://wiki.openstreetmap.org/wiki/Key:width), [`est_width`](https://wiki.openstreetmap.org/wiki/Key:est_width)), under the
roads; crossings and paths on bridges ([`layer`](https://wiki.openstreetmap.org/wiki/Key:layer) > 0) over them. A free path end is rounded. Steps with a ramp ([`ramp`](https://wiki.openstreetmap.org/wiki/Key:ramp), `ramp:bicycle`, `ramp:stroller`,
`ramp:wheelchair=yes`) have a smooth strip up one side.

Paths for walking and cycling together (`foot` and `bicycle=designated`, wiki: [Key:segregated](https://wiki.openstreetmap.org/wiki/Key:segregated)):

| Tagged | Drawn |
| --- | --- |
| `segregated=no` or untagged | Striped, 2.5 m until `width` is tagged |
| `segregated=yes` | A foot part and a cycle part side by side, each its own width ([`cycleway:width`](https://wiki.openstreetmap.org/wiki/Key:cycleway), `footway:width`; 2 m each until tagged, or what `width` leaves) and surface ([`footway:surface`](https://wiki.openstreetmap.org/wiki/Key:footway:surface), [`cycleway:surface`](https://wiki.openstreetmap.org/wiki/Key:cycleway:surface)) |
| `cycleway:surface:colour` (or `surface:colour` on a cycleway) | The cycle part in that colour |

OSM has no tag for which part is on which side: the foot part is drawn on the left of the way, and on a crossing on
the side its footways join it from. `footway:width` is not on the wiki; it is read as `cycleway:width`'s partner.

| Tag | Drawn |
| --- | --- |
| [`surface=*`](https://wiki.openstreetmap.org/wiki/Key:surface) on a path | The whole path in the material's colour and texture |
| [`footway=link`](https://wiki.openstreetmap.org/wiki/Tag:footway=link), `path=link`, `cycleway=link` | Narrow, at most 1 m |
| [`path=desire`](https://wiki.openstreetmap.org/wiki/Tag:path=desire), `path=trail` | Fainter, with dashed edges |
| [`footway=access_aisle`](https://wiki.openstreetmap.org/wiki/Tag:footway=access_aisle) | White dashed edges |
| [`highway=steps`](https://wiki.openstreetmap.org/wiki/Tag:highway=steps) | Words at the middle from zoom 19: [`step_count`](https://wiki.openstreetmap.org/wiki/Key:step_count), [`handrail`](https://wiki.openstreetmap.org/wiki/Key:handrail) (and `:left`, `:right`, `:center`), [`ramp`](https://wiki.openstreetmap.org/wiki/Key:ramp) (and `:bicycle`, `:stroller`, `:wheelchair`, `:luggage`), `flat_steps` |
| [`incline=*`](https://wiki.openstreetmap.org/wiki/Key:incline) on a path | `up ↑`, `down ↓` or the gradient, at the middle |
| [`highway=raceway`](https://wiki.openstreetmap.org/wiki/Tag:highway=raceway) | A grey band 12 m wide |
| [`footway=alley`](https://wiki.openstreetmap.org/wiki/Tag:footway=alley) | Narrow, at most 1.5 m |
| [`footway=traffic_island`](https://wiki.openstreetmap.org/wiki/Tag:footway=traffic_island) | In the island's grey |
| [`cycling_width`](https://wiki.openstreetmap.org/wiki/Key:cycling_width) on a cycleway | Its width, where `width` isn't mapped |
| [`tactile_indicator`](https://wiki.openstreetmap.org/wiki/Key:tactile_indicator), `tactile_paving=yes` on a path | A yellow guide strip down the middle; `tactile_indicator:pattern:design` and `:misplaced` written |
| [`highway=platform`](https://wiki.openstreetmap.org/wiki/Tag:highway=platform) | A platform with yellow edges, at `width` or [`platform:width`](https://wiki.openstreetmap.org/wiki/Key:platform:width) |

Gates, stiles, barrier arms, cycle barriers and tank traps are badges with their picture where they stand, with `gate:type`,
`lift_gate:type`, `swing_gate:type`, `stile`, `cycle_barrier:installation` and `tank_trap` (see
[Signs](Signs.md#street-furniture)).

### Mapped road areas

[`area:highway=*`](https://wiki.openstreetmap.org/wiki/Key:area:highway) (wiki: [Key:area:highway](https://wiki.openstreetmap.org/wiki/Key:area:highway)), from closed ways or multipolygons with their holes:

| Area | Drawn |
| --- | --- |
| Road areas (`primary`, `residential`, `service`, `passing_place`, `escape`…) | The surface of every road running into it (the road it was mapped for is fitted inside); those roads draw their lanes there, and their own carriageway and kerbs only beyond its edge; a junction box at a node inside the area is drawn only where it runs on beyond the edge |
| Junction areas ([`junction=yes`](https://wiki.openstreetmap.org/wiki/Tag:junction=yes), `roundabout`, `y_junction`) | The junction's surface, in place of the box |
| `turning_circle`, `turning_loop` | In place of the drawn turning head; the road leading in drawn up to its edge |
| Footway, pedestrian, path, steps, bridleway, corridor | Pavement |
| Cycleway | Cycleway; with [`cycleway=crossing`](https://wiki.openstreetmap.org/wiki/Tag:cycleway=crossing), a dashed edge |
| Verge | Grass |
| [`traffic_island`](https://wiki.openstreetmap.org/wiki/Tag:area:highway=traffic_island) | An island (by [`surface`](https://wiki.openstreetmap.org/wiki/Key:surface); concrete untagged) |
| `emergency`, `prohibited` | White hatching along [`direction=*`](https://wiki.openstreetmap.org/wiki/Key:direction) (else 45°), edged white |
| `bus`, `bus_stop`, `taxi_stop` | Bus lane red |
| [`shoulder`](https://wiki.openstreetmap.org/wiki/Key:shoulder) | Hard shoulder |
| Footway with [`footway=crossing`](https://wiki.openstreetmap.org/wiki/Tag:footway=crossing) | Zebra bars across the way people walk |

Add Area finds each: iD's Road Area, Footway Area and Traffic Island, and Lane Studio's Cycleway, Path, Pedestrian
street, Steps and Prohibited road areas. `emergency` is read but not offered: the wiki maps such hatching as
`road_marking=restriction`.

A road's lanes share its mapped carriageway area's width: the outer lanes run
along its outline and the lanes between keep their tagged shares, measured every 4 m and smoothed over the area's
corners. It fits only inside the area, where the area is 0.6 to 2.5 times the lanes' width and no further off than
half of it (else it is a junction or a plaza), and never on a way with `placement`. Areas mapped as closed ways and as
multipolygons (inner rings left out) are read alike. Where an area disagrees with its way for 8 m or more (too narrow for
the lanes, off their middle, or the way leaving it), the Lane graph check says so. **Trace road area** maps one
from the drawing.

A road mapped as a routable area ([`area=yes`](https://wiki.openstreetmap.org/wiki/Tag:area=yes) + [`highway=*`](https://wiki.openstreetmap.org/wiki/Key:highway)) is a plaza or service area: ways inside it draw only
their lines, arrows and special lanes. Roads are fitted into way and multipolygon areas alike (a multipolygon by its
largest outer ring).

### Buildings and the ground

Filled whole, in the same style as the roads, with no band round the edge:

| Tag | Drawn |
| --- | --- |
| [`building=*`](https://wiki.openstreetmap.org/wiki/Key:building), [`building:part=*`](https://wiki.openstreetmap.org/wiki/Key:building:part), `parking=multi-storey` | Brick red, or its [`roof:colour`](https://wiki.openstreetmap.org/wiki/Key:roof:colour), else [`building:colour`](https://wiki.openstreetmap.org/wiki/Key:building:colour); roofs and parts fainter. Selected by a click anywhere on it |
| `man_made=storage_tank`, `silo`, `tower`, `chimney`, `pier`, `bridge` | Grey; a pier in its `surface`, else wood |
| `landuse=grass`, `leisure=park`, `garden`, `natural=wood`, `scrub`, `sand`, `golf=*` and the like | Greens and sands |
| `leisure=pitch`, `track`, `playground`, `aeroway=runway`, `taxiway`, `apron` | Their `surface`, else a usual colour |
| `amenity=fuel`, `charging_station`, `taxi`, `bus_station`, `marketplace`, `bicycle_parking` | Paved |

### Everything else on iD's map

The other areas, lines and points iD draws (zones such as `landuse=residential`, schools, power lines, shops…) keep iD's colours, patterns and
icons, under or over the lanes by [`layer`](https://wiki.openstreetmap.org/wiki/Key:layer). A node the lanes draw as what it is
(a sign, signals, a crossing) shows no icon over it, and a named place mapped as an area
([`place=island`](https://wiki.openstreetmap.org/wiki/Tag:place=island), `suburb`…) keeps its outline without a fill.

### Structures

| Tag | Drawn |
| --- | --- |
| [`bridge=*`](https://wiki.openstreetmap.org/wiki/Key:bridge) | Parapets along the outer edges, any kind of bridge (`viaduct`, `trestle`, `movable`, `boardwalk`…); `bridge=low_water_crossing` as a ford. At its middle, a board with [`bridge:name`](https://wiki.openstreetmap.org/wiki/Key:bridge:name) (or its other names), its kind, [`bridge:structure`](https://wiki.openstreetmap.org/wiki/Key:bridge:structure), [`bridge:movable`](https://wiki.openstreetmap.org/wiki/Key:bridge:movable) and [`bridge:support`](https://wiki.openstreetmap.org/wiki/Key:bridge:support) |
| [`tunnel=*`](https://wiki.openstreetmap.org/wiki/Key:tunnel), [`covered=yes`](https://wiki.openstreetmap.org/wiki/Tag:covered=yes) | Faded, with dashed walls |
| [`cutting=*`](https://wiki.openstreetmap.org/wiki/Key:cutting), [`embankment=*`](https://wiki.openstreetmap.org/wiki/Key:embankment) (`yes`, `both`, `left`, `right`; `dyke` both sides) | Slopes on that side (iD's triangles are hidden) |
| [`ford=*`](https://wiki.openstreetmap.org/wiki/Key:ford) | Water |

### Walls, fences and hedges

Drawn from zoom 18 at their width:

| Tag | Drawn |
| --- | --- |
| [`barrier=wall`](https://wiki.openstreetmap.org/wiki/Tag:barrier=wall), `retaining_wall`, `city_wall`, `fenced_wall` | A stone-grey line; [`wall=*`](https://wiki.openstreetmap.org/wiki/Key:wall) gives its colour and width (brick, stone, dry stone, concrete, flood wall, sea wall, noise barrier, gabion…) and its name at the middle from zoom 19 |
| [`barrier=fence`](https://wiki.openstreetmap.org/wiki/Tag:barrier=fence), `guard_rail`, `cable_barrier`, `handrail`, `jersey_barrier` | A thin grey line (cable barriers dashed); [`fence_type=*`](https://wiki.openstreetmap.org/wiki/Key:fence_type) and `railing=*` written at the middle |
| [`barrier=hedge`](https://wiki.openstreetmap.org/wiki/Tag:barrier=hedge), [`natural=tree_row`](https://wiki.openstreetmap.org/wiki/Tag:natural=tree_row) | A green band; a tree row in blocks; `hedge=*` written at the middle |
| `barrier=avalanche_protection`, `floating_boom`, `vehicle_arresting`; `man_made=snow_fence`, `embankment` | Their own lines |
| [`highway=via_ferrata`](https://wiki.openstreetmap.org/wiki/Tag:highway=via_ferrata), `ladder`, `piste`, [`highway=proposed`](https://wiki.openstreetmap.org/wiki/Tag:highway=proposed), `cycling=pump_track` | Their own lines (a proposed road dashed grey) |

Platform edges (`railway=platform_edge`, `public_transport=platform_edge`) are a yellow line; a bridge or tunnel
mapped as its own outline (`man_made=bridge`, `man_made=tunnel`) a grey surface and a grey line, dashed for a tunnel.

### Other road types

- [`highway=busway`](https://wiki.openstreetmap.org/wiki/Tag:highway=busway), `bus_guideway`: bus lanes (a guideway as a concrete track).
- [`highway=escape`](https://wiki.openstreetmap.org/wiki/Tag:highway=escape): one lane of gravel (a runaway lorry ramp).
- [`highway=emergency_bay`](https://wiki.openstreetmap.org/wiki/Tag:highway=emergency_bay) as a way: a one-lane orange road.

### Building work

| Tag | Drawn |
| --- | --- |
| [`highway=construction`](https://wiki.openstreetmap.org/wiki/Tag:highway=construction) | The road it will be, striped yellow, with dashed orange kerbs |
| [`construction=minor`](https://wiki.openstreetmap.org/wiki/Tag:construction=minor) on an open road | Cones along both kerbs |
| [`landuse=construction`](https://wiki.openstreetmap.org/wiki/Tag:landuse=construction) | Bare ground behind a fence |
| [`building=construction`](https://wiki.openstreetmap.org/wiki/Tag:building=construction) | Scaffolding |
| Other areas being built (`construction:amenity=parking`…) | Striped as works |

Solar panels ([`generator:source=solar`](https://wiki.openstreetmap.org/wiki/Tag:generator:source=solar)) show their modules; mapped as a point, a
panel as big as `generator:solar:modules` says (2 m² each, else 4 by 2 m), turned the way it faces.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| [`surface`](https://wiki.openstreetmap.org/wiki/Key:surface), [`surface:lanes`](https://wiki.openstreetmap.org/wiki/Key:surface:lanes), [`surface:colour`](https://wiki.openstreetmap.org/wiki/Key:surface:colour) | Documented | What it is made of, and its colour |
| [`area:highway`](https://wiki.openstreetmap.org/wiki/Key:area:highway) | Documented | A road, path or island mapped as an area |
| [`segregated`](https://wiki.openstreetmap.org/wiki/Key:segregated), `cycleway:width`, [`cycleway:surface`](https://wiki.openstreetmap.org/wiki/Key:cycleway:surface) | Documented | A path's cycle part |
| [`bridge`](https://wiki.openstreetmap.org/wiki/Key:bridge), [`tunnel`](https://wiki.openstreetmap.org/wiki/Key:tunnel), [`cutting`](https://wiki.openstreetmap.org/wiki/Key:cutting), [`embankment`](https://wiki.openstreetmap.org/wiki/Key:embankment), [`ford`](https://wiki.openstreetmap.org/wiki/Key:ford) | Documented | The structure the road is on or in |
| [`barrier=wall`](https://wiki.openstreetmap.org/wiki/Tag:barrier=wall), [`barrier=fence`](https://wiki.openstreetmap.org/wiki/Tag:barrier=fence), [`barrier=hedge`](https://wiki.openstreetmap.org/wiki/Tag:barrier=hedge) | Documented | Lines beside the road |
| [`highway=construction`](https://wiki.openstreetmap.org/wiki/Tag:highway=construction), [`landuse=construction`](https://wiki.openstreetmap.org/wiki/Tag:landuse=construction), [`building=construction`](https://wiki.openstreetmap.org/wiki/Tag:building=construction) | Documented | Work under way |
| [`generator:source=solar`](https://wiki.openstreetmap.org/wiki/Tag:generator:source=solar) | Documented | Solar panels |

### Checks

Two mistakes in tagging building work have a fix in Issues: `amenity=construction` + `construction=parking`
(→ `construction:amenity=parking`), and a `service=*` value as the road type (`construction=drive-through` →
`construction=service` + `service=drive-through`).

## See also

- [Water](Water.md)
- [Railways](Railways.md)
