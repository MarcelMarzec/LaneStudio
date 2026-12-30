---
title: Lane Studio architecture
---

Lane Studio is a layer on iD. iD provides the editor (data graph, history, modes, OSM API, imagery, validator,
sidebar, saving); Lane Studio adds a map layer drawing roads lane by lane, sidebar sections and fields that edit lane
tags, tools, panes, a walkthrough and help pages. iD changes only through small hooks that keep its behaviour by
default ([Code map](develop/Code-Map.md#id-hooks)).

Two rules:

- **The tags are the truth.** Everything drawn is worked out from the data on every redraw. Lining lanes up, tapers,
  junction boxes and guide lines are drawing only; tags change only through edits, each one iD action and undo step.
- **Geometry is in metres**, in a local frame (`metricFrame`), converted to map coordinates only to draw.

## Modules (`modules/lanes/`)

| Folder | Holds |
| --- | --- |
| `model/` | Pure functions: `parseLanes` reads lane tags into lanes per direction, `serialiseLanes` writes back only the keys that changed; lane types, markings, signs, connectivity, street features, street parking, speed limits, active traffic management |
| `actions/` | iD actions for lane edits, markings, signs, copying and connecting lanes |
| `geometry/` | Everything drawn, in metres: `laneLayout`, `roadGeometry`, `streetGeometry`, `laneSymbols`, `parkingGeometry`, `parkingSpaceGeometry`, `railGeometry`, `railFeatures`, `waterGeometry`, `worksGeometry`, `signGeometry` (the old drawing's), and the page's own: `walking.ts`, `shapes.ts`, `route_lines.ts` |
| `svg/` | The `lanes` layer (`svgLanes`) that runs the geometry and draws it, with click targets; `vertices.ts` |
| `core/` | State with d3 dispatch: selected lanes, tools, settings, the iD modes of Routing and Connectivity, the lanes' colours for a mode, brand logos, what's new, boot (`laneStudioInit`) |
| `osm/` | Looking along roads: the corridor ahead, roundabouts; connectivity relations read and checked |
| `ui/` | Sidebar sections and fields, panes, panels, welcome screen, what's new, walkthrough, help pages |
| `validations/` | The Lane tags rule |
| `engine/` | The rework's engine as the page sees it: keeps the engine's copy of the map in step with iD's, and the GPU canvas that draws it |

Files by feature: [Code map](develop/Code-Map.md).

## Drawing a frame

`svgLanes` redraws when the map moves or the graph changes:

1. Collect the lane roads, carriageway areas, islands and street features in view (the roads and what they keep to
   from 60 m round it too, so a road at the edge of the view meets its neighbours as it would in the middle).
2. `roadGeometry` works out the roads: fitted into their carriageway areas, else between the kerb lines and roads
   alongside them (`fitToKerbs`: lane widths −20% to +15%, half each of an overlap with a road alongside, a street
   parking area's near side as a kerb, `baysBeside`); parted round painted areas between lanes
   and moved off (or in to meet) what they run beside (`partsFromAreas`, `lanePartKind`: `road_marking=restriction`
   ways and multipolygons, traffic islands, `barrier=kerb` and other barrier lines, walls and fences with
   `boundarySlack`, pedestrian areas, street parking areas; rings, areas
   beyond another road and junction ends stay put; `steadySides` eases each side's moves as one, holding a push past a
   layby); shifted and tapered at each join so lanes
   that carry on line up (`alignAt`, `alignBranches`, `alignMerges`, from connectivity relations or `turn:lanes`;
   `alignFork` where a road divides into one-way roads or lane for lane into a two-way road and a link, `forkPairs` saying which lane leads into which branch;
   `joinRun` where two roads with lanes of different widths meet end to end; `alignContinuations` where lanes go
   straight on across a junction into a one-way road of as many lanes; all give the way a `ForkRun`, kept inside the
   kerb lines beside it by `runsAlongKerbs`, its moves smoothed as one curve; a `placement=transition` end, whose
   kerbs `laneLayout` already took from the road it joins (`joined`), is left alone). Every lane's
   width is multiplied by the Lane width setting (`laneWidthScale` in `layout.ts`, part of each cache's key);
   junctions (`junctionAt`: through road, side roads, the box, flares, splits); road pieces (`buildPieces`: lanes,
   lines, arrows, labels, roadside strips; `curveRuns` curves lanes running on out of another road's, `unfold` cuts
   off a line's fold on the inside of a bend at the corner where its two sides meet, `filletEnds` in `frame.ts` curves a
   line kept to the kerbs onto its end's slanted cut); guide lines (`junctionConnections`, ending on the lanes where they are drawn, each also kept as a `LaneTurn` down the
   lane's middle in `RoadGeometry.turns`);
   lanes channelled between islands.
3. `streetGeometry`, `signGeometry`, `laneSymbols`, the railway and parking geometry use the same shifts; `waterGeometry`
   draws water under it all and `worksGeometry` building work (roadworks cones along the road pieces).
4. Draw it all with click targets, then mark iD's own features for what was drawn (`markIdFeatures`). A road area is
   the surface of every road running into it (`areaClip` in `svg/lanes.ts`): those roads draw no carriageway, kerbs or
   general lane fill inside it.

Work is skipped when nothing changed: at most one redraw a frame (`drawWhenChanged`), geometry kept while the graph
and view are the same, layouts cached per way version (`cachedLayout`), and attributes written only when they change
(`attrChanged`).

## The look

iD's interface in the website's look, in both themes: `css-lanes/05_theme.css` sets iD's own CSS variables (and a few
of Lane Studio's, `--ls-*`) to near-black or light surfaces, one orange accent and Google Sans, and
`css-lanes/15_restyle.css` shapes iD's components by the classes they already have. No markup or file of iD's is copied, so
its updates keep merging. The accent as a fill is `--ls-accent` with `--ls-accent-ink` on it; as text it is
`--link-color`, darker on the light theme.

## Editing and the sidebar

- Clicking a lane selects it in `laneState`; the Lanes section edits the road's model and `actionChangeLanes` writes it
  as one action. Tools (`laneTools`) change what a click does; Esc returns to Select.
- **One menu with iD's**: road fields are iD field types (`uiFields.lanes_*`) and fields (`lanes/*`) placed in road
  presets by `arrangeFields` (common ones in `fields`, the rest in `moreFields`). `field_filter.ts` leaves out iD's
  field for a tag Lane Studio edits. Lane Studio's own sections build fields with `fieldShell` and `laneField`, which
  make iD's markup. Every field's i button (`fieldReference`) shows `_lanes.info.<topic>` and a wiki link
  (`fieldInfoPages`); a test checks each has both.
- **Hours, conditions and signs** (`ui/hours_editor.ts`, `ui/conditional_editor.ts`, `ui/sign_editor.ts`) edit a model of the
  tag that keeps each rule, or each list, as written until it is itself changed (`model/opening_hours.ts`,
  `model/conditional.ts`, `model/destination_sign.ts`), so what they can't show is never lost. They work without the
  engine, which is asked (`laneEngineHours`) only for what the page's reader can't tell: sun times, week numbers, comments.
- **Proposed tags**: `offerProposedTags` (`core/proposed.ts`, from boot) wraps iD's taginfo service so the tag editor's
  key and value suggestions end with the proposed ones in `core/proposed_tags.ts` (written by the Tag coverage script),
  each drawn as `value · Proposed (status)` with its proposal in the tooltip; taginfo unreachable, they come alone. Lane Studio's own fields add them through `proposedChoices` (`ui/lane_fields.ts`, given the field's `key`), and
  `validations/lane_tags.ts` accepts a proposed turn value (`proposalOf`).

## Tools

- **Modes** (`studio/`): Lane Studio's modes are state of their own beside iD's modes (`studio.ts`), so selecting and
  drawing work in each. A mode is an object (`mode_*.ts`) with its tools, sidebar panel, Esc and what it does on
  entering and leaving; `row_modes.ts` and `row_tools.ts` draw the two rows from it, `tool_menu.ts` the drop-downs,
  `status.ts` the footer's words. `keys.ts` binds the keys ahead of iD and moves one that clashes with iD's in the
  language in use to Alt as well.
- **Apply by clicking** (`studio/apply.ts`, iD mode `lanes-apply`): a click finds the lane under it (the engine's pick
  on the GPU map, the SVG layer's target else) and runs the pick's action once; Speed, Limits, Access, Roadside and Paint use it.
- **Shape tools** (`studio/shape_mode.ts`, iD mode `lanes-shape`): a tool is a gesture, told of the pointer, keys and
  wheel, that says what to sketch over the map and performs one action. The mode remembers the pick or selection there
  was and hands back to it; Split here runs the pick's own apply on the stretch, composed with the split. The
  micromapping tools (parking spaces, docks, copies, lining up) are gestures too.
- **Snapping guides** (`studio/guides.ts`, `geometry/guides.ts`): where a point being drawn settles, asked by the shape
  tools and, through a hook, by iD's own drawing.
- **Commands** (`studio/command_list.ts`): a tool with a few words more, listed with a box to find one in. The right-click
  menu (`edit_menu.ts`) lists what `menu_items.ts` has for what was clicked, around iD's operations; it has the methods of
  iD's own menu, so iD opens it. The palette (`palette.ts`) lists what `palette_items.ts` finds: every mode's tools, read
  from the modes themselves, presets, panes, settings and places.
- **Tag lookup** (`core/tag_lookup.ts`): the build turns the tables of `docs/tags/` into `dist/data/lanes_tags.min.json`
  (`scripts/build_lanes_tags.js`), fetched on the first lookup; `studio/tag_writers.ts` says which mode or tool writes a key.
- **Colours for a mode** (`core/lane_look.ts`): a class for each lane from Speed, Limits, Access or Route; the SVG lanes
  take it as a class, the engine as the colours sent by the bridge (`lane_colours.rs`).
- **Speed**: `laneSpeed` holds the measure and pick; lanes are coloured by `speedClassOf`.
- **Routing** (`lanes-routing` mode): `laneRouting` (`core/lane_routing.ts`) asks the engine for the routes from the lane
  in focus (`laneRoutes`, `lane_routes.rs`) and keeps the last ones until they come; on foot, `walkingRoutes`
  (`geometry/walking.ts`) finds them on the page. `drawRoutes` (`svg/routing.ts`) draws them over the canvas; the lane
  layer colours each lane by `laneAccess` (`core/route_access.ts`) for the vehicle picked, from `model/access.ts`.
- **Connectivity** (`lanes-connectivity` mode, Every connection in view): `laneConnectivity` (`core/lane_connectivity.ts`)
  holds the lane picked and the junctions and joins in view, asked of the engine as the map moves and after each edit
  (`junctionsIn`, `handles.rs`). `laneLinks` lists their connections and `linkTargets` what a lane can lead into;
  `svg/connectivity.ts` draws them; `changeLink` writes a change as the engine plans it (`connect.rs`). The Lane tags rule
  checks relations with `connectivityProblems` (`osm/connectivity.ts`).
- **The old drawing** (`svg/lanes.ts` and the modules listed in `test/spec/lanes/old_drawing.ts`, which fails if anything
  else uses them) is kept for Compare and browsers the engine can't start in, until the rework's last phase deletes it.

## Walkthrough and help

`uiIntroSetChapters` gives iD's walkthrough Lane Studio's chapters (`ui/intro.ts`), and `uiPaneHelpAddDocs` puts
Lane Studio's pages first in the Help pane (`ui/help.ts`); their text is `_lanes.intro` and `_lanes.help`. A chapter is a
list of steps (`Step`): what to point at, its text, and either an OK button or `until`, which waits for something to be done
(a road selected, a mode turned on); the last step goes on to the next chapter. `uiIntro`'s
`chapter` option starts the walkthrough at one chapter: the one-time offer of the Reporting chapter (`ui/report_intro.ts`).

## Lanes in the address and reports

- `core/lane_hash.ts` keeps `lane=1,2` in the address with `id` (iD's hash): lanes numbered left to right along the way
  (`laneRefsInWayOrder`), written when `laneState` changes and read back once iD has selected the way.
- The Report pane (`ui/pane_report.ts`, added with `uiInitAddPane(…, { top: true })`) writes a report from the
  features and lanes picked (`core/report.ts`, its state in `core/lane_reports.ts`) and posts it to the website's
  `report.php`, which opens a GitHub issue and assigns the reporter; it lists the `rendering` issues read from GitHub's
  API. A map layer of its own, over iD's (`svg/reports.ts`), pins them and outlines the report's features in red.
  [Reports](develop/Reports.md).

## The engine (the rework)

The rework moves the street model, drawing and routing into an engine of its own: Rust in `engine/`, built to
WebAssembly and run in a web worker, so the page stays free while it works. Phase 0 keeps a copy of iD's map in it:

- **iD stays the editor.** Its graph and history are the truth; the engine's copy follows them and never edits.
- **Each change is sent once.** `modules/lanes/engine/bridge.ts` listens to iD's history: data loaded (`merge`),
  edits, undo and redo (`change`, with what was created, modified and deleted), and a reset or restored history
  (`change` without a difference: everything again). The ids are gathered until iD's code has finished, then read from
  the graph and sent as one batch.
- **Batches are flat arrays** (`encode.ts`): nodes as id, lon, lat; ways as id, node count, node ids; tags in one
  string. They move to the worker without being copied.
- **The engine says what an edit touched**: the ways whose nodes or tags changed, so later phases redraw only those.

**The GPU canvas** (`canvas.ts`) sits in iD's map under its SVG and above the imagery. It shows one layer: the lane
layer (step 2d) unless the address says otherwise, or phase 0's copy of every way as a thin line, to check the plumbing
(`#engine=lines`); `#engine=off` shows the old drawing:

- **Tiles.** The engine files each way under the zoom 14 tile of its first node and sends a tile's lines measured from
  the tile's corner, so 32-bit floats on the GPU stay exact at every zoom. After an edit only the tiles it touched are
  sent again; they move to the page without being copied. The page says what the map shows (`view`), and the worker
  sends the tiles in view first and the rest after them, a few at a time (`tile_queue.ts`), so a mode's colours over
  every tile held show at once.
- **One set of shaders, two APIs.** WebGPU draws `engine/shaders/*.wgsl`; where WebGPU is missing, WebGL2 draws the
  same shaders, translated to GLSL by naga when the engine is built (`lane_shaders`). A line's segment is one instance,
  widened in the vertex shader and smoothed over a pixel (`lines.wgsl`); areas are triangles with a colour at each
  corner (`fills.wgsl`), with 4× multisampling. A tile's fills from its `over` vertex on (paint filled as shapes over
  the roads' ends, mapped markings) are drawn after every tile's lanes, since a road crossing a tile edge is meshed in
  each tile it crosses. The lane layer's painted lines (`paint.wgsl`) carry their width, marks
  and gaps in metres and their colour per segment: dashes are measured along the line so they stay put while you zoom,
  a line thinner than a pixel is drawn a pixel wide and fainter, and dashes too fine to see become a faint whole line.
- **Surfaces** (`surfaces.rs`): one table says how everything with a surface looks, its colour and its texture
  (`Look`), for lanes, pavements, paths, road areas, islands, car parks, water, the ground and buildings; nothing else
  picks a surface's colour. Every fill goes through `TileMesh::push_fill`, `push_band` or `push_look` (`mesh.rs`), whose
  fourth number a corner holds the texture and whether the lane is a guess. `fills.wgsl` draws the textures in metres
  from the ground, so they stay put, and fades every look with the Surface opacity setting (`surfaceFade`). A first pass
  writes only depth, each triangle nearer than those before it (`fillDraws`), so a pixel shows just the surface on top
  and overlaps don't darken; paint (texture 0) lies over it.
- **iD's areas** (step 7a, `areas.rs`, `id_style.rs`, `areas.wgsl`): the GPU draws every area iD draws, under the
  lanes, and iD's own SVG areas are kept only for picking (`lanes-engine-map`). Nothing about their look is copied:
  the page sends iD's area keys and the style rules of iD's own CSS (`bridge.ts`), and the engine tells areas as
  `osmWay.isArea` and multipolygons do, gives their paths iD's tag classes and resolves the rules as the browser would
  for each area fill. A tile's areas, largest first as iD draws them, are one list of pieces: each area's fill
  triangles (a fan over each ring), its edges (partial fill's 60 px band and the outline, widths and dashes in pixels)
  and its fans again. The first flip the stencil, so it marks the area by iD's even-odd fill rule (holes and
  overlapping rings left out); the bands are painted only where it is marked, each pixel once, so each is cut to its
  own area as iD's clip paths cut it (with a join piece at each corner for the band's miter, as SVG's default joins
  are); and the last unmark it, painting its colour in full fill. Areas iD fills with a pattern (`tag_pattern`, as
  `svgTagPattern`) are painted with iD's own pattern pictures: `patterns.ts` draws each `ideditor-pattern-*` (its
  colour, then its image) into a layer of a texture, and sends their names so the engine numbers each area's
  pattern; they repeat every 32 CSS pixels from the canvas's corner, as iD's from its map's. Wireframe draws
  one-pixel outlines. Each piece carries the area's iD feature filter rules, and the canvas
  sends the rules iD hides (`context.features().hidden()`), so buildings iD hides when there are too many, and
  features hidden in the Layers pane, are left out alike; Lane Studio's own Land use, Natural features, Gone features and "iD's lines and points under lanes" settings, and the level picker's level, hide features on iD's map and in its pick through iD's feature filter (`core/map_filter.ts`, iD hook `rendererFeaturesSetExtraHidden`), and reach the engine as `setMapHide` (`id_style.rs` `MapHide`, `HideKeys`), whose areas, lines, points and labels leave those out too. A building, or an area of ground (`surfaces::building`, `surfaces::ground`), is filled whole in its look instead of iD's; a tile's areas come in three runs, iD's look, the ground and buildings (`areas.rs` `LAYERS`), and the buildings are drawn over the paths and under the roads. Areas the lane layer draws itself (road areas, parking, water)
  keep only their outline, as Lane Studio hides iD's fill of them, except with iD's map alone
  (`LaneStudio.engine.mapOnly`), which `npm run golden` compares with iD's own drawing.
- **iD's lines** (step 7b, `map_lines.rs`, `map_lines.wgsl`): every line iD draws (roads, paths, railways, waterways,
  boundaries, power lines; a multipolygon's members are left to its area) is drawn on the GPU with iD's casing and stroke
  as its CSS gives them, widths, dashes and caps in pixels, low-zoom widths below iD's low-zoom level, and iD's one-way
  arrows and sided markers (cliffs, walls, embankments, cuttings; `oneway_markers` and `sidedness`, as `osmWay`) as
  marker segments: the shader puts one every 36 or 30 px along the line, the first half that far from its start (iD
  measures from where the line comes into view), in iD's marker shapes. Lines are grouped by `layer` (-10 to 10),
  casings, strokes, then markers, roads in iD's highway order within each group; covered
  groups (`layer` < 0) are drawn before the areas, the rest after the lanes and paint, before the labels. Roads the
  lane layer draws get iD's thin `lanes-drawn` look, and iD's own look with iD's map alone. A translucent line's
  segments are cut at the bisector of each join, so its joins aren't painted twice (iD strokes a line as one path).
  iD makes no SVG lines of its own meanwhile (see iD's SVG, drawless, below).
- **iD's points and vertices** (step 7b, `map_points.rs`, `map_points.wgsl`, `sprites.ts`): every point (its pin) and
  every vertex iD shows without a selection (tagged; the end of a way; where ways meet, as Lane Studio's
  `vertexImportance`), with its preset icon and its direction cones (`osmNode.directions`, ported). A tile's nodes are
  two groups of records, vertices then points, north to south; the shader decides what the view shows: radii by zoom,
  icons from 17, cones and minor ways' vertices from 18, every point as a vertex in wireframe, the feature filters
  (a vertex hidden when all its ways are). The page matches each tagged node's preset as iD does and numbers its icon
  in the batch (`iconNodes`, `setNodeIcons`); `sprites.ts` draws each icon from iD's sprite sheets, and iD's pin and
  cones, into one atlas at the screen's pixel ratio. Address points are labels (below); a selected way's vertices stay
  iD's. A node the lane layer draws itself (signs, signals, crossings, points in the street) keeps no
  icon there from zoom 18. A record's last word is its pin's colour (`pin_colour`, by its main tag): white is kept where
  iD's map is drawn alone.
- **iD's labels** (step 7c, `map_labels.rs`, `id_labels.ts`): the engine lists each tile's candidates as iD's
  `svgLabels` chooses them (its label stack, `utilDisplayName`'s words in the language chosen, `name:<code>` then
  `name`; an interpolation line's range from its end nodes' house numbers) with each area's centroid and preset icon
  (sent in the batch, `setAreaIcons`) and each line's points. The page places them every frame as iD does: marker boxes
  round points and interesting vertices, then by stack, a line's words along it at 50 %, 45 %, 55 % … of its length,
  an area's icon at its centroid and words below, a point's words beside it, an address point's number in its shield
  from zoom 18; each kept where its boxes overlap nothing kept and lie on the map. They are drawn with the lane labels'
  glyph atlas (`text.ts`), iD's 2.5 px halos first, in two passes: what they cover whole, once (the stencil's top bit),
  then their soft edges, so neighbouring letters' run together. They keep clear of the lane labels' boxes; area icons and
  shields are fields in the same atlas. iD's SVG labels are hidden while the canvas shows iD's map. Outside browse
  mode, a label within 20 px of the pointer is placed but not shown, as iD's `filterLabels` does (in select mode only a
  selected line's; never a selected point's or area's), so what lies under it can be reached: each label carries its
  feature's iD id for this, and the canvas draws again as the pointer moves, at most every 100 ms.
- **The lane layer** (`mesh.rs`): each road is filed under the tile of its first node; a tile's mesh holds its lanes
  as strips of triangles between their edges (coloured by each lane's type, `paint::lane_kind`, with a pattern over restricted, variable and HOV lanes), the lines painted along the edges, and a pick record per lane. What lies under the roads (a track's bed and rails, water, mapped areas) is drawn for every tile before any tile's lanes, and what is filled over them after (`TileMesh.under`, `over`; `FILL_PASSES` in `gpu.ts`). Which
  line an edge gets (centre, lane, continuous, double, bus lane, edge line, or none) comes from the tags in
  `paint.rs` (step 4a), and its colour from the region profile's `[paint]`. Lines are Lane Studio's own sizes in screen pixels (`Dash::px`: a negative width, mark or gap, which `paint.wgsl` reads as pixels, its dashes set to the nearest whole zoom so they stay put on the road). Painted lines stop 1 m short of a junction's mouth, and a road the junctions at its ends cover gets none (`SectionLines.paint_cut`, `fit::cut_ends`). From the 18–19 tier each lane's `turn:lanes` values (else a vehicle's own or the road's `turn`: `RoadShape.turns`, `roads::lane_turn`) are added as arrow triangles (`arrows.rs`: the shapes, and where they stand behind the stop line and along the road), on top of the lane fills. A road's end that nothing joins is rounded (`RoadShape.dead_ends`). The roadside (step 5a, `roadside.rs`: shoulders, cycle lanes and tracks, parking, pavements, kerb paint for parking restrictions, read as today's `roadsideStrips`) is laid out kerb outwards from each section's outer lane edges (`SectionLines.sides`), filled by kind, with its lines from `paint::roadside_strokes` and parking bays from zoom 18. What is painted in the lanes as pictures and words (`symbols.rs`: cycle symbols, sharrows, BUS LANE and BUS STOP where the profile's `[paint]` has them, `road_marking=symbol` nodes, and the limits where they change along a road) is kept with the crossings (`RoadShape.marks`, `Mark.sign`) as a picture so many metres across, facing the way its lane runs, which the label layer draws. Building work, managed motorways, solar panels and stretches timed by average speed cameras are in `works.rs`: a road being built is striped with dashed orange kerbs (`RoadShape.building`), areas are street features, and a timed stretch is filed as a multipolygon is (`MarkingTiles.areas`). Turning heads, passing places and emergency bays (`heads.rs`) are surfaces beside or round a road's node, its kerb open where they join. Barriers, advanced stop lines and stop lines away from a junction, crossing and `traffic_calming` nodes on a road (step 5b, `crossings.rs`) are drawn across its lanes as laid out (sheared to the angle of its crossing path, `path_shear`), with the profile's `signal_crossing` and `crossing_zigzags`, and a signal head (`signs::signal_head`, label kind 9) at each kerb before a crossing with signals and past each signalled stop line's kerb end. Signs (step 5c, `signs.rs`) are labels of their own kinds (`signs::Face`: signs on a post, a badge, a picture on the ground) whose words name their pictures (`GB:616||`, `maki-bench||`), which `pictures.ts` draws (below): a sign on a road's way beyond the kerb of the traffic it faces, one off the road where it stands (`SignTiles`, from the store's changed nodes); gantries (`man_made=gantry`) are bands in `markings.rs`. Vehicle limits (step 5d, `limits.rs`) are read in metres and tonnes per direction and vehicle (a `:lanes` limit as its roomiest lane's) (`wayLimits` hands them to the page for the Limits mode and the router), and `crossings::limit_signs` puts a sign where each limited stretch starts. Access (step 5e, `access.rs`) follows Key:access's hierarchy and the wiki's precedence, evaluating conditions at the store's time (`setTime`, now by default); `paint::lane_at` gives each lane its conditional lane values at that time before its look is worked out, and `wayAccess` answers the page. Track, watercourses, water areas and platforms (step 5g, `features.rs`, a port of today's `railway.ts` and `water.ts`) are street features, and what stands on them (buffer stops, points, masts, platform edges, weirs, lock gates; `fixtures.rs`, filed by tile in `MarkingTiles.fixtures`) shapes in metres, drawn as bands with offset strokes (sleepers are a dashed stroke as wide as a sleeper is long; disused, heritage and new track each in their own colours); a line crossing tiles is filed in a piece per tile (`markings::pieces`); a level crossing's panels, barriers or gates, stop or give way lines, lights, saltire and whistle boards are drawn with the road (`crossings::level_crossing`, lights as label kind 10, a saltire as 12), and a main, distant or shunting signal as its head with its words under it (kind 11, `signs::signal_kind`); stops, stations, level crossings and railway signals are sign faces (`signs::stop`), and so is a destination_sign relation at its `sign` nodes (step 5h, `signs::destination_face`; a relation's change marks its member nodes, so `SignTiles` reads them again). Points in the street (step 5i: benches, hydrants, bollards, trees, poles, advertising) are sign faces too (`signs::point_face`), from the point rows of `values.rs`'s table (a `*` row for any value) with their detail rows' words, drawn where they stand even on a road's way. Walls, fences, hedges and other line features are strokes from the table's line rows (`values::line`, drawn as street features in `markings.rs`); a bridge's name and kind, and what a road's tags say that its lanes don't (`facts.rs`), are a board at its section's middle (`structures::bridge_words`, `facts::road_words`); a railway signal's plate is composed from its `railway:signal:*` keys (`signs::signal_words`), and a track's facts are words at its middle (`features::rail_words`). Bridges, tunnels, covered roads, cuttings, embankments and fords (step 5f, `structures.rs`) are drawn along each section's outer lines (`mesh_structure`). Mapped road areas (step 5f, `markings::area_kind`) are filled under the roads (carriageways, pavements, islands, verges) or painted over them (hatching, bus areas, shoulders, crossings); a road inside a mapped carriageway area, a closed way or a multipolygon (`Roads` keeps both), is fitted to its outline (`fit::area_measure`, `smoothed`, `fit_into`: the outer lanes on it, measured every 4 m along the whole road so its sections meet), and `fit::disagreement` flags a section the area disagrees with (`SectionLines.disagrees`: `area_narrow`, `area_drift`; `areaChecks` hands them to the Lane graph rule), and `RoadShape::outline` gives it back for Trace road area (`wayOutline`). Mapped `road_marking=*` ways and areas (`markings.rs`), and street features mapped as their own ways (paths at their width, parking spaces in the layers of `values.rs`'s table `engine/data/values.yaml`, street parking areas) are filed under their first node's tile and meshed on top of the lanes: their strokes, hatching, chevrons, zigzags,
