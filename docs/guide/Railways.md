---
title: Railways
zoom: '17'
keys: [railway, gauge, electrified, railway=level_crossing, railway=signal]
wiki: [Railways, Key:railway, OpenRailwayMap/Tagging/Signal]
---

Track at its gauge, level crossings, platforms, signals and overhead wires.

![Railway tracks with ballast, sleepers and rails beside a street with tram tracks](../img/guide/railways.webp)

## How to use

1. **Add Line**, then search for the kind of track.
2. For a level crossing, select the node where road and track meet, and set its **Barriers**, **Lights** and surface.
3. For a signal, add a point beside the track, tagged as
   [OpenRailwayMap](https://wiki.openstreetmap.org/wiki/OpenRailwayMap/Tagging/Signal) says.
4. **Rail and water** in the Layers pane (`B`) hides the rest.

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

| Tag | Drawn |
| --- | --- |
| `gauge` | Rails that far apart: 1435 mm untagged, 600 narrow, 184 miniature |
| `tracks` | That many, side by side |
| `electrified` | Conductor rails, or a wire over each track with a mast every 60 m until any is mapped |
| `railway=tram`, `embedded=no` | In the road, or on its own bed |
| `railway:preserved=yes`, `railway:ballastless=yes` | Timber sleepers; none |
| `railway=disused`, `railway=construction`, `railway=abandoned`, `razed`, `proposed` | Rusty; dashed rails; a faint bed with a dashed outline |

Its facts are written at the middle from zoom 19: `railway:track_ref`, `usage`, `service`, `highspeed`, `maxspeed`,
`voltage`, `frequency`, train protection (`railway:etcs`, `railway:pzb`, `railway:aws`…) and more.

### Level crossings (`railway=level_crossing`)

| Tag | Drawn |
| --- | --- |
| `crossing:surface` | The panels between the rails |
| `crossing:barrier=full`, `double_half`, `half`, `gate` | Booms with their lamps, from both kerbs or one; or gates |
| `crossing:light` | The light board at the kerb: two reds over an amber, and its STOP plate |
| `crossing:saltire` | A saltire; also added where there are no barriers |
| `crossing:activation=user` | Small red and green lights |
| `crossing:whistle` | Whistle boards before a road's crossing |
| `crossing:bell`, `crossing:chicane`, `crossing:on_demand`, `crossing:supervision` | Written under the crossing's sign, from zoom 20 |

Barriers or lights have a stop line, an open crossing a give way line.

### Platforms, signals and equipment

- **Platforms** (`railway=platform`): a white coping and a yellow line on the sides facing a track.
- **Signals** (`railway=signal`): lamps by `:states`, an arm for `:form=semaphore`, with `ref` and kind under it from zoom 20.
- **Stations**: a blue badge with a train, and the name.
- **Masts** (`power=catenary_mast`): grey squares. A portal (`power=catenary_portal`) is a beam over the tracks.
- **On the track**: buffer stops, points (`railway=switch`), derailers, stop boards (`railway=stop`), turntables and traversers.
- **Signal boxes and milestones**: badges with their picture.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `railway=rail`, `railway=tram`, `railway=light_rail`, `railway=subway` | Documented | Track |
| `railway=disused`, `railway=abandoned`, `railway=construction` | Documented | Track out of use, or not built yet |
| `gauge`, `electrified`, `usage`, `service` | Documented | Rails, power, and words |
| `railway=level_crossing`, `crossing:barrier`, `crossing:light` | Documented | Level crossings |
| `railway=signal`, `railway=platform`, `railway=station` | Documented | Beside the track |

## Not drawn yet

- Whistle boards at footpath crossings.

## See also

- [Transit](Transit.md)
- [Signs](Signs.md)
