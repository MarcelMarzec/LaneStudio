---
title: Areas and surfaces
zoom: '16'
keys: [surface, area:highway, bridge, barrier, highway=construction]
wiki: [Key:area:highway, Proposal:Street area, Key:surface]
---

The ground round the lanes: surfaces, paths, mapped road areas, buildings, bridges, walls and building work.

![Pavements, footpaths and a paved island round a junction, each in its own surface](../img/guide/areas.webp)

## How to use

1. Set **Surface** and **Width** in a road's or path's fields.
2. To map a road's outline, select the road and use **Trace road area**. Drag its corners to match the imagery: the road
   follows.
3. For anything else, search **Add Area** or **Add Line**.
4. To add a corner to an area, select it and drag the arrow in the middle of a side, or double-click the side.

## What's drawn

### Surfaces

- `surface` and `surface:lanes` change how roads, lanes, paths and areas look: paving, setts, gravel and planks are textures from
  zoom 18.
- `surface:colour` and `surface:colour:lanes` colour them.
- Where surfaces overlap, only the one on top shows, by `layer`.
- **Surface opacity** in Preferences (`P`) fades them all together.

### Paths

Drawn from zoom 16 in their `surface`, at their `width` or `est_width`.

| Tag | Drawn |
| --- | --- |
| `foot=designated` with `bicycle=designated` | Striped; with `segregated=yes`, two parts |
| `cycleway:width`, `cycleway:surface`, `cycleway:surface:colour` | The cycle part |
| `footway=link`, `path=link`, `cycleway=link`, `footway=alley` | Narrow |
| `path=desire`, `path=trail` | Faint, with dashed edges |
| `highway=steps` | Steps, with `step_count`, `handrail`, `ramp` and `flat_steps` from zoom 19 |
| `incline` | An arrow or the gradient |
| `tactile_paving=yes`, `tactile_indicator` | A yellow strip |
| `highway=platform` | Yellow edges |
| `highway=raceway` | A 12 m grey band |
| `footway=traffic_island`, `footway=access_aisle` | An island; white dashed edges |

OpenStreetMap has no tag for which side is for cycles, so the foot part is drawn on the left.

### Mapped road areas

| `area:highway=` | Drawn |
| --- | --- |
| Road types (`primary`, `service`…) | The road's surface, with its lanes fitted inside |
| `turning_circle`, `turning_loop`, or `junction=*` on the area | In place of the drawn head or junction |
| `footway`, `pedestrian`, `path`, `steps`, `cycleway` | Pavement or cycleway; `footway=crossing` has zebra bars |
| `verge`, `traffic_island`, `shoulder` | Grass, an island, a hard shoulder |
| `emergency`, `prohibited` | White hatching (use `road_marking=restriction` instead) |
| `bus`, `bus_stop`, `taxi_stop` | Bus lane red |

- The kerbs follow the area's outline and the lanes share its width, also on a way with `placement`. [Checks](Checks.md) says
  where the two disagree.
- An area is left out where it is over 3 times as wide as the lanes, or where two roads run side by side in it.
- A `type=multipolygon` relation works as a closed way does. A road through one of its holes passes an island there.
- `area=yes` with `highway=*` is a plaza: roads inside draw only lines and arrows.

### Buildings and the ground

Filled whole, in the roads' style. Click anywhere on a building to select it.

| Tag | Drawn |
| --- | --- |
| `building`, `building:part`, `parking=multi-storey` | Brick red, or its `roof:colour` or `building:colour` |
| `man_made=storage_tank`, `silo`, `tower`, `chimney`, `pier`, `bridge` | Grey; a pier in its `surface`, else wood |
| `landuse=grass`, `leisure=park`, `leisure=garden`, `natural=wood`, `natural=scrub`, `natural=sand`, `golf` | Greens and sands |
| `leisure=pitch`, `leisure=track`, `leisure=playground`, `aeroway=runway`, `aeroway=taxiway`, `aeroway=apron` | Their `surface`, else a usual colour |
| `amenity=fuel`, `charging_station`, `taxi`, `bus_station`, `marketplace`, `bicycle_parking` | Paved |

### Everything else on iD's map

Zones such as `landuse=residential`, schools, shops and power lines keep iD's look, under or over the lanes by `layer`.

### Structures

| Tag | Drawn |
| --- | --- |
| `bridge` | Parapets, and a board with its name and kind (`bridge:name`, `bridge:structure`, `bridge:movable`, `bridge:support`) |
| `tunnel`, `covered=yes` | Faded, with dashed walls |
| `cutting`, `embankment` | Slopes, on the side tagged |
| `ford`, `bridge=low_water_crossing` | Water |

### Walls, fences and hedges

| Tag | Drawn |
| --- | --- |
| `barrier=wall`, `retaining_wall`, `city_wall`, `fenced_wall` | A grey line; `wall=*` sets its colour and width |
| `barrier=fence`, `guard_rail`, `cable_barrier`, `handrail`, `jersey_barrier` | A thin grey line, with `fence_type` or `railing` |
| `barrier=hedge` | A green band |
| `natural=tree_row` | Trees from end to end, each drawn as a [tree mapped alone](Signs.md#street-furniture): one at each node, more between them crown to crown (`diameter_crown`, `leaf_type`) |
| `man_made=bridge`, `man_made=tunnel` | An outline; a bridge's is filled grey |
| `railway=platform_edge`, `public_transport=platform_edge` | A yellow line |
| `barrier=avalanche_protection`, `floating_boom`, `vehicle_arresting`, `man_made=snow_fence`, `man_made=embankment`, `highway=via_ferrata`, `highway=ladder`, `highway=proposed`, `highway=piste`, `cycling=pump_track` | Their own lines |

### Other road types

`highway=busway` and `bus_guideway` are bus lanes, `highway=escape` a lane of gravel, and `highway=emergency_bay` an orange lane.

### Building work

| Tag | Drawn |
| --- | --- |
| `highway=construction` | Yellow stripes, dashed orange kerbs |
| `construction=minor` | Cones along an open road |
| `landuse=construction` | Bare ground and a fence |
| `building=construction` | Scaffolding |
| `construction:amenity=parking` and the like | Striped as works |

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `surface`, `surface:lanes`, `surface:colour` | Documented | Material and colour |
| `area:highway` | Documented | A mapped road, path or island |
| `segregated`, `cycleway:width`, `cycleway:surface` | Documented | A path's cycle part |
| `bridge`, `tunnel`, `cutting`, `embankment`, `ford` | Documented | Structures |
| `barrier=wall`, `barrier=fence`, `barrier=hedge` | Documented | Lines beside the road |
| `highway=construction`, `landuse=construction`, `building=construction` | Documented | Work under way |
| `generator:source=solar` | Documented | Solar panels; a point is sized by `generator:solar:modules` |
| `building`, `roof:colour`, `building:colour` | Documented | Buildings |

Issues fixes `amenity=construction` with `construction=parking`, and a `service` value used as the road type.

## See also

- [Water](Water.md)
- [Railways](Railways.md)