chessboards and arrows (a ban's crossed out). A `type=multipolygon` relation tagged as one is drawn per outer ring,
its inner rings as holes (`markings::rings`; `mesh::bridged` joins the holes to the ring for filling). Words painted at
a road's nodes (`roads::node_words`) are pictures too, facing the way they are read (`RoadShape::words`). Junctions (step 3c) are
  filed under their first node's tile too: how each is drawn is worked out in `dressing.rs` from its roads as laid out: each node's surface, the kerbs and pavements round its corners, the lane dividers across it and round a roundabout, and its stop lines (what each approach stops for, `junctions::control_at` and `paint::control_strokes`). Its connectors are drawn only by Connect;
  after each batch the junctions at a node it changed something near (`mesh::changed_nodes`) are worked out again, the rest kept, and only the tiles of those that changed are meshed again. One mesh is made for each
  zoom tier (16–17, 18–19, 20 on), simplified to a quarter of a pixel at the tier's lowest zoom, so zooming within a
  tier never meshes again; line widths and dashes, in metres, are scaled in the shader. Nothing is drawn below
  zoom 16, and only tiles in view are drawn.
- **Labels** (step 4b, `labels.rs`, `text.ts`, `text.wgsl`): each tile's mesh carries its labels (a lane's
  destinations from zoom 19, a road's numbers from 16, on plates in the profile's `[shield]` colours and shapes) as points with
  an angle, a priority and their words; a word to translate is written `{_lanes.labels.<key>}` (or `{…|<limit>}`)
  and put in the reader's language when the tile arrives (`words.ts`). Each frame `text.ts` places them on screen by
  priority so none overlap (the same number shown again only 300 px away; street furniture, ranked by `signs::Rank`,
  keeps 2 px clear round it, a badge without room becoming a dot), keeps them upright, fades a label in when
  it is placed and out when it is left out (`FADE_MS`; the canvas draws again while one fades), and makes triangles
  for a box and each glyph. While the map only moves, labels move with it as placed (`Still`, an offset in the shader) and
  are placed again every 150 ms (`PLACE_MS`) and once it rests; iD's labels too. Each
  label's triangles are kept by the atlas (`GlyphAtlas.shape`), so one that fades costs a copy, not its glyphs again.
  Glyphs are signed-distance fields made on the main thread with a 2D canvas the first time a character is needed,
  from the system's sans-serif font (none is downloaded), packed into one 2048² atlas.
  A picture (`pictures.ts`) is a list of layers, each a path, an icon of iD's or words in one colour; `sign_table.ts`
  says which frame and picture each country's sign code has. `text.ts` puts each layer's shape in the same atlas once
  (`rasterisePath`) and draws a quad per layer, so pictures are sharp at every size. Colours are written to vertices as
  whole numbers, since Safari changes those that are not a number as a float (opaque white). `TextLayer.pictureAt`
  answers which node's picture is under the pointer.
