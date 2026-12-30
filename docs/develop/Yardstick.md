---
title: Yardstick
---

About 500 real junctions, each drawing scored by ten checks, so every change to the engine is measured on the same junctions.

```sh
npm run yardstick                                 # every junction: pass rates, regions, guessed turns, speed
YARDSTICK_ONLY=audit-magic npm run yardstick      # only junctions whose id has this in it (commas for more)
YARDSTICK_PICTURES=1 npm run yardstick            # and a picture of each, its failures circled and numbered
YARDSTICK_SAVE=1 npm run yardstick                # saves the figures as the baseline the next runs compare with
```

The report goes to `test/yardstick/out/report.md`, with `results.json` and the pictures. The baseline also keeps the speed
harness's times.

## The junctions

| Group | Junctions | From |
| --- | --- | --- |
| `uk` | 301 | The rendering audit's places, 22 towns and cities, 5 motorways |
| `eu` | 150 | 17 cities in nine countries |
| `world` | 50 | The United States, Canada, Australia and Japan |
| Ground truth | Any | Junctions you have checked on the ground |

They are of every type, from T junctions to turbo roundabouts and motorway merges. The list is
`test/yardstick/junctions.json`, and the data round each, as on the day it was fetched, `test/yardstick/data/<group>.json.gz`
(© OpenStreetMap contributors, [ODbL](https://www.openstreetmap.org/copyright)).

```sh
npm run yardstick:junctions -- sample             # picks the junctions again (seeded: the same each time)
npm run yardstick:junctions -- fetch              # fetches those not fetched yet; --refresh fetches them all
npm run yardstick:junctions -- truth "<line>"     # adds Ground truth lines and fetches them
```

Fetching all 501 takes an hour or two, measuring them about two minutes.

## The ten checks

| # | Check |
| --- | --- |
| 1 | Lane shapes are simple polygons, and lanes of one road never overlap |
| 2 | No gap over 0.1 m between pieces of a lane, or between a road and its junction |
| 3 | Lane edges run on smoothly across way joins: no kink over 2° beyond the ways' own bend |
| 4 | Every lane arriving at a junction has a movement; every lane leaving is fed, or starts as an added lane |
| 5 | Movements from one approach never cross |
| 6 | Movements stay on the surface, with turns a car can drive: none crosses itself, hooks back or is tighter than a 4 m radius |
| 7 | Stop and give-way lines are square to their approach within 5° and span only its lanes |
| 8 | No lane line or arrow inside a junction |
| 9 | Every arrow has a movement, and every movement follows a drawn connector or lane |
| 10 | The same data gives the same drawing, and an edit changes only what it touches |

A junction passes when it passes all ten, checked only 70 m inside the edge of its data (50 m at the audit's places). One that
never finishes drawing goes in `HANGS` in `test/yardstick/run.ts`, with why, and counts as failing.

## The other figures

| Figure | What |
| --- | --- |
| Movements with tags hidden | Lanes with `turn:lanes` or a connectivity relation, scored with those tags taken away. The weights were fitted on the UK; the rest is held back |
| Junction regions | The nodes drawn as one junction, against hand-checked labels (`regions.json`) |
| Speed | Time to draw each junction, and frame time from `npm run speed` |
| Tag coverage | Keys and tags drawn per wiki group; the rework may not draw fewer than main |
| The engine against today | Checks 1 to 9, regions, placement and folded movements, by junction type. `YARDSTICK_ENGINE=off` leaves it out |
| The lane graph | Checks 14 and 15: every arrow has a successor, and every lane can be driven |
| Routing | Checks 16 to 18: every arrow's exit has a route, each route can be driven lane by lane, and guidance picks the lanes whose arrows point there |

### Region labels

`YARDSTICK_REGIONS=propose npm run yardstick` proposes labels, with a picture of each, to check by hand. All 213 were reviewed on
16 December 2026: 127 `right`, 74 `corrected` and 12 `wrong`. A `wrong` one is left out of the score, and its `note` says why.

## Ground truth

The Report pane's **Ground truth** ([Reporting](../guide/Reporting.md#ground-truth)) copies a junction you have checked as one
line. `truth "<line>"` adds and fetches it, and its turn tags are then scored with them hidden.

## Files

| What | Where |
| --- | --- |
| Picking and fetching the junctions | `scripts/yardstick_junctions.js` |
| The run, the report and the baseline | `test/yardstick/run.ts`, `vitest.yardstick.config.ts` |
| Today's drawing as the checks see it | `test/yardstick/today.ts`, `drawing.ts` |
| The checks, regions, guessed turns, coverage, pictures | `test/yardstick/checks.ts`, `regions.ts`, `truth.ts`, `coverage.ts`, `picture.ts` |
| The checks' own tests | `test/spec/lanes/yardstick.ts` (in `npm run test:once`) |
| The Ground truth line | `modules/lanes/core/ground_truth.ts` |
