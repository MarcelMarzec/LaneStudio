---
title: Checks
mode: Every mode
wiki: [Lanes, Relation:connectivity]
---

What Lane Studio finds wrong with tags, lanes and relations, listed in iD's Issues pane with a fix where the answer is certain.

![The Issues pane, listing what is wrong with the roads in view](../img/guide/checks-light.webp)

## How to use

1. Open the **Issues** pane, or select a feature: its issues are at the top of the sidebar.
2. Click an issue to go to it. **i** says why it matters.
3. Pick a fix where one is offered. Check the ground or the imagery first: each fix is one undo step.

### Lane tags

| Check | Fix |
| --- | --- |
| A `*:lanes` tag with more or fewer values than lanes (not where the extra values are the cycle lanes `cycleway:lanes=lane` marks) | — |
| `lanes:forward` + `lanes:backward` + [`lanes:both_ways`](https://wiki.openstreetmap.org/wiki/Key:lanes:both_ways) not adding up to [`lanes`](https://wiki.openstreetmap.org/wiki/Key:lanes) | — |
| An odd `lanes` on a two-way road with no direction counts | — |
| A key tagged with and without a direction | — |
| `lanes` not a whole number; `lanes=0` | [`lane_markings=no`](https://wiki.openstreetmap.org/wiki/Tag:lane_markings=no) |
| An unknown turn value | The right value, for clear misspellings |
| Deprecated `change:lanes` values (`only_left`, `only_right`) | `not_right`, `not_left` |
| `hov=lane` | — (use `hov:lanes`) |
| [`destination`](https://wiki.openstreetmap.org/wiki/Key:destination) (or `destination:ref`, `destination:lanes`…) on a two-way road | — (use `:forward\|backward`) |
| A destination key's parts out of the wiki's order (`destination:lanes:ref`) | Rename it (`destination:ref:lanes`) |
| [`osmc:symbol`](https://wiki.openstreetmap.org/wiki/Key:osmc:symbol) on a way | — (it belongs on the route relation) |
| A [destination sign](https://wiki.openstreetmap.org/wiki/Relation:destination_sign) relation without exactly one `to`, with neither `intersection` nor `from`, with an empty role, whose `to` or `from` misses the intersection, or whose `distance`, `time` or `destination:ref` list differs in count from `destination` | — |
| [`placement`](https://wiki.openstreetmap.org/wiki/Proposal:Placement) with a value the wiki does not have, or a lane the road does not have | — |
| A plain `placement=left_of\|middle_of\|right_of:*` on a two-way road | The same place as `placement:forward` or `placement:backward` |
| [`width`](https://wiki.openstreetmap.org/wiki/Key:width) narrower than the lanes' `width:lanes` | — |
| [`lanes:bus`](https://wiki.openstreetmap.org/wiki/Key:lanes:bus) or [`lanes:psv`](https://wiki.openstreetmap.org/wiki/Key:lanes:psv) with fewer bus lanes marked | Mark the kerb-side lanes |
| The old `opposite_*` cycleway values | Upgrade to `cycleway:<side>` and [`oneway:bicycle`](https://wiki.openstreetmap.org/wiki/Key:oneway:bicycle) |
| The old `busway=lane` | Make them lanes of their own |
| Lanes turning off at a dead end | — |
| A merging lane whose road carries on with as many lanes | — |
| A [`type=connectivity`](https://wiki.openstreetmap.org/wiki/Relation:connectivity) relation without one `from` way, one `to` way and a `via` node or via ways, or with roads not joined at the via | — |
| A `connectivity` value against the wiki's syntax | One statement per from lane, for `1,2:1` (to `1:1\|2:1`) or a from lane listed twice |
| A `connectivity` lane the from or to road does not have | — |

Speed and vehicle limits are checked too, as [Key:maxspeed](https://wiki.openstreetmap.org/wiki/Key:maxspeed),
[Key:maxweight](https://wiki.openstreetmap.org/wiki/Key:maxweight) and [Key:maxheight](https://wiki.openstreetmap.org/wiki/Key:maxheight) list their mistakes:

| Check | Fix |
| --- | --- |
| A limit written against the wiki's form (`4,4`, `3.8m`, `14' 6"`, `7 ft`) or with a unit it doesn't list | The wiki's form (`4.4`, `3.8 m`, `14'6"`, `7'0"`), where it is sure |
| `maxweight=none` | `maxweight:signed=no` |
| A limit for one direction only (`maxheight:forward`), or a `:conditional` limit with none at other times | — |
| `maxweight` on a UK road with a 622.1A sign on it (goods vehicles over a gross weight) | `maxweightrating:hgv`, after checking the sign |
| `maxspeed=signals` or `variable`; `default`; `unposted` or `unknown` | `maxspeed:variable=yes`; `implicit`; remove it |
| `maxspeed=national`, or several limits in one value | — |
| `50mph`, `50 MPH` | `50 mph` |

The dead end and merge checks need the roads around, so they run only where the map data at the road's ends is loaded.

### Lane graph

The **Lane graph** rule links every lane to the next along its road, into its neighbours and across each junction, and
shows what doesn't join up. It is worked out a moment after you stop editing (and after new data
loads, when Issues is set to show everything).

| Check | What to look at |
| --- | --- |
| A lane's arrow points to no road it can take at the junction | Its [`turn:lanes`](https://wiki.openstreetmap.org/wiki/Key:turn) arrows, the junction's one-way roads and [turn restrictions](https://wiki.openstreetmap.org/wiki/Relation:restriction) |
| A lane leads nowhere at a junction: no turn or lane change goes on from it | The same |
| Nothing leads into a lane at a junction | The arrows of the lanes arriving there |
| A `type=connectivity` relation leads lanes into a turn that can't be made | Its `to` way, and the restrictions and one-way roads at its via |
| A way's lanes line up with the roads either side only if it runs off the middle of the road | The imagery: if the way line is drawn there, **Add** the suggested [`placement`](https://wiki.openstreetmap.org/wiki/Proposal:Placement) tag |
| A way's lanes don't fit in the carriageway area mapped round it (the area under 0.6 times their width for 8 m or more) | The area's outline ([`area:highway`](https://wiki.openstreetmap.org/wiki/Key:area:highway)), the lanes and `width` against the imagery |
| A carriageway area drifts away from its way: off its middle, or the way leaves it, for 8 m or more | Which of the two is drawn in the wrong place |

Lanes used both ways, roads inside a junction, and lanes ending at a dead end or the edge of the loaded data are not
checked.

### Car park capacity

| Check | Fix |
| --- | --- |
| [`capacity`](https://wiki.openstreetmap.org/wiki/Key:capacity) on a car park disagrees with the parking spaces mapped in it: more are mapped, or fewer once at least three quarters are | Set `capacity` to the count, and `capacity:disabled` and the other kinds |

### Relations

The **Relations** rule checks each relation against its type's wiki page. What needs a member that isn't
loaded isn't checked.

| Check | Fix |
| --- | --- |
| No members; a member in it twice where that means nothing | —; take the second out |
| The tag that says what it is missing (`route`, `route_master`, `admin_level`, a site's own tag) | — |
| A role its type doesn't have, no role where one is needed, a role on the wrong kind of member, or too many of one | The role from the member's own tags, where that is sure |
| A member it can't have, or none of one it needs | — |
| Multipolygon or boundary: an edge that doesn't close; a hole outside it, or an outside edge inside it | —; the right role |
| Multipolygon: its tags on its edge, or on both; no tags at all | Move them to the relation, or take them off the edge; — |
| Boundary: an `admin_level` that isn't 2 to 12 | — |
| Route master, superroute or network: a member that isn't a route, is another kind of route or has another number | Take it out, where it isn't a route |
| Route: ways that don't meet (all its ways loaded) | Sort, where that joins them; for public transport also the one way between them |
| Public transport route: its stops, roles, ways and ends | Its own list: [Transit](Transit.md#checks) |
| Walking, cycle or riding route with the very same members as another | — |
| Route: `forward` or `backward` ways in one with `alternative`, `excursion`, `approach` or `connection` ways | — |
| Route: `duration`, `interval`, `distance`, `ascent`, `descent` or `colour` written wrong; `interval` where it isn't public transport | The wiki's form, where that is sure; — |
| Route: a `network` for another kind of route (`rcn` on a walking route); access tags, which belong on its ways | `rwn`; — |
| Route: an [`osmc:symbol`](https://wiki.openstreetmap.org/wiki/Key:osmc:symbol) that can't be read, with an unknown colour, background or figure, a white line, a text of more than three letters or without a colour | — |
| `osmc:symbol` with its text where the figure goes (`black:black:X29:white`) | `black:black::X29:white` |
| Stop area group: a member that isn't a stop area; a stop in two stop areas; a stop area without a stop | — |
| Turn restriction: a value, kind of traffic or exception the wiki doesn't list; exceptions without semicolons; `day_on`, `hour_on`… | The wiki's form, where that is sure |
| Turn restriction: more than one `from` or `to` (but for `no_entry` and `no_exit`), a point and roads as `via`, members that aren't roads or don't meet | — |
| Turn restriction: a road that runs on through the junction | Split it, and keep either part |
| Turn restriction: against a one-way road; `no_left_turn` where the turn is to the right | Swap `from` and `to`, where that is right; the other side |
| Camera: something enforced the wiki doesn't list, a limit it doesn't enforce, no `from`, no `to` where the camera isn't on the road, `from` or `to` off the road | — |
| Waterway, building, bridge, street, multilinestring, mirror: members not tagged as such | The tag, where that is sure |

### Layers and building parts

| Check | Fix |
| --- | --- |
| A [`building:part`](https://wiki.openstreetmap.org/wiki/Key:building:part) outside every building outline and in no [`type=building`](https://wiki.openstreetmap.org/wiki/Relation:building) relation ([Simple 3D Buildings](https://wiki.openstreetmap.org/wiki/Simple_3D_Buildings)) | — |
| [`layer`](https://wiki.openstreetmap.org/wiki/Key:layer) on land use, an embankment (`embankment=yes`, `man_made=embankment`) or an indoor feature (floors are [`level`](https://wiki.openstreetmap.org/wiki/Key:level)) | Remove the layer tag |