- **Picking** (`gpu.ts`): `LaneStudio.engine.pick(x, y)` finds the lane under a point from the finest tier's
  triangles, kept on the main thread with each tile. A pick record is a lane, a shoulder, or a node drawn as a surface
  (a turning head, a bay, a mini-roundabout).
- **What goes over the lanes** (`svg/lane_overlay.ts`): the lanes selected and the one pointed at, the lines between
  the selected road's lanes to click and the + at each kerb are the only lane drawing made in SVG. Where they go is each way's
  pieces as laid out (`Roads::way_pieces`), asked of the worker when needed and kept until an edit
  (`engine/pieces.ts`). `followLaneClicks` selects the lane clicked with its road; shift-click adds or removes one.
- **iD's pick step** (step 7d, `modules/svg/pick.ts`): while the canvas shows iD's map, iD's drawing code also files
  every touch target and area fill it draws (a way's target, a vertex's circle, a point's box, a midpoint; a fill's
  rings and band width) with the same data joins its SVG uses, so a partial redraw keeps what it doesn't touch and
  each target stacks as its SVG element does (`insertBefore`, `selection.order()`). iD's hover, select, draw, drag and
  drag-node behaviours then ask `svgEventDatum` what is under the pointer instead of reading the SVG element: a
  target's shape as iD's CSS gives it (12 px wide, 18 with a pen, 32 by touch; clipped 5 px past the map as iD's
  paths are), a fill's 60 px band inside its edge with SVG's miter joins (narrower by tag class; clipped 65 px past
  the map) or its whole area in full fill, only in the modes iD's CSS lets fills be clicked, smallest on top. Notes,
  QA markers, turn targets and other data layers still answer from their own SVG. Shapes are put on screen in a grid
  of 64 px cells once per view, so a pick takes microseconds; filing costs about 1 ms of iD's 200 ms redraw at zoom
  18. The lane layer's lanes come after iD's targets and before area fills (`PickContext.drawn`): a click on one is a
  click on its road, and an area the lane layer draws (a building, a car park, a parking space) is clicked anywhere inside it. Checked against `elementFromPoint` on 32,000 points (Clerkenwell, Manchester; partial, full,
  wireframe, a selection): they agree on every one.
