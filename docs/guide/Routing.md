---
title: Routing
mode: Route (⇧R)
zoom: '17'
keys: [turn:lanes, access, oneway, maxspeed]
wiki: [Relation:restriction, Key:turn, Key:access, OSM tags for routing]
---

Where traffic in a lane can go, for each kind of vehicle, and the way from one place to another lane by lane.

![The Route mode, with the routes from one lane in numbered colours and the vehicles to pick from in the sidebar](../img/guide/routing-light.webp)

## How to use

1. Press `⇧R` for the Route mode and pick a vehicle. Editing is off until you press `Esc`.
2. Point at a lane to see every route from it, up to 450 m and four junctions on, in numbered colours. Turns it may not take
   are red, with the reason. Click to pin; click the map to let go.
3. Point at a footway or pavement to see the streets reachable on foot and the crossings used.
4. For a route between two places, use **Start**, **Via** and **End** on the row.

### From one place to another

1. Pick a traveller, press **Start** and click the map, then **End** and click where the route goes. Pressing `Enter` puts the
   point at the map's centre instead (a cross marks it; the arrow keys move the map).
2. **Via** adds a stop between, up to ten. Move one, put it earlier or later (↑ ↓) or take it away (×). **Best order** puts
   them in the quickest order.
3. **Avoid** keeps off tolls ([`toll`](https://wiki.openstreetmap.org/wiki/Key:toll), `toll:hgv`…), ferries or motorways, and you can give a time to leave at.
4. The route is drawn lane by lane, bending across where it changes lane. **Guidance** lists each junction's step with its
   lanes, the ones to use filled, and the turns it couldn't take with the tag or relation that refuses each.

### Vehicles

**Car, Motorcycle, Van, Lorry, Bus, Taxi, Bicycle**: each keeps to the lanes, access tags, height and weight limits
([`maxheight`](https://wiki.openstreetmap.org/wiki/Key:maxheight), [`maxweight`](https://wiki.openstreetmap.org/wiki/Key:maxweight)) and roads open to it, its access keys read down the wiki's hierarchy ([`hgv`](https://wiki.openstreetmap.org/wiki/Key:hgv), then
[`motor_vehicle`](https://wiki.openstreetmap.org/wiki/Key:motor_vehicle), [`vehicle`](https://wiki.openstreetmap.org/wiki/Key:vehicle), [`access`](https://wiki.openstreetmap.org/wiki/Key:access); [`goods`](https://wiki.openstreetmap.org/wiki/Key:goods) is vans only).

- Cycles may ride a one-way road against it with `oneway:bicycle=no` or a contraflow cycle lane
  ([`cycleway=opposite*`](https://wiki.openstreetmap.org/wiki/Key:cycleway), `cycleway:<side>:oneway=-1`), buses with [`oneway:bus=no`](https://wiki.openstreetmap.org/wiki/Tag:oneway:bus=no) or [`oneway:psv=no`](https://wiki.openstreetmap.org/wiki/Tag:oneway:psv=no); drawn along
  the road's line. Cycles keep off [`motorroad=yes`](https://wiki.openstreetmap.org/wiki/Tag:motorroad=yes) and motorways.

## What's drawn

- A route's line runs along its lanes and curves through each junction from the lane driven in by to the lane driven out by.
- Roads take the colour of their access for the vehicle picked, as in the Access mode.
- A route that may be driven in more than one lane is drawn and listed once, with the fewest lane changes.
- Each reads in words: Turn left onto North Road, Take exit 2 onto…

### How routes are found

- Routes follow turn arrows (`turn:lanes`), lane connections
  ([`type=connectivity`](https://wiki.openstreetmap.org/wiki/Relation:connectivity)) and turn restrictions
  ([`type=restriction`](https://wiki.openstreetmap.org/wiki/Relation:restriction), via nodes and via ways, lifted by
  [`except=*`](https://wiki.openstreetmap.org/wiki/Key:except)).
- An arrow leads into the road nearest its angle.
- A roundabout counts as one junction, and passing a driveway or parking aisle counts as none; only the first four
  driveways are routes of their own.
- A route stays in the lane you point at to its first junction, unless the lane becomes one the vehicle may not use
  (a bus lane): then it moves over.
- A turn restriction on a road inside the junction (from the link between two signals, say) holds for the lanes
  arriving before it, and an exit closed to cars and buses (`access=no`, `motor_vehicle=no`) gets no lanes. An arrow
  into such a turn is flagged by the **Lane graph** check in Issues.
- Travel times come from [`maxspeed`](https://wiki.openstreetmap.org/wiki/Key:maxspeed) (a road or zone type such as
  `GB:nsl_single` read as its limit), else a guess by road class shown in the Region pane.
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
- Ferries ([`route=ferry`](https://wiki.openstreetmap.org/wiki/Tag:route=ferry)) are crossed in their
  [`duration`](https://wiki.openstreetmap.org/wiki/Key:duration) (else at 5 km/h), by whoever their `motor_vehicle`,
  `hgv`, `bicycle`, `foot`… tags don't keep off.
- At each junction a route gives guidance: the turn, the road and where it leads (a
  [`destination_sign`](https://wiki.openstreetmap.org/wiki/Relation:destination_sign) relation, else the exit's
  [`destination`](https://wiki.openstreetmap.org/wiki/Key:destination), else `destination:lanes`), the approach's lanes
  with the ones to use highlighted, and each turn it couldn't take with the relation or tag that refuses it (not a
  one-way road coming in: its arrows show that).

### Roundabouts

An entry's arrows name exits in order round the ring, not by angle:

| Entry lane | Leaves by |
| --- | --- |
| `left` (nearside) | The first exit |
| `through` | The exits between, shared in order across the `through` lanes, nearside lane first |
| `right` (offside), or the offside lane when none is | The last exit before going back |
| `reverse` | Back round to the road it came from (no other lane may) |

Arrows on the ring's own ways (`through|right|right`, or `left|through`) say which lanes leave at its next exit and
which go on round, matched in order the same way.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| [`turn:lanes`](https://wiki.openstreetmap.org/wiki/Key:turn:lanes), `change:lanes` | Documented | Which way a lane goes, and where lanes may be changed |
| [`type=restriction`](https://wiki.openstreetmap.org/wiki/Tag:type=restriction), [`type=connectivity`](https://wiki.openstreetmap.org/wiki/Tag:type=connectivity) | Documented | Banned turns, and lanes joined by hand |
| [`oneway`](https://wiki.openstreetmap.org/wiki/Key:oneway), [`oneway:bicycle`](https://wiki.openstreetmap.org/wiki/Key:oneway:bicycle), [`oneway:bus`](https://wiki.openstreetmap.org/wiki/Key:oneway:bus) | Documented | Which way a road runs, and for whom |
| [`access`](https://wiki.openstreetmap.org/wiki/Key:access), [`motor_vehicle`](https://wiki.openstreetmap.org/wiki/Key:motor_vehicle), [`hgv`](https://wiki.openstreetmap.org/wiki/Key:hgv), [`bicycle`](https://wiki.openstreetmap.org/wiki/Key:bicycle), [`foot`](https://wiki.openstreetmap.org/wiki/Key:foot) | Documented | Who may use it |
| [`maxheight`](https://wiki.openstreetmap.org/wiki/Key:maxheight), [`maxweight`](https://wiki.openstreetmap.org/wiki/Key:maxweight), [`maxwidth`](https://wiki.openstreetmap.org/wiki/Key:maxwidth), [`hazmat`](https://wiki.openstreetmap.org/wiki/Key:hazmat) | Documented | What fits |
| [`maxspeed`](https://wiki.openstreetmap.org/wiki/Key:maxspeed), [`maxspeed:type`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:type) | Documented | How long it takes |
| [`route=ferry`](https://wiki.openstreetmap.org/wiki/Tag:route=ferry), [`duration`](https://wiki.openstreetmap.org/wiki/Key:duration), [`toll`](https://wiki.openstreetmap.org/wiki/Key:toll) | Documented | Ferries and tolls |

## See also

- [Speed and limits](Speed-And-Limits.md)
- [Connectivity](Connectivity.md)
