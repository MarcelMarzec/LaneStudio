---
title: Power and telecom
zoom: '16'
keys: [power, telecom, voltage, cables, design, substation, 'telecom:medium']
wiki: [Power networks, Key:power, Key:telecom, Key:design]
---

Power lines, pylons, poles, cables and substations, and telephone and internet lines, masts and dishes.

![Pylons carrying 400 kV and 132 kV lines past a substation, with underground cables dashed](../img/guide/power-and-telecom.webp)

## How to use

1. **Add Line** and search for the line or cable, such as **Power Line**. Set its voltage, and its cables if you can count them.
2. Put a pole or tower at each support: a point on the line, searched for as **Power Tower**, **Power Pole** or **Telegraph Pole**.
3. Trace a substation round its fence, then add its transformers, switches and busbars inside it.
4. In the Layers pane (`B`), **Power Features** hides the power network, and **Other Features** telecom lines and sites.

### An example

A line of two circuits, each of three bundles of four wires:

```text
power=line
voltage=400000
cables=6
circuits=2
wires=quad
```

## What's drawn

### Lines and cables

| Tag | Drawn |
| --- | --- |
| `cables` | A wire for each, or three for each of `circuits`; one where neither is tagged |
| `wires` | Thicker for bundles (`double`, `triple`, `quad`) |
| `voltage` | The line's colour, and words along it; the further apart its wires, the higher it is |
| `frequency=0` | Direct current, in violet |
| `power=cable`, `location` | One line: dashed underground, dotted under water |
| `line=busbar`, `line=bay` | Solid bars; wires closer together |
| `power=construction`, `construction:power` | Long dashes |
| `telecom=line`, `communication=line` | By `telecom:medium`: fibre orange, copper brown, coaxial blue, others teal |

The highest `voltage` gives the colour, in the bands [Open Infrastructure Map](https://openinframap.org) uses:

| From | Colour |
| --- | --- |
| 550 kV | Cyan |
| 310 kV | Purple |
| 220 kV | Red |
| 132 kV | Orange |
| 52 kV | Yellow |
| 25 kV | Green |
| 10 kV | Blue |
| Lower, or untagged | Grey |

### Supports

Seen from above, turned to the line and as wide as its wires: towers from zoom 16, the rest from 18. From zoom 19 a badge
beside each shows its design from the ground.

| Tag | Drawn |
| --- | --- |
| `power=tower` | A lattice foot, or a round one for `structure=tubular`, with its arms |
| `power=pole`, `man_made=utility_pole` | A pole with its crossarms |
| `design` | How many arms, how long on each side; portals, H, V, X and Y frames, guy wires, `bipole` |
| `material` | Wood, steel, concrete or composite |
| `line_attachment` | Insulators hanging, in a string along the line, or on pins |
| `transformer`, `switch`, `location:transition` on a pole | A transformer or switch on it, or cables going down it |
| `power=portal`, `power=catenary_portal` | A beam on two legs |
| `power=terminal` | Where a line goes into a wall |

### Substations, power stations and equipment

| Tag | Drawn |
| --- | --- |
| `power=substation`, `power=plant`, `power=generator` | The site, edged in its voltage's colour, with its voltages |
| `power=transformer` | A tank with cooling fins and bushings |
| `power=compensator` | Coils of a reactor, or a bank of capacitors |
| `power=switch` | A blade between two posts; a chamber for `switch=circuit_breaker` |
| `power=switchgear` | A grid of busbars |
| `power=insulator`, `power=connection` | Discs; a dot on each wire |
| `generator:source=wind` | Three blades and the circle they sweep, as wide as `rotor:diameter` |
| `generator:source=solar`, `power=heliostat` | Panels; a mirror |

### Masts, dishes and cabinets

| Tag | Drawn |
| --- | --- |
| `man_made=mast`, `tower` or `communications_tower` with `tower:type=communication` | Its frame by `tower:construction`, with guy wires |
| `communication:mobile_phone`, `:microwave`, `:radio` | Panels, dishes and rods on it |
| `man_made=satellite_dish`, `communications_dish` | A dish of its `diameter`, facing its `direction` |
| `man_made=antenna`, `telecom=antenna` | A rod with its elements |
| `telecom=exchange`, `data_center`, `cable_landing_station` | The site or building, edged in teal |
| `telecom=connection_point`, `distribution_point`, `service_device` | A badge each |
| `man_made=street_cabinet` | A cabinet, with a picture of its `utility` |

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `power=line`, `power=minor_line`, `power=cable` | Documented | Lines |
| `voltage`, `cables`, `circuits`, `wires`, `frequency` | Documented | Colour, wires and words |
| `power=tower`, `power=pole`, `design`, `line_attachment` | Documented | Supports |
| `power=substation`, `power=transformer`, `power=switch` | Documented | Sites and equipment |
| `telecom`, `telecom:medium`, `communication` | Documented | Lines, sites and what masts carry |

## Not drawn yet

- How high wires hang, and how far they sag.
- Wires changing places along a line (`line_management=transpose`): written beside the tower only.
- Each circuit's own path (`route=power` relations); edit them in Relations.

## See also

- [Railways](Railways.md)
- [Areas and surfaces](Areas-And-Surfaces.md)