- **iD's SVG, drawless** (step 7h, `svgPick.drawless`): while the canvas shows iD's map, iD's drawing makes no SVG
  for OSM data: no fills, strokes, casings, markers, labels, touch targets, or points and vertices the canvas draws.
  It still files every target in the pick step, and makes the shadows of what is hovered, selected (with its
  members) or highlighted from the sidebar, and the selection's vertices and midpoints, so iD's CSS styles them:
  behaviour hover, mode select and `utilHighlightEntities` name those features first (`svgPick.show`) and the map
  draws them again alone (`drawShown` in `renderer/map.js`). iD's redraw after a 400 px pan at Hyde Park Corner went
  from 227 to 56 ms at zoom 17 (129 to 26 ms at 18). Compare, and the map without the canvas, make iD's SVG in full
  again; `LaneStudio.engine.keepSvg(true)` keeps it under the canvas, hidden (the golden screenshots compare it).
  iD's photo, note, QA and custom data layers stay SVG above the canvas, as iD draws them.
- **A tile cache with a budget** (`gpu.ts`, `TileCache`): tiles not drawn lately are let go once the cache passes its
  budget (300 MB, or `engine_budget` in the address), never those in view or a screen around it, and asked of the
  engine again when they come back into view. `npm run speed -- --memory` checks it over a long session.
