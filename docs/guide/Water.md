---
title: Water
zoom: '16'
keys: [waterway, natural=water, water, width]
wiki: [Key:waterway, Key:water, Waterways]
---

Rivers, streams, drains and ditches at their width, water areas, and what stands in the water.

![A canal and a river running under motorway bridges](../img/guide/water.webp)

## How to use

1. Draw a river or stream along its flow, as in iD, and give it its **Width**. Untagged, it is drawn at a usual one.
2. Map wide water as an area; its line is then left out of the drawing.
3. Put a weir, lock gate or sluice on the watercourse's node, or draw it as a line across. **Add Point**, **Add Line** and
   **Add Area** find each of them.
4. `W` (wireframe) hides the water; **Natural features** in the Layers pane hides areas of it.

## What's drawn

Water is under the roads, faded with the Lane surface opacity setting.

### Watercourses

A [`waterway=*`](https://wiki.openstreetmap.org/wiki/Key:waterway) line is drawn as water at its width
([`width`](https://wiki.openstreetmap.org/wiki/Key:width), `est_width`), with its banks; untagged, a UK width:

| Tag | Width |
| --- | --- |
| [`ditch`](https://wiki.openstreetmap.org/wiki/Tag:waterway=ditch) | 1 m |
| [`stream`](https://wiki.openstreetmap.org/wiki/Tag:waterway=stream), [`fish_pass`](https://wiki.openstreetmap.org/wiki/Tag:waterway=fish_pass) | 1.5 m |
| [`drain`](https://wiki.openstreetmap.org/wiki/Tag:waterway=drain), [`canoe_pass`](https://wiki.openstreetmap.org/wiki/Tag:waterway=canoe_pass) | 2 m |
| [`tidal_channel`](https://wiki.openstreetmap.org/wiki/Tag:waterway=tidal_channel) | 5 m |
| [`river`](https://wiki.openstreetmap.org/wiki/Tag:waterway=river) | 10 m |
| [`canal`](https://wiki.openstreetmap.org/wiki/Tag:waterway=canal) | 12 m |
| [`pressurised`](https://wiki.openstreetmap.org/wiki/Tag:waterway=pressurised) | 1 m, faded (a pipe) |

- In a culvert or tunnel ([`tunnel=culvert`](https://wiki.openstreetmap.org/wiki/Tag:tunnel=culvert)): faded, dashed banks.
- Dry part of the year ([`intermittent=yes`](https://wiki.openstreetmap.org/wiki/Key:intermittent), `seasonal`): paler, dashed banks.
- Where its water is mapped as an area, the area is drawn and the line left out.
- `link`, `fairway` and `flowline` are routes over water: left to iD.

### Water areas

[`natural=water`](https://wiki.openstreetmap.org/wiki/Tag:natural=water) with any [`water=*`](https://wiki.openstreetmap.org/wiki/Key:water)
(river, pond, lake, reservoir, basin, canal, lock, ditch, drain…), and [`waterway=dock`](https://wiki.openstreetmap.org/wiki/Tag:waterway=dock):
water, its edge drawn faintly; wastewater tanks grey-green. The replaced `waterway=riverbank`, `landuse=reservoir` and
`landuse=basin` are read as water. Dry part of the year (`intermittent=yes`, `seasonal`): paler, dashed bank; covered
([`covered=yes`](https://wiki.openstreetmap.org/wiki/Key:covered), `location=underground`): faint. Unticking Natural features (`natural=water`) or Land use in the Layers pane hides them.

### In the water

On a watercourse's node, laid across it (to the banks of the water area it is in, else at the watercourse's width);
mapped as a line or area, along it:

| Tag | Drawn |
| --- | --- |
| [`weir`](https://wiki.openstreetmap.org/wiki/Tag:waterway=weir) | A concrete sill, white water below |
| [`waterfall`](https://wiki.openstreetmap.org/wiki/Tag:waterway=waterfall) | Its lip, white water below |
| [`rapids`](https://wiki.openstreetmap.org/wiki/Tag:waterway=rapids) | White water |
| [`dam`](https://wiki.openstreetmap.org/wiki/Tag:waterway=dam) | Concrete (a line: its 4 m crest) |
| [`lock_gate`](https://wiki.openstreetmap.org/wiki/Tag:waterway=lock_gate) | Mitre gates, pointing upstream |
| [`sluice_gate`](https://wiki.openstreetmap.org/wiki/Tag:waterway=sluice_gate), [`floodgate`](https://wiki.openstreetmap.org/wiki/Tag:waterway=floodgate), [`security_lock`](https://wiki.openstreetmap.org/wiki/Tag:waterway=security_lock), [`check_dam`](https://wiki.openstreetmap.org/wiki/Tag:waterway=check_dam) | A gate across |
| [`debris_screen`](https://wiki.openstreetmap.org/wiki/Tag:waterway=debris_screen) | A screen across |

Waterways are drawn with the flow, so "below" is downstream. Add Point, Line and Area find each (Lane Studio's
presets where iD has none: Rapids, Sluice gate, Floodgate, Flood barrier, Check dam, Debris screen, Pressurised
waterway, Canoe pass, Lock chamber, Lagoon…).

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| [`waterway`](https://wiki.openstreetmap.org/wiki/Key:waterway), [`width`](https://wiki.openstreetmap.org/wiki/Key:width), [`est_width`](https://wiki.openstreetmap.org/wiki/Key:est_width) | Documented | The watercourse, and how wide it is |
| [`natural=water`](https://wiki.openstreetmap.org/wiki/Tag:natural=water), [`water`](https://wiki.openstreetmap.org/wiki/Key:water) | Documented | Water areas |
| [`tunnel=culvert`](https://wiki.openstreetmap.org/wiki/Tag:tunnel=culvert), [`covered=yes`](https://wiki.openstreetmap.org/wiki/Tag:covered=yes), [`intermittent=yes`](https://wiki.openstreetmap.org/wiki/Tag:intermittent=yes) | Documented | Under the ground, or dry part of the year |
| [`waterway=weir`](https://wiki.openstreetmap.org/wiki/Tag:waterway=weir), [`waterway=dam`](https://wiki.openstreetmap.org/wiki/Tag:waterway=dam), [`waterway=waterfall`](https://wiki.openstreetmap.org/wiki/Tag:waterway=waterfall), [`waterway=rapids`](https://wiki.openstreetmap.org/wiki/Tag:waterway=rapids) | Documented | In the water |
| [`waterway=lock_gate`](https://wiki.openstreetmap.org/wiki/Tag:waterway=lock_gate), [`waterway=sluice_gate`](https://wiki.openstreetmap.org/wiki/Tag:waterway=sluice_gate) | Documented | Gates across it |
| [`waterway=riverbank`](https://wiki.openstreetmap.org/wiki/Key:waterway) | Deprecated | Read as water, never written |
