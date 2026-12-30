---
title: Speed and limits
mode: Speed (⇧S), Limits (⇧H)
zoom: '16'
keys: [maxspeed, maxweight, maxheight, maxwidth, maxlength]
wiki: [Key:maxspeed, Key:maxweight, Key:maxheight]
---

Roads coloured by speed limit, or by whether a vehicle fits their weight and size limits.

![The Speed mode: roads coloured by speed limit, with the count of each in the sidebar](../img/guide/limits-light.webp)

## How to use

1. Press `⇧S` for speed, or `⇧H` for weight, height, width and length.
2. Pick a limit or sign from its picture (`1` to `9`), then the number on it.
3. Click each road it holds on, and again to take it off. In Speed, `Shift`-click for one lane.

**Clear limits** takes every limit off a road. **More of the country's signs** has the rest.

### More speed tools

| Tool (under **More**, or **Advisory and variable limits** in the menu) | Writes |
| --- | --- |
| Limit types | `maxspeed:type` with its limit |
| Variable limit | `maxspeed:variable=yes` |
| Advisory | `maxspeed:advisory` |
| Minimum speeds | `minspeed` |

### For part of a road, or part of the day

In Limits and Access, under **Only some lanes, directions or times**:

| Choice | Writes |
| --- | --- |
| One direction | `:forward` or `:backward`, by the side you click |
| One lane | `:lanes` |
| At times | `:conditional`, as [a week to drag](Times-And-Conditions.md#opening-hours) |
| Except for access, for deliveries (Limits) | `none @ destination`, `none @ delivery` |

## What's drawn

### Speed

- A lane takes `maxspeed:lanes`, then its direction's limit, then `maxspeed` or `maxspeed:type`.
- Roads with no limit are red with a dashed edge, and listed in the sidebar.
- Patterns show the type: black bands national, blue stripes motorway, white dots a zone, cross-hatching restricted.

### Limits

Pick a lorry, dangerous load, van, bus or caravan:

| Colour | Means |
| --- | --- |
| Too tight for it | Over a limit, or banned |
| Only just fits | Less than a tenth to spare |
| Fits | Under every limit |
| Signed unsuitable | A sign advises against it |

Limits at times count at the map's time (**Now ▾**). A sign writes its own tag: 622.1A writes `maxweightrating:hgv=7.5`.

## Tags

| Tag | Status | Lane Studio |
| --- | --- | --- |
| `maxspeed`, `maxspeed:lanes`, `maxspeed:forward` | Documented | The limit |
| `maxspeed:type` | Documented | A pattern |
| `maxspeed:variable`, `maxspeed:advisory`, `minspeed` | Documented | Under **More** |
| `maxheight`, `maxweight`, `maxaxleload`, `maxwidth`, `maxlength` | Documented | Limits, with a sign where each starts |
| `maxweightrating` | Documented | The weight a vehicle is built for |

## See also

- [Times and conditions](Times-And-Conditions.md)