- **iD lets go of far data** (step 7g, `modules/core/forget.ts`, installed by `core/memory.ts`): iD keeps every tile
  it downloads, so each redraw searched more as you panned. Two seconds after the map settles (browse and select
  modes), once more than 400 data tiles are loaded (`data_budget` in the address), tiles more than three screens from
  the view leave iD's base graph and spatial index (`history.forget`, `graph.forget`, `tree.forget`) with the ways,
  relations and nodes only they hold, and load again when you come back (`osm.forgetTiles`). Never let go: whatever
  any undo state or checkpoint changed and what it depends on (`history.kept()`), and the selection. The validator
  and the engine follow the history's `forget` event. The Memory info panel (⌘I, `ui/panel_memory.ts`) shows it.
  Module-level caches in `modules/lanes` have limits (`test/spec/lanes/caches.ts` fails one without).
- **One server per page** (step 8g, `core/servers.ts`, `server_world.ts`, `server_switch.ts`): the server is settled before iD
  starts and never changes while the page runs. A switch asks about unsaved edits, stores the choice and loads the page
  again, so no graph, cache, undo state or sign-in can cross; saved edits, the edit lock and the map's position are stored
  under the server's name (`prefs.scope`), OpenStreetMap's under the names they always had. On a fictional map country-coder
  answers from one stand-in place, in the country whose rules are picked (`core/country_coder.ts`), with the side of the
  road from the territory's boundary (`core/territory.ts`), and photo, QA, brand and imagery services are left out.
