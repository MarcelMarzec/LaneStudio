---
title: Code map
---

Where each part of Lane Studio lives, and the hooks it uses in iD.

## Lane Studio (`modules/lanes/`)

| Folder | What is in it |
| --- | --- |
| `index.ts`, `version.ts` | The entry point, started by `core/boot.ts` on `lanes.html`; the version |
| `model/` | Tags read, edited and written: lanes, parking, limits, access, hours, conditions, destinations |
| `actions/` | Edits, each one undo step |
| `core/` | State: selected lanes, settings, servers, reports, presets and their fields (`preset_fields.ts`) |
| `studio/` | The top bar's modes (`mode_*.ts`), tools, right-click menu and command palette |
| `ui/` | Sidebar sections, fields, panes, walkthrough (`intro.ts`) and help (`help.ts`) |
| `geometry/` | Shapes in metres |
| `osm/` | Ways and relations followed: roundabouts, the next junction, route order and gaps |
| `svg/` | What is drawn over the engine's lanes, and what can be clicked |
| `validations/` | The rules in the Issues pane |
| `engine/` | The page's side of the engine |

### By feature

| Feature | Files |
| --- | --- |
| The screen's layout | `ui/frame.ts`, `studio/tools_panel.ts` (panel of a mode without settings), `studio/pick_panel.ts` (pictures and numbers to pick), `css-lanes/50_frame.css`, `css-lanes/52_inspector.css` |
| Lanes in the sidebar | `ui/road_fields.ts` (road fields among iD's), `ui/field_groups.ts` (their groups), `ui/lane_fields.ts` (shared parts), `ui/field_info.ts` (i buttons), `ui/field_filter.ts` (iD's fields left out), `ui/placement.ts` |
| Lanes on the map | `svg/lane_overlay.ts` (selection, hover, clicks), `ui/place_on_map.ts`, `ui/width_on_map.ts`, `studio/width_panel.ts`, `model/widths.ts`, `studio/paint_panel.ts`, `actions/paint_lane.ts`, `actions/paint_line.ts`, `core/lane_hash.ts` (lanes in the address) |
| Roadside and parking | `ui/roadside_menu.ts`, `ui/parking_fields.ts`, `ui/cycleway_fields.ts`, `model/parking.ts` |
| Speed mode | `studio/mode_speed.ts`, `core/lane_speed.ts`, `ui/speed_panel.ts`, `ui/speed_roundels.ts`, `model/speed_limits.ts` |
| Limits and Access modes | `studio/mode_limits.ts`, `studio/mode_access.ts`, `studio/rule_panel.ts`, `studio/limit_numbers.ts`, `studio/region_signs.ts`, `model/vehicle_limits.ts`, `model/road_limits.ts`, `model/access.ts`, `model/access_picks.ts`, `ui/access_field.ts` |
| Signs mode | `studio/mode_signs.ts`, `ui/section_sign.ts` (a sign's editor), `ui/sign_picker.ts` and `ui/sign_catalogue.ts` (every sign, in both), `ui/sign_face.ts`, `model/sign_rules.ts` (a region's signs as rules), `actions/add_sign.ts`, `actions/apply_sign.ts`, `actions/change_sign.ts` |
| Direction signs | `ui/sign_builder.ts`, `ui/sign_editor.ts`, `ui/sign_preview.ts`, `model/destination_sign.ts`, `model/destinations.ts`, `actions/destination_sign.ts`, `css-lanes/16_times.css` |
| Addresses | `ui/address_field.ts`, `model/address.ts` |
| Opening hours and conditions | `ui/hours_editor.ts`, `ui/conditional_editor.ts`, `ui/hours_field.ts`, `model/opening_hours.ts`, `model/conditional.ts`, `core/holidays.ts` |
| Connect mode | `studio/mode_connect.ts`, `core/lane_connectivity.ts`, `actions/connect_on_model.ts`, `osm/connectivity.ts`, `ui/connectivity_panel.ts`, `ui/connect_on_map.ts`, `svg/connectivity.ts` |
| Junctions | `ui/section_junction.ts`, `ui/junction_panel.ts` (in Connect), `ui/section_lane_control.ts` (Line per lane), `actions/section_roundabout.ts`, `ui/section_corridor.ts` (Along the road) |
| What a mode or tool lets you click | `studio/pressable.ts` (over `svgPick.only`), `ui/pressable_on_map.ts` (what is lit up) |
| Route mode | `studio/mode_route.ts`, `core/lane_routing.ts`, `core/route_rules.ts`, `core/route_access.ts`, `geometry/walking.ts`, `ui/routing_panel.ts`, `ui/route_ab.ts`, `svg/routing.ts` |
| Transit mode | `studio/mode_transit.ts`, `studio/transit_tools.ts`, `osm/route_path.ts`, `osm/route_extend.ts`, `model/transit_checks.ts` |
| Route lines on the map | `geometry/route_lines.ts`, `svg/route_lines.ts`, and the engine's `route_lines.rs` |
| Relations: members | `ui/section_members.ts`, `osm/route_order.ts`, `osm/member_role.ts`, `actions/relation_members.ts`, `studio/members_mode.ts`, `svg/members.ts` |
| Relations: types and checks | `model/relation_types.ts`, `model/relation_checks.ts`, `validations/relations.ts`, `studio/relation_templates.ts`. A new check needs strings, and an example in `test/spec/lanes/model/relation_checks.ts` |
| Relations: at junctions | `ui/junction_relations.ts`, `ui/role_rows.ts`, `model/junction_checks.ts`, `osm/turn_between.ts` |
| Relations: route fields | `core/route_fields.ts`, `model/route_tags.ts`, `model/osmc_symbol.ts`, `ui/osmc_field.ts`, `model/road_networks.ts` |
| Tools of every mode | `studio/shared.ts` (which), `studio/toolbox.ts` (the strip and the bar), `studio/tool_icons.ts` |
| Shape tools | `studio/shape_mode.ts`, `studio/shapes_draw.ts`, `studio/shapes_edit.ts`, `studio/shape_tools.ts` (keys), `geometry/shapes.ts` |
| While something moves | `studio/live_line.ts` (its line at the pointer), `studio/move_check.ts` (asks about large and quick moves) |
| Micromapping | `studio/spaces.ts`, `studio/docks.ts`, `studio/dock_spaces.ts`, `studio/parking_area.ts`, `studio/tag_set.ts` (tags set before adding), `studio/arrange_tools.ts`, `studio/guides.ts`, `studio/shape_fields.ts`, `geometry/bays.ts`, `geometry/space_place.ts`, `geometry/arrange.ts`, `model/car_park.ts`, `model/space_kinds.ts`, `model/numbering.ts` |
| Keys | `studio/keys.ts` (which each mode has, and the letters shared with iD), `studio/index.ts` (the rest), `core/key_names.ts` (as a Mac or a PC has them), `studio/shortcuts_tab.ts` |
| Menu and command palette | `studio/command_list.ts` (what both are made of), `studio/edit_menu.ts`, `studio/menu_items.ts`, `studio/palette.ts`, `studio/palette_items.ts`, `css-lanes/14_commands.css` |
| Tag lookup | `core/tag_lookup.ts`, `studio/tag_writers.ts`, `scripts/build_lanes_tags.js` |
| Moving about | `studio/measure.ts`, `studio/todo.ts`, `studio/junction_steps.ts`, `studio/peek.ts` (imagery alone), `studio/view_history.ts`, `studio/chips.ts` (footer), `ui/breadcrumb.ts`, `ui/in_view.ts` |
| Layers pane | `ui/pane_layers.ts`, `core/map_views.ts`, `core/map_filter.ts` (the engine's twin: `id_style.rs`), `ui/level_picker.ts`, `core/zoomed_out_map.ts` |
| Other panes | `ui/pane_key.ts` (Map key), `ui/pane_why.ts` (Why, Region), `ui/pane_route.ts` |
| Report pane | `core/report.ts`, `core/lane_reports.ts`, `core/ground_truth.ts`, `ui/pane_report.ts`, `ui/report_intro.ts`, `svg/reports.ts`, `LanesWebsite/report.php` ([Reports](Reports.md)) |
| Railways, water, building work | `geometry/railway.ts`, `geometry/water.ts`, `geometry/works.ts`, `core/lifecycle.ts`, and `svg/` files of the same names |
| Brand logos, parking spaces | `core/brand_logos.ts`, `svg/brand_logos.ts`, `geometry/parking_spaces.ts`, `svg/parking_spaces.ts` |
| Servers | `core/servers.ts`, `core/server_world.ts` (what the page is given for one), `core/server_switch.ts`, `core/overpass.ts` (reading elsewhere when it refuses), `core/territory.ts`, `ui/server.ts`, `ui/server_notice.ts` |
| Memory | `core/memory.ts`, `ui/panel_memory.ts`, `modules/core/forget.ts` |
| Checks | `validations/lane_tags.ts`, `validations/depth.ts` (bridges and layers), and the engine's Lane graph rule |
| Proposed tags | `core/proposed.ts`, `core/proposed_tags.ts` (written by Tag coverage) |
| Labels' language | `core/label_language.ts` |
| What's new | `core/whats_new.ts`, `ui/whats_new.ts`; the build copies `docs/CHANGELOG.md` to `dist/lanes-changelog.md` |

### The page's side of the engine (`engine/`)

| File | Does |
| --- | --- |
| `bridge.ts`, `encode.ts`, `protocol.ts` | Send iD's nodes and ways to the worker with every edit |
| `tile_queue.ts` | Which changed tiles are sent first |
| `held_tile.ts` | What a renderer holds of a tile, and the parts an edit replaces |
| `canvas.ts`, `webgpu.ts`, `webgl2.ts`, `gpu.ts` | The GPU canvas, its two renderers, and what they share: zoom tiers, tile cache, picking |
| `pieces.ts` | Each way's lanes, kept for what the page draws over them |
| `text.ts`, `words.ts`, `id_labels.ts` | Labels, their language, and iD's labels |
| `pictures.ts`, `sign_table.ts`, `direction_sign.ts` | What signs, badges, signal heads and painted symbols look like, and each country's signs by code |
| `patterns.ts`, `sprites.ts` | iD's fill patterns, icons and pins |

## Outside `modules/lanes/`

| Part | Where |
| --- | --- |
| Styles, strings | `css-lanes/` (tokens in `05_theme.css`, iD restyled in `15_restyle.css`), `data/lanes.yaml` (read as `t('_lanes.…')`) |
| Packaging the site | `scripts/build_lanes_site.js` |
| Tests | `test/spec/lanes/`; the test junctions in `test/yardstick/` ([Yardstick](Yardstick.md)) |
| Speed, golden screenshots | `scripts/speed_harness.js`, `scripts/golden_map.js`, `scripts/golden_screens.js` |
| Tag coverage, the monthly check | `scripts/build_tag_coverage.js`, `scripts/wiki_check.js`, both through `scripts/osm_wiki.js` |
| The workflows' own pull requests | `scripts/bot_pull_request.js`, `scripts/new_version.js` |
| The wiki | `wiki/`, `scripts/wiki_*.js`, `scripts/tag_diagrams.js` ([The wiki](Wiki.md)); the old GitHub wiki's signposts, `scripts/build_wiki.js` |
| The website | `LanesWebsite/`, its statistics in `includes/statistics/` ([Statistics](Statistics.md)) |

## The engine (`engine/`, the rework)

Rust, built to WebAssembly by `npm run build:engine` (`scripts/build_engine.js`) and run in a worker (`worker.ts`, built as
`dist/lane_engine_worker.js`).

### Data and tags (`crates/lane_engine/src/`)

| File | Does |
| --- | --- |
| `store.rs`, `batch.rs` | The street model, and the batches the page sends |
| `geo.rs`, `tiles.rs` | Distances; ways filed by tile |
| `tags/keys.rs`, `tags/lists.rs`, `tags/lanes.rs` | The key grammar, lists, and the lane model (as `model/parse.ts`) |
| `tags/units.rs`, `tags/numbers.rs`, `tags/conditional.rs`, `tags/hours.rs` | Units, numbers, conditions, opening hours |
| `tags/profile.rs` | Region profiles, from `data/profiles/*.toml`: each country's side of the road, widths, paint, road number plates and signs, over the one it `extends` |
| `values.rs` | What a list's values draw, from `data/values.yaml` |
| `json.rs` | JSON for the page |

### Roads

| File | Does |
| --- | --- |
| `network.rs`, `reference.rs`, `roads.rs` | Roads chained from junction to junction, their reference line, shape and widths |
| `layout.rs`, `fit.rs` | Each way's lanes and placement, and the joins between lane sections |
| `roadside.rs`, `symbols.rs`, `arrows.rs`, `paint.rs` | Pavements, verges and kerb paint, symbols and words in lanes, turn arrows, lane lines |
| `reservation.rs` | The faint verge between the two carriageways of a street |
| `surfaces.rs` | How every surface looks: roads, paths, areas, the ground and buildings |
| `markings.rs`, `crossings.rs`, `heads.rs` | Mapped markings; crossings, calming and stop lines; turning heads, passing places and bays |
| `barriers.rs` | Each kind of barrier across a road, and level crossings' booms |
| `structures.rs`, `works.rs`, `features.rs`, `fixtures.rs` | Bridges, tunnels and fords; building work and managed motorways; track, water and platforms; what stands on or in them, and rows of trees |
| `signs.rs`, `direction_signs.rs`, `labels.rs`, `facts.rs` | Sign faces, direction signs, lane labels and road number plates, and the road's board |
| `limits.rs`, `access.rs` | Vehicle limits, and who may use a road at a time |
| `mesh.rs` | All of it as meshes, by tile and zoom tier |
| `lane_colours.rs`, `why.rs` | A mode's colours, and why each lane is drawn as it is |

### Junctions and routes

| File | Does |
| --- | --- |
| `regions.rs`, `movements.rs` | Which nodes make one junction, and where each lane goes |
| `junctions.rs`, `dressing.rs` | Mouths and connectors; how a junction is drawn |
| `connect.rs`, `leads.rs`, `handles.rs` | What dropping a lane on another writes, lanes led across a join, and the connections the page draws |
| `graph.rs` | The lane graph and its checks |
| `route.rs`, `lane_search.rs`, `lane_route.rs`, `lane_routes.rs` | Routes by road, from A to B lane by lane, the lanes and line along one, and every way on from a lane |
| `guidance.rs` | Which lanes to be in |
| `route_lines.rs` | Transit lines side by side |

### iD's map

| File | Does |
| --- | --- |
| `id_style.rs` | iD's CSS rules, feature filter and area keys |
| `areas.rs`, `map_lines.rs`, `map_points.rs`, `map_labels.rs` | Its areas, lines, points and labels |

### Around it

| Part | Where |
| --- | --- |
| The engine as the browser sees it (`Engine`) | `crates/lane_engine_web/` |
| Shaders, in WGSL and translated to GLSL when built | `shaders/`, `crates/lane_shaders/` |
| Versions | `rust-toolchain.toml`, `Cargo.toml`, `Cargo.lock` |
| Built, and ignored by git | `pkg/`, `target/` |
| Tests | `crates/lane_engine/tests/`, `test/spec/lanes/engine/` (load `engine/pkg/`, and share their fixtures with Rust's) |
| Its set-up on GitHub | `.github/actions/setup-engine/` |

## iD hooks

Small hooks that keep iD's behaviour by default, so plain iD (`index.html`) works as before:

| Hook | File | Default |
| --- | --- | --- |
| `context.createdBy()`, the changeset's `created_by` | `modules/core/context.ts`, `modules/ui/commit.js` | `iD <version>` |
| `context.operationFilter()`, hiding edit menu operations | `modules/core/context.ts`, `modules/modes/select.js` | none |
| `prefs.prefix()`, for stored keys, saved edits and the edit lock | `modules/core/preferences.js`, `modules/core/history.ts` | no prefix |
| `prefs.scope(name, keys)`, some stored keys kept apart by server; `prefs.key()`, the name a key is stored under | `modules/core/preferences.js`, `modules/core/history.ts` (the edit lock) | one set |
| `countryCoderSetPlaces()`, a stand-in place for an invented world | `modules/core/country_coder.ts` | the real place |
| `localizer.setRewrite()`, iD's words, or Lane Studio's, changed as they are read (the server's name, a Mac's or a PC's keys) | `modules/core/localizer.ts` | none |
| `nominatim.setUrl()`, `osm.setClientId()`, `uiSuccessShowCommunity()`: another place search or client ID, and no community links after saving | `modules/services/nominatim.ts`, `modules/services/osm.js`, `modules/ui/success.ts` | iD's |
| `localizer.addLocaleDir()`, `localizer.mergeStrings()` | `modules/core/localizer.ts` | none |
| `uiEntityEditorAddSection()`, extra sidebar sections (`{ first: true }` above the feature type, `{ afterFields: true }` after the fields) | `modules/ui/entity_editor.js` | none |
| `uiSectionPresetFieldsSetFilter()`, leaving out preset fields | `modules/ui/sections/preset_fields.js` | none |
| A field's `referenceComponent`, its own i button | `modules/ui/field.js` | iD's wiki reference |
| `uiInitSetFrame()`, lays the screen out before the map is measured | `modules/ui/init.js`, `modules/renderer/map.js` | iD's layout |
| `uiFormFieldsSetGroups()`, preset fields in groups that fold | `modules/ui/form_fields.js` | one list |
| `uiInitAddPane()`, extra panes (`{ top: true }` in a group of their own above the zoom buttons) | `modules/ui/init.js` | none |
| `uiInitHidePane()`, leaving out one of iD's panes (Preferences, Background, Map Data), which is then not built | `modules/ui/init.js` | all shown |
| `uiSectionMapFeaturesShowCounts()`, each feature group's count in view; `uiSectionMapFeaturesSetExtra()`, an app's own groups below iD's | `modules/ui/sections/map_features.js` | no counts, none |
| `uiFeatureInfoUseChips()`, a footer chip per hidden group (with an app's own) in place of one "N hidden features" link | `modules/ui/feature_info.js` | one link to Map Data |
| `features.setDisabled(keys)`, which groups are hidden in one go (the map views); `rendererFeaturesSetExtraHidden()`, features hidden beyond iD's groups | `modules/renderer/features.js` | none |
| `features.clear()` finds an entity's children by it, not by looking through all it keeps, at each step of a drag | `modules/renderer/features.js` | always on |
| Midpoints on the ways of a selected multipolygon | `modules/svg/midpoints.ts` | always on |
| `svgPick.drawless`: with the canvas drawing iD's map, iD makes no SVG but the highlights (`svgPick.keeps`, `svgPick.show`) | `modules/svg/pick.ts`, `areas.js`, `lines.js`, `points.js`, `vertices.js`, `midpoints.ts`, `labels.js`, `modules/renderer/map.js`, `modules/behavior/hover.js`, `modules/modes/select.js`, `modules/util/util.ts` | off: iD's SVG in full |
| `svgPick.apart(draw)`: iD's drawing used off the map (the Turn Restrictions field's junction), made in full and not filed for picking | `modules/svg/pick.ts`, `modules/ui/fields/restrictions.js` | as the map |
| Imagery decoded in the background and shown a few tiles to a frame; `background.follow()`, `loading()` and `retry()` | `modules/renderer/tile_layer.js`, `background.js`; no `alpha-slope5` filter in `modules/svg/defs.ts` and `css/80_app.css` | always on |
| Redraws that wait for the map to rest (`redrawAfterMove`), and one for several data tiles (`redrawSoon`) | `modules/renderer/map.js` | iD's redraw every 750 ms |
| Validation in slices of 8 ms, never while the map moves | `modules/core/validator.js`, `modules/id.ts` | always on |
| `history.kept()`, `history.forget(ids)` and its `forget` event, `graph.forget()`, `tree.forget()`: letting go of base data far from the view (`modules/core/forget.ts`, `coreForgetFarData`) | `modules/core/history.ts`, `graph.ts`, `tree.ts`, `forget.ts`, `validator.js` | iD keeps every tile |
| `osm.loadedTiles()`, `osm.forgetTiles(tileIDs, entityIDs)`: the data tiles loaded, and marking some not loaded again | `modules/services/osm.js` | none |
| `osm.readElsewhere(reader)`, where to read from when the server refuses; a `tileAnswered` event; and an expired sign-in dropped, so reading goes on without it | `modules/services/osm.js` | none |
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
| `coreValidatorAddRule()`, extra validation rules; `validator.revalidateRule(type, ids)`, a rule rerun on some features (`{ keepOthers: true }` leaves its other issues) | `modules/core/validator.js` | none |
| `behaviorDrawWaySetSnap()`, where a point being drawn on nothing settles (the snapping guides) | `modules/behavior/draw_way.js` | where the pointer is |
| `modeDragNodeSetSnap()`, the same for a node being dragged | `modules/modes/drag_node.js` | where the pointer is |
| `svgVerticesSetImportance()`, which vertices are drawn unselected | `modules/svg/vertices.js` | iD's choice |
| The pick step (`svgPick`): iD's drawing files its touch targets, and hover, select, draw and drag ask it what is under the pointer | `modules/svg/pick.ts` and iD's `svg/`, `behavior/` and `modes/` files | off: the SVG element answers |
| An `address` class on address points, which the golden screenshots leave out with the labels | `modules/svg/points.js` | unused |
| `utilSetMapLabelLocaleCodes()`: the map's labels read names in the language chosen in the Preferences pane | `modules/util/util.ts` | iD's locale |
| Search finds a feature by its `alt_name`, `old_name`, `official_name` or `short_name` too | `modules/ui/feature_list.js` | always on |
| Reversing a way keeps `destination*` values as signed | `modules/actions/reverse.ts` | always on |
| A second esbuild entry, CSS bundle and strings file | `config/`, `scripts/` | iD unchanged |
| `fas-tools` always in the icon sprite, for report pins | `scripts/build_data.js` | iD's icons |
| The build tries a dropped download again (`scripts/fetch_json.js`) | `scripts/build_data.js`, `scripts/language_names.ts` | the build fails |
| English always loaded as the last fallback, so a string a complete language lacks shows in English | `modules/core/localizer.ts` | up to the first complete language |

Lane Studio saves changesets as `created_by=LaneStudio <version>`, keeps its saved edits and preferences under a
`lanes_` prefix, and writes `none` for unmarked lanes in new `turn:lanes` keys.
