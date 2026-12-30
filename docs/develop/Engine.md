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
- Only what an edit touched is worked out again, and only its tiles are sent back, those in view first.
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
| Region profiles (`profile.rs`) | A country's widths, paint, shields and signs, holding only what differs from its family's and the world's |

## Roads

1. **Chain** (`network.rs`): ways are joined from junction to junction, whatever their tags. A change of lanes is a section of one
   road, not a join.
2. **Reference line** (`reference.rs`): each corner becomes an arc of half the road's width, within half the width of every
   node.
3. **Lanes** (`layout.rs`): count, widths and `placement` for each way.
4. **Fit** (`fit.rs`): a section with `placement` stays put. The rest move across the road to meet their neighbours (least
   squares over the lane edges), and what still differs eases over up to 30 m. Lanes that carry on are matched by count, arrows or
   placement.
5. **Suggest placement**: a way the fit moved off the middle is offered a `placement` tag in Issues, never written by
   itself.

## Junctions

1. **Regions** (`regions.rs`): nodes are one junction when their roads' widths overlap, or a dual carriageway, turn restriction,
   cluster of signals or small roundabout joins them. The rules are tuned on all hand-checked labels at once, never for one
   junction.
2. **Movements** (`movements.rs`): each approach's lanes are shared over the exits it may reach, left to right so none cross. The
   order of trust is `type=connectivity`, then `turn:lanes`, then the cheapest guess, marked as one.
3. **Geometry** (`junctions.rs`): the mouth where each road stops, the surface joining them, stop lines, and a connector per
   movement along the roads inside. One that would fold is drawn straight and flagged.
4. **Lane graph** (`graph.rs`): every lane of every section, and what it leads into. A second after edits stop, its checks go to
   the Issues pane's **Lane graph** rule.

## Meshes

- A tile's mesh holds lanes, painted lines, labels and a pick record per lane. What lies under roads is drawn before any
  tile's lanes, and what is painted over them after.
- Line widths and dashes are in metres and measured along the line, so zooming within a tier never meshes again.
- Every line and sign comes from the region's profile. A region without one gets plain lines.
- `why.rs` says where each lane's count, direction, width, arrows and position came from, for the Why pane.

## Routes

| Step | How |
| --- | --- |
| By road (`route.rs`) | A* over stretches of road, so every turn can be refused by a restriction. Access, limits, barriers and one-way tags apply to the vehicle, at the departure time |
| By lane (`lane_route.rs`) | The cheapest lanes working back from the destination, never changing lane over a solid line |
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
| Width (`ui/width_on_map.ts`) | Handles on the lane edges as drawn, writing `width:lanes`, and `placement` where the way line then sits elsewhere |

The page writes each plan as one iD action, so one undo takes it back.
