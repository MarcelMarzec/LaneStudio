# Areas and surfaces

## Surfaces

[`surface=*`](https://wiki.openstreetmap.org/wiki/Key:surface) (and [`surface:lanes`](https://wiki.openstreetmap.org/wiki/Key:surface:lanes)) changes how carriageways, lanes, paths and areas look: asphalt, concrete, paving,
setts and gravel (as textures), unpaved, grass, wood, metal. [`surface:colour`](https://wiki.openstreetmap.org/wiki/Key:surface:colour) (or `surface:colour:lanes`) colours a
lane or road, such as a red bus lane.

## Paths

Footways, paths, cycleways, steps and pedestrian streets are drawn at their width ([`width`](https://wiki.openstreetmap.org/wiki/Key:width), [`est_width`](https://wiki.openstreetmap.org/wiki/Key:est_width)), under the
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

## Mapped road areas (micro-mapping)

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

With the new engine (`#engine=lanes`) every area iD draws is drawn on the GPU canvas under the lanes, as iD draws it:
its colours and patterns (forest, grass, water, cemeteries…), partial, full or no fill (**W**), and the features Map
Data hides (or iD hides when there are too many, such as buildings) left out alike.

Its lines (roads, paths, railways, waterways, boundaries, power lines) are drawn on the GPU too, in iD's colours,
widths and dashes, stacked by [`layer`](https://wiki.openstreetmap.org/wiki/Key:layer): lines under the ground
(`layer` below 0) under the areas, the rest over the lanes, with iD's one-way arrows and the triangles of cliffs,
walls, embankments and cuttings. Roads whose lanes are drawn keep iD's thin line over them (their lanes show the
direction).

Its points (pins) and vertices are drawn on the GPU as well, with their preset icons and, from zoom 18, the cones of
those with a [`direction`](https://wiki.openstreetmap.org/wiki/Key:direction). A node the lanes draw as what it is
(a sign, signals, a crossing) shows no icon over it. Address points are still iD's own.

Places mapped as areas ([`place=island`](https://wiki.openstreetmap.org/wiki/Tag:place=island), `islet`, `suburb`…) name a place and are no surface: iD's fill is left out (an
island only partly loaded, such as Great Britain, would otherwise wash over the map), and their outline kept.

With the new engine (`#engine=lanes`) a road's lanes share its mapped carriageway area's width: the outer lanes run
along its outline and the lanes between keep their tagged shares, measured every 4 m and smoothed over the area's
corners. It fits only inside the area, where the area is 0.6 to 2.5 times the lanes' width and no further off than
half of it (else it is a junction or a plaza), and never on a way with `placement`. Areas mapped as closed ways and as
multipolygons (inner rings left out) are read alike. Where an area disagrees with its way for 8 m or more (too narrow for
the lanes, off their middle, or the way leaving it), the Lane graph check says so ([Checks](Checks.md#lane-graph-the-new-engine-on-the-rework-branch)). **Trace road area** ([Junctions](Junctions.md#along-the-road)) maps one
from the drawing.

A road mapped as a routable area ([`area=yes`](https://wiki.openstreetmap.org/wiki/Tag:area=yes) + [`highway=*`](https://wiki.openstreetmap.org/wiki/Key:highway)) is a plaza or service area: ways inside it draw only
their lines, arrows and special lanes. Roads are fitted into way and multipolygon areas alike (a multipolygon by its
largest outer ring).

## Structures

| Tag | Drawn |
| --- | --- |
| [`bridge=*`](https://wiki.openstreetmap.org/wiki/Key:bridge) | Parapets along the outer edges, any kind of bridge (`viaduct`, `trestle`, `movable`, `boardwalk`…); `bridge=low_water_crossing` as a ford. The new engine puts a board at its middle with [`bridge:name`](https://wiki.openstreetmap.org/wiki/Key:bridge:name) (or its other names), its kind, [`bridge:structure`](https://wiki.openstreetmap.org/wiki/Key:bridge:structure), [`bridge:movable`](https://wiki.openstreetmap.org/wiki/Key:bridge:movable) and [`bridge:support`](https://wiki.openstreetmap.org/wiki/Key:bridge:support) |
| [`tunnel=*`](https://wiki.openstreetmap.org/wiki/Key:tunnel), [`covered=yes`](https://wiki.openstreetmap.org/wiki/Tag:covered=yes) | Faded, with dashed walls |
| [`cutting=*`](https://wiki.openstreetmap.org/wiki/Key:cutting), [`embankment=*`](https://wiki.openstreetmap.org/wiki/Key:embankment) (`yes`, `both`, `left`, `right`; `dyke` both sides) | Slopes on that side (iD's triangles are hidden) |
| [`ford=*`](https://wiki.openstreetmap.org/wiki/Key:ford) | Water |

## Walls, fences and hedges

The new engine draws these lines from zoom 18 at their width, from the table in `engine/data/values.yaml`:

| Tag | Drawn |
| --- | --- |
| [`barrier=wall`](https://wiki.openstreetmap.org/wiki/Tag:barrier=wall), `retaining_wall`, `city_wall`, `fenced_wall` | A stone-grey line; [`wall=*`](https://wiki.openstreetmap.org/wiki/Key:wall) gives its colour and width (brick, stone, dry stone, concrete, flood wall, sea wall, noise barrier, gabion…) and its name at the middle from zoom 19 |
| [`barrier=fence`](https://wiki.openstreetmap.org/wiki/Tag:barrier=fence), `guard_rail`, `cable_barrier`, `handrail`, `jersey_barrier` | A thin grey line (cable barriers dashed); [`fence_type=*`](https://wiki.openstreetmap.org/wiki/Key:fence_type) and `railing=*` written at the middle |
| [`barrier=hedge`](https://wiki.openstreetmap.org/wiki/Tag:barrier=hedge), [`natural=tree_row`](https://wiki.openstreetmap.org/wiki/Tag:natural=tree_row) | A green band; a tree row in blocks; `hedge=*` written at the middle |
| `barrier=avalanche_protection`, `floating_boom`, `vehicle_arresting`; `man_made=snow_fence`, `embankment` | Their own lines |
| [`highway=via_ferrata`](https://wiki.openstreetmap.org/wiki/Tag:highway=via_ferrata), `ladder`, `piste`, [`highway=proposed`](https://wiki.openstreetmap.org/wiki/Tag:highway=proposed), `cycling=pump_track` | Their own lines (a proposed road dashed grey) |

Platform edges (`railway=platform_edge`, `public_transport=platform_edge`) are a yellow line; a bridge or tunnel
mapped as its own outline (`man_made=bridge`, `man_made=tunnel`) a grey line, dashed for a tunnel.

## Paths in the new engine

| Tag | Drawn |
| --- | --- |
| [`surface=*`](https://wiki.openstreetmap.org/wiki/Key:surface) on a path | Its edges in the material's colour (asphalt, concrete, paving stones, sett, gravel, grass, wood, sandstone, acrylic, laterite, snow…) |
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

Gates, stiles, barrier arms, cycle barriers and tank traps are plates where they stand, with `gate:type`,
`lift_gate:type`, `swing_gate:type`, `stile`, `cycle_barrier:installation` and `tank_trap` (see
[Signs](Signs.md#street-furniture)).

## Building work

| Tag | Drawn |
| --- | --- |
| [`highway=construction`](https://wiki.openstreetmap.org/wiki/Tag:highway=construction) + [`construction=<type>`](https://wiki.openstreetmap.org/wiki/Key:construction) (or `construction:highway=<type>`) | The road or path it will be, faded, yellow and black stripes, orange kerbs, no arrows or lane lines; its junction boxes and turning heads too where only roads being built meet (where it joins a road in use, striped up to that road's junction). Without a type, left to iD |
| [`landuse=construction`](https://wiki.openstreetmap.org/wiki/Tag:landuse=construction) | Churned ground behind a mesh fence (unticking Land use in the Layers pane hides it) |
| [`building=construction`](https://wiki.openstreetmap.org/wiki/Tag:building=construction) (or `construction:building=*`) | Scaffolding |
| `construction:<key>=<value>` ([lifecycle prefix](https://wiki.openstreetmap.org/wiki/Lifecycle_prefix)), as `construction:amenity=parking` | Works stripes, an orange dashed edge; a car park also as a car park, faded |
| [`construction=minor`](https://wiki.openstreetmap.org/wiki/Key:construction) on a road still open | Cones along both kerbs |

Two mistakes are drawn as meant, and the Issues pane offers their fix: `amenity=construction` + `construction=parking`
(→ `construction:amenity=parking`), and a [`service=*`](https://wiki.openstreetmap.org/wiki/Key:service) value as the road type
(`construction=drive-through` → `construction=service` + `service=drive-through`).

## Other road types

- [`highway=busway`](https://wiki.openstreetmap.org/wiki/Tag:highway=busway), `bus_guideway`: bus lanes (a guideway as a concrete track).
- [`highway=escape`](https://wiki.openstreetmap.org/wiki/Tag:highway=escape): one lane of gravel (a runaway lorry ramp).
- [`highway=emergency_bay`](https://wiki.openstreetmap.org/wiki/Tag:highway=emergency_bay) as a way: a one-lane orange road.

## Solar panels

Panels (wiki: [Tag:generator:source=solar](https://wiki.openstreetmap.org/wiki/Tag:generator:source=solar)) are drawn dark blue with a grid of modules, on fields and roofs alike:

| Mapped | Tags | Drawn |
| --- | --- | --- |
| A row of panels, or a roof's panels, as an area | [`power=generator`](https://wiki.openstreetmap.org/wiki/Tag:power=generator), [`generator:source=solar`](https://wiki.openstreetmap.org/wiki/Tag:generator:source=solar), [`generator:method=photovoltaic`](https://wiki.openstreetmap.org/wiki/Tag:generator:method=photovoltaic) | Modules about 1.1 by 2 m, in rows across the way they face (`generator:orientation` or [`direction`](https://wiki.openstreetmap.org/wiki/Key:direction)), else along the area |
| Panels as a node | the same | A rectangle of [`generator:solar:modules`](https://wiki.openstreetmap.org/wiki/Key:generator:solar:modules) modules (2 m² each), else 4 by 2 m |
| Solar water heating (preset: Solar water heater) | [`generator:method=thermal`](https://wiki.openstreetmap.org/wiki/Tag:generator:method=thermal), [`generator:type=solar_thermal_collector`](https://wiki.openstreetmap.org/wiki/Tag:generator:type=solar_thermal_collector) | Dark grey |
| The whole solar farm | [`power=plant`](https://wiki.openstreetmap.org/wiki/Tag:power=plant), [`plant:source=solar`](https://wiki.openstreetmap.org/wiki/Tag:plant:source=solar) | iD's outline |

On the OpenStreetMap wiki: [Key:area:highway](https://wiki.openstreetmap.org/wiki/Key:area:highway), [Proposal:Street area](https://wiki.openstreetmap.org/wiki/Proposal:Street_area), [Key:surface](https://wiki.openstreetmap.org/wiki/Key:surface).
