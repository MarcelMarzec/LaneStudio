---
title: Street parking
mode: Roadside (⇧K)
zoom: 17 (bays from 18, badges from 19)
keys: [parking:left, parking:right, parking:both, amenity=parking]
wiki: [Street parking, Key:parking]
---

Where cars park along a road, who may and what it costs, and the lines where nobody may.

![Parking bays along the kerbs of a side street, with yellow lines near the junction](../img/guide/street-parking.webp)

## How to use

1. Press `⇧K`, pick **Parking** or **No waiting**, and click the side of each road that has it.
2. For one road, select it and click the **+** at the kerb.
3. Add fee, time limit and zone under its **Parking** field.
4. For car parks and single bays, use [Parking area and Parking spaces](Micromapping.md#car-parks).

### Each side's details

Written as `parking:<side>:<key>`, or `parking:both:<key>` when the sides match.

| Detail | Key |
| --- | --- |
| How cars park | `orientation`, `direction`, `markings`, `staggered` |
| Restriction, and when | `restriction`, `restriction:conditional`, `restriction:reason`, `reason` |
| Cost | `fee`, `charge`, `authentication:disc` |
| Time limit | `maxstay` |
| Who may | `access`, `private`, `disabled`, `zone` |
| Size | `capacity`, `width`, `surface` |

**Upgrade** rewrites the old `parking:lane` and `parking:condition` where the meaning is sure.

### An example

A residents' bay on the left and double yellow lines on the right:

```tags
highway=residential
parking:left=lane
parking:left:orientation=parallel
parking:left:access=private
parking:left:zone=A
parking:right=no
parking:right:restriction=no_parking
```

## What's drawn

### Where cars park (`parking:<side>`)

| Value | Drawn |
| --- | --- |
| `lane` | On the road |
| `street_side` | In bays beside the road |
| `half_on_kerb`, `on_kerb` | Half or fully on the pavement |
| `shoulder` | On the shoulder |
| `yes` | On the road, details unknown |
| `separate` | Mapped as its own area |
| `no` | Nobody parks |

Grey is parking, yellow loading, green charging, blue disabled and purple permit. Bays have lines from zoom 18 unless
`markings=no`. From 19 there is a blue P, with who it is for, cost, time limit
and zone under it from 20.

### No-waiting lines

| Line | When |
| --- | --- |
| Double yellow | `parking:<side>:restriction=no_parking` or `no_standing` |
| Single yellow | The same, at times only |
| Double or single red | `no_stopping` |

Where a country paints none, the line is faint and dotted.

### Parking mapped on its own

- **Street parking areas** (`amenity=parking` with `parking=street_side`, `lane`, `layby`, `on_kerb`, `half_on_kerb` or
  `shoulder`) take the same fields without the prefix.
- **Car parks** are asphalt or their `surface`.
- **Spaces** (`amenity=parking_space`) show what `parking_space` lists:

| Shows | Values |
| --- | --- |
| Fill: its use | normal, delivery, charging, pickup, emergency, vacuum_cleaner, disabled (blue), parent (purple), motorcycle (brown) |
| Painted picture: who it is for | disabled, parent, charging, hgv, bus, motorcycle, caravan, motorhome, trailer, taxi, car_sharing, compact |
| Orange band: kept for | staff, police, veteran, women, men |
| Dashed, with ? | A value the wiki doesn't list |

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `parking:left`, `parking:right`, `parking:both` | Documented | Where cars park |
| `parking:left:orientation`, `parking:left:markings`, `parking:left:capacity` | Documented | The bays |
| `parking:left:restriction`, `parking:left:restriction:conditional` | Documented | No-waiting lines |
| `parking:left:fee`, `parking:left:maxstay`, `parking:left:zone`, `parking:left:access` | Documented | The badge |
| `amenity=parking`, `amenity=parking_space` | Documented | Car parks and spaces |
| `parking_space`, `parking_space_IO` | Documented | What a space is for, and how it is entered |
| `parking:lane`, `parking:condition` | Deprecated | Read, never written |

## See also

- [Micromapping](Micromapping.md)
- [Times and conditions](Times-And-Conditions.md)
- [Access](Access.md)
