---
title: Modes
---

Along the top are the **modes**, one for each job, and over the map the **tools** of the mode you are in.

![The Roadside mode: its tools over the map, its panel on the left](../img/guide/modes-light.webp)

## How to use

1. Click a mode, or press its key. Its menu opens on the left and follows the tool you pick.
2. Pick a tool over the map, then a value.
3. Click roads, lanes or sides to give them the value. Each click is one undo step.
4. `Esc` lets go of the tool. `Esc` again goes back to Select.

To draw, press `1` for a point, `2` for a line or `3` for an area: they work in every mode, and straight after you finish
something.

Click a feature to edit it instead. **Map › mode › feature** above the menu goes back and forth.

### The modes

| Mode | Key | For | Tools |
| --- | --- | --- | --- |
| Select | `Esc` | Selecting and editing, as in iD | The [tools of every mode](#in-every-mode) |
| Draw | `A` | Adding features. It starts with Line on | Point, Line, Area, [shapes](Shape-Tools.md#drawing), Note, [car parks and docks](Micromapping.md), Traffic island |
| Lanes | `4` | [Lanes](Lanes.md#lanes-mode) | Paint, Width, Place, Add lane, Remove lane, Lane section here |
| Roadside | `5` | [Beside the road](Roadside.md#roadside-mode) | Pavement, Cycle lane, Cycle track, Separation, Parking, No waiting, Bus bay, Hard shoulder, Verge, Kerb, Median |
| Markings | `6` | [Crossings and markings](Crossings-And-Markings.md) | Crossing, Stop line, Give way, Signals, Calming, Tactile paving, Arrow, Text, Symbol, Hatching, Chevrons, Box junction |
| Signs | `7` | [Signs](Signs.md) | Sign, [Direction sign](Direction-Signs.md), cameras, Message sign, gantries, Street lamp, Milestone, Mirror |
| Speed | `8` | [Speed limits](Speed-And-Limits.md#speed) | The country's limits, limit types, variable, advisory, minimum |
| Limits | `9` | [Weight and size](Speed-And-Limits.md#limits) | The country's signs, Except, Clear limits |
| Access | `0` | [Who may use a road](Access.md#the-modes-tools) | No motor vehicles, No HGVs, Buses only, Private, Destination, Delivery, Permissive, Another kind of traffic |
| Connect | `J` | [Which lane leads where](Connectivity.md) | Lane connections, Turn restrictions, Via ways, Remove U-turns, Remove all, Reset |
| Route | `R` | [Testing routes](Routing.md) | From a lane, Start, Via, End, Vehicle, Avoid, Guidance |
| Transit | | [Public transport](Transit.md) | Show lines, New route, Add stops, Add ways, Sort, Check, Route master, Stop area |
| Relations | | [Relations](Relations.md) | New relation, Add selected, Add on map, Members, Check gaps |

- **What you can click**: Connect lights up junctions, Transit rings stops, and Speed, Limits, Access and Lanes take only roads
  and their signs. Clicking anything else says so.
- Tools that don't fit wait under **More**, and come out where there is room. A greyed one says what it needs.
- Transit and Relations have no key: click them, or find them with `⌘K`.
- Where a language's iD already uses one of these keys, add `⌥` (Alt).

### In every mode

Point at an icon for its name, its key and, if it is greyed, what it needs.

**The strip** beside the map draws and reshapes:

| Group | Has |
| --- | --- |
| Snapping | The magnet: [snapping](Shape-Tools.md#snapping) on or off (`K`) |
| Draw | Points, lines, areas, [shapes](Shape-Tools.md), note, [measure](Menu-And-Search.md#measure), [car parks and docks](Micromapping.md) |
| Shape | Improve way, fillet corner, extrude |
| Split | Split here |

**The bar** at the bottom of the map comes up when something is selected (but in Connect), with only the tools that work on it:

| Group | Has |
| --- | --- |
| Shape | Square, make a circle, straighten, trace road area |
| Split | Terrace, create junction, split, disconnect, join, extract |
| Arrange | Move, rotate, scale, [duplicate in a row, align](Micromapping.md#copies-and-lining-up), reflect, reverse, continue |
| Tags | **Copy tags** (or `⌘C`, which copies the feature too), **Paste tags** (`⌘⇧V`), the [to-do list](Menu-And-Search.md#to-do-list) |

For why a tool isn't there, right-click the selection.

Pasted roads keep their own `oneway`, cycleway and parking tags.

### Keys shared with iD

iD's keys are as they were. These letters do iD's job where it fits what is selected, and start a tool of Lane Studio's
otherwise:

| Key | With something it fits selected | Otherwise |
| --- | --- | --- |
| `A` | Continue the line from its end | Draw |
| `C` | Combine | Smooth curve |
| `E` | Extract the point | Extrude |
| `M` | Move | Measure |
| `O` | Make a circle | Circle |
| `Q` | Square the corners | Building |
| `R` | Rotate | Route |
| `X` | Split at the point | Split here |

`F` is Improve way, and follows another line while you draw, as in iD. On a Mac, `⌘` is Cmd and `⌥` is Option; elsewhere they
are Ctrl and Alt. The editor shows the ones your computer has.

## See also

- [Menu and search](Menu-And-Search.md)
- [Tools](Tools.md)
