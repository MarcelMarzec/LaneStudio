---
title: Accessibility
---

How well Lane Studio's own features work by keyboard, screen reader, colour and touch. The rest is iD's:
[iD accessibility](develop/iD-Accessibility.md).

✅ full support · 🟩 assumed, not well tested · 🟠 partial · ❌ none · 🤷 unknown

## Known gaps

|   | Gap | Instead |
|---|---|---|
| ❌ | Picking a lane in the Route mode without a pointer | Route from A to B works from the keyboard |
| ❌ | Languages other than English for Lane Studio's own words | iD's words are translated |
| 🤷 | Touch screens are not tested, and the Route mode relies on hovering | |
| 🟠 | Applying a value in a mode needs a click on the road | The same value is in the sidebar's fields |
| 🟠 | Drawing and dragging with the shape tools needs a pointer | Sizes and counts are fields; `Enter`, `[`, `]` and `Esc` work |

## The screen

|   | Feature | Notes |
|---|---|---|
| ✅ | Light and dark themes | Follow your system. Text has a contrast of at least 4.5:1, which a test checks; the focus is outlined in orange |
| ✅ | Panels on the right | One at a time, from iD's icon buttons: each has a name, a tooltip, and says whether its panel is open |
| 🟠 | Modes and tools | Labelled toolbars reached with Tab. Most have a key with no Shift or Ctrl; tooltips give it as your computer's keyboard has it, or why a button is greyed; the footer says what is on |
| ✅ | Right-click menu and command palette | Opened with the menu key, `⇧F10` or `⌘K`; arrow keys, Enter and Esc |
| ✅ | Breadcrumb, what's in view, footer | Named buttons. `J` and `⇧J` step between junctions, `⌥Z` goes back |
| ✅ | Layers pane and Map key | Fold and tab as iD's panes; every swatch has its meaning in words |
| ✅ | Imagery alone | Hold `L`, or tap it if you can't hold a key |
| ✅ | Map time | A named button, then the browser's own date and time field |
| ✅ | Level picker, server switch, map labels | Named buttons and radio buttons; the unsaved changes dialog takes the focus |
| ✅ | Memory panel | Plain text, `⌘⇧Y` |
| 🟩 | Walkthrough, help and What's new | As iD's. One step asks for a click on the map |
| 🟩 | Report pane | Labelled fields, with the result in words. Pins on the map are reached with Tab and opened with Enter |

## Editing

|   | Feature | Notes |
|---|---|---|
| ✅ | Lane Studio's fields | Built as iD's, with its bin, undo and a named i button. A group's name is a button that folds it |
| 🟩 | Every drop-down | iD's combobox: type part of a name or number, Return takes the match |
| ✅ | Allowed Access | A named row per vehicle, with each value's meaning in words |
| ✅ | Roadside + menu | Tab to the +, Enter opens it, Esc closes it. Also in the sidebar |
| ✅ | Turn arrows, lane changes, active traffic management | Named buttons that say when they are pressed |
| ✅ | Position of the way, width on the map | Sliders: Tab to a handle, then the arrow keys |
| ✅ | Line per lane, section roundabout | Labelled buttons; relation changes are listed in words first |
| 🟠 | Picking lanes | The first needs a pointer; then `[` and `]` step and Delete removes |
| 🟩 | Connecting lanes | Tab to a lane's node, Enter starts, the arrow keys choose, Enter connects. Tab to a lit junction or a line and press Enter as you would click it |
| ✅ | Drawing strip, selection bar | Each a toolbar of named icon buttons: Tab to it, then the arrow keys, Home and End |
| 🟠 | Car parks, docks and rows | Fields and buttons work from the keyboard; saying where needs a pointer |
| ✅ | Addresses | Every part is a labelled box; **Add to address** is typed in |
| ✅ | Opening hours, conditions, direction signs | Every drag has a key or a box, and the tag itself can be typed |
| 🟩 | Asking about a move | Read out as it comes up. Its buttons are reached with Tab, and `⌘Z` moves it back |
| 🟠 | Ghosts (Scale, on OpenGeofiction) | Tab to a ghost or a handle, then the arrow keys move, turn or drive it; Delete removes it. **Drive along roads** needs a pointer |
| ✅ | Route from A to B | Enter puts a point at the map's centre; stops and steps are listed in words |

## Colour on the map

|   | Feature | Told apart by |
|---|---|---|
| 🟠 | Lane types | Colour, with a label on each lane from zoom 19. Surface opacity can be changed in Preferences |
| 🟠 | Speed mode | Colour, a pattern for limits set by type, and the sidebar's list |
| 🟠 | Limits, Access and Route modes | Colour, with a key naming each colour and its count; conditional access has dashed edges |
| 🟠 | Connections | Orange; a banned turn and the only one allowed have signs of different shapes, and each line says its state in words |
| 🟠 | Route lines | Colour and the number on their badges |
| 🟠 | Yellow and red kerb lines | Colour alone; the parking fields and badges say the same in words |
| 🟠 | Cycle and bus lane surfaces, tactile paving | Colour alone, as on the ground; the tag is in the fields |
| 🟠 | Painted markings | Shape, and the fields' words |
| 🟠 | Water | Blue alone; dashed banks for culverts and seasonal water |
| 🟠 | Building work | Pattern as well as colour |
| 🟠 | Signs, badges, coloured pins | Picture and shape as well as colour; the sidebar names what is selected |
| 🟠 | Railways, signals, brand logos | Symbols; the sidebar names what is selected |

## The website

|   | Feature | Notes |
|---|---|---|
| 🟠 | Statistics | Figures in text, the chart as a table too. The map's dots need a pointer |
