---
title: Access
mode: Access (⇧A)
keys: [access, motor_vehicle, hgv, bicycle, foot]
wiki: [Key:access, Conditional restrictions, OSM tags for routing/Access restrictions]
---

Who may use a road, path, gate or car park: `access=*` for everyone, overridden by a key for each kind of transport.

![The Access mode: roads coloured by who may use them, with the key in the sidebar](../img/guide/access-light.webp)

## How to use

1. Press `⇧A` for the Access mode. Roads take the colour of the access the vehicle picked in the sidebar has there.
2. Pick what the sign says (`1` to `9`), then click each road it is on.
3. For one road in detail, select it and use its **Allowed Access** field.

### The mode's tools

| Tool | Writes |
| --- | --- |
| No motor vehicles | `motor_vehicle=no` |
| No lorries | `hgv=no` |
| Buses only | `access=no` + `bus=yes` |
| Private, Permissive | `access=private`, `access=permissive` |
| Destination, Delivery | `motor_vehicle=destination`, `motor_vehicle=delivery` |
| Clear access (More) | Takes every access tag off |

Any other vehicle and value: **Who** and **May they use it** in the sidebar. For one direction, one lane or at times, see
[Speed and Limits](Speed-And-Limits.md#for-part-of-a-road-or-part-of-the-day).

### Allowed Access field

iD's Allowed Access field (on roads, paths, gates, car parks…), with every land transport mode and value the wiki
lists:

- **Rows**: All, HGVs, Cars, Bicycles and Pedestrians, and every other access key tagged ([`psv`](https://wiki.openstreetmap.org/wiki/Key:psv), `goods`, [`horse`](https://wiki.openstreetmap.org/wiki/Key:horse),
  `hgv:forward`, [`motor_vehicle:conditional`](https://wiki.openstreetmap.org/wiki/Key:motor_vehicle:conditional)…): All first, then the groups (all vehicles, motor vehicles), then the
  biggest vehicle down to people on foot, each mode's directions and times under it.
- **An empty row shows what it inherits** (see above), in grey.
- **Values** with what they mean: [`yes`](https://wiki.openstreetmap.org/wiki/Tag:access=yes), [`no`](https://wiki.openstreetmap.org/wiki/Tag:access=no), [`private`](https://wiki.openstreetmap.org/wiki/Tag:access=private), [`permissive`](https://wiki.openstreetmap.org/wiki/Tag:access=permissive), [`destination`](https://wiki.openstreetmap.org/wiki/Tag:access=destination), [`delivery`](https://wiki.openstreetmap.org/wiki/Tag:access=delivery), [`customers`](https://wiki.openstreetmap.org/wiki/Tag:access=customers),
  [`designated`](https://wiki.openstreetmap.org/wiki/Tag:access=designated), [`permit`](https://wiki.openstreetmap.org/wiki/Tag:access=permit), [`discouraged`](https://wiki.openstreetmap.org/wiki/Key:access#access-discouraged), [`agricultural`](https://wiki.openstreetmap.org/wiki/Tag:access=agricultural), [`forestry`](https://wiki.openstreetmap.org/wiki/Tag:access=forestry), [`military`](https://wiki.openstreetmap.org/wiki/Tag:access=military), [`use_sidepath`](https://wiki.openstreetmap.org/wiki/Tag:access=use_sidepath), `dismount` (cycles,
  horses), `no_turnaround` (HGVs), [`unknown`](https://wiki.openstreetmap.org/wiki/Tag:access=unknown).
- **+ Add access type**: any mode in the wiki's hierarchy, biggest first (HGVs, buses, vans, horses, emergency,
  hazardous loads, disabled badge holders…), or for a mode shown, one direction or times and conditions:

  | Picked | Writes | Means |
  | --- | --- | --- |
  | HGVs: Forward | `hgv:forward` | Only traffic going the way the line is drawn, along its direction arrows |
  | HGVs: Backward | `hgv:backward` | Only traffic going against the way the line is drawn |
  | HGVs: Conditional | [`hgv:conditional`](https://wiki.openstreetmap.org/wiki/Key:hgv:conditional) | At times or for some vehicles: `no @ (Mo-Fr 07:00-19:00)`, `destination @ (weight>7.5)` |

## What's drawn

### On the map (Access and Route)

In the Access and [Route](Routing.md) modes, each lane takes the colour of the access the vehicle picked has there, from
its most specific key tagged:

| Colour | Values |
| --- | --- |
| Green | `yes`, `permissive` |
| Teal | `designated` |
| Yellow | `discouraged`, `no_turnaround` |
| Blue | `destination`, `delivery`, `customers` |
| Orange | `private`, `permit`, `agricultural`, `forestry`, `military` |
| Pink | `use_sidepath` |
| Purple | `dismount` |
| Red | `no`, or a lane kept for other traffic (a bus lane, for a car) |
| Grey | `unknown` or another value |

Faded: the value comes from a key above the vehicle's own ([`access=private`](https://wiki.openstreetmap.org/wiki/Tag:access=private) for a lorry). White dashes: a
`:conditional` restriction changes it. The colours are as at the map's time (**Now ▾** in the footer): where a
conditional restriction's times hold then (`no @ (Mo-Fr 07:00-19:00)` on a weekday afternoon), it gives the colour;
a condition the time alone can't tell (a public holiday, sunset, a vehicle's weight) leaves the base value. Nothing tagged: the usual surface. Road areas take their own tags, else
their road's; for a bicycle, paths are coloured too. The panel's key counts the roads in view of each.

### At a time

Lanes are shown as they are at the map's time: `bus:lanes:conditional=designated @ (Mo-Fr 07:00-10:00)|` is a bus lane on a
weekday morning only. Pick another time with **Now ▾** in the footer, or `engine_time=2026-12-14T08:00` in the address.

Who may use a road then is worked out in the wiki's order: a narrower mode beats a wider one (`bus` over `psv` over
`motor_vehicle`), a direction beats none, a `:conditional` beats its base when one of its rules holds (the last that holds
wins), and lanes beat the road.

### How it is read

| Rule | Example |
| --- | --- |
| A mode's own key wins over the one above it | [`hgv`](https://wiki.openstreetmap.org/wiki/Key:hgv) over [`motor_vehicle`](https://wiki.openstreetmap.org/wiki/Key:motor_vehicle) over [`vehicle`](https://wiki.openstreetmap.org/wiki/Key:vehicle) over [`access`](https://wiki.openstreetmap.org/wiki/Key:access) |
| [`goods`](https://wiki.openstreetmap.org/wiki/Key:goods) and `hgv` are separate modes | `goods=no` (vans) says nothing of lorries |
| A direction's key wins for traffic going that way | `hgv:forward=no`: lorries may not go the way the line is drawn |
| A lane's own key wins over the road's | `bus:lanes=designated` on a bus lane |
| `:conditional` changes it at times or for some vehicles | `hgv:conditional=no @ (Mo-Fr 07:00-19:00)` ([Times and conditions](Times-And-Conditions.md)) |
| Nothing tagged: the kind of road decides | a motorway implies [`foot=no`](https://wiki.openstreetmap.org/wiki/Tag:foot=no) (wiki: [OSM tags for routing/Access restrictions](https://wiki.openstreetmap.org/wiki/OSM_tags_for_routing/Access_restrictions)) |

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| [`access`](https://wiki.openstreetmap.org/wiki/Key:access) | Documented | Everyone, unless a narrower key says otherwise |
| [`vehicle`](https://wiki.openstreetmap.org/wiki/Key:vehicle), [`motor_vehicle`](https://wiki.openstreetmap.org/wiki/Key:motor_vehicle), [`hgv`](https://wiki.openstreetmap.org/wiki/Key:hgv), [`goods`](https://wiki.openstreetmap.org/wiki/Key:goods), [`psv`](https://wiki.openstreetmap.org/wiki/Key:psv), [`bus`](https://wiki.openstreetmap.org/wiki/Key:bus) | Documented | Vehicles, from the widest group to one kind |
| [`bicycle`](https://wiki.openstreetmap.org/wiki/Key:bicycle), [`foot`](https://wiki.openstreetmap.org/wiki/Key:foot), [`horse`](https://wiki.openstreetmap.org/wiki/Key:horse) | Documented | Cycling, walking and riding |
| [`motor_vehicle:conditional`](https://wiki.openstreetmap.org/wiki/Key:motor_vehicle:conditional), [`hgv:conditional`](https://wiki.openstreetmap.org/wiki/Key:hgv:conditional) | Documented | At times, or for some vehicles |
| [`bus:lanes`](https://wiki.openstreetmap.org/wiki/Key:bus:lanes), `access:lanes` | Documented | One lane's access, which also gives its type |

## See also

- [Routing](Routing.md)
- [Speed and limits](Speed-And-Limits.md)
- [Times and conditions](Times-And-Conditions.md)
