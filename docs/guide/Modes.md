# Modes

The top bar has two rows: the **modes**, one a job, and under them the **tools** of the mode you are in. Where the
window is too narrow, the rest wait under **More**.

| Mode | Key | For | Tools |
| --- | --- | --- | --- |
| Select | `Esc` | Selecting and editing, as in iD | The [shared menus](#in-every-mode) |
| Draw | `⇧D` | Adding features | Point, Line, Area, [Building, Arc, Circle, Smooth curve](Shape-Tools.md#drawing), Note, Recent, [Car parks and docks](Micromapping.md); Trace road area, Traffic island |
| Lanes | `⇧L` | [Lanes](Lanes.md#lanes-mode) | Paint, Width, Place, Add lane, Remove lane, Lane section here, Improve way, Fillet corner |
| Roadside | `⇧K` | [Pavements, cycleways, parking](Roadside.md#roadside-mode) | Pavement, Cycle lane, Cycle track, Separation, Parking, No waiting, Bus bay, Hard shoulder, Verge; Kerb, Median |
| Markings | `⇧M` | [Crossings and markings](Crossings-And-Markings.md) | Crossing, Stop line, Give way, Signals, Calming, Tactile paving, Arrow, Text, Symbol; Hatching, Chevrons, Box junction |
| Signs | `⇧G` | [Signs](Signs.md) | Sign, [Direction sign](Direction-Signs.md), cameras, Message sign, gantries, Street lamp, Milestone, Mirror |
| Speed | `⇧S` | [Speed limits](Speed-And-Limits.md#speed) | The country's limits, [Split here](Shape-Tools.md#editing); limit types, variable, advisory, minimum |
| Limits | `⇧H` | [Weight, height, width and length](Speed-And-Limits.md#limits) | The country's restriction signs, Except, Split here |
| Access | `⇧A` | [Who may use a road](Access.md#access-mode) | No motor vehicles, No lorries, Buses only, Private, Destination, Delivery, Permissive, Split here |
| Connect | `⇧C` | [Which lane leads into which](Connectivity.md) | Lane connections, Turn restrictions, Via ways, Remove U-turns, Remove all, Reset |
| Route | `⇧R` | [Testing routes](Routing.md) | From a lane, Start, Via, End, Vehicle, Avoid, Guidance |
| Transit | `⇧T` | [Public transport](Transit.md): the lines and stops in view, and making routes | Show lines, New route ▾, Add stops, Add ways, Sort, Check, Route master, Stop area |
| Relations | `⇧O` | Every relation in view, grouped by type ([Relations](Relations.md)) | New relation ▾ (one of each type), Add selected, Add on map, Members, Check gaps |

- **The mode's key again**, or `Esc`, goes back to Select. `Esc` lets go of a picked tool or value first.
- **`1` to `9`** pick the row's tools, left to right; a tool's key is on its button. In Select, `1`, `2` and `3` add a
  point, a line and an area as in iD.
- **iD's keys stay iD's.** In a language where iD uses one of these with Shift, the mode's key takes `⌥` (Alt) too.
- **Click to apply**: pick a value, then click roads, lanes or sides of a road. Each click is one undo step; the pick
  stays until you let go of it.
- A greyed tool's tooltip says what it needs. The footer says which mode and tool are on.
- A mode's settings, colours and lists are in the sidebar while nothing is selected.

## In every mode

Every tool is also in the [right-click menu or the command palette](Menu-And-Search.md) (`⌘K`), whatever the mode.

At the right of the tool row, whatever the mode ([Shape tools](Shape-Tools.md) and [car parks, docks and rows](Micromapping.md)
are Lane Studio's, the rest iD's own operations on iD's keys):

| Menu | Has |
| --- | --- |
| Draw | Point, line, area, building, arc, circle, smooth curve, note, [measure](Menu-And-Search.md#measure-u); [row of spaces, fill with spaces, mark spaces, count into capacity, docks along a wall](Micromapping.md) |
| Shape | Improve way, fillet corner, extrude; square, make a circle, straighten |
| Split | Split here, terrace, create junction; split, join, disconnect, extract |
| Arrange | Move, rotate, scale, [duplicate in a row, align and space](Micromapping.md#copies-and-lining-up), reflect, reverse |
| Tags | **Copy tags** (`⌘⇧C`, Ctrl on Windows and Linux) from the selected feature and **Paste tags** (`⌘⇧V`) onto others; the [to-do list](Menu-And-Search.md#to-do-list) |

Pasting onto roads leaves each road its own `oneway`, cycleway and parking
tags, which depend on which way it was drawn.
