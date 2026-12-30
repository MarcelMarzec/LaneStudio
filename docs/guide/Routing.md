---
title: Routing
mode: Route (⇧R)
zoom: '17'
keys: [turn:lanes, access, oneway, maxspeed]
wiki: [Relation:restriction, Key:turn, Key:access, OSM tags for routing]
---

Where each lane can go, for each vehicle, and the way between two places lane by lane.

![The Route mode, with the routes from one lane in numbered colours and the vehicles to pick from in the sidebar](../img/guide/routing-light.webp)

## How to use

1. Press `⇧R` and pick a vehicle. Editing is off until `Esc`.
2. Point at a lane to see its routes, up to 450 m on. Banned turns are red, with the reason. Click to pin.
3. Point at a footway to see what can be reached on foot.

### From one place to another

1. Press **Start** and click the map, then **End**. (`Enter` uses the map's centre.)
2. **Via** adds up to ten stops. **Best order** sorts them.
3. **Avoid** tolls, ferries or motorways, or set a time to leave.
4. **Guidance** lists each turn, the lanes to use, and what refuses the others.

## What's drawn

- The route, in its lanes and through each junction as the road is drawn, easing across in a smooth curve to change lane.
- Roads in the colour of their access for that vehicle.

### How routes are found

| Reads | From |
| --- | --- |
| Turns | `turn:lanes`, `type=connectivity` |
| Banned turns | Every `type=restriction`, over several roads or nodes too, with `except` |
| Signs over lanes | `destination:lanes`, `destination:ref:lanes`, `destination:arrow:lanes`, `destination_sign` relations |
| Lane changes | `change:lanes`; made where there is room, never into a lane closed to the vehicle |
| Who may go | `access`, `motor_vehicle`, `hgv`, `bicycle`… by the wiki's hierarchy, per lane too; barriers |
| One way | `oneway`, `oneway:bicycle=no`, `oneway:bus=no`, `oneway:psv=no`, contraflow `cycleway` |
| Size | `maxheight`, `maxweight`, `maxweightrating`, `maxaxleload`, `maxunladenweight`, `maxwidth`, `maxlength`, `hazmat` |
| Time | `maxspeed`, else a guess by road class; `duration` for ferries |
| Conditions | Every `:conditional` form of these, at the time you leave |
| Guidance | `destination_sign` relations, `destination`, `destination:lanes` |

- Without access tags, the wiki's [defaults](https://wiki.openstreetmap.org/wiki/OSM_tags_for_routing/Access_restrictions) apply.
- `discouraged` only makes a road slower.
- A lane's routes go on up to 450 m or four junctions. A roundabout counts as one, passing a driveway as none.
- A lane that becomes a bus lane leads on in the lane beside it.
- Lanes never cross: beside a right-only lane, the lane on its left goes ahead or left, on roundabouts too.
- Past a side road, lanes without arrows all go on. The outer ones may turn off as well.
- A sign naming a road and a direction, such as `A46(S)`, leads to the exit going that way.
- A route turns against the arrows only when the way round is much longer.
- An arrow that leads into a banned turn is flagged in [Checks](Checks.md).

### Roundabouts

An entry's arrows name exits in order round the ring:

| Entry lane | Leaves by |
| --- | --- |
| `left` (nearside) | The first exit |
| `through` | The exits between |
| `right` (offside) | The last exit |
| `reverse` | The road it came from |

Arrows on the ring itself say which lanes leave at the next exit.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `turn:lanes`, `change:lanes` | Documented | Where a lane goes, and may change |
| `type=restriction`, `type=connectivity` | Documented | Banned turns, joined lanes |
| `oneway`, `oneway:bicycle`, `oneway:bus` | Documented | Which way, and for whom |
| `access`, `motor_vehicle`, `hgv`, `bicycle`, `foot` | Documented | Who may use it |
| `maxheight`, `maxweight`, `maxwidth`, `hazmat` | Documented | What fits |
| `maxspeed`, `maxspeed:type` | Documented | How long it takes |
| `route=ferry`, `duration`, `toll` | Documented | Ferries and tolls |

## See also

- [Speed and limits](Speed-And-Limits.md)
- [Connectivity](Connectivity.md)
