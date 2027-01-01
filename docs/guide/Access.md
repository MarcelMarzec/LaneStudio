---
title: Access
mode: Access (⇧A)
keys: [access, motor_vehicle, hgv, bicycle, foot]
wiki: [Key:access, Conditional restrictions, OSM tags for routing/Access restrictions]
---

Who may use a road, path, gate or car park.

![The Access mode: roads coloured by who may use them, with the key in the sidebar](../img/guide/access-light.webp)

## How to use

1. Press `⇧A` and pick a vehicle. Roads take the colour of its access.
2. Pick a restriction from its sign (`1` to `9`), then click each road it is on, and again to take it off.
3. For one road in detail, use its **Allowed Access** field.

### The mode's tools

| Tool | Writes |
| --- | --- |
| No motor vehicles | `motor_vehicle=no` |
| No HGVs | `hgv=no` |
| Buses only | `access=no` + `bus=yes` |
| Private, Permissive | `access=private`, `access=permissive` |
| Destination, Delivery | `motor_vehicle=destination`, `motor_vehicle=delivery` |
| Another kind of traffic (`8`) | What you pick for it, such as `bicycle=no` |
| Clear access (More) | Removes every access tag |

### Another kind of traffic

1. Under **Another kind of traffic**, pick who, and whether they may use the road.
2. Press **Add … to roads**, unless picking already turned it on. While it is on, it is marked **Adding to roads** and
   named at the top of the menu, and the map's colours are for that traffic where it has its own.
3. Click each road, and again to take it off. What changed shows at the bottom of the map.
4. Press **Stop adding** or `Esc` when done.

For one direction, one lane or some times, see
[Speed and limits](Speed-And-Limits.md#for-part-of-a-road-or-part-of-the-day).

### Allowed Access field

- A row for each kind of traffic, widest group first. Grey shows what it inherits.
- **+ Add access type** adds any mode on the wiki, one direction, or times:

| Picked | Writes | Means |
| --- | --- | --- |
| HGVs: Forward | `hgv:forward` | Traffic going the way the line is drawn |
| HGVs: Backward | `hgv:backward` | Traffic going against it |
| HGVs: Conditional | `hgv:conditional` | At times, or for some: `no @ (Mo-Fr 07:00-19:00)` |

## What's drawn

### On the map (Access and Route)

| Colour | Values |
| --- | --- |
| Green | `access=yes`, `access=permissive` |
| Teal | `access=designated` |
| Yellow | `access=discouraged`, `no_turnaround` |
| Blue | `access=destination`, `access=delivery`, `access=customers` |
| Orange | `access=private`, `access=permit`, `access=agricultural`, `access=forestry`, `access=military` |
| Pink | `access=use_sidepath` |
| Purple | `dismount` |
| Red | `access=no`, or a lane kept for others |
| Grey | `access=unknown`, or another value |

- Faded: inherited from a wider key.
- White dashes: a `:conditional` tag changes it.
- Nothing tagged: the usual surface.

### At a time

Colours and lane types are as they are at the map's time. Change it with **Now ▾** in the footer.

### How it is read

| Rule | Example |
| --- | --- |
| A narrower key wins | `hgv` over `motor_vehicle` over `vehicle` over `access` |
| Vans and HGVs are separate | `goods=no` says nothing of `hgv` |
| A direction wins over none | `hgv:forward=no` |
| A condition that holds wins | `hgv:conditional=no @ (Mo-Fr 07:00-19:00)` ([Times and conditions](Times-And-Conditions.md)) |
| A lane wins over the road | `bus:lanes=designated` |
| Nothing tagged | The kind of road decides: no walking on a motorway |

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `access` | Documented | Everyone |
| `vehicle`, `motor_vehicle`, `hgv`, `goods`, `psv`, `bus` | Documented | Vehicles |
| `bicycle`, `foot`, `horse` | Documented | Cycling, walking and riding |
| `motor_vehicle:conditional`, `hgv:conditional` | Documented | At times, or for some vehicles |
| `bus:lanes`, `access:lanes` | Documented | One lane's access and type |

## See also

- [Routing](Routing.md)
- [Speed and limits](Speed-And-Limits.md)
- [Times and conditions](Times-And-Conditions.md)
