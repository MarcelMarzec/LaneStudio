---
title: Signs
mode: Signs (⇧G)
zoom: 18
keys: [traffic_sign, highway=speed_camera, highway=street_lamp]
wiki: [Key:traffic_sign, Road signs in the United Kingdom]
---

Traffic signs, cameras, gantries, road numbers and street furniture.

![The Signs mode, with its tools along the top and signs drawn beside the road](../img/guide/signs-light.webp)

## How to use

1. Press `⇧G` and pick a sign or camera from its picture. Search by name or
   [diagram number](https://wiki.openstreetmap.org/wiki/Road_signs_in_the_United_Kingdom), or open a group.
2. Pick between its **versions**, and the number on it.
3. Click the lane whose traffic it faces. What it restricts goes on the road too.
4. Click a sign on the map to change it: the same pictures and numbers, and **Turn round**.

| On the road | Writes |
| --- | --- |
| From the sign on | Splits the road at the sign and tags the part after it |
| Whole road | Tags the whole road |
| Sign only | Nothing on the road |

- Change a sign later, and the road it stands by changes with it, where it still says what the sign did.
- Speed cameras, red light cameras and message signs have the same menu. A speed camera can take the road's limit.
- Gantries, lamps, milestones and mirrors are under **What stands with them**.

What a sign writes can be a tag (`GB:619` writes `motor_vehicle=no`), a turn restriction (`GB:612`, `613`, `614`), a one-way
direction (`GB:616`) or a point (`GB:801` a lay-by, `GB:2713.1` an SOS phone).

## What's drawn

### Signs and limits

- **Signs** stand on a post, several one above the other. Most of Great Britain's have their picture, and the common ones of 15
  other countries. Others are a plate with their code.
- **Cameras** (`highway=speed_camera`) show their limit; `man_made=surveillance` shows the way it looks.
- **Limits**: a red ring where a limit starts, each way, from the road's own `maxweight`, `maxheight`, `maxwidth`, `maxlength`,
  `maxaxleload` and `maxweightrating`.
- **Across the road**: `man_made=gantry` and `highway=toll_gantry`.
- **Stops**: a red flag for buses, with a shelter (`shelter=yes`); green for trams, blue for stations.
- **Direction signs**: beside the road or over its lanes, from their destinations ([Direction signs](Direction-Signs.md)).
- **Countries**: Great Britain, Germany, France, Belgium, Ireland and the United States have their own weight and size signs.

### Speed limits on the road

- Where the limit changes, each lane has a painted roundel (`maxspeed`, `maxspeed:lanes`).
- `minspeed` is a blue disc.
- `enforcement=average_speed` is a dashed amber line.

### Priority on a narrow stretch

`priority=forward|backward` puts "priority over oncoming vehicles" at one end and "give way" at the other.

### Street furniture

Each is its picture on a small badge, coloured by group; click it to select it. Trees (`diameter_crown`, `leaf_type`) and lamps are
drawn from above. Where they crowd, signs come first and a badge without room is a dot. The rest of the tags are written under it
from zoom 20.

| Group | Points |
| --- | --- |
| Emergency | `emergency=*`: hydrants, defibrillators, assembly points, life rings… |
| Amenities | Benches, bins, post boxes, phones, ATMs, fuel, charging, water, clocks, taxi ranks, recycling… |
| Cycles and parking | Parking, hire, repair, entrances, `park_ride`, `kiss_ride` |
| Barriers off roads (on them, they are drawn across) | `barrier=bollard`, `bollard=*`, `cycle_barrier=*`, planters, bus traps |
| Poles and cabinets | `man_made` cabinets, CCTV, masts, manholes; `power` poles and transformers |
| Trees and more | Trees, shrubs, picnic tables, artwork, information, `historic` points |
| Advertising | `advertising=*` |
| Transport | Entrances, stop positions, `request_stop`, signal boxes, `railway:switch`, milestones |

Signals and crossings have words beside them only when they say more than what is drawn: `traffic_signals:sound`, `:vibration`, `:arrow`,
`:countdown`, `button_operated`, `crossing:bollard`, `:lit`, `:flags`, `:continuous`, `kerb:approach_aid` and the like.

### Other places

iD's other points keep its pin, coloured by sort: food orange, shops purple, health red, transport blue, nature green, sights brown,
the rest grey.

### Road numbers

A plate for each number in `ref`, and motorway junction numbers:

| Country | Plates |
| --- | --- |
| Great Britain | `M` and `A1(M)` white on blue, `A` yellow on green, `B` black on white |
| Germany | `A` in a blue hexagon, `B` black on yellow |
| France | `A` and `N` white on red, `D` black on yellow |
| Netherlands | `A` white on red, `N` black on yellow |
| Italy | `A` in a green octagon, `SS`, `SR` and `SP` white on blue |
| United States | The Interstates' and U.S. Routes' shields |
| Others | By road class: motorways blue, trunk and primary green, the rest white |

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `traffic_sign`, `direction` | Documented | The sign, and which way it faces |
| `highway=speed_camera`, `type=enforcement` | Documented | Cameras, and what they enforce |
| `maxweight`, `maxheight`, `maxwidth`, `maxlength`, `maxaxleload`, `maxweightrating` | Documented | A sign where it starts |
| `priority` | Documented | Who goes first |
| `ref` | Documented | A plate for each number |
| `highway=street_lamp`, `highway=milestone`, `highway=traffic_mirror`, `highway=toll_gantry` | Documented | What stands in the street |

## Not drawn yet

- Pictures of the less common signs: a plate with the code.

## See also

- [Direction signs](Direction-Signs.md)
- [Speed and limits](Speed-And-Limits.md)
