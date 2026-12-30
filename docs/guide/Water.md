---
title: Water
zoom: '16'
keys: [waterway, natural=water, water, width]
wiki: [Key:waterway, Key:water, Waterways]
---

Rivers, streams and drains at their width, water areas, and what stands in them.

![A canal and a river running under motorway bridges](../img/guide/water.webp)

## How to use

1. Draw a river or stream along its flow, and set its **Width**.
2. Map wide water as an area. Its line is then not drawn.
3. Put a weir, lock gate or sluice on the watercourse's node, or draw it across.
4. **Natural features** in the Layers pane hides water areas.

## What's drawn

### Watercourses

At `width` or `est_width`, or untagged:

| Tag | Width |
| --- | --- |
| `waterway=ditch`, `waterway=pressurised` | 1 m |
| `waterway=stream`, `waterway=fish_pass` | 1.5 m |
| `waterway=drain`, `waterway=canoe_pass` | 2 m |
| `waterway=tidal_channel` | 5 m |
| `waterway=river` | 10 m |
| `waterway=canal` | 12 m |

`tunnel=culvert` is faded, and `intermittent=yes` or `seasonal` paler; both have dashed banks. iD draws `link`, `fairway` and
`flowline`.

### Water areas

`natural=water` with any `water=*`, `waterway=dock`, and the older `landuse=reservoir` and `landuse=basin`. `intermittent=yes` is paler; `covered=yes` and `location=underground`
are faint.

### In the water

| Tag | Drawn |
| --- | --- |
| `waterway=weir`, `waterway=waterfall` | A sill or lip, with white water below |
| `waterway=rapids` | White water |
| `waterway=dam` | Concrete |
| `waterway=lock_gate` | Gates pointing upstream |
| `waterway=sluice_gate`, `floodgate`, `security_lock`, `check_dam` | A gate across |
| `waterway=debris_screen` | A screen across |

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `waterway`, `width`, `est_width` | Documented | The watercourse and its width |
| `natural=water`, `water` | Documented | Water areas |
| `tunnel=culvert`, `covered=yes`, `intermittent=yes` | Documented | Underground, or dry part of the year |
| `waterway=weir`, `waterway=dam`, `waterway=waterfall`, `waterway=rapids` | Documented | In the water |
| `waterway=lock_gate`, `waterway=sluice_gate` | Documented | Gates across it |
| `waterway=riverbank` | Deprecated | Read as water, never written |
