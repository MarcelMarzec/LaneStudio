# Direction signs

What the signs at a junction say, tagged as [Key:destination](https://wiki.openstreetmap.org/wiki/Key:destination) describes. The
sign is drawn from its tags as you type.

| Where | What it edits |
| --- | --- |
| **Direction sign** field of a road (in Add field; from the start on slip roads) | The whole road's sign |
| **Signs** mode (`⇧G`) → **Direction sign**: click a road, or Shift-click a lane | The road's sign, and the sign over each lane |
| A junction node's **Lane connections** panel (new engine) → Signs to each road | The sign to each road out |
| A `type=destination_sign` relation | A sign only one approach sees |

## Which road

Tag the road **after** the junction, at least its first stretch:

| Sign | Tag |
| --- | --- |
| On a one-way road | `destination=Boston;Spilsby` |
| On a two-way road | `destination:forward`, `destination:backward`. Reversing the road swaps them |
| Over each lane before the junction | `destination:lanes=City;Bank\|Airport` |
| For lorries, bicycles… (**For**) | `destination:hgv` |

## What is on it

Places go top to bottom, one a row; drag a row's number, or press `↑` `↓` on it, to move it with what is beside it.

- **Beside a place**: [symbols](https://wiki.openstreetmap.org/wiki/Key:destination:symbol) (`parking,fuel` side by side),
  [colour](https://wiki.openstreetmap.org/wiki/Key:destination:colour), [arrow](https://wiki.openstreetmap.org/wiki/Key:destination:arrow),
  country, Wikidata, its name in another language (`destination:lang:cy`).
- **On their own**: [road numbers](https://wiki.openstreetmap.org/wiki/Key:destination:ref), European numbers,
  [streets](https://wiki.openstreetmap.org/wiki/Key:destination:street), and roads and places further on (`destination:ref:to`).
- Signs are drawn in the country's usual colours for the road's class. Tag a colour only where a sign differs.
- Copy what the sign says. Only the tags you change are written.

## Seen from one approach

Where a sign depends on where you come from (a roundabout, a two-way junction), press **From one approach…** and pick the road it
is seen from. That makes a [destination sign relation](https://wiki.openstreetmap.org/wiki/Relation:destination_sign) with `from`,
`intersection` and `to`; round a roundabout, the ways driven inside it are `via`. It can also have distances, times and the sign's own
colours (`colour:back`), and a sign or guidepost mapped nearby can be added as where it stands (`sign`).

Drawn: on lane labels ([Lanes](Lanes.md)) and at the relation's `sign` node, and said in [route guidance](Routing.md).
Mistakes: [Checks](Checks.md).
