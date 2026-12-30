---
title: Code map
---

Where each part of Lane Studio lives, and the hooks it uses in iD.

## Lane Studio (`modules/lanes/`)

| Part | Where |
| --- | --- |
| Entry point and boot | `index.ts`, `core/boot.ts`, `lanes.html` |
| Proposed keys and values offered in the tag editor's suggestions, marked Proposed (`core/proposed.ts`), from the list Tag coverage writes (`core/proposed_tags.ts`, generated) | `core/` |
| Lane model: parse, edit and write `*:lanes` tags; lane types; markings; connectivity; street features and the centre line; street parking (`parking.ts`); a region's sign table read as rules (`sign_rules.ts`); speed and vehicle limits' mistakes (`limits.ts`); destinations' and destination signs' mistakes (`destinations.ts`), what a sign says row by row (`destination_sign.ts`); opening hours read, written and asked (`opening_hours.ts`, `hours.ts`), the UK's bank holidays by rule (`holidays.ts`) and `:conditional` values (`conditional.ts`); access keys, their hierarchy and values (`access.ts`); active traffic management | `model/` |
| Actions (lanes, markings, signs, copy, connect; on the rework, connect on the engine's model: `connect_on_model.ts`, and Section roundabout: `section_roundabout.ts`; the Paint tool's value on a lane: `paint_lane.ts`; what a sign means written on its road: `apply_sign.ts`; a road's drawn carriageway as an area:highway area: `trace_road_area.ts`), each one undo step | `actions/` |
| State: selected lanes, tools, keyboard, settings, roadside detection, what's new, links; fields, a preset for every road marking (`markingPresets`) and for the other features iD has none for (`featurePresets`) added to iD's presets (`preset_fields.ts`) | `core/` |
| Geometry in metres: lane layout, roads and junctions, street features (crossings, UK crossings, tactile paving, advanced stop lines, multipolygon areas), road markings, symbols along lanes, parking, parking spaces, railways, water, building work, signs, routing | `geometry/` |
| Look-ahead corridor, roundabouts, the next junction along a road, a route's gaps | `osm/` |
| The modes in the header and their tools over the map: the two rows, the panel of a mode without settings (`tools_panel.ts`), their keys, drop-downs and footer line, applying a pick by clicking, and a file for each mode (`mode_*.ts`) | `studio/` |
| Shape tools: their place on the map, what is drawn while one is used and the hand back to the mode (`shape_mode.ts`), the drawing ones (`shapes_draw.ts`), the editing ones (`shapes_edit.ts`) and their keys (`shape_tools.ts`); their geometry in `geometry/shapes.ts`, their edits in `actions/` (`draw_shape.ts`, `fillet_corner.ts`, `extrude_side.ts`, `split_at.ts`, `terrace.ts`, `create_junctions.ts`) | `studio/` |
| Micromapping tools: parking spaces (`spaces.ts`), docks, copies and lining up (`arrange_tools.ts`), snapping guides (`guides.ts`), the sketches over the map (`sketch.ts`) and the tools' choices (`shape_fields.ts`); their geometry in `geometry/` (`bays.ts`, `bay_room.ts`, `arrange.ts`, `guides.ts`), counting in `model/car_park.ts`, their edits in `actions/` (`draw_bays.ts`, `add_docks.ts`, `duplicate_row.ts`, `arrange_features.ts`) | `studio/` |
| Lists of commands: the right-click menu (`edit_menu.ts`, `menu_items.ts`), the command palette (`palette.ts`, `palette_items.ts`) and what both are made of (`command_list.ts`); Measure (`measure.ts`), the to-do list (`todo.ts`), junction stepping (`junction_steps.ts`), the imagery alone (`peek.ts`), going back to earlier views (`view_history.ts`), the footer's chips (`chips.ts`) and the shortcuts list's tab (`shortcuts_tab.ts`); styles in `css-lanes/14_commands.css` | `studio/` |
| Tag lookup: `core/tag_lookup.ts`, its file written by `scripts/build_lanes_tags.js`, and which tool writes a key (`studio/tag_writers.ts`) | `core/`, `studio/` |
| Map drawing and click targets; what goes over the lanes the engine draws: selection, hover, lines between lanes, + buttons, lane clicks (`lane_overlay.ts`) | `svg/` |
| The screen's frame: header, editor, map, panel and iD's buttons (`frame.ts`; styles in `css-lanes/50_frame.css` and `52_inspector.css`) | `ui/` |
| Sidebar sections; road fields in iD's Fields (`road_fields.ts`) and the groups they are in (`field_groups.ts`); the way line on the lanes strip and the placement field's picks (`placement.ts`); shared field parts (`lane_fields.ts`); i button topics (`field_info.ts`); parking (`parking_fields.ts`) and cycle lane (`cycleway_fields.ts`) details; the + menu (`roadside_menu.ts`); iD's Allowed Access field as Lane Studio draws it (`access_field.ts`); the field filter (`field_filter.ts`); panes (settings, Map key `pane_key.ts`, Report `pane_report.ts`, the rework's Why and Region `pane_why.ts`, Route `pane_route.ts`); the breadcrumb (`breadcrumb.ts`) and what's in view (`in_view.ts`); Lanes › Place on the map (`place_on_map.ts`); the rework's Connect on the map (`connect_on_map.ts`) and junction panel (`section_junction.ts`); the rework's Along the road section (`section_corridor.ts`) and Paint and Width on the model (`width_on_map.ts`); Line per lane on a stop, give way or signals node (`section_lane_control.ts`); welcome screen, what's new, walkthrough (`intro.ts`), help pages (`help.ts`), logo, speed roundels | `ui/` |
| Lane tags rule; the Lane graph rule, showing the engine's lane graph checks (rework) | `validations/` |
| The rework's engine as the page sees it: iD's nodes and ways sent to its worker with every edit (`bridge.ts`), in batches (`encode.ts`, `protocol.ts`); which changed tiles the worker sends first (`tile_queue.ts`); the GPU canvas (`canvas.ts`) with its WebGPU (`webgpu.ts`) and WebGL2 (`webgl2.ts`) renderers and what they share: zoom tiers, the tile cache and picking (`gpu.ts`); each way's lanes as laid out, kept for what the page draws over them (`pieces.ts`); the labels' placement, fading and glyph atlas (`text.ts`) and their words in the reader's language (`words.ts`); iD's labels placed as iD places them, with area icons and address shields (`id_labels.ts`); iD's fill patterns, their names for the engine and their pictures for the renderers (`patterns.ts`); iD's preset icons numbered for the engine, and the atlas of icons, pins and cones (`sprites.ts`) | `engine/` |
| Version | `version.ts` |

