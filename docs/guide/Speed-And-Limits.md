# Speed and Limits modes

## Speed

**Speed** (`⇧S`) colours every lane by its speed limit and sets limits by clicking.

- A lane's limit is `maxspeed:lanes`, else its direction's `maxspeed:forward|backward`, else
  [`maxspeed`](https://wiki.openstreetmap.org/wiki/Key:maxspeed), or the limit
  [`maxspeed:type`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:type) sets, in the unit used where the map is:
  mph 10 to 70, or km/h in bands (20 or less, 30, 40–50, 60–70, 80–90, 100–110, 120 or more). Other limits are grey;
  roads with none are red with a dashed edge.
- Junctions take the colour of the roads meeting there; where their limits differ, each road's part of the junction is
  its own colour (the more major road's where two cross).
- Limit types have a pattern too: black bands a national or default limit (`GB:nsl_single`, `PL:urban`…), blue stripes
  motorway, white dots a zone (`GB:zone20`, `FR:zone30`), cross-hatching restricted road.
- The sidebar shows the colours with counts, and lists roads in view with no limit (click one to go to it).
- **To set one**: pick a limit on the row (`1` to `9`), then click a road for `maxspeed`, or shift-click a lane for
  `maxspeed:lanes`.

Under **More**:

| Tool | Writes |
| --- | --- |
| Limit types | `maxspeed:type` with its limit, on whole roads only |
| Variable limit | [`maxspeed:variable=yes`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:variable) |
| Advisory | [`maxspeed:advisory`](https://wiki.openstreetmap.org/wiki/Key:maxspeed:advisory) |
| Minimum speeds | Colours lanes by [`minspeed`](https://wiki.openstreetmap.org/wiki/Key:minspeed) and sets it, with blue roundels |

## Limits

**Limits** (`⇧H`) colours roads by whether a vehicle fits their weight, axle, height, width and length limits.

| Colour | Means, for the vehicle picked in the sidebar |
| --- | --- |
| Too tight for it | It is over a limit, or banned |
| Only just fits | A limit is less than a tenth more than it needs |
| Fits | The road has limits and it is under them all |
| Signed unsuitable | A sign says the road doesn't suit it |

Vehicles: lorry, dangerous load, van, bus, caravan. Limits that hold at times count at the
map's time (**Now ▾** in the footer). The sidebar lists every limit in view.

**To set one**: pick the country's sign on the row, give its number in the sidebar, then click roads. The sign's own
tag is written: Great Britain's 622.1A writes `maxweightrating:hgv=7.5`, a height limit
[`maxheight`](https://wiki.openstreetmap.org/wiki/Key:maxheight). The rest of the country's signs are under **More**;
where the country's signs aren't known yet, the limits are offered by name.

## For part of a road, or part of the day

In Limits and [Access](Access.md#access-mode), under **More** and in the sidebar:

| Choice | Writes |
| --- | --- |
| One direction | `:forward` or `:backward`, whichever way the side you click goes |
| One lane | `:lanes`, for the lane you click |
| At times | `:conditional`: `no @ (Mo-Fr 07:00-10:00)`, the times as [a week to drag](Times-And-Conditions.md#opening-hours). Rules already there keep their order |
| Except for access, for deliveries (Limits) | The plate under the sign: `none @ destination`, `none @ delivery` |
