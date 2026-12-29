---
title: Checks
mode: Every mode
wiki: [Lanes, Relation:connectivity]
---

Mistakes in tags, lanes and relations, listed in iD's Issues pane.

![The Issues pane, listing what is wrong with the roads in view](../img/guide/checks-light.webp)

## How to use

1. Open the **Issues** pane, or select a feature: its issues are at the top of the sidebar.
2. Click an issue to go to it. **i** says why it matters.
3. Check the ground or imagery, then pick a fix. A fix is offered only where the answer is certain.

### Lane tags

| Check | Fix |
| --- | --- |
| A `*:lanes` tag has more or fewer values than lanes | — |
| Direction counts don't add up to `lanes`, or an odd `lanes` has none | — |
| A key tagged with and without a direction | — |
| `lanes=0`, or not a whole number | `lane_markings=no` |
| An unknown turn value | The right one, if clear |
| `change:lanes=only_left`, `only_right` (deprecated) | `not_right`, `not_left` |
| `hov=lane` | — (use `hov:lanes`) |
| `destination` on a two-way road | — (use `:forward\|backward`) |
| `destination:lanes:ref`, in the wrong order | `destination:ref:lanes` |
| `osmc:symbol` on a way | — (goes on the route) |
| `placement` the wiki or the road doesn't have | — |
| Plain `placement` on a two-way road | `placement:forward` or `placement:backward` |
| `width` narrower than `width:lanes` | — |
| `lanes:bus` or `lanes:psv` above the bus lanes marked | Mark the kerb-side lanes |
| `cycleway=opposite_*`, `busway=lane` (old) | Today's tags |
| Lanes turning off at a dead end; a merge that loses no lane | — |
| A `connectivity` relation with wrong members, syntax or lanes | The syntax, if clear |
| A destination sign relation with wrong members or lists | — |

### Speed and size limits

| Check | Fix |
| --- | --- |
| A form or unit the wiki doesn't list (`4,4`, `3.8m`, `7 ft`, `50mph`) | `4.4`, `3.8 m`, `7'0"`, `50 mph` |
| `maxweight=none` | `maxweight:signed=no` |
| A limit in one direction only, or `:conditional` alone | — |
| `maxweight` where the UK sign is 622.1A | `maxweightrating:hgv` |
| `maxspeed=signals`, `variable` | `maxspeed:variable=yes` |
| `maxspeed=default`; `unposted`, `unknown` | `implicit`; remove it |
| `maxspeed=national`, or several limits in one value | — |

### Lane graph

Follows every lane along its road and across each junction, a moment after you stop editing.

| Check | Look at |
| --- | --- |
| An arrow points to no road it can take | `turn:lanes`, one-way roads, turn restrictions |
| A lane leads nowhere, or nothing leads into it | The same, and the lanes arriving |
| A `connectivity` relation makes a turn that isn't allowed | Its `to` way, and restrictions |
| Lanes line up only if the way is off the middle | The imagery: **Add** the suggested `placement` |
| Lanes don't fit the mapped carriageway area, or it drifts from the way | `area:highway`, `width`, or which is drawn wrong |

Not checked: lanes used both ways, inside junctions, and at the edge of the loaded data.

### Car park capacity

`capacity` that disagrees with the spaces mapped (at least three quarters of them). The fix sets the count, `capacity:disabled`
and the other kinds.

### Relations

Checked against the wiki page of the relation's type, once its members are loaded.

| Relation | Checks |
| --- | --- |
| Any | No members, a repeated member, a missing type tag, wrong or missing roles |
| Multipolygon, boundary | Open edges, holes outside, tags on the edge, `admin_level` not 2 to 12 |
| Route master, superroute, network | Members that aren't the same kind of route or number |
| Route | Gaps (**Sort** fixes some), wrong `network`, access tags, `duration`, `interval`, `distance`, `ascent`, `descent`, `colour`, `osmc:symbol` |
| Public transport route | See [Transit](Transit.md#checks) |
| Stop area, stop area group | Wrong members, no stop, a stop in two areas |
| Turn restriction | Unknown values, wrong members, a road that needs splitting, a turn against a one-way road |
| Camera (`enforcement`) | Unknown values, missing `from` or `to` |
| Waterway, building, bridge, street, multilinestring, mirror | Members not tagged as such |

### Layers and building parts

| Check | Fix |
| --- | --- |
| A `building:part` outside every building ([Simple 3D Buildings](https://wiki.openstreetmap.org/wiki/Simple_3D_Buildings)) | — |
| `layer` on land use, an embankment or an indoor feature | Remove it |
