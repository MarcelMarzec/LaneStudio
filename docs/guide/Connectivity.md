---
title: Connectivity
mode: Connect (⇧C)
zoom: '17'
keys: [turn:lanes, connectivity]
wiki: [Relation:connectivity, Relation:restriction, Key:turn]
---

Which lane leads into which across a junction, drawn as lines you can drag and click.

![The Connect mode with a junction selected: a line from each lane arriving to the lanes it leads into](../img/guide/connectivity-light.webp)

## How to use

1. Press `⇧C` and click a junction lit up in orange. Nothing else can be clicked in this mode.
2. Drag from the dot at a lane's stop line to a ring on the lane it leads into. The tooltip says what will be written;
   dimmed rings can't be reached, and say why.
3. Click a line to ban its turn. Click again to make it the only turn allowed from that road, and again to allow it.
4. `Shift`-click a line to pick that connection alone: drag its far end to another ring, or press `Delete`.
5. `Esc` lets go, then leaves.

The left menu lists what the tool shows: the lane connections, or every turn with **Allow**, **Ban** and **Only**. **Reset to the tags**
deletes the junction's connectivity relations.

### The mode's tools

| Tool | Does | Writes |
| --- | --- | --- |
| Lane connections | Drag, as above | `turn:lanes` or `type=connectivity` |
| Turn restrictions | Click a road's dot, then a turn: ban, only, allow. Only where a sign says so | `type=restriction` |
| Via ways | The same, across a junction of several nodes | A restriction with via ways |
| No U-turns | Bans the U-turns not yet banned | `restriction=no_u_turn` |
| Remove all | Goes back to the worked-out connections | Deletes the relations, restrictions and arrows |

Roads running through the junction are split there where the wiki needs it.

### Clicking connections

**More → Every connection in view** works by clicking instead. Click a lane, then an outlined lane to connect, or a filled one
to disconnect. `Shift`-click connects with a lane change. For each road, the panel can **Declare as a relation**, **Select the
relation** or go **Back to the default**.

## What's drawn

| Line | Means |
| --- | --- |
| Orange | A lane leads here, by its tags |
| Pale orange | Worked out, as nothing is tagged |
| Red, with a no-entry sign | A banned turn |
| Faint red | Banned because another turn is the only one allowed |
| Blue sign with an arrow | The only turn allowed |
| A cross | Two lanes of one road cross, which is usually wrong |

In **Every connection in view**, a dashed line needs a lane change. Point at a lane to see only its connections.

```mermaid
%% alt: A lane's exit is taken from a connectivity relation when there is one, else from its turn arrows, else guessed from the lane counts, and a turn restriction removes any turn it bans
flowchart LR
  A[A lane arriving] --> B{A connectivity relation?}
  B -->|yes| C[The lanes it names]
  B -->|no| D{turn:lanes tagged?}
  D -->|yes| E[The exits its arrows point to]
  D -->|no| F[A guess, sharing the exits left to right]
  C & E & F --> G[Less any turn a restriction bans]
```

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `turn:lanes` | Documented | Written when an arrow says enough |
| `type=connectivity` | Documented | Written when it doesn't |
| `connectivity` | Documented | The lanes, from and to: `1:1\|2:2,(3)` |
| `type=restriction`, `restriction=no_*` | Documented | Banned turns |
| `restriction=only_*` | Documented | The only turn allowed |

### What is written

- One relation for each pair of roads at a junction: `from`, `via`, `to`.
- `connectivity=1:1|2:2,(3)`: lane 1 leads to 1, lane 2 to 2, and to 3 with a lane change. Lanes count from the driver's left;
  `bw` is the centre turn lane.
- A new relation starts with the worked-out connections, and one with none left is deleted.
- To close a whole road to another, ban the turn instead.
- `connectivity:conditional` is shown and kept.

### Checks

The panel and the [Issues pane](Checks.md) list relations with wrong members, syntax or lanes, and relations that say no more
than the default.

## See also

- [Relations](Relations.md)