- **Why** (step 2e, `why.rs`): for any lane, where its count, direction, width, arrows and position came from (the tag
  read, the region's default, the road joining it, or the fit's guess) and its other lane tags. The worker answers the
  Why pane (`ui/pane_why.ts`) for the lane under the pointer. Each mesh vertex carries its lane's guess flag, and guess
  shading tints those lanes amber in the shader. The old drawing of the lanes
  (`svg/lanes.ts`) is made only for Compare, `engine=off` and a browser the engine can't start in; Compare clips iD's SVG, the old lanes in it, left of a
  divider and the canvas right of it (`canvas.ts`). Lanes › Place (`ui/place_on_map.ts`) draws main's placement handle across the selected road on the
  map and writes through `ui/placement.ts`, as the Position of the way field does.
- **Junction regions** (step 3a, `regions.rs`): which junction nodes make one junction, solved from the roads'
  structure by one set of rules for every junction: widths that overlap, a dual carriageway's cross road, a turn
  restriction's via way, signals close together, a road tagged `junction=intersection` (proposed), or a small roundabout's ring (the module lists the distances). The
  rules are tuned on the yardstick's 201 hand-checked labels at once, never per junction. Relations reach the engine
  with each batch (`applyBatch` in `encode.ts`), so restrictions' via ways are known. The worker solves them afresh
  when asked (`junctionRegions`); the junction surfaces of step 3c are built on them.
