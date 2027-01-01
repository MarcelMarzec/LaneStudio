---
title: Direction signs
mode: Signs (7)
zoom: '19'
keys: [destination, destination:lanes, destination:ref, destination:colour]
wiki: [Key:destination, Relation:destination sign]
---

A road's destination and its direction sign are one thing: change either and the other follows, on the map too.

![A slip road selected, with its direction sign drawn from its tags in the sidebar](../img/guide/direction-signs-light.webp)

## How to use

1. Click a sign on the map, or press `7`, pick **Direction sign** and click the road **after** the junction. `Shift`-click a
   lane for the sign over it.
2. `Shift`-click more lanes, or press **All lanes**, to edit their signs together. The places they all have are listed.
3. Add a row for each place, top to bottom. Drag a row's number to move it.
4. Add road numbers, symbols and colours. Copy what the sign says.
5. Under each road number, pick the way along it that is signed: `A46(S)`, `M25(CW)`.
6. Press **Copy**, pick other lanes or another road, and press **Paste**. Several lanes' signs are pasted one to one, from the left.
7. If the sign depends on where you come from, press **From one approach…** and pick that road.

The road's **Direction sign** field (with **Road**, **Lane 1**, **Lane 2**…), the selected lanes in the **Lanes** section and a
junction's **Lane connections** panel are the same editor.

### Which road

| Sign | Tag |
| --- | --- |
| On a one-way road | `destination=Boston;Spilsby` |
| On a two-way road | `destination:forward`, `destination:backward` |
| Over each lane before the junction | `destination:lanes=City;Bank\|Airport` |
| For HGVs, bicycles… (**For**) | `destination:hgv` |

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
| Its lanes' (`destination:lanes`) | Side by side, before the junction, with each lane's arrow |
| A `destination_sign` relation | At its `sign` node, or beside the road it is seen from |

- Places, numbers, symbols, arrows and distances are in the country's colours, or the ones tagged.
- In the United Kingdom and Ireland signs are laid out and lettered as real ones are (below).
- Each lane also has its road numbers and places written along it.
- A sign stands a little further out or along the road where another is in its place.
- A road mapped in several pieces has its sign once. A long sign ends in "…".

### British and Irish signs

| Part | Drawn |
| --- | --- |
| Road numbers | Under the first place: motorways on blue, primary routes yellow on green, others black on white. `destination:colour:ref` changes that |
| Roads further on (`destination:ref:to`) | In brackets, before the others: `(M45, M1)` |
| Places neighbouring lanes share | Once, above a line over those lanes |
| A lane's arrow | From `turn:lanes`; straight down to the lane where none is tagged |
| A lane kept for buses or taxis | A red bar with "Except buses", or its arrow where it turns |
| The sign's colour | Blue on motorways, green on primary routes (`highway=trunk`; in Ireland `primary` too), white elsewhere |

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
