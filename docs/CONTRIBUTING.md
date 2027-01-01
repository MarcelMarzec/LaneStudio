---
title: Contributing to Lane Studio
---

Everyone involved follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Reporting issues

**Drawn or routed wrongly**: use the editor's Report pane (the flag at the top right, [Reporting](guide/Reporting.md)).

**Anything else**: [open an issue](https://github.com/MarcelMarzec/LaneStudio/issues) with the map link or OSM ids, what you
expected and saw (a screenshot helps), the version (bottom right) and your browser.

**Not Lane Studio's**: presets go to [id-tagging-schema](https://github.com/openstreetmap/id-tagging-schema/issues), imagery to
[editor-layer-index](https://github.com/osmlab/editor-layer-index/issues), and what plain iD does too to
[iD](https://github.com/openstreetmap/iD/issues).

## Contributing code

Open an issue first for anything bigger than a fix. Start with [Running locally](develop/Running-Locally.md) and the
[Code map](develop/Code-Map.md).

| Change | Goes in |
| --- | --- |
| Lane Studio features | `modules/lanes/` (TypeScript), styles `css-lanes/`, strings `data/lanes.yaml`, tests `test/spec/lanes/` |
| The engine (the rework) | `engine/` (Rust, with its tests), the page's side in `modules/lanes/engine/`, tests `test/spec/lanes/engine/` |
| The rework's test junctions and checks | `test/yardstick/`, `scripts/yardstick_junctions.js` ([Yardstick](develop/Yardstick.md)) |
| Documents | `docs/` ([the wiki](develop/Wiki.md) is built from it); README, CLAUDE and LICENSE stay at the root |
| Website | `LanesWebsite/` |
| iD | Only small hooks that keep iD's behaviour by default |

Never edit or commit `dist/` or `dist-lanes/`.

- **Style**: TypeScript with 4-space indents, Rust as `cargo fmt` leaves it. Comments say why, and name the wiki pages for the
  tags read. Geometry is in metres (`metricFrame`).
- **Tags**: exactly as the OpenStreetMap wiki documents them, each feature with a preset search finds, and every value drawn or
  listed as not drawn. Never guess one.
- **Tests**: a fix comes with a test that fails without it. A change to the engine is also measured with
  `npm run yardstick`.

## Submitting

1. Branch from `mm/lane-studio-main`, or `mm/lane-studio-rework` for the rework.
2. Make the change with tests, and look at it in the browser, light and dark.
3. Update the documents, walkthrough, help and website it touches ([CLAUDE.md](../CLAUDE.md) lists them,
   [Writing the docs](develop/Writing-Docs.md) says how).
4. Give the commit its version and changelog section ([Releasing](RELEASING.md)).
5. Open a pull request against the branch you started from.

## Translations and licence

Lane Studio's strings (`data/lanes.yaml`) are English only; iD's come from
[Transifex](https://app.transifex.com/openstreetmap/id-editor/). Contributions are under the
[ISC License](https://opensource.org/licenses/ISC), like iD.
