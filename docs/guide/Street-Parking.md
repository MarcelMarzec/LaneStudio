---
title: Street parking
mode: Roadside (⇧K)
zoom: 17 (bays from 18, badges from 19)
keys: [parking:left, parking:right, parking:both, amenity=parking]
wiki: [Street parking, Key:parking]
---

Where cars park along a road, what it costs and who may, and the lines where nobody may.

![Parking bays along the kerbs of a side street, with yellow lines near the junction](../img/guide/street-parking.webp)

## How to use

1. Press `⇧K` for the Roadside mode, pick **Parking** or **No waiting**, then click the side of each road that has it.
2. For one road, select it, click the **+** at the kerb, and pick **Parking** or **No-waiting lines**.
3. Add the details (fee, time limit, zone, who it is for) under the road's **Parking** field.
4. For a car park or bays mapped one by one, draw them with [Row of spaces](Micromapping.md#car-parks).

### Each side's details

Folded under a title that sums them up ("Backward side parking: lane on the road, diagonal, pay, 2h, zone A").
Written as `parking:<side>:<key>`, or `parking:both:<key>` when both sides match.

| Shown from the start | In Add field |
| --- | --- |
| How cars park ([`orientation`](https://wiki.openstreetmap.org/wiki/Key:orientation): parallel, diagonal, perpendicular) | Parked facing ([`direction`](https://wiki.openstreetmap.org/wiki/Key:direction): back_in, head_in) |
| Restriction ([`restriction`](https://wiki.openstreetmap.org/wiki/Key:restriction): no parking, no stopping, no standing, loading only, charging only, none) | Bays marked ([`markings`](https://wiki.openstreetmap.org/wiki/Key:markings)), charge ([`charge`](https://wiki.openstreetmap.org/wiki/Key:charge)) |
| Restriction at times (`restriction:conditional`, as `no_parking @ (Mo-Sa 08:00-18:30)`: [rules to add and order](Times-And-Conditions.md)) | [`fee:conditional`](https://wiki.openstreetmap.org/wiki/Key:fee:conditional), `maxstay:conditional`, [`access:conditional`](https://wiki.openstreetmap.org/wiki/Key:access:conditional) |
| Pay to park ([`fee`](https://wiki.openstreetmap.org/wiki/Key:fee)), time limit ([`maxstay`](https://wiki.openstreetmap.org/wiki/Key:maxstay)) | Kept for ([`private`](https://wiki.openstreetmap.org/wiki/Key:private)), disabled drivers ([`disabled`](https://wiki.openstreetmap.org/wiki/Key:disabled)), disc (`authentication:disc`) |
| Who may park ([`access`](https://wiki.openstreetmap.org/wiki/Key:access)), zone ([`zone`](https://wiki.openstreetmap.org/wiki/Key:zone)) | Spaces ([`capacity`](https://wiki.openstreetmap.org/wiki/Key:capacity)), width, surface, `staggered`, `reason`, `restriction:reason` |

Where nobody parks, only the restriction and its reason show. A road with the old scheme (`parking:lane=*`,
`parking:condition=*`) has an **Upgrade** button that rewrites what can be read for sure and keeps the rest.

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
| `lane` | On the road, inside the kerb |
| `street_side` | In bays beside the road (a layby) |
| `half_on_kerb` | Half on the road (half its width counts in the road's [`width`](https://wiki.openstreetmap.org/wiki/Key:width)) |
| `on_kerb` | On the pavement, beyond the kerb |
| [`shoulder`](https://wiki.openstreetmap.org/wiki/Key:shoulder) | On the shoulder |
| `yes` | On the road, details unknown |
| `separate` | Mapped as its own area |
| `no` | Nobody parks (see no-waiting lines) |

Parking strips are grey with a dashed line along the road's side, loading yellow, charging green, disabled blue and permit purple. From zoom 18 there is a line every
6 m along the kerb, or every 2.4 m across it (leaning for diagonal parking), unless `markings=no`. From zoom 19 there is
a blue P; what it is kept for, Pay or Free, the time limit, the zone and Disc are written under it from zoom 20.

### No-waiting lines

Painted just inside the kerb, where the country paints them:

| Line | When |
| --- | --- |
| Double yellow | `parking:<side>:restriction=no_parking` or `no_standing` (at any time) |
| Single yellow | Banned at times only (`restriction:conditional=no_parking @ …`, or `no_parking` lifted with `none @ …`) |
| Double or single red | `no_stopping` (a red route) |

In a country that paints none, a faint dotted line shows the restriction.

### Parking mapped on its own

- Street parking areas (`amenity=parking` + `parking=street_side|lane|layby|on_kerb|half_on_kerb|shoulder`) take the same
  fields without the `parking:<side>:` prefix. They are grey, with a solid outline where the bays are painted
  ([`markings=yes`](https://wiki.openstreetmap.org/wiki/Key:markings)), else dashed. Each has a preset (Parking lane, Parking
  layby, Pavement parking, Half-on-pavement parking, Shoulder parking).
- Car parks (`amenity=parking`, no `parking=*` or `parking=surface`) are asphalt or their `surface`, under the roads and spaces in them, and can be clicked anywhere on them.
- Parking spaces (`amenity=parking_space`) are drawn in layers from zoom 18, words from 20, so a list of
  [`parking_space=*`](https://wiki.openstreetmap.org/wiki/Key:parking_space) values draws in any order:

| Layer | Shows | Values |
| --- | --- | --- |
| Fill | What the space is for | normal, delivery, charging, pickup, emergency, vacuum_cleaner, disabled (blue), parent (purple), motorcycle (brown) |
| Painted picture | The vehicle or person it is for: two, then +n | disabled, parent, charging, hgv, bus, motorcycle, caravan, motorhome, trailer, taxi, car_sharing, compact |
| Orange band | Who else is kept out | staff (also `access=private` + `private=employees`), police, veteran, women, men |
| Dashed outline and ? | A value the wiki doesn't list | anything else |

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| [`parking:left`](https://wiki.openstreetmap.org/wiki/Key:parking:left), [`parking:right`](https://wiki.openstreetmap.org/wiki/Key:parking:right), [`parking:both`](https://wiki.openstreetmap.org/wiki/Key:parking:both) | Documented | Where cars park on that side |
| [`parking:left:orientation`](https://wiki.openstreetmap.org/wiki/Key:parking:left:orientation), [`parking:left:markings`](https://wiki.openstreetmap.org/wiki/Key:parking:left:markings), [`parking:left:capacity`](https://wiki.openstreetmap.org/wiki/Key:parking:left:capacity) | Documented | The bays |
| [`parking:left:restriction`](https://wiki.openstreetmap.org/wiki/Key:parking:left:restriction), `parking:left:restriction:conditional` | Documented | No-waiting lines |
| `parking:left:fee`, `parking:left:maxstay`, `parking:left:zone`, `parking:left:access` | Documented | The badge |
| [`amenity=parking`](https://wiki.openstreetmap.org/wiki/Tag:amenity=parking), [`amenity=parking_space`](https://wiki.openstreetmap.org/wiki/Tag:amenity=parking_space) | Documented | Car parks, and single spaces |
| [`parking_space`](https://wiki.openstreetmap.org/wiki/Key:parking_space), [`parking_space_IO`](https://wiki.openstreetmap.org/wiki/Key:parking_space_IO) | Documented | What a space is for, and how it is driven into |
| `parking:lane`, `parking:condition` | Deprecated | Read, never written: **Upgrade** rewrites what is sure |

## See also

- [Micromapping](Micromapping.md)
- [Times and conditions](Times-And-Conditions.md)
- [Access](Access.md)
