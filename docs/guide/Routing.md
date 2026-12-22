# Routing

**Route** (`⇧R`, [Modes](Modes.md)) shows where traffic in a lane can go. Editing is off while it is on; Esc leaves.

## Using it

- Hover a lane to see every route a vehicle in it can take, up to 450 m and four junctions on, in numbered colours,
  with the lanes traffic comes from and the turns it may not take (red, with the reason). Click to pin; click the map
  to let go.
- A route's line runs along the lanes and curves through each junction from the lane driven in by to the lane
  driven out by, as the turn is driven: across a dual carriageway's middle link, round a U-turn, and into a road whose
  lanes begin behind the turning lane (a slip lane joining beyond the node) further on. Over a link whose lanes are
  not drawn (inside a junction), it keeps to where its lane would be, not the road's middle, and where lanes are drawn
  right up to a node it rounds the corner rather than turning on the spot. Where the junction draws a lane's guide
  line through it, the route follows that line, lane for lane (Mytnaya Street into Apakov Passage, Moscow).
- Hover a footway or pavement to see the streets reachable on foot and the crossings used.
- The roads take the colour of their access for the vehicle picked: see [Access](Access.md#on-the-map-access-and-route).

## Vehicles

**Car, Motorcycle, Van, Lorry, Bus, Taxi, Bicycle**: each keeps to the lanes, access tags, height and weight limits
([`maxheight`](https://wiki.openstreetmap.org/wiki/Key:maxheight), [`maxweight`](https://wiki.openstreetmap.org/wiki/Key:maxweight)) and roads open to it, its access keys read down the wiki's hierarchy ([`hgv`](https://wiki.openstreetmap.org/wiki/Key:hgv), then
[`motor_vehicle`](https://wiki.openstreetmap.org/wiki/Key:motor_vehicle), [`vehicle`](https://wiki.openstreetmap.org/wiki/Key:vehicle), [`access`](https://wiki.openstreetmap.org/wiki/Key:access); [`goods`](https://wiki.openstreetmap.org/wiki/Key:goods) is vans only, see [Access](Access.md)).

- Cycles may ride a one-way road against it with `oneway:bicycle=no` or a contraflow cycle lane
  ([`cycleway=opposite*`](https://wiki.openstreetmap.org/wiki/Key:cycleway), `cycleway:<side>:oneway=-1`), buses with [`oneway:bus=no`](https://wiki.openstreetmap.org/wiki/Tag:oneway:bus=no) or [`oneway:psv=no`](https://wiki.openstreetmap.org/wiki/Tag:oneway:psv=no); drawn along
  the road's line. Cycles keep off [`motorroad=yes`](https://wiki.openstreetmap.org/wiki/Tag:motorroad=yes) and motorways.

## How routes are found

- Routes follow turn arrows (`turn:lanes`), lane connections ([`type=connectivity`](https://wiki.openstreetmap.org/wiki/Tag:type=connectivity)) and turn restrictions
  ([`type=restriction`](https://wiki.openstreetmap.org/wiki/Tag:type=restriction), via nodes and via ways, lifted by [`except=*`](https://wiki.openstreetmap.org/wiki/Key:except)), and keep to their lane through short links.
- A route that turned into the link between the halves of a dual carriageway carries on across it: the link's arrows
  are for the traffic driving straight into it (a link without arrows may still be turned in, as a gap for U-turns).
- Where a road divides into one-way roads (a fork, see [Junctions](Junctions.md)), each lane leads into its own
  branch, by the branches' own arrows or else in order.
- An arrow leads into the road nearest its angle. A left or right arrow with none within 70° takes the road leaving
  furthest to that side (a slip road parting at a shallow angle); an ordinary turn wins over a hairpin sharper than 120°.
- On a stretch too short to change lanes, a route enters a lane that leads on, not one whose only way on is banned
  (a right turn lane whose turn is a banned U-turn).
- Unmarked lanes all carry on along a road bending through a junction (the exit nearest straight on, within 60°, with
  every other exit at least 30° further round), so two right-turn lanes each keep to their own lane beyond it.
- A lane added where a road widens (a turn lane opening beside the lanes going on) can be entered from the lane beside
  it, whether or not that lane's arrow says so (Ropewalk, Lincoln: `through|through;slight_right` into
  `through|through|right`). Where a road gains lanes, a route going on into a lane beside the one it leaves eases
  across over a lane change's length, rather than stepping sideways at the node. A lane fed by another road's turn
  (Apakov Passage's left lanes, taking Mytnaya Street's left turns) is not one of these added lanes.
- A route that may be driven in more than one lane along a road (two right-turn lanes side by side) is drawn into
  each of them, in its colour, and listed once (Ropewalk, Lincoln: `through|through|right|right`).

## Roundabouts

An entry's arrows name exits in order round the ring, not by angle:

| Entry lane | Leaves by |
| --- | --- |
| `left` (nearside) | The first exit |
| `through` | The exits between, shared in order across the `through` lanes, nearside lane first |
| `right` (offside), or the offside lane when none is | The last exit before going back |
| `reverse` | Back round to the road it came from (no other lane may) |

Arrows on the ring's own ways (`through|right|right`, or `left|through`) say which lanes leave at its next exit and
which go on round, matched in order the same way.

On the OpenStreetMap wiki: [Relation:restriction](https://wiki.openstreetmap.org/wiki/Relation:restriction), [Relation:connectivity](https://wiki.openstreetmap.org/wiki/Relation:connectivity), [Key:turn](https://wiki.openstreetmap.org/wiki/Key:turn), [Key:access](https://wiki.openstreetmap.org/wiki/Key:access).

## In the new engine

With the new engine on (`#engine=lanes`), a junction's lanes lead only into turns its router can drive:

- A turn restriction on a road inside the junction (from the link between two signals, say) holds for the lanes
  arriving before it, and an exit closed to cars and buses (`access=no`, `motor_vehicle=no`) gets no lanes. An arrow
  into such a turn is flagged by the **Lane graph** check.
- Travel times come from [`maxspeed`](https://wiki.openstreetmap.org/wiki/Key:maxspeed) (a road or zone type such as
  `GB:nsl_single` read as its limit), else a guess by road class shown in the Why pane's Region rules.
- Its routes keep to lanes: a lane change is made early, never across a solid line
  ([`change:lanes`](https://wiki.openstreetmap.org/wiki/Key:change)) or in the last metres before a junction, and
  never into a lane the vehicle may not use (`bus:lanes`, `motor_vehicle:lanes`…).
- It routes a car, motorcycle, van, lorry (with or without dangerous goods), bus, bicycle or walker. A lorry or van
  keeps within every limit ([`maxheight`](https://wiki.openstreetmap.org/wiki/Key:maxheight), `maxweight`,
  `maxweightrating`, `maxaxleload`, `maxunladenweight`, `maxwidth`, `maxlength`, each also `:hgv`, `:forward`…, and
  per lane, `maxheight:lanes`, where it fits under the roomiest lane),
  [`hazmat=no`](https://wiki.openstreetmap.org/wiki/Key:hazmat) and barriers it can't pass (a bollard stops a car but
  not a bicycle; `locked=yes` stops all). Where a road has no access tags, the worldwide defaults of
  [OSM tags for routing](https://wiki.openstreetmap.org/wiki/OSM_tags_for_routing/Access_restrictions) apply (no
  bicycles on motorways, bicycles walked on footways). `hgv=discouraged` and the like only make a road slower.
- Routes are for a moment, the departure time (else the map's time, **Now ▾** in the footer): conditional access
  (`motor_vehicle:conditional=no @ (Mo-Fr 07:00-09:30)`), `oneway:conditional` (a reversible road's direction),
  `maxspeed:conditional`, conditional weight and size limits, `restriction:conditional` and
  `restriction:<vehicle>:conditional` on turn restrictions, and gates with `access:conditional` all apply as their
  [conditions](https://wiki.openstreetmap.org/wiki/Conditional_restrictions) say. The old `day_on`, `day_off`,
  `hour_on` and `hour_off` keys on restrictions (deprecated since 2013) are read as a condition too.
- At each junction a route gives guidance: the turn, the road and where it leads (a
  [`destination_sign`](https://wiki.openstreetmap.org/wiki/Relation:destination_sign) relation, else the exit's
  [`destination`](https://wiki.openstreetmap.org/wiki/Key:destination), else `destination:lanes`), the approach's lanes
  with the ones to use highlighted, and each turn it couldn't take with the relation or tag that refuses it (not a
  one-way road coming in: its arrows show that).
- Ferries ([`route=ferry`](https://wiki.openstreetmap.org/wiki/Tag:route=ferry)) are crossed in their
  [`duration`](https://wiki.openstreetmap.org/wiki/Key:duration) (else at 5 km/h), by whoever their `motor_vehicle`,
  `hgv`, `bicycle`, `foot`… tags don't keep off.
- **Route from A to B** (with the new engine on: **Start**, **Via**, **End**, **Avoid** and **Guidance** on the row, and at the foot of the panel): pick a traveller, **Set A** and
  click the map, then click where the route ends (**Move A**/**Move B** to change them), and optionally a time to leave
  at. Instead of clicking, press Enter to put the point at the map's centre (a cross marks it; the arrow keys move
  the map). **+ Add stop** adds up to ten stops between A and B, each moved, put earlier or later (↑ ↓) or taken
  away (×); **Best order** puts them in the quickest order, A first and B last. **Avoid** keeps off tolls
  ([`toll`](https://wiki.openstreetmap.org/wiki/Key:toll), `toll:hgv`…), ferries or motorways. The route is drawn
  over the map lane by lane, bending across where it changes lane; the panel lists each junction's step with its lanes (the ones to use filled) and the turns it
  couldn't take, each with its tag or relation.