- **Movements** (step 3b, `movements.rs`): where each lane arriving at a junction goes. Each region's arms are the
  roads leaving it; an approach reaches the exits that the roads inside lead to (as their one-way tags allow), turning
  less than 150° and not forbidden by a turn restriction, and that the router can drive to (step 6a: the router over
  the junction's own roads, so a restriction from a road inside the junction, or an exit closed to cars and buses,
  bans it there too, and drawing and routing agree). Its lanes are shared over those exits left to right (round a
  junction that is only a ring, in the order the ring reaches them, the first exit the outermost lane's), so no two
  cross: by `turn:lanes` where tagged, else the cheapest sharing by weights fitted on the yardstick's tagged UK
  junctions, marked as a guess. An arrow meant for a junction further on leads to the nearest exit on its side. A
  `type=connectivity` relation through the junction fixes which lanes reach its to way and into which of its lanes
  (lane 1 the leftmost, a lane in brackets reached by changing lane), and one it can't follow is a check. Each lane's
  exit lane is solved here too, once, for drawing and the lane graph alike; where no lane is marked, an exit the guess
  left out is still reached from the lane nearest it, and a road of one shared lane is an approach and exit of its own
  (`junctionMovements`).
- **Junction geometry** (step 3c, `junctions.rs`): for each region, where each road stops (its mouth, past where the
  other roads' kerbs cross its own and a 4 m corner), a surface round each of the region's nodes joining the mouths
  of the roads meeting there with rounded corners (and the pavement round each corner where both roads have one on
  that side, `Geometry.pavements`, from their roadside strips), a stop line square across each approach's own lanes (broken where per-lane tags free a lane: `junctions::lane_controls`, proposed `stop:lanes`, `give_way:lanes`, `traffic_signals:lanes`; set in the node's Line per lane section, `ui/section_lane_control.ts`), and one
  connector per lane movement (`junctionGeometry`). A connector follows the roads inside the region (the shortest way
  they may be driven: round a roundabout's ring, along a link between islands), moved sideways to its lane by a shift
  that goes gradually from the approach lane's to the exit lane's (round a ring or along a one-way road inside, each
  lane keeps its place until 10 m before it leaves, so lanes from one approach don't cross), jogs under 1 m straightened, and each corner
  rounded into the widest arc that fits it, so its heading turns one way at each corner. One that would still fold
  (cross itself, or hook back within 15 m) is flagged and drawn straight across, never as a loop or a hook. Two from one approach that cross on a two-way road inside the region are first redrawn holding their places along it too, until 10 m before the exit (`hold_apart`); two that still cross (a tight corner can swing one across its neighbour) are parted by redrawing the fewest of them as plain curves, handles a third of the way between their ends (`untangle`). Lanes merging into one end side by side across it. Each road's lanes stop at
  its junctions' mouths. A mini-roundabout is a circle of road with its white disc. Where a driveway or parking aisle
  meets a road outside any region (`junctions::joins`), a road running straight through isn't cut (its two halves share
  the bisector, `Stop.mitre`) and the others stop at its kerb; aisles meeting each other get a surface as a junction does (`junctions::mouths`, worked out for every junction after each batch in `roads.rs`; a road is
  rebuilt when an edit nearby moves a mouth), so no lane line runs into a junction.
- **Lane graph** (step 3d, `graph.rs`): every lane of every lane section is a node. Successors run along each road
  across its way joins (a lane gained forks from its neighbour, a lane lost merges into one, a lane used both ways
  joins either way), lane changes link neighbours going the same way where `change:lanes` allows, and connectors cross
  each junction from an approach lane to an exit lane as the movements pair them. Its checks: an arrow that points to
  no road the lane can take, a lane that leads nowhere at a junction or that nothing leads into, and a connectivity
  relation the junction can't follow; lanes used both ways, roads inside a junction and ends at a dead end or the edge
  of the data are left out (`laneGraph`). The worker works them out once edits stop for a second (`checks`, never
  in an edit's own round trip), and Issues' **Lane graph** rule (`validations/lane_graph.ts`) shows them; iD's
  validator reruns the rule on the features whose checks changed (`revalidateRule`, added to iD's validator for it).
  Relations reach the worker with the nodes and ways, so it knows the restrictions and connectivity.
- **Routes over roads** (step 6a, `route.rs`): an edge-based graph of arcs, each a stretch of a way between two of
  its nodes the way a mode (`Mode::CAR`, `Mode::BUS`) may drive it, by `highway=*`, the access hierarchy
  (`access.rs`) and one-way tags (`oneway:<mode>` up the mode's hierarchy, implied on motorways and roundabouts). A
  route is found by A* from arc to arc, so each step is a turn that `type=restriction` relations can refuse
  (`no_*`, `only_*`, `no_entry`, `no_exit`; `restriction:<mode>` and `except`; one via node or a chain of via ways,
  followed along them). Travel time is a tagged limit at 0.8 of itself (a `CC:type` from the profile's
  `[maxspeed_type]`) or the profile's `[speed]` guess by class, plus turn, signal and sign costs as OSRM's car profile
  counts them. `route` gives the page a route between two points; `arrowRoutes` gives yardstick checks 16 and 17.
  Profiles (step 6c): car, motorcycle, van, lorry, lorry with dangerous goods, bus, bicycle and foot, each with a
  size checked against every limit (`limits.rs`), the profile's `[access_default]` where a road has no access tag,
  barriers at nodes (`barrier_passes`), `hazmat`, `motorroad`, walking a bicycle on `dismount`, contraflow cycle lanes,
  and on foot no one-way roads or turn restrictions; advice (`hgv=discouraged`) only slows a road. Time (step 6d):
  a graph is built for one moment (`Graph::build_at`, the departure; the junction checks and banned exits use none, so
  no condition with a time holds there). Access conditionals come from `access.rs`; `at_time` gives `oneway`,
  `maxspeed` and the size limits their `:conditional` values then, and `restrictions` reads
  `restriction(:<mode>):conditional` and the legacy `day_on`/`hour_on` (`legacy_times`). A mode can be asked to keep
  off tolls, ferries or motorways (`Mode::avoiding`, `Avoid`); ferries (`route=ferry`, `Mode::uses`) are crossed in
  their `duration`.
- **Lanes along a route** (step 6b, `lane_route.rs`): the road route's lanes in the lane graph (each lane's piece of
  its way is in `LaneGraph::spans`), less those the mode may not use by `:lanes` access. Working back from the
  destination, each gets its cost of carrying on: along and through connectors free, a lane that ends a second, and a
  lane change (only where the graph links neighbours, so never across a solid line) a couple of seconds plus more the
  shorter the room before the next junction, and none in its last 10 m. The cheapest lanes at each piece are the
  lanes to use (`LaneRoute::to_use`); `route` hands the page the lanes driven. `lane_route::drawn` turns them into the
  line the page draws: each lane's middle line on its piece of road (`Roads::lane_line`), easing across in an S-bend
  over the middle of a piece where the route changes lane.
- **Guidance** (step 6e, `guidance.rs`): a step at each junction where the route turns, changes road, or not every
  lane leads on (a junction region of several nodes is one step): the turn named by its angle, the road turned onto,
  where it leads (a `type=destination_sign` relation, else the exit's `destination`, else the lanes'
  `destination:lanes`), the approach's lanes with their arrows, which lead on and which to use, and every other way
  out the route couldn't take with the relation, barrier or tag that refuses it (`passable` names the tag). The page
  asks with the worker's `route` request (`laneEngineRoute`; the engine keeps the regions and lane graph it read
  until the next batch, roads update or time); Route from A to B (`ui/route_ab.ts`) in the Routing
  panel asks for each leg between its stops in turn, each leaving when the last arrives, joins them (`joinLegs`),
  draws the route over the map and lists the steps; its Best order asks for the times between every pair of points
  (`routeTimes`, `laneEngineRouteTimes`) and orders the stops by Held and Karp's dynamic programme (`bestOrder`).
- **Routes from a lane** (phase 10, `lane_routes.rs`): every way on from a lane for a mode, junction by junction, for the
  Route tool: its turns, the line through its lanes (`LaneLines`), the lanes leading into it, and the ways on that are
  refused with why.
- **Relations at joins** (phase 10, `leads.rs`): where two ways of a road simply join, a `type=connectivity` relation there
  says which lanes lead into which, and so how they are laid across the join; `handles.rs` gives the page junctions and
  joins alike.
- **Route lines** (step 9f, `route_lines.rs`): the routes the page asks for (the worker's `routeLines` request, sent
  again 200 ms after the data last changed) are gathered into lines (a route master's routes, or those with the same
  `route`, `ref` and `network`) and their ways cut into stretches with the same lines all along. Each line is placed
  among the others on all its stretches at once, where it crosses the fewest (a dynamic programme along the line),
  then taken out and placed again until nothing improves. Two lines cross where they swap sides between stretches,
  or part with the one on the left turning right; `crossings` compares the total with the fewest every two lines need
  alone. `geometry/route_lines.ts` lays the answer out in pixels at every redraw (thinner where many share a street,
  a curve at each junction, bars at stops, badges where there is room), and `svg/route_lines.ts` draws it over the
  canvas, so panning and zooming never ask the engine again.
- **Connecting lanes** (step 3e, `connect.rs`): what dropping one lane onto another at a junction writes, worked out
  on the model before anything is written (`connectPlan`, asked through `laneEngineConnectPlan` in `bridge.ts`). The
  lane gains the turn's arrow when the arrows then lead it there (every lane given arrows where none had any, tried on
  the model first); otherwise a `type=connectivity` relation from the approach's way, through the junction's node or
  the ways inside it, to the exit's way, listing every lane into that exit, or the change to the relation there is. A
  U-turn, a banned turn or an exit the roads don't lead to is refused, with why. `actions/connect_on_model.ts` writes
  the answer as one iD action, splitting a way that runs on through the junction, so one undo takes it back.
- **Section roundabout** (step 3e, `actions/section_roundabout.ts`): splits a roundabout's ring (one closed way or
  several) where its arms join, or at its exits only, in one iD action. Each section keeps the ring's tags. Relations
  through it are kept right: a route gets the sections it travels, in travel order, found from its members either
  side of the ring (every section, flagged, when that can't be told); a `from`, `via` or `to` on the ring (turn
  restrictions, connectivity, destination signs) becomes the section at the via, or the sections between; other
  relations get every section. `sectionRoundaboutPlan` works it all out first, without changing anything, to show.
  The Roundabout section shows it (`renderSectioning` in `ui/section_road.ts`). On a sectioned ring `renderSections`
  steps through the sections, copies the previous one's lanes (`actionSameAsPreviousSection`) and joins runs whose
  tags and relations match (`joinableSections`, `actionJoinSections` with iD's `actionJoin`).
- **Connect on the map** (step 3e, `ui/connect_on_map.ts`): the engine's `junctionAt` gives the selected node's
  junction: each lane's end at the region's edge (`Geometry::lane_ends` in `junctions.rs`), its connectors, and the
  exits each approach can't reach with why (`connect::refusal`). An SVG overlay draws nodes, rings and connectors; a
  drop asks `connectPlan` and a Delete asks `disconnectPlan` (`connect::unplan`: the turn's arrow off the lane, or the
  connectivity relation without that lane), both written by `actionConnectPlan`. The node's **Lane connections**
  section (`ui/section_junction.ts`) lists them and resets the junction's connectivity relations. Its sub tools:
  Turn restrictions and Via ways draw each road's turns (`junctionTurns`, from `junctionAt`'s `refused` and
  `restrictions`) and ask `restrictPlan` (`connect::restrict`: delete the `no_*` or `only_*` restriction there is,
  else a new `no_*` one named by `connect::ban_for`, via the node or the ways inside), written by `actionConnectPlan`
  too; No U-turns and Remove all are built from those. Roads are named by way, junction node and next node out, so the
  two halves of a way running on through the junction are told apart.
- **Corridor editing** (step 3f, `ui/section_corridor.ts`): the engine's `roadOf` gives the ways of the roads (junction
  to junction, as `roads.rs` chains them) a way is on, each with whether it runs against it. **Along the road** selects
  them, or sets the selected way's lanes on them all as one undo (`actionLanesAlongRoad` in `actions/copy_lanes.ts`,
  the same lane tags **Copy lanes to the next road** copies).
- **Paint and Width on the model** (step 3f, `ui/width_on_map.ts`): Paint is applied by clicking (above)
  with `actions/paint_lane.ts`. Width
  asks the engine's `wayEdges` (the way's lane edges half way along it as drawn, the fit's move included) and draws a
  handle on each; the SVG lanes' own width drag stands down. A kerb keeps the other kerb in place and snaps to mapped
  kerbs crossing the rail; `actionWidthOnModel` writes `width:lanes`, and `placement` (`placementAfterDrag`) only where
  the way line then sits on another lane edge or middle, judged without the fit's move on a way with no placement.
