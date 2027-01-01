---
title: The engine
---

The engine turns tags into lanes, junctions and routes. It is Rust in `engine/`, built to WebAssembly and run in a web worker, so
the page stays free. Its files are in the [Code map](Code-Map.md#the-engine-engine-the-rework).

```mermaid
%% alt: The stages an edit goes through: batch, tags, roads, fit, junctions, lane graph, then meshes and routes
flowchart LR
  A[Batch] --> B[Tags]
  B --> C[Roads]
  C --> D[Fit]
  D --> E[Junctions]
  E --> F[Meshes]
  E --> G[Lane graph]
  G --> H[Routes]
```

## Keeping in step with iD

- `bridge.ts` listens to iD's history, gathers the ids that changed and sends them as one batch of flat arrays, without copying.
- Only what an edit touched is worked out again, however much is loaded: the roads at its nodes (`Arms`, `network.rs`), the
  junctions and joins they meet at (`regions.rs`, `Roads::update`), then what is drawn of both. Only their tiles are sent back,
  those in view first.
- **A tile being edited is kept in pieces** (`KeptMesh`, `mesh.rs`), one to a road and junction. Each has the stamps
  (`crate::stamp`) of what it was made from, and is made again only when one is new. `tests/kept_junctions.rs` compares it all with
  working everything out afresh.
- **One batch at a time**: edits made while the worker draws one wait and go together, so it never falls behind the pointer.
- **Parts of a tile**: while edits keep coming, a tile in view sends only what changed of it (iD's map or the lanes), for the
  zoom tier shown. The rest follows 0.3 s after they stop.
- An edit comes back in under 1 ms. `LaneStudio.engine.stats()` shows the times.

## Tags

| Step | Rule |
| --- | --- |
| Keys (`keys.rs`) | Split at colons into base key, side, direction, vehicle, `lanes` and suffix. Unknown parts are kept |
| Lists (`lists.rs`) | <code>&#124;</code> splits lanes, then `;` a list, never inside brackets. The mapper's order is never changed |
| Lanes (`lanes.rs`) | The same answers as `model/parse.ts`; tests compare the two on every road of the yardstick |
| Units (`units.rs`) | Every key becomes a number in its default unit. Spellings the wiki doesn't list are read and reported |
| Conditions (`conditional.rs`) | Rules and conditions by kind, written back as the wiki writes them, never reordered |
| Opening hours (`hours.rs`) | Checked and evaluated, with the holidays the page gives, as a worldwide list would make the download larger |
| Region profiles (`profile.rs`) | A country's widths, paint, road number plates and signs, holding only what differs from its family's and the world's |

## Roads

1. **Chain** (`network.rs`): ways are joined from junction to junction, whatever their tags. A change of lanes is a section of one
   road, not a join.
2. **Reference line** (`reference.rs`): each corner becomes an arc of half the road's width, within half the width of every
   node.
3. **Lanes** (`layout.rs`): count, widths and `placement` for each way.
4. **Fit** (`fit.rs`): a section with `placement` stays put. The rest move across to meet their neighbours (least squares
   over the lane edges). What still differs eases over up to 30 m, never faster than 1 m across in 8 (`meet`), also past
   a junction (`carry`, `Roads::line_up`). Lanes are matched by count, arrows, merges or placement.
5. **Mapped areas** (`area_measure` in `fit.rs`): every metre, a carriageway area's outline replaces the outer lane edges. Where
   it opens out into a junction, the road stops there and the corner's kerb follows the area (`mapped_kerb` in `dressing.rs`).
6. **Suggest placement**: a way the fit moved off the middle is offered a `placement` tag in Issues, never written by
   itself.

## Junctions

1. **Regions** (`regions.rs`): nodes are one junction when their roads' widths overlap, or a dual carriageway, turn restriction,
   cluster of signals or small roundabout joins them. The rules are tuned on all hand-checked labels at once, never for one
   junction.
2. **Movements** (`movements.rs`): each approach's lanes are shared over the exits it may reach, left to right so none cross. The
   order of trust is `type=connectivity`, then `turn:lanes`, then the signs over the lanes, then the cheapest guess, marked as
   one.
3. **Geometry** (`junctions.rs`): the mouth where each road stops, and a connector per movement along the roads inside, from
   the lanes as the roads lay them (`Across`). One that
   would fold is drawn straight and flagged. Only Connect draws connectors.
4. **Dressing** (`dressing.rs`): the surface, the kerbs and pavements round its corners, the dividers across it and round a
   roundabout, and the stop lines.
5. **Lane graph** (`graph.rs`): every lane of every section, and what it leads into. A second after edits stop, its checks go to
   the Issues pane's **Lane graph** rule.

## Meshes

- A tile's mesh holds lanes, painted lines, labels and a pick record per lane. What lies under roads is drawn before any
  tile's lanes, and what is painted over them after.
- **One table of looks** (`surfaces.rs`): the colour and texture (`Look`) of every lane, path, area, building and piece of ground.
  Every fill goes through `push_look`, `push_fill` or `push_band` (`mesh.rs`).
- **Overlaps don't darken**: a first pass writes only depth, so a pixel shows the surface on top, faded by Surface opacity.
- **Lines are in screen pixels** (`Dash::px`, negative numbers), the same in every country. `paint.wgsl` sets dashes to the nearest
  whole zoom, so zooming within a tier never meshes again. Mapped markings with a `width` stay in metres.
- **The region's profile** gives lines' colours, how many a give way has, sign tables and road number plates.
- **Signs and painted symbols** are labels whose words name a picture (`GB:616||`, `maki-bench||`). `sign_table.ts` says which
  picture each country's code has. Colours reach the GPU as whole numbers, since Safari changes some sent as floats.
- **A thing drawn as itself gets no badge**: barriers and stop lines (`crossings.rs`), and what stands on track or in water
  (`fixtures.rs`). A row of trees has no line of its own: the same picture as a tree alone, again and again.
- `why.rs` says where each lane's count, direction, width, arrows and position came from, for the Why pane.

## Routes

| Step | How |
| --- | --- |
| By road (`route.rs`) | A* over stretches of road, so every turn can be refused by a restriction. Access, limits, barriers and one-way tags apply to the vehicle, at the departure time |
| From A to B by lane (`lane_search.rs`) | A* from lane to lane, carrying each restriction part way along. Falls back to the roads on foot, by bicycle, or where lanes lead nowhere near |
| Lanes along a route (`lane_route.rs`) | The cheapest lanes working back from the destination, never changing lane over a solid line, and the line drawn along them |
| Guidance (`guidance.rs`) | A step at each junction: the turn, the road, the lanes to use, and why other ways out are refused |
| From a lane (`lane_routes.rs`) | Every way on, for the Route mode. `LaneGraph::lead_on` first links lanes past driveways and out of roads inside a junction |
| Transit lines (`route_lines.rs`) | Lines sharing a street are ordered to cross as little as possible |

Drawing and routing use the same movements, so they agree.

## Editing on the model

| Edit | How |
| --- | --- |
| Connect lanes (`connect.rs`) | Plans the change first: the turn's arrow where that is enough, otherwise a `type=connectivity` relation. A U-turn or banned turn is refused, with why |
| Turn restrictions | The same, adding or deleting a `type=restriction` relation |
| Section roundabout (`actions/section_roundabout.ts`) | Splits the ring at its arms and keeps every relation through it right |
| Width (`ui/width_on_map.ts`) | Handles on the lane edges as drawn, writing `width:lanes` (near an end, `width:lanes:start` or `:end`), and `placement` where the way line then sits elsewhere |

The page writes each plan as one iD action, so one undo takes it back.
