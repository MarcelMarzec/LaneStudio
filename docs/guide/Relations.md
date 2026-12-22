# Relations

A [relation](https://wiki.openstreetmap.org/wiki/Relation) ties features together: a bus route, a turn ban, the edge of
a wood with a hole in it. Open one by clicking it in the **Relations** mode (`⇧O`) or the sidebar's *Relations* section.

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
