---
title: Railways
zoom: '17'
keys: [railway, gauge, electrified, railway=level_crossing, railway=signal]
wiki: [Railways, Key:railway, OpenRailwayMap/Tagging/Signal]
---

Track at its gauge with sleepers and rails, level crossings, platforms, signals and overhead wires.

![Railway tracks with ballast, sleepers and rails beside a street with tram tracks](../img/guide/railways.webp)

## How to use

1. Draw and edit railways as in iD: **Add Line**, then search for the kind of track.
2. For a level crossing, select the node where road and track meet and set its **Barriers**, **Lights** and surface.
3. For a signal, add a point beside the track and tag it as the
   [OpenRailwayMap scheme](https://wiki.openstreetmap.org/wiki/OpenRailwayMap/Tagging/Signal) says.
4. **Rail and water** in the Layers pane (`B`) shows railways, water and traffic roads alone.

### An example

A main line under wires, one track of two:

```text
railway=rail
gauge=1435
electrified=contact_line
usage=main
railway:track_ref=1
```

## What's drawn

### Track

- At its gauge: [`gauge`](https://wiki.openstreetmap.org/wiki/Key:gauge) (mm), else 1435 mm (main lines, Underground, light rail, trams), 600 mm narrow gauge, 184 mm
  miniature.
- Ballast, concrete sleepers (timber on heritage and narrow gauge lines, `railway:preserved=yes`), steel rails;
  `tracks=n` side by side; conductor rails for [`electrified=rail`](https://wiki.openstreetmap.org/wiki/Tag:electrified=rail) and `4th_rail`.
- Overhead lines ([`electrified=contact_line`](https://wiki.openstreetmap.org/wiki/Tag:electrified=contact_line)) have their wire over each track, and a
  mast every 60 m beside it until any mast is mapped (`power=catenary_mast`).
- Trams run in the road over its lanes unless `embedded=no`.
- Tunnels are faded; disused track is rusty on weedy ballast; track being built has dashed rails; abandoned,
  razed and proposed lines are a faint bed with a dashed outline; heritage track has timber sleepers.
- Railways pass under roads; at a crossing the road is drawn over the track.
- A track's facts are written at its middle from zoom 19: `railway:track_ref`, `railway:ref`, `usage`, [`railway:track_type`](https://wiki.openstreetmap.org/wiki/Key:railway:track_type), `service`
  (siding, spur, yard, crossover), `highspeed`, train protection (`railway:etcs`, `railway:pzb`, `railway:lzb`,
  `railway:aws`, `railway:tpws` and the other systems), power (`voltage`, `frequency`, `electrified:contact_line`,
  `railway:maximum_current`), `maxspeed` and `maxspeed:freight`, `railway:bidirectional`,
  `railway:preferred_direction`, `railway:traffic_mode`, `railway:radio`, `railway:track_class`, `loading_gauge`
  and more. Slab track (`railway:ballastless=yes`) has no sleepers.

### Level crossings (`railway=level_crossing`)

A warning triangle beside the road and panels between the rails, then what the tags add. Tracks
side by side share one pair of barriers:

| Tag | Drawn |
| --- | --- |
| [`crossing:surface`](https://wiki.openstreetmap.org/wiki/Key:crossing:surface) | The panels' colour (dark rubber untagged; none with `crossing=informal`) |
| `crossing:barrier=full`, `double_half`, `yes` | Red and white booms across all lanes, 4 m either side of the track |
| `crossing:barrier=gate` | Gates |
| `crossing:barrier=half` | A boom across the lanes coming in |
| [`crossing:light`](https://wiki.openstreetmap.org/wiki/Key:crossing:light), or barriers that lower themselves | A pair of red lights at the kerb |
| Barriers or lights | A stop line; a give way line at an open crossing with its saltire |
| `crossing:saltire=yes`; or no barriers, with lights or `crossing=uncontrolled` | A saltire (`crossing:saltire=no` for none) |
| `crossing:activation=user` with lights | Miniature red and green lights |
| `crossing:whistle` | Whistle boards beside the track 40 m before a road's crossing |
| `crossing:bell`, `crossing:chicane`, `crossing:on_demand`, `crossing:supervision`, `level_crossing=*` | A red plate saying so, in place of the triangle |

### Platforms, signals and equipment

- Platforms ([`railway=platform`](https://wiki.openstreetmap.org/wiki/Tag:railway=platform), an area, or a line at its `width`)
  have a white coping and a yellow safety line on the sides that face a track.
- Signals ([`railway=signal`](https://wiki.openstreetmap.org/wiki/Tag:railway=signal), tagged as
  [OpenRailwayMap/Tagging/Signal](https://wiki.openstreetmap.org/wiki/OpenRailwayMap/Tagging/Signal) says) are their heads: lamps for a main or distant signal, as many as `:states` lists; an arm with `:form=semaphore`;
  two white lights for shunting. Their `ref`, kind and code are on a plate under them; other kinds are the plate alone
  (a disc for a dwarf or low signal, `:height=dwarf|low`).
- Stations are a name board (`name`, else `uic_name`, with its `station=subway|light_rail|…` kind).
- Masts ([`power=catenary_mast`](https://wiki.openstreetmap.org/wiki/Tag:power=catenary_mast)) are grey squares where they stand.
- Drawn on the track: buffer stops ([`railway=buffer_stop`](https://wiki.openstreetmap.org/wiki/Tag:railway=buffer_stop)) red across its end,
  points ([`railway=switch`](https://wiki.openstreetmap.org/wiki/Tag:railway=switch)) as their tie bar and motor, derailers yellow on the rail, and a stop
  board beside it ([`railway=stop`](https://wiki.openstreetmap.org/wiki/Tag:railway=stop)). Turntables and traversers are a pit, with a bridge.
- Signal boxes, milestones, electrification points
  (`railway:electricity=power_supply|joint`) and other railway points are plates.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| [`railway=rail`](https://wiki.openstreetmap.org/wiki/Tag:railway=rail), [`railway=tram`](https://wiki.openstreetmap.org/wiki/Tag:railway=tram), [`railway=light_rail`](https://wiki.openstreetmap.org/wiki/Tag:railway=light_rail), [`railway=subway`](https://wiki.openstreetmap.org/wiki/Tag:railway=subway) | Documented | Track, on ballast or in the road |
| [`railway=disused`](https://wiki.openstreetmap.org/wiki/Tag:railway=disused), [`railway=abandoned`](https://wiki.openstreetmap.org/wiki/Tag:railway=abandoned), [`railway=construction`](https://wiki.openstreetmap.org/wiki/Tag:railway=construction) | Documented | Track out of use, or not built yet |
| [`gauge`](https://wiki.openstreetmap.org/wiki/Key:gauge), [`electrified`](https://wiki.openstreetmap.org/wiki/Key:electrified), [`usage`](https://wiki.openstreetmap.org/wiki/Key:usage), [`service`](https://wiki.openstreetmap.org/wiki/Key:service) | Documented | The rails' width, the conductor rails, and the words at the middle |
| [`railway=level_crossing`](https://wiki.openstreetmap.org/wiki/Tag:railway=level_crossing), [`crossing:barrier`](https://wiki.openstreetmap.org/wiki/Key:crossing:barrier), [`crossing:light`](https://wiki.openstreetmap.org/wiki/Key:crossing:light) | Documented | Level crossings |
| [`railway=signal`](https://wiki.openstreetmap.org/wiki/Tag:railway=signal), [`railway=platform`](https://wiki.openstreetmap.org/wiki/Tag:railway=platform), [`railway=station`](https://wiki.openstreetmap.org/wiki/Tag:railway=station) | Documented | Beside the track |

## Not drawn yet

- Whistle boards at footpath crossings.

## See also

- [Transit](Transit.md)
- [Signs](Signs.md)