| Feature | Files |
| --- | --- |
| Route mode | `studio/mode_route.ts`, `core/lane_routing.ts` (the routes, asked of the engine's `lane_routes.rs`), `core/mode_routing.ts`, `core/route_rules.ts` (what each vehicle may use), `geometry/walking.ts` (on foot), `core/route_access.ts` (roads coloured by access), `ui/routing_panel.ts`, `svg/routing.ts`; Route from A to B with the new engine, `ui/route_ab.ts` |
| Limits and Access modes | `studio/mode_limits.ts`, `studio/mode_access.ts`, `studio/rule_panel.ts`, `studio/region_signs.ts` (the country's signs), `model/vehicle_limits.ts`, `model/road_limits.ts`, `model/access_picks.ts`, `svg/limit_signs.ts` |
| Speed mode | `studio/mode_speed.ts`, `core/lane_speed.ts`, `ui/speed_panel.ts`, `ui/speed_roundels.ts`, `model/speed_limits.ts` |
| Connect mode | `studio/mode_connect.ts`, `core/lane_connectivity.ts` (the connections in view, asked of the engine's `handles.rs`), `core/mode_connectivity.ts`, `actions/connect_on_model.ts`, `osm/connectivity.ts` (relations read and checked), `ui/connectivity_panel.ts`, `svg/connectivity.ts`, `css-lanes/45_connectivity.css` |
| Opening hours and conditions | `ui/hours_editor.ts`, `ui/conditional_editor.ts`, their words (`ui/hours_words.ts`) and values (`ui/conditional_values.ts`), iD's fields that use them (`ui/hours_field.ts`), `core/holidays.ts` (holidays where a feature is), `css-lanes/16_times.css` |
| Relations: the member editor, order, gaps and Sort | `ui/section_members.ts` (the Members section), `osm/route_order.ts` (how each way joins the one before, sorting, where a new member goes), `model/relation_types.ts` (every type of the wiki and its roles), `osm/member_role.ts` (the role a new member gets), `actions/relation_members.ts`, `studio/members_mode.ts` (adding on the map), `studio/open_relation.ts`, `studio/relation_tools.ts`, `svg/members.ts` (the numbers on the map), `css-lanes/18_relations.css` |
| Relation types: templates and checks | `model/relation_types.ts` (roles), `model/relation_checks.ts` (what is wrong with one, by type), `model/relation_problem.ts` (what a check returns), `validations/relations.ts` (the rule and its fixes), `studio/relation_templates.ts` (New relation ▾); a new check needs its strings and an example in `test/spec/lanes/model/relation_checks.ts` |
| Junction relations | `ui/junction_relations.ts` (the fields of turn restrictions, lane connections and cameras), `ui/role_rows.ts` (From, Via, To and picking them on the map), `model/junction_checks.ts` (their values and checks), `osm/turn_between.ts` |
| Public transport | `studio/mode_transit.ts`, `studio/transit_tools.ts` (the tools), `osm/route_path.ts` (the way a vehicle takes between two places), `osm/route_extend.ts` (a route carried on to a stop or way), `model/transit_checks.ts` (version 2 routes; examples in `test/spec/lanes/model/transit_checks.ts`) |
| Routes drawn as lines side by side (Transit lines, Walking and cycling routes, the open route) | `engine/crates/lane_engine/src/route_lines.rs` (which lines share each stretch, their order, stops and ends; real streets in `tests/route_lines.rs`), `geometry/route_lines.ts` (laid out in pixels), `svg/route_lines.ts` (the `lanes-route-lines` layer) |
| Route fields | `core/route_fields.ts` (the fields added to iD's route types and stops), `model/route_tags.ts` (how their values are written), `model/osmc_symbol.ts` (`osmc:symbol` read, written and drawn), `ui/osmc_field.ts` (its builder), `model/road_networks.ts` (each country's road networks) |
| Direction signs | `ui/sign_builder.ts` (whose sign it is: the road's field, the Signs mode, the junction panel, the relation's field), `ui/sign_editor.ts` (its rows), `ui/sign_preview.ts` (the sign as drawn), `actions/destination_sign.ts` (approaches and the relation), `css-lanes/16_times.css` |
| Railways | `geometry/railway.ts`, `geometry/rail_features.ts`, `svg/railway.ts` |
| Water | `geometry/water.ts` (watercourses at width, water areas, weirs, dams, gates), `svg/water.ts` |
| Building work | `core/lifecycle.ts` (what is being built, the two mistakes read as meant), `geometry/works.ts` (sites, scaffolding, works areas, roadworks cones), `svg/works.ts`; the fixes in `validations/lane_tags.ts` |
| Parking spaces and car parks | `geometry/parking_spaces.ts`, `svg/parking_spaces.ts` |
| Brand logos | `core/brand_logos.ts` (Wikidata), `svg/brand_logos.ts` |
| The OpenStreetMap map when zoomed out | `core/zoomed_out_map.ts` (an overlay of iD's background, its opacity following the zoom) |
| Layers pane (`B`, `U`): iD's Background and Map Data sections, views, Lane Studio's feature groups and layers, the footer's hidden chips | `ui/pane_layers.ts`, `core/map_views.ts`; on the GPU, `setMapHide` (`engine/crates/lane_engine/src/id_style.rs` `MapHide`) |
| What the Layers pane and level picker hide beyond iD's groups (land use, nature, gone features, other levels), on iD's map, its pick and the engine's | `core/map_filter.ts` (the engine's twin: `id_style.rs` `HideKeys`) |
| Level picker | `ui/level_picker.ts` |
| Servers | `core/servers.ts` (the servers and which one an address means), `core/server_world.ts` (what the page is given for it: storage, sign-in, search, imagery, road rules), `core/server_switch.ts` (switching loads the page again), `core/territory.ts` (the side of the road on a fictional map), `ui/server.ts` (footer chip, Preferences section, the question) |
| Memory: far map data let go (`modules/core/forget.ts`), its totals, and the Memory info panel | `core/memory.ts`, `ui/panel_memory.ts` |
| Building part and layer checks | `validations/depth.ts` |
| What's new | `core/whats_new.ts`, `ui/whats_new.ts` (the build copies `docs/CHANGELOG.md` to `dist/lanes-changelog.md`) |
| Lanes in the address (`lane=1,2`) | `core/lane_hash.ts` |
| The language of the map's labels (your language, English or local names), which iD's labels follow too | `core/label_language.ts` |
| Report pane | `core/report.ts` (the report's text and links, issues read back), `core/lane_reports.ts` (the report being written, the reports read, sending), `svg/reports.ts` (pins on the map, the red outline), `ui/pane_report.ts` (the pane and its settings), `ui/report_intro.ts` (the one-time walkthrough offer), the Reporting chapter in `ui/intro.ts`, `LanesWebsite/report.php`, `.github/ISSUE_TEMPLATE/rendering_report.yaml` ([Reports](Reports.md)); its Ground truth line `core/ground_truth.ts` ([Yardstick](Yardstick.md)) |

Elsewhere: styles `css-lanes/` (built into `dist/lanes.css`): the look's tokens `05_theme.css` and iD's interface
restyled with them `15_restyle.css`, the font in `css-lanes/fonts/`; strings `data/lanes.yaml` (read as `t('_lanes.…')`),
the logo `docs/img/lane-studio-logo.svg`, site packaging `scripts/build_lanes_site.js`, the wiki
([The wiki](Wiki.md)) `wiki/` (its Starlight site), `scripts/wiki_*.js` and `scripts/tag_diagrams.js`, its signposts on GitHub's old wiki `scripts/build_wiki.js`, the tag coverage pages `scripts/build_tag_coverage.js`, the monthly check of the OpenStreetMap wiki `scripts/wiki_check.js` (both through `scripts/osm_wiki.js`), the workflows' pull requests `scripts/bot_pull_request.js` and `scripts/new_version.js`, tests `test/spec/lanes/`, the rework's
test junctions and their checks `test/yardstick/` and `scripts/yardstick_junctions.js` ([Yardstick](Yardstick.md)); the engine's lanes as a drawing for the checks `test/yardstick/engine.ts`.

The website is `LanesWebsite/`; its statistics' collector and page parts are in `LanesWebsite/includes/statistics/`,
their country borders built by `scripts/build_statistics_countries.js` ([Statistics](Statistics.md)). Reports from the
Report pane go to `LanesWebsite/report.php`, its server settings in `LanesWebsite/includes/report/` ([Reports](Reports.md)).

## The engine (`engine/`, the rework)

Rust, built to WebAssembly by `npm run build:engine` (`scripts/build_engine.js`) and run in a module worker.

| Part | Where |
| --- | --- |
| The street model: nodes, ways, the ways on each node, the ways an edit touched (`store.rs`); batches as the page sends them (`batch.rs`); distances (`geo.rs`); ways filed by tile, and each tile's lines (`tiles.rs`) | `crates/lane_engine/`, plain Rust tested with `cargo test` |
| Tags in: the key grammar (`keys.rs`), lists and lane slots (`lists.rs`), the lane model ported from `model/parse.ts` (`lanes.rs`), numbers read as JavaScript reads them (`numbers.rs`), units (`units.rs`), conditional values (`conditional.rs`), opening hours through the opening-hours crates (`hours.rs`), region profiles (`profile.rs`) | `crates/lane_engine/src/tags/` |
| Network and roads: lane roads chained from junction node to junction node (`network.rs`), each road's reference line (`reference.rs`), its shape and widths, rebuilt for the roads a batch changed (`roads.rs`); each way's lanes and placement (`layout.rs`); its roadside strips and kerb paint (`roadside.rs`); symbols, words and limits painted in the lanes (`symbols.rs`); building work, managed motorways, solar panels and average speed stretches (`works.rs`); the fit of a road's lane sections and their eased joins (`fit.rs`); the lane layer's meshes by tile and zoom tier, junctions included (`mesh.rs`); the line painted along each lane edge and the turn arrows' size by the region's rules (`paint.rs`); mapped road markings and street features (`markings.rs`); crossings, traffic calming, barriers and stop lines on the road (`crossings.rs`); turning heads, passing places and emergency bays (`heads.rs`); bridges, tunnels, cuttings, embankments and fords (`structures.rs`); what a road's tags say that its lanes don't, for its board (`facts.rs`); track, watercourses and platforms (`features.rs`); sign faces, beside the road or where they stand (`signs.rs`); vehicle limits in metres and tonnes, per direction and vehicle, and the tightest for a vehicle (`limits.rs`); who may use a road, direction or lane at a time, by the access hierarchy and the wiki's precedence (`access.rs`); the table of list values, points in the street and their layers (`values.rs`, data in `engine/data/values.yaml`); lane labels and road number shields (`labels.rs`); why each lane is drawn as it is (`why.rs`); junction regions (`regions.rs`); where each lane goes at a junction (`movements.rs`); junction mouths, surfaces, stop lines and connectors (`junctions.rs`); the lane graph and its checks (`graph.rs`); routes over the roads for each kind of traveller at a time, turn restrictions included (`route.rs`), and lane by lane (`lane_route.rs`), and every way on from a lane (`lane_routes.rs`); guidance at each junction on a route (`guidance.rs`); what a lane dropped onto another writes (`connect.rs`); lanes led across a join of two ways by a relation (`leads.rs`); junctions and joins as the page draws their connections (`handles.rs`) | `crates/lane_engine/src/` |
| Region profiles, one file per country or family of countries, each read over the one it `extends` (`world.toml`, the default under all; `gb.toml`, `ie.toml` and `us.toml` over it, `at.toml`, `de.toml`, `es.toml`, `fr.toml`, `it.toml` over the family `europe.toml`: drive side, lane widths, the paint of the lines between lanes, shields, sign tables (`[sign]`) and the source of each) | `data/profiles/` |
| iD's map (phase 7): which features are areas (iD's area keys, which the page sends), iD's feature filter rules, its tag classes and the style rules of its own CSS, sent by the page and resolved per path and area fill (`id_style.rs`); every area iD draws, by tile, meshed as fill, edge and clear pieces for `shaders/areas.wgsl` (`areas.rs`); every line iD draws, by tile, as casing, stroke and marker segments in 63 groups (layer by casing, stroke or markers) for `shaders/map_lines.wgsl` (`map_lines.rs`); every point and the vertices iD shows unselected, with their icons and direction cones, for `shaders/map_points.wgsl` (`map_points.rs`); what iD labels, with what words in the language chosen, at what place in iD's label stack (`map_labels.rs`) | `crates/lane_engine/src/` |
| The wiki's examples of units, conditions and opening hours, checked against the fixtures the TypeScript tests read too | `crates/lane_engine/tests/wiki_examples.rs` |
| Junctions kept from batch to batch, checked against working every one out afresh | `crates/lane_engine/tests/kept_junctions.rs` |
| JSON written for the page, without a JSON library (`json.rs`) | `crates/lane_engine/src/` |
| The engine as the browser sees it (`Engine`: `apply`, `takeDirty`, `updateTiles`, `tileLines`, `wayLength`, `updateRoads`, `roadsSummary`, `roadShape`, counts; `parseLanes` and `parseLaneTagKey`, giving `model/parse.ts`'s and `keys.ts`'s answers as JSON; `parseUnits`, `parseConditional`, `checkOpeningHours`, `openingHoursState`, `profileLaneWidths`) | `crates/lane_engine_web/` (wasm-bindgen) |
| The renderer's shaders, in WGSL; checked and translated to GLSL for WebGL2 by naga when the engine is built, into `pkg/shaders.js` | `shaders/`, `crates/lane_shaders/` |
| The worker that runs it, built as `dist/lane_engine_worker.js`; kept out of `modules/`, which iD's file fetcher bundles whole into `lanes.js` | `worker.ts` |
| Rust's version, the WebAssembly target, the crates' versions | `rust-toolchain.toml`, `Cargo.toml`, `Cargo.lock` |
| Built and git-ignored: the glue and its types, and Rust's output (the `.wasm`, without its function names, is copied to `dist/lane_engine_bg.wasm`) | `pkg/`, `target/` |

Its tests in the page's language are in `test/spec/lanes/engine/` (they load `engine/pkg/`; `tags.ts` checks the engine reads tags as `model/parse.ts` does, on `test/spec/lanes/fixtures/tags/lanes.json`, which the Rust tests read too, as they do the wiki's examples in `units.json`, `conditional.json` and `hours.json`, osm2lanes' cases in `fixtures/osm2lanes/` and the yardstick's data; `roads.ts` checks every road in the yardstick's data gets a smooth reference line that keeps to the road); the setup for building it is
in `.github/actions/setup-engine/`, used by the **Check the rework** and deploy workflows. The speed harness is
`scripts/speed_harness.js` (`npm run speed`, and the long session `--memory`; its own tests in `test/spec/lanes/speed.ts`); it keeps the data it fetches
and its results in `test/speed/` (git-ignored). The golden screenshots of iD's map on the GPU (phase 7) are
`scripts/golden_map.js` (`npm run golden`), into `test/golden/` (git-ignored); those of every screen of the interface,
to compare before and after an iD update, `scripts/golden_screens.js` (`npm run golden:screens`).

## iD hooks

iD needed only small hooks that keep its behaviour by default, so plain iD (`index.html`) works as before:

| Hook | File | Default |
| --- | --- | --- |
| `context.createdBy()`, the changeset's `created_by` | `modules/core/context.ts`, `modules/ui/commit.js` | `iD <version>` |
| `context.operationFilter()`, hiding edit menu operations | `modules/core/context.ts`, `modules/modes/select.js` | none |
| `prefs.prefix()`, for stored keys, saved edits and the edit lock | `modules/core/preferences.js`, `modules/core/history.ts` | no prefix |
| `prefs.scope(name, keys)`, some stored keys kept apart by server; `prefs.key()`, the name a key is stored under | `modules/core/preferences.js`, `modules/core/history.ts` (the edit lock) | one set |
| `countryCoderSetPlaces()`, a stand-in place for a map of an invented world; iD asks country-coder through this file | `modules/core/country_coder.ts` | the real place |
| `localizer.setRewrite()`, iD's words changed as they are read (the server's name) | `modules/core/localizer.ts` | none |
| `nominatim.setUrl()`, `osm.setClientId()`, `uiSuccessShowCommunity()`: another place search or client ID, and no community links after saving | `modules/services/nominatim.ts`, `modules/services/osm.js`, `modules/ui/success.ts` | iD's |
| `localizer.addLocaleDir()`, `localizer.mergeStrings()` | `modules/core/localizer.ts` | none |
| `uiEntityEditorAddSection()`, extra sidebar sections (`{ first: true }` above the feature type, `{ afterFields: true }` after the fields) | `modules/ui/entity_editor.js` | none |
| `uiSectionPresetFieldsSetFilter()`, leaving out preset fields | `modules/ui/sections/preset_fields.js` | none |
| A field's `referenceComponent`, its own i button | `modules/ui/field.js` | iD's wiki reference |
| `uiInitSetFrame()`, called with iD's interface built and the map not yet measured, to lay the screen out | `modules/ui/init.js`; `modules/renderer/map.js` measures only what lies over the map | iD's layout |
| `uiFormFieldsSetGroups()`, preset fields shown in named groups that fold | `modules/ui/form_fields.js` | one list |
| `uiInitAddPane()`, extra panes (`{ top: true }` in a group of their own above the zoom buttons) | `modules/ui/init.js` | none |
| `uiInitHidePane()`, leaving out one of iD's panes (Preferences, Background, Map Data), which is then not built | `modules/ui/init.js` | all shown |
| `uiSectionMapFeaturesShowCounts()`, each feature group's count in view; `uiSectionMapFeaturesSetExtra()`, an app's own groups below iD's | `modules/ui/sections/map_features.js` | no counts, none |
| `uiFeatureInfoUseChips()`, a footer chip per hidden group (with an app's own) in place of one "N hidden features" link | `modules/ui/feature_info.js` | one link to Map Data |
| `features.setDisabled(keys)`, which groups are hidden in one go (the map views); `rendererFeaturesSetExtraHidden()`, features hidden beyond iD's groups | `modules/renderer/features.js` | none |
| `svgPick.drawless`: with the canvas drawing iD's map, iD's drawing makes no SVG for OSM data but the highlights (`svgPick.keeps`); hover, select and `utilHighlightEntities` name what they class first (`svgPick.show`), and the map draws it again alone (`drawShown`); labels make none | `modules/svg/pick.ts`, `areas.js`, `lines.js`, `points.js`, `vertices.js`, `midpoints.ts`, `labels.js`, `modules/renderer/map.js`, `modules/behavior/hover.js`, `modules/modes/select.js`, `modules/util/util.ts` | off: iD's SVG in full |
| Imagery loaded in the background: each tile decoded off the page and shown a few to a frame, the old ones kept under it until the view is covered; `background.follow()` asks for tiles while the map moves; `loading()` and `retry()` say how it goes and ask again | `modules/renderer/tile_layer.js`, `background.js`; no `alpha-slope5` filter in `modules/svg/defs.ts` and `css/80_app.css` | always on |
| Redraws that wait for the map to come to rest while `svgPick.drawless` (`redrawAfterMove`), and one for several data tiles that arrive together (`redrawSoon`) | `modules/renderer/map.js` | iD's redraw every 750 ms |
| Validation in slices of 8 ms, never while the map moves; work for a quiet moment run after the frame is drawn where the browser has no `requestIdleCallback` (Safari) | `modules/core/validator.js`, `modules/id.ts` | always on |
| `history.kept()`, `history.forget(ids)` and its `forget` event, `graph.forget()`, `tree.forget()`: letting go of base data far from the view (`modules/core/forget.ts`, `coreForgetFarData`) | `modules/core/history.ts`, `graph.ts`, `tree.ts`, `forget.ts`, `validator.js` | iD keeps every tile |
| `osm.loadedTiles()`, `osm.forgetTiles(tileIDs, entityIDs)`: the data tiles loaded, and marking some not loaded again | `modules/services/osm.js` | none |
| `uiInfoAddPanel()`, an app's own info panel (⌘I) with its key and a toggle in the Layers pane's list | `modules/ui/panels/index.ts`, `modules/ui/info.js`, `modules/ui/sections/data_layers.js` | iD's four |
| `svgTagPrimaries`, the keys of iD's primary tag class, exported | `modules/svg/tag_classes.ts` | inside `svgTagClasses` |
| `uiInitSetSidebarHeader()`, a header above the sidebar | `modules/ui/init.js` | none |
| `uiInitAddFooterItem()`, extra items in the map footer's list (the map time, the status bar's chips) | `modules/ui/init.js` | none |
| `uiEntityEditorSetMemberSection()`, the section that lists a relation's members | `modules/ui/entity_editor.js` | iD's `uiSectionRawMemberEditor` |
| `uiInitSetEditMenu()`, the right-click menu in place of iD's, also on the empty map | `modules/ui/init.js`; `drawAuxiliaryGeometry` exported from `modules/ui/edit_menu.js` | `uiEditMenu` |
| `uiShortcutsAddTab()`, a tab of the shortcuts list | `modules/ui/shortcuts.js` | none |
| `uiFeatureListSetIdle()`, what the search shows before anything is typed | `modules/ui/feature_list.js` | nothing |
| `uiTopToolbarAddTool()`, extra top bar tools | `modules/ui/top_toolbar.js` | none |
| `uiVersionSetProduct()`, the footer's version | `modules/ui/version.js` | iD's version |
| `uiIntroSetChapters()`, the walkthrough's chapters; `uiIntro(context, { chapter })` starts at one | `modules/ui/intro/intro.js` | iD's chapters, from the first |
| `uiPaneHelpAddDocs()`, help pages before iD's | `modules/ui/panes/help.js` | none |
| `coreValidatorAddRule()`, extra validation rules; `validator.revalidateRule(type, ids)`, a rule rerun on some features when its answers arrive later (the engine's lane graph checks; `{ keepOthers: true }` leaves the rule's other issues, for relations rechecked with their members) | `modules/core/validator.js` | none |
| `behaviorDrawWaySetSnap()`, where a point being drawn on nothing settles (the snapping guides) | `modules/behavior/draw_way.js` | where the pointer is |
| `modeDragNodeSetSnap()`, the same for a node being dragged | `modules/modes/drag_node.js` | where the pointer is |
| `svgVerticesSetImportance()`, which vertices are drawn unselected | `modules/svg/vertices.js` | iD's choice |
| The pick step (`svgPick`, `modules/svg/pick.ts`): iD's drawing files its touch targets and area fills (`modules/svg/areas.js`, `lines.js`, `vertices.js`, `points.js`, `midpoints.ts`; `modules/renderer/map.js` forgets them), and hover, select, draw, drag and drag node ask it what is under the pointer (`modules/behavior/hover.js`, `select.js`, `draw.js`, `drag.js`, `modules/modes/drag_node.js`) | those files | off: the SVG element answers |
| An `address` class on address points, which the golden screenshots leave out with the labels | `modules/svg/points.js` | unused |
| `utilSetMapLabelLocaleCodes()`: the map's labels read names in the language chosen in the Preferences pane | `modules/util/util.ts` | iD's locale |
| Search finds a feature by its `alt_name`, `old_name`, `official_name` or `short_name` too | `modules/ui/feature_list.js` | always on |
| Reversing a way leaves what `destination*` tags say as signed (`destination:arrow=left`); their `:forward` and `:backward` swap as iD's rules do | `modules/actions/reverse.ts` | always on |
| A second esbuild entry, CSS bundle and strings file | `config/`, `scripts/` | iD unchanged |
| `fas-tools` always in the icon sprite, for report pins | `scripts/build_data.js` | iD's icons |
| English always loaded as the last fallback, so a string a complete language lacks shows in English | `modules/core/localizer.ts` | up to the first complete language |

Lane Studio saves changesets as `created_by=LaneStudio <version>`, keeps its saved edits and preferences under a
`lanes_` prefix, and writes `none` for unmarked lanes in new `turn:lanes` keys.
