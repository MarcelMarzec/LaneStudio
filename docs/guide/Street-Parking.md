# Street parking

Follows the wiki's Street parking scheme, in the **Parking** field (one dropdown per side) or the roadside + menu.

## Where cars park (`parking:<side>`)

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

On the rework branch the new engine draws parking strips in grey (loading yellow, charging green, disabled blue,
permit purple), with a bay line every 6 m along the kerb or every 2.4 m across it (leaning for diagonal parking) from
zoom 18, unless `markings=no`. No-waiting lines follow the country: in Great Britain double yellow (diagram 1018.1) or,
for times only, single yellow (1017), and red for no stopping (1018.2, 1017.1), 50 mm wide inside the kerb; in a
country that paints none, a faint dotted line shows the restriction.

## Each side's details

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

## Drawn

- Bays by orientation (leaning the other way for back-in), as many as `capacity`, none where `markings=no`, in the
  parking's own width and surface; bays kept for loading, charging, disabled drivers or permit holders in their own
  colour.
- From zoom 19, a badge: P with the fee, time limit, zone and who it is kept for.

## No-waiting lines (UK)

Painted just inside the kerb where nobody parks on the road:

| Line | When |
| --- | --- |
| Double yellow | `parking:<side>:restriction=no_parking` or `no_standing` (at any time) |
| Single yellow | Banned at times only (`restriction:conditional=no_parking @ …`, or `no_parking` lifted with `none @ …`) |
| Double or single red | `no_stopping` (a red route) |

## Parking mapped on its own

- In the new engine a street parking area's outline is solid where its bays are painted ([`markings=yes`](https://wiki.openstreetmap.org/wiki/Key:markings)), else dashed.
- Street parking areas ([`amenity=parking`](https://wiki.openstreetmap.org/wiki/Tag:amenity=parking) + [`parking=street_side|lane|layby|on_kerb|half_on_kerb|shoulder`](https://wiki.openstreetmap.org/wiki/Key:parking)): the same
  fields without the `parking:<side>:` prefix, the road it joins, and a layby joining it to the road. Each has a
  preset (Parking lane, Parking layby, Pavement parking, Half-on-pavement parking, Shoulder parking). Lanes keep off
  a `street_side` or `lane` area beside the road as off a kerb ([Roadside](Roadside.md#mapped-kerbs-and-islands)).
- Parking spaces ([`amenity=parking_space`](https://wiki.openstreetmap.org/wiki/Tag:amenity=parking_space)): white bay lines on every side but the one driven in from, coloured by
  [`parking_space=*`](https://wiki.openstreetmap.org/wiki/Key:parking_space) (disabled blue, charging green, parent and child purple, motorcycles orange; `bus`, `pregnant`,
  `veteran` and the rest plain). Presets for disabled, charging, parent and child, expectant mother, veteran and bus
  spaces. Draw them a row at a time with [Row of spaces](Micromapping.md#car-parks).
- Car parks (`amenity=parking`, no [`parking=*`](https://wiki.openstreetmap.org/wiki/Key:parking) or [`parking=surface`](https://wiki.openstreetmap.org/wiki/Tag:parking=surface), multipolygons too): asphalt. Car parks, spaces
  and highway areas can be clicked anywhere on their surface.

On the rework branch the new engine draws parking spaces in layers, from one table of values
(`engine/data/values.yaml`), so any list of [`parking_space=*`](https://wiki.openstreetmap.org/wiki/Key:parking_space)
values draws, in any order (from zoom 18; words from 19), with how it is driven in and out
([`parking_space_IO`](https://wiki.openstreetmap.org/wiki/Key:parking_space_IO)) and its size (`parking_space:length`, `parking_space:width`) among the symbols:

| Layer | Shows | Values |
| --- | --- | --- |
| Fill | What the space is for | normal, delivery, charging, pickup, emergency, vacuum_cleaner |
| Word | The vehicle or person it is for: two, then +n | disabled (♿), parent, hgv, bus, motorcycle, caravan, motorhome, trailer, taxi, car_sharing, compact |
| Orange band | Who else is kept out | staff (also `access=private` + `private=employees`), police, veteran, women, men |
| Dashed outline and ? | A value the wiki doesn't list | anything else |

Street parking areas are drawn grey with a dashed outline. Parking strips and areas carry today's badge from zoom 19
(P, then what it is kept for, Pay or Free, the time limit, the zone, Disc).

On the OpenStreetMap wiki: [Street parking](https://wiki.openstreetmap.org/wiki/Street_parking), [Key:parking](https://wiki.openstreetmap.org/wiki/Key:parking).