- **iD's camera, every move.** The canvas is drawn from iD's projection as soon as iD moves the map, in the same frame.
  While a gesture lasts iD stretches its layers until it redraws; the canvas takes that stretch back off, so it is
  always sharp and in place.
- **Nothing waits for imagery or data.** While the map moves, tiles of imagery and data are asked for (`loadDuringMove`)
  and shown as they come; iD's own redraw waits until it rests (`redrawAtRest` in `renderer/map.js`), as do validation and
  sending loaded data to the engine's worker, each a task of its own.

**Tags in** (phase 2, `engine/crates/lane_engine/src/tags/`) is the first of the engine's stages: it reads a way's tags
by the wiki's rules, once, for everything after it.

- **Keys by a grammar** (`keys.rs`): a key splits at its colons into the base key, side, direction, transport mode
  (Key:access's list), `lanes` and suffixes (`conditional`, `start`, `end`, `reason`); parts it doesn't know are kept.
- **Values by the wiki's rules** (`lists.rs`): `|` splits lanes, then `;` a list, never inside brackets; `;;` is a
  semicolon in a value. Lists keep the mapper's order, which is never changed.
- **The lane model** (`lanes.rs`) is `model/parse.ts` in Rust, giving the same answers: the tests compare the two on
  hand-made cases, osm2lanes' test cases and every road in the yardstick's data
  ([Code map](develop/Code-Map.md#the-engine-engine-the-rework)).
- **Units** (`units.rs`): every key the wiki gives units for reads as a number in its default unit (metres, km/h,
  tonnes, minutes…), from `14'6"`, `10 st` or `30 mph`; words such as `below_default` stay words. Spellings the wiki
  doesn't list (`4,4`, `30mph`, `kph`) are read and reported, and the formatter writes them as the wiki does.
- **Conditions** (`conditional.rs`): `*:conditional` values split into rules and conditions by kind (time, vehicle
  property, purpose, user, weather), the wiki's mistakes reported, and written back with brackets round every
  condition and `AND` in capitals, never reordered.
- **Opening hours** (`hours.rs`): checked, with the first error's place, and evaluated (open now, next change) by the
  opening-hours crates, with the public holidays the caller gives: the crates' database of every country's holidays
  is left out to keep the download small.
- **Region profiles** (`profile.rs`, data in `engine/data/profiles/`): the UK's lane widths, the same as today's, and
  its paint (step 4a): the lines between lanes from the Traffic Signs Manual, chapter 5, cited in `gb.toml`. Files are
  layered (step 4c): each names the file it `extends` and the `countries` it covers, and is read key by key over its
  family's and the world default's (`world.toml`), so it holds only what differs. Each batch gives every way's country
  (`wayCountries`, from country-coder through `lanePlace` in `core/drive_side.ts`), and the store keeps the way's
  profile (`Store::profile`): roads, junctions, markings and labels each read their own way's. `regionRules` gives a
  country's profile as read, with its `[source]` lines and `[sign]` table (`code = "name | tags | unit"`), for the
  Why pane's Region rules section (`uiSectionWhyRegion`, asked of the worker as `rules` for the country at the map's
  centre). Profiles so far: `gb.toml` and `ie.toml` (Ireland's
  Traffic Signs Manual, chapter 7; a one-line yield line, `give_way_lines = 1`, and yellow edge lines, `edge_colour`),
  and `at.toml`, `be.toml`, `de.toml`, `es.toml`, `fr.toml` and `it.toml` over the `europe.toml` family (keeps right; covers no country itself;
  Italy's and Belgium's give-way lines are rows of triangles, `give_way_shape = "teeth"`, drawn from zoom 18).

**Network and roads** (phase 2) come next, rebuilt after each batch for the roads it changed:

- **Roads from junction node to junction node** (`network.rs`): lane roads (`core/roads.ts`'s list) are chained
  through every node where only two road ends meet, whatever their tags, so a change of lanes along a road is a lane
  section of one road (step 2c), not a join. A road keeps its id while its ways are unchanged.
- **A reference line per road** (`reference.rs`, `roads.rs`): the road's nodes in metres, each corner rounded by an
  arc of half the road's width (its `width` tag, or its lanes times the profile's lane width), drawn as chords turning
  at most 2°. Corners too close for their arcs are merged, as long as the line stays within half the road's width of
  every node; where it wouldn't, their arcs are made tighter instead. Where a road turns back on itself (over 120°,
  as carriageways joined at a tip do) the corner is kept.
- **Each way's lanes** (`layout.rs`): main's lane layout (lanes, widths, `placement` and its shift), read by the same
  rules as `laneLayout`; a test holds the two the same on every yardstick road. Which side a way drives on comes with
  each batch (the bridge asks the country coder at the way's middle node).
- **The fit** (`fit.rs`): a road's ways are its lane sections. A section whose `placement` fixes it stays put; the
  rest move across the road by a least-squares fit of their lane edges to their neighbours' at each join (lanes
  that carry on are matched by count, turn arrows or placement, each direction's with its own on a two-way road; a
  lane gained mostly opens on the side its arrow turns to). Where edges still differ at a join, the section that is
  free, shorter or gaining lanes eases into the other over up to 30 m, as an S. Lanes stop short of junction nodes at the junction's mouth (step 3c), keeping at
  least half of the section. **Suggest placement** (step 3f, `layout::suggest_placement`, `placementSuggestions`): a
  whole way with no placement that the fit moved off the middle gets the `placement` tag (within 0.3 m) that puts its
  line there, sent with the lane graph's checks and shown in Issues with a fix; never written by itself.

`LaneStudio.engine.stats()` gives the counts and timings: an edit reaches the engine and comes back in under 1 ms
(phase 0's gate: under 10 ms), and is on screen in a few milliseconds. The speed harness (`npm run speed`) times a
redraw after a pan at five places and three zooms, and fails a commit more than 10% slower than the one before.
Files: [Code map](develop/Code-Map.md#the-engine-engine-the-rework).

## Tests

`test/spec/lanes/`: model, actions, geometry, routing, UI, the version rules and the engine (`engine/`, with the
engine built). The engine's Rust has its own tests (`npm run test:engine`). Geometry and routing tests build small
graphs in code or load fixtures from real data (`test/spec/lanes/fixtures/`). The rework's yardstick
(`npm run yardstick`) scores the drawing of about 500 real junctions by ten checks: [Yardstick](develop/Yardstick.md).
`test/yardstick/engine.ts` turns the engine's lanes into the yardstick's drawing, so `engine/fit.ts` holds checks 1
and 2 and the placement check (lanes within 0.1 m of where `placement` puts them) on the engine as well.

## Developer pages

[Running locally](develop/Running-Locally.md) · [Code map](develop/Code-Map.md) · [iD core](develop/iD-Core.md) ·
[Customising](develop/Customising.md) · [iD accessibility](develop/iD-Accessibility.md) ·
[Website statistics](develop/Statistics.md) · [Reports](develop/Reports.md) · [Yardstick](develop/Yardstick.md)
