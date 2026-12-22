# Relations

A [relation](https://wiki.openstreetmap.org/wiki/Relation) ties features together: a bus route, a turn ban, the edge of
a wood with a hole in it. Open one by clicking it in the **Relations** mode (`⇧O`) or the sidebar's *Relations* section.

## New relations

**New relation ▾** in the Relations mode makes one of what is selected, with the tags and roles the wiki gives its type:

| Group | Types |
| --- | --- |
| Areas | [Area with holes or pieces](https://wiki.openstreetmap.org/wiki/Relation:multipolygon) (an outline inside another becomes a hole, and the area's tags move to the relation), [boundary](https://wiki.openstreetmap.org/wiki/Relation:boundary) |
| Routes | [Bus, tram, underground, train, ferry, walking, cycle, mountain bike, riding and road routes](https://wiki.openstreetmap.org/wiki/Relation:route), [route master](https://wiki.openstreetmap.org/wiki/Relation:route_master), [superroute](https://wiki.openstreetmap.org/wiki/Relation:superroute) |
| Stops | [Stop area](https://wiki.openstreetmap.org/wiki/Tag:public_transport=stop_area), [stop area group](https://wiki.openstreetmap.org/wiki/Tag:public_transport=stop_area_group) |
| Junctions and signs | [Turn restriction](https://wiki.openstreetmap.org/wiki/Relation:restriction), [lane connections](https://wiki.openstreetmap.org/wiki/Relation:connectivity), [direction sign](https://wiki.openstreetmap.org/wiki/Relation:destination_sign), [camera](https://wiki.openstreetmap.org/wiki/Relation:enforcement), [traffic mirror](https://wiki.openstreetmap.org/wiki/Relation:traffic_mirror) |
| Other | [Site](https://wiki.openstreetmap.org/wiki/Relation:site), [river or stream](https://wiki.openstreetmap.org/wiki/Relation:waterway), or **Another type…** picked in the sidebar |

- A greyed out one says what to select first. For a turn, select the road from, then the road to.
- A route or stop area can start empty: click its members on the map, `Esc` when done. For public transport, use the
  [Transit mode](Transit.md).
- Types the wiki doubts or only proposes (`street`, `building`, `bridge`…) can be edited, but aren't offered.

What is wrong with a relation is listed in Issues: [Checks](Checks.md#relations).

## Members

The sidebar's **Members** section lists what is in the relation, in order, with each member's role and name. The same
numbers are on the map.

| To | Do |
| --- | --- |
| Select a member | Click its name |
| Change its role | Pick one from the list: the roles that relation type has on the wiki come first, each with what it is for |
| Move it | Drag its number, or `Alt` with `↑` or `↓` |
| Take it out | The bin |
| Add features on the map | **Add on map**, then click them; click a member to take it out (`Shift` adds it again). `Esc` when done |
| Add what is selected | **Add selected** in the Relations mode, or **Add to the open relation** in the right-click menu |

A feature added goes where it belongs in the order: a way in the gap it fills or at the end it meets, a stop where the
route passes it. Its role comes from its own tags (`public_transport=platform` is a `platform`), or for a ring inside
an area, `inner`.

## Order and gaps

- A route's **gaps** are marked in the list, with how far apart the two ways are. **Next gap** goes to each.
- *Meets the way before part way along* means a way needs splitting there.
- **Sort** puts ways end to end, and stops in the order the route passes them (stops first in a
  [public transport version 2](https://wiki.openstreetmap.org/wiki/Public_transport#Service_routes) route). The new
  order is shown first, with the members that move marked: **Apply order** or **Cancel**. It is one step to undo.
- Sort also works on multipolygons, boundaries (rings, outer ones first) and rivers. A relation already in order isn't
  touched.
- Gaps and Sort need every member: **Load members** fetches those not on the map yet.

## Junctions and cameras

These have a field of their own, with a row for each role (**From**, **Via**, **To**…): **Pick**, then click the road or
point on the map.

| Relation | The field |
| --- | --- |
| [Turn restriction](https://wiki.openstreetmap.org/wiki/Relation:restriction) | Banned, the only way, no entry or no exit; which turn; who it holds for (`restriction:hgv`); **Except** (`except`); **At times…** ([conditions](Times-And-Conditions.md)) |
| [Lane connections](https://wiki.openstreetmap.org/wiki/Relation:connectivity) | A table of the lanes from and to: click once where a lane leads, again where it takes a lane change (`(2)`). To drag lanes on the map, use the [Connect mode](Connectivity.md) |
| [Camera](https://wiki.openstreetmap.org/wiki/Relation:enforcement) | What it enforces, and its limit. For **From** and **To**, a click on the road puts a point there |
| [Direction sign](https://wiki.openstreetmap.org/wiki/Relation:destination_sign) | The [sign builder](Direction-Signs.md) |

## Routes

A route's relation has a field for every tag on the wiki's [list for routes](https://wiki.openstreetmap.org/wiki/Relation:route#Tags);
those seldom used are in **Add field**.

- **Waymark** ([`osmc:symbol`](https://wiki.openstreetmap.org/wiki/Key:osmc:symbol), walking, cycle and riding routes):
  pick the background, one or two figures and a text of up to three letters from pictures. The line's colour on maps
  follows the waymark until you pick another.
- **Walking and cycling routes** in the [Layers pane](Getting-Started.md#layers-pane-b) draws these routes on the map as lines in that
  colour, side by side where they share a path, with their waymark (or `ref`) on a badge. Click a badge to open the route. The
  route that is open is always drawn.
- **Network** on a road route ([`network`](https://wiki.openstreetmap.org/wiki/Key:network)) lists the country's own networks first.
- An `alternative`, `excursion`, `approach`, `connection` or `link` way can leave the route anywhere: it isn't a gap, and Sort leaves it
  where it is.
