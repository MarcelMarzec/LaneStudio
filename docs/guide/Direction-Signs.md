---
title: Direction signs
mode: Signs (⇧G)
zoom: '19'
keys: [destination, destination:lanes, destination:ref, destination:colour]
wiki: [Key:destination, Relation:destination sign]
---

What the signs at a junction say: for the road, for each lane, or from one approach.

![A slip road selected, with its direction sign drawn from its tags in the sidebar](../img/guide/direction-signs-light.webp)

## How to use

1. Press `⇧G`, pick **Direction sign**, and click the road **after** the junction. `Shift`-click a lane for the sign over it.
2. Add a row for each place, top to bottom. Drag a row's number to move it.
3. Add road numbers, symbols and colours. Copy what the sign says.
4. If the sign depends on where you come from, press **From one approach…** and pick that road.

The **Direction sign** field and a junction's **Lane connections** panel edit the same tags.

### Which road

| Sign | Tag |
| --- | --- |
| On a one-way road | `destination=Boston;Spilsby` |
| On a two-way road | `destination:forward`, `destination:backward` |
| Over each lane before the junction | `destination:lanes=City;Bank\|Airport` |
| For lorries, bicycles… (**For**) | `destination:hgv` |

### What is on it

- **Beside a place**: `destination:symbol`, `destination:colour`, `destination:arrow`, country, Wikidata, and its name in
  another language (`destination:lang:cy`).
- **On their own**: `destination:ref`, European numbers, `destination:street`, and places further on (`destination:ref:to`).
- Tag a colour only where the sign differs from the country's usual one.

### Seen from one approach

**From one approach…** makes a [destination sign relation](https://wiki.openstreetmap.org/wiki/Relation:destination_sign) with
`from`, `intersection` and `to`. It can have distances, times, `colour:back`, and the `sign` itself.

## What's drawn

- Destinations and road numbers, along each lane.
- A `destination_sign` relation, as a plate at its `sign` node.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `destination`, `destination:forward`, `destination:backward` | Documented | Places, for the road |
| `destination:lanes` | Documented | Places, for each lane |
| `destination:ref`, `destination:street`, `destination:symbol` | Documented | Numbers, streets and symbols |
| `destination:colour`, `destination:arrow` | Documented | How the sign looks |
| `type=destination_sign` | Documented | A sign seen from one approach |

## See also

- [Lanes](Lanes.md)
