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

1. Press `⇧G`, pick **Sign**, and click the lane whose traffic it faces.
2. Pick the sign from its picture and type its value. **Turn round** flips it. **More GB signs** has the rest, by
   [diagram number](https://wiki.openstreetmap.org/wiki/Road_signs_in_the_United_Kingdom).
3. Under **On the road**, put what it means on the road:
   - **Write from the sign on** splits the road at the sign and tags the part after it.
   - **Write on** tags the whole road.
4. Cameras, message signs, gantries, lamps, milestones and mirrors are placed the same way.

What a sign writes can be a tag (`GB:619` writes `motor_vehicle=no`), a turn restriction (`GB:612`, `613`, `614`), a one-way
direction (`GB:616`) or a point (`GB:801` a lay-by, `GB:2713.1` an SOS phone).

## What's drawn

### Signs and limits

- **Signs** stand on a post, several on one post one above the other. More than 700 are drawn as their picture: most of Great
  Britain's, and the common ones of Germany, the Netherlands, France, Spain, Portugal, Italy, Switzerland, Austria, Slovenia,
  Belgium, Poland, Finland, Sweden, Norway and the United States. Others are a plate with their code.
- **Cameras** (`highway=speed_camera`) show the limit beside them; `man_made=surveillance` shows the way it looks.
- **Limits**: a red ring where a limit starts, each way, from the road's own `maxweight`, `maxheight`, `maxwidth`, `maxlength`,
  `maxaxleload` and `maxweightrating`.
- **Across the road**: `man_made=gantry` and `highway=toll_gantry`.
- **Stops**: a red flag on a post for buses, with a shelter (`shelter=yes`); green for trams, blue for stations.
- **Traffic signals**: heads turned to the traffic they stop.
- **Destination signs**: at each `sign` member of the relation, in its `colour:back`.
- **Countries**: Great Britain, Germany, France, Belgium, Ireland and the United States have their own weight and size signs.

### Speed limits on the road

- Where the limit changes, each lane has a painted roundel (`maxspeed`, `maxspeed:lanes`).
- `minspeed` is a blue disc.
- `enforcement=average_speed` is a dashed amber line.

### Priority on a narrow stretch

`priority=forward|backward` puts "priority over oncoming vehicles" at one end and "give way" at the other.

### Street furniture

Each is its picture on a small badge, coloured by group. Trees (`diameter_crown`, `leaf_type`) and lamps are drawn from above, at
their size. Where they crowd, signs come first and a badge without room is a dot. What else the tags say is written under it from
zoom 20. Click a picture to select what it is of.

| Group | Points |
| --- | --- |
| Emergency | `emergency=*`: hydrants, defibrillators, assembly points, life rings… |
| Amenities | Benches, bins, post boxes, phones, ATMs, fuel, charging, water, clocks, taxi ranks, recycling… |
| Cycles and parking | Parking, hire, repair, entrances, `park_ride`, `kiss_ride` |
| Barriers on paths and off roads (on a road they are [drawn across it](Crossings-And-Markings.md)) | `barrier=bollard`, `bollard=*`, `cycle_barrier=*`, planters, bus traps |
| Poles and cabinets | `man_made` cabinets, CCTV, masts, manholes; `power` poles and transformers |
| Trees and more | Trees, shrubs, picnic tables, artwork, information, `historic` points |
| Advertising | `advertising=*` |
| Transport | Entrances, stop positions, `request_stop`, signal boxes, `railway:switch`, milestones |

Signals and crossings have words beside them only when they say more than what is drawn: `traffic_signals:sound`, `:vibration`, `:arrow`,
`:countdown`, `button_operated`, `crossing:bollard`, `:lit`, `:flags`, `:continuous`, `kerb:approach_aid` and the like.

### Other places

Shops, cafés and the rest of iD's points keep iD's pin, coloured by sort: food orange, shops purple, health red, transport blue,
parks and nature green, sights brown, other places grey.

### Road numbers

Each number of a road's `ref` on a plate in its country's style, and motorway junction numbers:

| Country | Plates |
| --- | --- |
| Great Britain | `M` and `A1(M)` white on blue, `A` yellow on green, `B` black on white |
| Germany | `A` in a blue hexagon, `B` black on yellow |
| France | `A` and `N` white on red, `D` black on yellow |
| Netherlands | `A` white on red, `N` black on yellow |
| Italy | `A` in a green octagon, `SS`, `SR` and `SP` white on blue |
| United States | The Interstates' and U.S. Routes' shields |
| Others | As Great Britain's by road class: motorways blue, trunk and primary roads green, the rest white |

A country's style is the `[shield]` part of its [region profile](../develop/Code-Map.md).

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

- Pictures of the less common signs, and of other countries' signs: a plate with the code.

## See also

- [Direction signs](Direction-Signs.md)
- [Speed and limits](Speed-And-Limits.md)
