---
title: Lane Studio architecture
---

Lane Studio is a layer on iD, which it changes only through [small hooks](develop/Code-Map.md#id-hooks).

```mermaid
%% alt: Edits go from the sidebar and tools into iD's graph, the engine's worker follows the graph and works out the lanes, and the GPU canvas and the overlay draw them
flowchart LR
  A[Sidebar, tools] -->|actions| B[iD's graph and history]
  B -->|each change| C[Engine in a worker]
  C -->|meshes| D[GPU canvas]
  C -->|answers| E[Overlay and panes]
```

- **The tags are the truth.** Everything drawn is worked out from them. Only edits change tags, each one action and one undo
  step.
- **Geometry is in metres** (`metricFrame`), turned into map coordinates only to draw.
- **iD stays the editor.** The engine's copy of the map follows iD's and never edits.

Files: [Code map](develop/Code-Map.md). Inside the engine: [The engine](develop/Engine.md).

## Drawing the map

| Layer, bottom to top | Drawn by |
| --- | --- |
| Imagery | iD |
| iD's areas, the lanes, iD's lines and points, labels | The engine, on the GPU canvas (`modules/lanes/engine/canvas.ts`) |
| Selected and pointed-at lanes, lines to click, + buttons, routes, pins | SVG (`svg/lane_overlay.ts` and others) |
| iD's highlights, notes, photos and QA | iD's SVG |

- **WebGPU, or WebGL2** where it is missing, with the same shaders.
- **A GPU that fails is started again** (`recover.ts`): the last picture would otherwise stay put as the map moves. If WebGPU
  keeps failing WebGL2 takes over, and if that fails too, the old drawing.
- **The canvas follows iD's projection** in the same frame as the map moves. iD's own redraw, validation and sending data to
  the worker wait until it rests.
- **Tiles** are meshed at zoom 14, for three tiers (16–17, 18–19, 20 on), and kept up to a budget of 300 MB, those in view
  always.
- **iD makes no SVG for map data** while the canvas draws it (`svgPick.drawless`), only highlights. Its drawing code still files
  what can be clicked, and hover, select, draw and drag ask that pick step (`modules/svg/pick.ts`).
- **iD's look is not copied**: the page sends the engine iD's own CSS rules, patterns and icons. Buildings and the ground are
  the exception, filled in [the lanes' surfaces](develop/Engine.md#meshes).
- **Labels** are placed on screen by priority, and none overlap. Their glyphs are made from the system's font, so none is
  downloaded.
- **Signs, badges and painted symbols** are placed as labels are, and drawn as pictures (`engine/pictures.ts`), sharp at every
  size.

**The old drawing** (`svg/lanes.ts` and the files listed in `test/spec/lanes/old_drawing.ts`) stays for Compare and for browsers
the engine can't start in, until the rework's last phase.

## The frame

- **One frame** (`ui/frame.ts`): `uiFrame` moves iD's own parts, copying none, into a header, the editor on the left, the strip of
  tools, the map, the open panel on the right and the status bar. iD's code still finds them, and its buttons lie over the right edge.
- **One panel at a time**: its `ui.togglePanes` opens a panel beside the map and resizes the map.
- **A mode without settings** gets its panel from `studio/tools_panel.ts`.
- **The left menu follows the toolbar**: `studio/studio.ts` shows the mode's panel or the feature's editor, whichever was picked last. A mode
  with `follows` keeps its panel with a feature selected.
- **The tools every mode has** (`studio/shared.ts`) are icons in `studio/toolbox.ts`: a strip beside the map, and a bar over it with
  those that work on the selection, worked out after the frame is drawn.

## Editing

- **Selecting**: a click selects a lane in `laneState`. The Lanes section edits the road's model, and `actionChangeLanes`
  writes only the keys that changed.
- **One menu with iD's**: road fields are iD field types (`uiFields.lanes_*`) placed in road presets by `arrangeFields`,
  in the groups of `ui/field_groups.ts`.
  `field_filter.ts` leaves out iD's field for a tag Lane Studio edits. `fieldShell` and `laneField` make iD's markup.
- **Nothing is lost**: hours, conditions and signs keep each rule as written until it is itself changed.
- **Proposed tags** end the tag editor's suggestions, marked Proposed (`core/proposed.ts`).

## Modes and tools

| Part | How it works |
| --- | --- |
| Modes (`studio/`) | An object each (`mode_*.ts`) with its tools, panel and Esc, beside iD's own modes. `keys.ts` binds their keys ahead of iD's, whose letters some share |
| Keys in texts (`core/key_names.ts`) | Strings name keys as `⌘⇧V`, `Alt` and `Ctrl`; each computer is shown its own |
| Apply by clicking (`apply.ts`) | A click finds the lane under it and runs the pick's action once |
| Shape tools (`shape_mode.ts`) | A gesture told of pointer, keys and wheel, which sketches over the map and does one action |
| Snapping guides (`guides.ts`) | Where a point settles, for the shape tools and iD's drawing |
| Line at the pointer (`live_line.ts`) | What iD draws, drags or moves, in SVG at once; the canvas follows |
| Asking about moves (`move_check.ts`) | Compares the map before and after iD's drag or Move, and asks over the map |
| Menu and palette (`command_list.ts`) | Lists of commands. The palette reads every mode's tools from the modes themselves |
| A mode's colours (`core/lane_look.ts`) | A class per lane, sent to the engine as colours |
| Route and Connect | Ask the engine for routes and connections, and write the change it plans |

## Other parts

- **Walkthrough and help**: `ui/intro.ts` lists chapters of steps (what to point at, the text, and OK or something to wait for);
  `ui/help.ts` lists pages. Their words are `_lanes.intro` and `_lanes.help`.
- **Lanes in the address** (`core/lane_hash.ts`): `lane=1,2` beside iD's `id`, numbered left to right along the way.
- **Servers** (`core/servers.ts`): settled before iD starts. Switching loads the page again, and stored things are kept under the
  server's name, so nothing crosses from one map to another.
- **Memory** (`modules/core/forget.ts`): past 400 data tiles, those over three screens away are let go once the map rests. Edits,
  their undo steps and the selection never are. `test/spec/lanes/caches.ts` fails a cache without a limit.
- **Reports**: posted to the website, which opens an issue ([Reports](develop/Reports.md)).

## The look

`css-lanes/05_theme.css` sets iD's CSS variables, and Lane Studio's `--ls-*`, for both themes. `css-lanes/15_restyle.css`
shapes iD's components by the classes they already have,
`50_frame.css` lays out the screen, and `52_inspector.css` what is in its panels. No markup of iD's is copied, so its updates keep merging.

## Tests

| Test | Checks |
| --- | --- |
| `test/spec/lanes/` | Model, actions, geometry, UI, versions and the documents |
| `test/spec/lanes/engine/`, `npm run test:engine` | The engine, from the page and in Rust |
| `npm run yardstick` | About 500 real junctions, by ten checks ([Yardstick](develop/Yardstick.md)) |
| `npm run speed` | Redraw times; a commit over 10% slower than the one before fails |
| `npm run golden` | iD's map on the GPU against iD's own drawing |
