# Tools

Routing, Speed Limit and Connectivity are in the top bar. Esc leaves each. Routing and Connectivity have pages of
their own: [Routing](Routing.md), [Connectivity](Connectivity.md).

## Speed Limit

- Every lane is coloured by its limit (`maxspeed:lanes`, else its direction's `maxspeed:forward|backward`, else
  [`maxspeed`](https://wiki.openstreetmap.org/wiki/Key:maxspeed), or the limit [`maxspeed:type`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:type) sets), in the unit used where the map is: mph 10 to 70, or km/h in bands (20 or less, 30, 40–50, 60–70, 80–90,
  100–110, 120 or more); other limits grey; roads with none red with a dashed edge.
- Junctions take the colour of the roads meeting there; where their limits differ, each road's part of the junction is
  its own colour (the more major road's where two cross).
- Limit types have a pattern too: black bands a national or default limit (`GB:nsl_single`, `PL:urban`…), blue stripes
  motorway, white dots a zone (`GB:zone20`, `FR:zone30`), cross-hatching restricted road.
- The sidebar shows the colours with counts, and lists roads in view with no limit (click one to go to it).
- Pick a limit (or press `1`–`9` for the first nine: 10–70 mph, or 20–100 km/h), then click a road to set `maxspeed`, or shift-click a lane to set
  `maxspeed:lanes`. Limit types are set on whole roads only. Esc lets go of the limit, then leaves.
- **Minimum speed** does the same with [`minspeed`](https://wiki.openstreetmap.org/wiki/Key:minspeed) and blue roundels.

## Map key

The Map key pane (`G`) shows every colour, line, symbol and surface on the map beside what it means.

## Proposed tags in the tag editor

The Tags list's key and value suggestions end with the keys and values proposals put forward for things on or beside
the street, after the documented ones, each marked **Proposed** with its proposal's status (draft, proposed, voting,
inactive); the tooltip names the proposal and links to it. They are only suggestions: no preset adds a proposed tag. Lane Studio's own lane and roadside drop-downs end with the
same proposed values, and the Lane tags check doesn't call a proposed `turn:lanes` value unknown.
The list is [Proposed tags](../tags/Tags-Proposed.md) (rendered and could be), rebuilt with Tag coverage.

## Why (the new engine, on the rework branch)

The Why pane (the **?** button) tries out the new engine:

- **Draw the new engine's lanes**: its lane layer on the GPU, from zoom 16.
- **Point at a lane**: where its count, direction, width, arrows and position came from, each with the tag it was read
  from (linked to its wiki page) or marked **guess** where no tag says.
- **Region rules**: the rules the engine draws by where the map is: the country's side of the road, lane widths, each
  painted line's width, marks and gaps, road number shields and the restriction signs it knows (Great Britain's from
  the [UK sign table](https://wiki.openstreetmap.org/wiki/Road_signs_in_the_United_Kingdom)), the speeds the router
  guesses by road class and the limit each road or zone type (`GB:nsl_single`, `DE:urban`) sets, and who may use a road with no access tags (no bicycles on motorways), each with its source. A
  country with no profile yet says so and gets plain lines.
- **Shade guesses**: lanes with a guessed count, width or position in amber.
- **Compare with today's drawing**: a divider across the map, today's drawing on the left and the engine's on the
  right; drag it, or use the arrow keys on it. Without it, only the engine's lanes are drawn.
- **Place the way on the map**: with a road selected, a rail across it with a tick at every lane edge and middle the
  way line can be on ([`placement`](https://wiki.openstreetmap.org/wiki/Proposal:Placement)); drag the handle, click a
  tick, or use the arrow keys, Home and End; Delete takes the tag off. It writes the same tags as Position of the way.
- **Connect lanes on the map**: with a junction node selected (zoom 17 and closer), a filled node at each lane's stop
  line and a ring at each lane leaving the junction. Drag a node to a ring: rings it can't reach are dimmed and say why
  (a U-turn, a banned turn, no road leading there), and the tooltip says what the drop writes before it is written:
  the lane's arrow ([`turn:lanes`](https://wiki.openstreetmap.org/wiki/Key:turn)) when that says it, otherwise a
  [`type=connectivity`](https://wiki.openstreetmap.org/wiki/Relation:connectivity) relation. The line you drag is
  curved as the engine draws a connection. Click a connection and press Delete to take it away, or drag the handle at
  its far end to another ring to lead the lane there instead (one edit: the new connection, then the old one taken
  away); click a node to see only its connections. Connections from one road's lanes that cross are red, with a red
  dot where they cross (lanes from one road shouldn't). One undo takes each back. The node's
  **Lane connections** section lists every connection in words, each with a bin, and **Reset to the tags** deletes
  the connectivity relations through the junction.
- **Connect's sub tools**, at the top of the Lane connections section:

  | Sub tool | What it does | Writes |
  | --- | --- | --- |
  | Lane connections | Drag a lane's node to a ring, as above | `turn:lanes` or `type=connectivity` |
  | Turn restrictions | Click a road's node on the map, then a turn (green allowed, red crossed banned, grey a U-turn) to ban it or allow it again; each turn is listed with Ban or Allow too | [`type=restriction`](https://wiki.openstreetmap.org/wiki/Relation:restriction) (`no_left_turn`, `no_right_turn`, `no_straight_on`, `no_u_turn`), deleted to allow |
  | Via ways | The same, for a junction of several nodes: the turns from one of its nodes to another | the restriction with its via ways in the order driven |
  | No U-turns | Bans every U-turn no restriction bans yet, and takes `reverse` arrows off the lanes in | `restriction=no_u_turn` |
  | Remove all | Takes away every connection tagged here, so the engine guesses them all | deletes the connectivity relations and turn restrictions, and `turn:lanes` on the lanes in |

  A from or to way running on through the junction is split there, as the wiki asks. Ban a turn only where a sign
  says so.

On the OpenStreetMap wiki: [Key:maxspeed](https://wiki.openstreetmap.org/wiki/Key:maxspeed), [Key:minspeed](https://wiki.openstreetmap.org/wiki/Key:minspeed).
