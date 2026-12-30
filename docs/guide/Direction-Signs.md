---
title: Direction signs
mode: Signs (⇧G)
zoom: '19'
keys: [destination, destination:lanes, destination:ref, destination:colour]
wiki: [Key:destination, Relation:destination sign]
---

A road's destination and its direction sign are one thing: change either and the other follows, on the map too.

![A slip road selected, with its direction sign drawn from its tags in the sidebar](../img/guide/direction-signs-light.webp)

## How to use

1. Click a sign on the map, or press `⇧G`, pick **Direction sign** and click the road **after** the junction. `Shift`-click a
   lane for the sign over it.
2. Add a row for each place, top to bottom. Drag a row's number to move it.
3. Add road numbers, symbols and colours. Copy what the sign says.
4. Under each road number, pick the way along it that is signed: `A46(S)`, `M25(CW)`.
5. If the sign depends on where you come from, press **From one approach…** and pick that road.

The road's **Direction sign** field (with **Road**, **Lane 1**, **Lane 2**…), the selected lanes in the **Lanes** section and a
junction's **Lane connections** panel are the same editor.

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
- **The way along a road** is part of its number: N, NE, E, SE, S, SW, W, NW, CW or ACW in brackets (`destination:ref=A46(S)`), or
  the word in the United States and Canada (`I 95 South`). A number in brackets, `(A46)`, is a road this one leads to.
- Tag a colour only where the sign differs from the country's usual one.

### Seen from one approach

**From one approach…** makes a [destination sign relation](https://wiki.openstreetmap.org/wiki/Relation:destination_sign) with
`from`, `intersection` and `to`. It can have distances, times, `colour:back`, and the `sign` itself.

## What's drawn

| Sign | Where |
| --- | --- |
| The road's (`destination`) | Beside the start of the road, facing its traffic |
| Its lanes' (`destination:lanes`) | Side by side, before the junction, with an arrow down to each lane |
| A `destination_sign` relation | At its `sign` node, or beside the road it is seen from |

- Places, numbers, symbols, arrows and distances are in the country's colours, or the ones tagged.
- Each lane also has its road numbers and places written along it.
- A sign stands a little further out or along the road where another is in its place.
- A road mapped in several pieces has its sign once. A long sign ends in "…".

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `destination`, `destination:forward`, `destination:backward` | Documented | Places, for the road |
| `destination:lanes` | Documented | Places, for each lane |
| `destination:ref`, `destination:street`, `destination:symbol` | Documented | Numbers, with the way along the road, streets and symbols |
| `destination:colour`, `destination:arrow` | Documented | How the sign looks |
| `type=destination_sign` | Documented | A sign seen from one approach |

## See also

- [Lanes](Lanes.md)
