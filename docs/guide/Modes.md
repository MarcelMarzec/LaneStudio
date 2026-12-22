# Modes

The top bar has two rows: the **modes**, one a job, and under them the **tools** of the mode you are in. Where the
window is too narrow, the rest wait under **More**.

| Mode | Key | For | Tools |
| --- | --- | --- | --- |
| Select | `Esc` | Selecting and editing, as in iD | [The selection's](#selects-tools) |
| Draw | `⇧D` | Adding features | Point, Line, Area, Building, Note, Recent; Trace road area, Traffic island |
| Lanes | `⇧L` | [Lanes](Lanes.md#lanes-mode) | Paint, Width, Place, Add lane, Remove lane, Lane section here |
| Roadside | `⇧K` | [Pavements, cycleways, parking](Roadside.md#roadside-mode) | Pavement, Cycle lane, Cycle track, Separation, Parking, No waiting, Bus bay, Hard shoulder, Verge; Kerb, Median |
| Markings | `⇧M` | [Crossings and markings](Crossings-And-Markings.md) | Crossing, Stop line, Give way, Signals, Calming, Tactile paving, Arrow, Text, Symbol; Hatching, Chevrons, Box junction |
| Signs | `⇧G` | [Signs](Signs.md) | Sign, cameras, Message sign, gantries, Street lamp, Milestone, Mirror |
| Speed | `⇧S` | [Speed limits](Speed-And-Limits.md#speed) | The country's limits; limit types, variable, advisory, minimum |
| Limits | `⇧H` | [Weight, height, width and length](Speed-And-Limits.md#limits) | The country's restriction signs, Except |
| Access | `⇧A` | [Who may use a road](Access.md#access-mode) | No motor vehicles, No lorries, Buses only, Private, Destination, Delivery, Permissive |
| Connect | `⇧C` | [Which lane leads into which](Connectivity.md) | Lane connections, Turn restrictions, Via ways, Remove U-turns, Remove all, Reset |
| Route | `⇧R` | [Testing routes](Routing.md) | From a lane, Start, Via, End, Vehicle, Avoid, Guidance |
| Transit | `⇧T` | Public transport lines and stops in view: point at one to light it up, click to open it | Show lines, New relation |
| Relations | `⇧O` | Every relation in view, grouped by type | New relation |

- **The mode's key again**, or `Esc`, goes back to Select. `Esc` lets go of a picked tool or value first.
- **`1` to `9`** pick the row's tools, left to right; a tool's key is on its button. In Select, `1`, `2` and `3` add a
  point, a line and an area as in iD.
- **iD's keys stay iD's.** In a language where iD uses one of these with Shift, the mode's key takes `⌥` (Alt) too.
- **Click to apply**: pick a value, then click roads, lanes or sides of a road. Each click is one undo step; the pick
  stays until you let go of it.
- A greyed tool's tooltip says what it needs. The footer says which mode and tool are on.
- A mode's settings, colours and lists are in the sidebar while nothing is selected.

## Select's tools

| Menu | Has |
| --- | --- |
| Draw | Point, line, area, note |
| Shape | Square, make a circle, straighten |
| Split | Split, join, disconnect, extract |
| Arrange | Move, rotate, reflect, reverse |
| Tags | **Copy tags** (`⌘⇧C`, Ctrl on Windows and Linux) from the selected feature and **Paste tags** (`⌘⇧V`) onto others |

They are iD's own operations, on iD's keys. Pasting onto roads leaves each road its own `oneway`, cycleway and parking
tags, which depend on which way it was drawn.
