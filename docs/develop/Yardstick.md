# Yardstick

The rework's test set (plan v3, phase 1): about 500 real junctions, each drawing scored by ten checks, so every
change to the engine is measured against the same junctions and against today's drawing.

```sh
npm run yardstick                                 # every junction: pass rates, regions, guessed turns, speed
YARDSTICK_ONLY=audit-magic npm run yardstick      # only junctions whose id has this in it (commas for more)
YARDSTICK_PICTURES=1 npm run yardstick            # and a picture of each, its failures circled and numbered
YARDSTICK_SAVE=1 npm run yardstick                # saves the figures as the baseline the next runs compare with
```

The baseline also keeps the speed harness's redraw times from `test/speed/results.json` (`YARDSTICK_FRAMES=<file>` for
another run of `npm run speed`).

The report is `test/yardstick/out/report.md` (with `results.json` and the pictures; not committed). It runs in
vitest with iD loaded, so it measures exactly what the editor draws today.

## The junctions

| Group | Junctions | From |
| --- | --- | --- |
| `uk` | 301 | The rendering audit's places, Spilsby Road and Freiston Road in Boston (where connectors were drawn as hooks and loops), and junctions sampled by type in 22 towns and cities and on 5 motorways |
| `eu` | 150 | The same in 17 cities of Ireland, France, Germany, the Netherlands, Belgium, Spain, Italy, Austria and Denmark (Meppel's turbo roundabout among them) |
| `world` | 50 | Sampled in the United States, Canada, Australia and Japan |
| Ground truth | Any | Junctions you have checked on the ground, from the Report pane |

Types: `crossroads`, `crossroads_signals`, `t_junction`, `t_junction_signals`, `y_fork`, `dual_crossing`,
`channelled`, `roundabout_single`, `roundabout_multi`, `roundabout_turbo`, `mini_roundabout`, `gyratory`,
`motorway_merge`, `motorway_diverge`, `slip_road`, and the audit's `complex`, `interchange` and `stretch`.

The list is `test/yardstick/junctions.json`; the OpenStreetMap data round each one, as it was on the day it was
fetched, is `test/yardstick/data/<group>.json.gz`. Both are committed, so every checkout measures the same data. The
data is © OpenStreetMap contributors, under the [ODbL](https://www.openstreetmap.org/copyright).

```sh
npm run yardstick:junctions -- sample             # picks the junctions again (seeded: the same each time)
npm run yardstick:junctions -- fetch              # fetches those not fetched yet; --refresh fetches them all
npm run yardstick:junctions -- truth "<line>"     # adds Ground truth lines and fetches them
```

Fetching uses overpass.openstreetmap.fr, then maps.mail.ru (overpass-api.de refuses this project's address), a
place's junctions in one query; all 501 take an hour or two. Measuring them all takes about two minutes.

## The ten checks

| # | Check |
| --- | --- |
| 1 | Lane shapes are simple polygons, and lanes of one road never overlap |
| 2 | No gap over 0.1 m between pieces of a lane, or between a road and its junction |
| 3 | Lane edges run on smoothly across way joins: no kink over 2° beyond the ways' own bend |
| 4 | Every lane arriving at a junction has a movement; every lane leaving is fed, or starts as an added lane |
| 5 | Movements from one approach never cross |
| 6 | Movements stay inside the surface, with turns a car can drive: none crosses itself, turns back on its heading (over any 15 m, heading more than 100° from both that stretch's start and its end) or turns tighter than a 4 m radius |
| 7 | Stop and give-way lines are square to their approach within 5° and span only its lanes, measured where the line crosses its road |
| 8 | No lane line or arrow inside a junction |
| 9 | Every arrow has a movement, and every movement follows a drawn connector or lane |
| 10 | The same data gives the same drawing, and an edit changes only what it touches |

A junction passes when it passes all ten. Each is checked only 70 m inside the edge of the data fetched round it
(50 m at the audit's places), so every road counted is whole.

A junction today's engine never finishes drawing is listed in `HANGS` in `test/yardstick/run.ts`, with why, and counted
as failing to draw rather than run (it would stop the run); take it out once the engine is fixed. Progress, with the
memory in use, goes to `test/yardstick/out/progress.txt` as it runs.

## The other figures

| Figure | What |
| --- | --- |
| Movements with tags hidden | Each lane tagged `turn:lanes` or in a connectivity relation, scored with those tags taken away: right when the drawing's movements from it go the ways its tags say. With the engine built, the engine's movement solver is scored the same way on the lanes arriving at its junctions (`movements.ts`), the UK (its weights were fitted there) apart from Europe and the world (held back) |
| Junction regions | The nodes the drawing makes one junction, against hand-checked labels (`regions.json`), as the share of nodes in both |
| Speed | Time to draw each junction (in Node, so slower than a browser), and frame time from the speed harness ([Running locally](Running-Locally.md#speed)) |
| Tag coverage | Keys and tags drawn per wiki group ([Tag coverage](../TAGS.md)); the rework may not draw fewer than main in any group |
| Junction regions: the engine against today | With the engine built, the labelled junctions whose region the engine's solver (`regions.rs`) finds exactly beside today's drawing, and the mean overlap, by junction type: step 3a |
| Junctions: the engine against today | With the engine built, checks 4–9 on the engine's junctions (`junctions.rs`: surfaces, stop lines, a movement and connector per lane movement) beside today's, per hundred, by junction type, and the movements that fold (cross themselves or turn back on their heading) in each, with how many the engine flagged (no curve fits without folding, so drawn straight): step 3c |
| The lane graph | With the engine built, its lane graph's two tests near each junction (`graph.rs`), per hundred, by junction type: every arrow has a successor (check 14: arrows on lanes arriving there that point to no road the lane can take) and every drawn lane can be driven (check 15: lanes that lead nowhere at a junction or that nothing leads into). Today's drawing has no lane graph to compare: step 3d |
| Routing | With the engine built, checks 16 and 17 near each junction, per hundred, by junction type: every turn arrow that points to an exit has a route there through the junction (`route.rs`, for a car, or a bus where only a bus may drive the approach; turn restrictions apply, via ways included). An approach no car or bus may drive is left out: step 6a. Check 17: each route found can be driven lane by lane, the lane graph leading along it (`lane_route.rs`): step 6b. Check 18: of an approach's lanes with arrows, guidance (`guidance.rs`) picks exactly those whose `turn:lanes` arrows point to the exit, the tags taken as ground truth: step 6e |
| The new engine against today | With the engine built (`npm run build:engine`), checks 1–3 and placement for the engine's roads beside today's, per hundred, by junction type: the phase 2 gate. Both are measured alike: roads and their joins only (the engine draws no junctions until phase 3), check 3 at the join itself (`AT_THE_JOIN`), as the engine's lines curve round a bend there. `YARDSTICK_ENGINE=off` leaves it out |

### Region labels

The plan's rules join nodes into one junction when the roads' widths overlap there, the way between them is the cross
road of a dual carriageway, a link road within the junction or a turn restriction's via way, signals cluster round
them, or they are on one small roundabout; never over a bridge or through a tunnel (`test/yardstick/regions.ts`).
`YARDSTICK_REGIONS=propose npm run yardstick` proposes labels for about 200 junctions with a picture of each; they are
checked by hand in the region review, and a reviewed label is never proposed again. All 213 were reviewed on 16 December
2026: 127 `right`, 74 `corrected` and 12 `wrong`. A `wrong` label (the junction is too tangled to label, or the nodes
aren't one junction) is left out of the score; a reviewer's `note` says why.

The proposals use the plan's first rules (`regions.ts`). The engine's solver (`engine/crates/lane_engine/src/regions.rs`)
was then tuned on all the reviewed labels at once: signals join nodes up to 25 m apart with signals within 20 m, a via
way up to 25 m, a ring up to 700 m round, and a slip road is no reason of its own.

## Ground truth

The Report pane's **Ground truth** ([Reporting](../guide/Reporting.md#ground-truth)) copies a junction you have tagged
from the ground as one line: its node, where it is and the changeset that last changed it. `truth "<line>"` adds it
to `junctions.json` (`source: truth`) and fetches it; its turn tags are then scored with them hidden.

## Files

| What | Where |
| --- | --- |
| Picking and fetching the junctions | `scripts/yardstick_junctions.js` |
| The run, the report and the baseline | `test/yardstick/run.ts`, `vitest.yardstick.config.ts` |
| Today's drawing as the checks see it | `test/yardstick/today.ts`, `drawing.ts` |
| The checks, regions, guessed turns, coverage, pictures | `test/yardstick/checks.ts`, `regions.ts`, `truth.ts`, `coverage.ts`, `picture.ts` |
| The checks' own tests | `test/spec/lanes/yardstick.ts` (in `npm run test:once`) |
| The Ground truth line | `modules/lanes/core/ground_truth.ts` |
