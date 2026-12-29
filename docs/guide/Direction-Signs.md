---
title: Direction signs
mode: Signs (⇧G)
zoom: '19'
keys: [destination, destination:lanes, destination:ref, destination:colour]
wiki: [Key:destination, Relation:destination sign]
---

What the signs at a junction say: on the road, over each lane, or as seen from one approach.

![A slip road selected, with its direction sign drawn from its tags in the sidebar](../img/guide/direction-signs-light.webp)

## How to use

1. Press `⇧G` for the Signs mode, pick **Direction sign**, and click the road **after** the junction. `Shift`-click a lane for
   the sign over it.
2. Add a row for each place, top to bottom. Drag a row's number, or press `↑` `↓` on it, to move it.
3. Add road numbers, symbols and colours beside it. The sign is drawn from its tags as you type.
4. If the sign depends on where you come from, press **From one approach…** and pick the road it is seen from.

### Where to edit one

| Where | What it edits |
| --- | --- |
| **Direction sign** field of a road (in Add field; from the start on slip roads) | The whole road's sign |
| **Signs** mode (`⇧G`) → **Direction sign**: click a road, or Shift-click a lane | The road's sign, and the sign over each lane |
| A junction node's **Lane connections** panel → Signs to each road | The sign to each road out |
| A `type=destination_sign` relation | A sign only one approach sees |

### Which road

Tag the road **after** the junction, at least its first stretch:

| Sign | Tag |
| --- | --- |
| On a one-way road | `destination=Boston;Spilsby` |
| On a two-way road | `destination:forward`, `destination:backward`. Reversing the road swaps them |
| Over each lane before the junction | `destination:lanes=City;Bank\|Airport` |
| For lorries, bicycles… (**For**) | `destination:hgv` |

### What is on it

A row moves with what is beside it.

- **Beside a place**: [symbols](https://wiki.openstreetmap.org/wiki/Key:destination:symbol) (`parking,fuel` side by side),
  [colour](https://wiki.openstreetmap.org/wiki/Key:destination:colour), [arrow](https://wiki.openstreetmap.org/wiki/Key:destination:arrow),
  country, Wikidata, its name in another language (`destination:lang:cy`).
- **On their own**: [road numbers](https://wiki.openstreetmap.org/wiki/Key:destination:ref), European numbers,
  [streets](https://wiki.openstreetmap.org/wiki/Key:destination:street), and roads and places further on (`destination:ref:to`).
- Signs are drawn in the country's usual colours for the road's class. Tag a colour only where a sign differs.
- Copy what the sign says. Only the tags you change are written.

### Seen from one approach

Where a sign depends on where you come from (a roundabout, a two-way junction), press **From one approach…** and pick the road it
is seen from. That makes a [destination sign relation](https://wiki.openstreetmap.org/wiki/Relation:destination_sign) with `from`,
`intersection` and `to`; round a roundabout, the ways driven inside it are `via`. It can also have distances, times and the sign's own
colours (`colour:back`), and a sign or guidepost mapped nearby can be added as where it stands (`sign`).

## What's drawn

- A lane's destinations and road numbers, along the lane.
- A `destination_sign` relation, as a plate in its own colours at its `sign` node.
- Route guidance says where each turn leads, from the same tags.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| [`destination`](https://wiki.openstreetmap.org/wiki/Key:destination), `destination:forward`, `destination:backward` | Documented | Places, for the whole road |
| `destination:lanes` | Documented | Places, over each lane |
| [`destination:ref`](https://wiki.openstreetmap.org/wiki/Key:destination:ref), [`destination:street`](https://wiki.openstreetmap.org/wiki/Key:destination:street), [`destination:symbol`](https://wiki.openstreetmap.org/wiki/Key:destination:symbol) | Documented | Road numbers, streets and symbols |
| [`destination:colour`](https://wiki.openstreetmap.org/wiki/Key:destination:colour), [`destination:arrow`](https://wiki.openstreetmap.org/wiki/Key:destination:arrow) | Documented | How the sign looks |
| [`type=destination_sign`](https://wiki.openstreetmap.org/wiki/Tag:type=destination_sign) | Documented | A sign seen from one approach |

## See also

- [Lanes](Lanes.md)
