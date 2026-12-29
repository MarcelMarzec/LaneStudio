---
title: Connectivity
mode: Connect (⇧C)
zoom: '17'
keys: [turn:lanes, connectivity]
wiki: [Relation:connectivity, Relation:restriction, Key:turn]
---

Which lane leads into which across a junction, seen as lines and edited by dragging them.

![The Connect mode with a junction selected: a line from each lane arriving to the lanes it leads into](../img/guide/connectivity-light.webp)

## How to use

1. Press `⇧C` for the Connect mode and click a junction.
2. Drag from the dot at a lane's stop line to a ring on the lane it leads into. The tooltip says what the drop writes.
3. Click a line and press `Delete` to take it away, or drag its far end to another ring.
4. Pick **Turn restrictions** to ban a turn a sign bans. `Esc` lets go, then leaves.

### Dragging a connection

With a junction's node selected (zoom 17 and closer), there is a filled node at each lane's stop
line and a ring at each lane leaving the junction. Drag a node to a ring: rings it can't reach are dimmed and say why
(a U-turn, a banned turn, no road leading there), and the tooltip says what the drop writes before it is written:
the lane's arrow ([`turn:lanes`](https://wiki.openstreetmap.org/wiki/Key:turn)) when that says it, otherwise a
[`type=connectivity`](https://wiki.openstreetmap.org/wiki/Relation:connectivity) relation. Click a connection and press Delete to take it away, or drag the handle at
its far end to another ring to lead the lane there instead (one edit: the new connection, then the old one taken
away); click a node to see only its connections. Connections from one road's lanes that cross are red, with a red
dot where they cross (lanes from one road shouldn't). One undo takes each back. The node's
**Lane connections** section lists every connection in words, each with a bin, and **Reset to the tags** deletes
the connectivity relations through the junction.

### The mode's tools

On the Connect mode's row, and at the top of the Lane connections section:

| Sub tool | What it does | Writes |
| --- | --- | --- |
| Lane connections | Drag a lane's node to a ring, as above | `turn:lanes` or `type=connectivity` |
| Turn restrictions | Click a road's node on the map, then a turn (green allowed, red crossed banned, grey a U-turn) to ban it or allow it again; each turn is listed with Ban or Allow too | [`type=restriction`](https://wiki.openstreetmap.org/wiki/Relation:restriction) (`no_left_turn`, `no_right_turn`, `no_straight_on`, `no_u_turn`), deleted to allow |
| Via ways | The same, for a junction of several nodes: the turns from one of its nodes to another | the restriction with its via ways in the order driven |
| No U-turns | Bans every U-turn no restriction bans yet, and takes `reverse` arrows off the lanes in | `restriction=no_u_turn` |
| Remove all | Takes away every connection tagged here, so the engine guesses them all | deletes the connectivity relations and turn restrictions, and `turn:lanes` on the lanes in |

A from or to way running on through the junction is split there, as the wiki asks. Ban a turn only where a sign
says so.

### Clicking connections

**Every connection in view**, under **More**, connects lanes by clicking, on any road in view.

1. Click a lane to pick it. The lanes it can lead into are outlined, numbered (not roads a turn restriction bans from
   it); those it leads into now are filled in the connection's colour.
2. Click an outlined lane to connect into it; click a filled one to disconnect it. **Shift-click** connects (or
   disconnects) it as needing a lane change. Each writes the turn arrows where they can say it, else a relation: the
   panel says when it is one you added and haven't saved, which Undo takes away.
3. Click another lane on a road it can't reach to pick that lane instead; click the picked lane, or press Esc, to let go.

Each click is one undo step. The panel lists the picked lane's connections road by road, each with **Lane change**
and a bin, and per road:

| Button | Does |
| --- | --- |
| Declare as a relation | Writes the connections worked out as a relation, to change from there |
| Select the relation | Opens it in iD's editor |
| Back to the default | Deletes the relation; the connections worked out apply again |

## What's drawn

| Line | Means |
| --- | --- |
| Blue | Worked out from the turn arrows and lane counts. None where a turn restriction bans the turn |
| Orange | Declared by a `type=connectivity` relation |
| Dashed | Needs a lane change (`(n)` in the tag) |

- Every connection is a line from the end of one lane to the start of the next, with an arrowhead.
- Where two ways of a road simply join, lanes carry on, or lead as a `type=connectivity` relation there says. They can be
  dragged there too.
- Point at a lane to see its connections; the rest fade. Its number, as the tag counts it, is shown where it arrives.
- The panel's key hides either colour.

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
| [`turn:lanes`](https://wiki.openstreetmap.org/wiki/Key:turn:lanes) | Documented | Written when an arrow is enough to say where the lane leads |
| [`type=connectivity`](https://wiki.openstreetmap.org/wiki/Tag:type=connectivity) | Documented | Written when it isn't |
| [`connectivity`](https://wiki.openstreetmap.org/wiki/Key:connectivity) | Documented | The lanes, from and to: `1:1\|2:2,(3)` |
| [`type=restriction`](https://wiki.openstreetmap.org/wiki/Tag:type=restriction), [`restriction=no_u_turn`](https://wiki.openstreetmap.org/wiki/Tag:restriction=no_u_turn) | Documented | Turns that are banned |

### What is written

- One relation per from road, junction and to road: `from` way, `via` node, `to` way, with `type=connectivity` and
  `connectivity=*`, as the wiki says.
- `connectivity=1:1|2:2,(3)`: one statement per from lane, `|` between them; lanes count from 1 at the driver's left
  among the lanes going that way; `bw` is the both_ways (centre turn) lane; `(n)` needs a lane change. A road without
  lane tags has lane 1.
- A relation lists every lane leading from its from road into its to road. A new one starts from the connections
  worked out, so the other lanes keep theirs; one with nothing left is deleted.
- A road running through the junction is split there first, as the relation's roads must end at the via node.
- The last lane from one road into another can't be disconnected: that is a turn restriction (the Turn Restrictions
  field on the junction node).
- A junction of several nodes gets a relation with via ways, over the ways inside it.
- `connectivity:conditional` is shown in the panel, and kept.

### Checks

The panel lists the connectivity relations in view with problems; click one to select it. The
Issues pane finds them anywhere:

- not one `from` way, one `to` way and a `via` node or via ways, or roads not joined at the via;
- a `connectivity` value against the wiki's syntax: two from lanes in one statement (`1,2:1`, fixed to `1:1|2:1`
  with one click), a from lane listed twice, a lane that is not a number or `bw`;
- a lane the from or to road does not have.

A relation saying no more than Lane Studio works out gets a note in the panel: the wiki keeps relations for junctions
where the connections are not the default.

## See also

- [Relations](Relations.md)
