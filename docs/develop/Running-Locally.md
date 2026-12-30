---
title: Running locally
---

The rework branch also needs Rust, for the engine: see [Rust](#rust-for-the-engine) first.

```sh
npm clean-install
npm run all                         # builds styles, data, icons, both apps and the site (needs network)
ID_API_CONNECTION=dev npm start     # dev OSM server only, so test edits never reach the live map
```

| URL | What |
| --- | --- |
| http://127.0.0.1:8080/lanes.html | Lane Studio |
| http://127.0.0.1:8080/ | Plain iD, for comparison (not part of the website) |

`npm start` rebuilds JavaScript, CSS and Lane Studio's strings (`data/lanes.yaml`) on save; reload the page to see a
change.

## Checks before pushing

```sh
npm run lint
npx tsc
npm run test:once                   # or npx vitest run test/spec/lanes for Lane Studio's tests only
npm run test:engine                 # the rework: the engine's formatting, clippy and Rust tests
```

Never run `npm run build:data` or `npm run all` without network access: the data step deletes files when it can't
download.

## Speed

```sh
npm run speed                       # times a redraw after a pan at five places and three zooms
npm run speed -- --compare ../other # and against another built checkout: fails if this one is over 10% slower
npm run speed -- --cpu 4            # with Chrome's 4x CPU slowdown, for a slower laptop
npm run speed -- --memory           # the long session: 60 yardstick junctions and back, the tile cache held to 16 MB
                                    # and iD's data to 40 tiles (--data); fails if an edit made at the start is lost
```

The harness drives the Chrome installed on this computer (Playwright, `--chromium` for its own) on a built checkout.
The first run fetches OpenStreetMap's data and iD's presets into `test/speed/cache/` (about 50 MB, git-ignored), so
later runs and both checkouts draw the same data; results go to `test/speed/results.json`. A checkout that comes out
slower is timed again at every view, and judged on both rounds together. The **Check the rework**
workflow runs it on each push against the commit before, and on the rework branch also against the last version
approved at a gate (`APPROVED` in the workflow), with a long session after it. Both checkouts of a view are open
together and timed in short turns, so a busy spell weighs on both. Redraws are compared by their median; the canvas, whose
frames take a few milliseconds, by the time the quickest quarter of its frames are within, so a machine's busy
moments don't count. The long session needs no network: the yardstick's data stands in for OpenStreetMap's
API. It fails if the canvas's tile cache passes its budget (`--budget`, in MB) or if frames at its first
five junctions, added up, are more than 10% slower when it returns to them at its end (timed once more before it
fails). `--browser <path>` drives another Chrome or Chromium.

On a machine with no graphics card, as GitHub's are, the harness has the page make every draw call but draw no pixels:
drawn in software, a frame holds the page up for a second or more, and no measure counts it.

## Golden screenshots

```sh
npm run golden                                   # iD's areas, lines, markers, points and vertices against the GPU's, at the speed harness's places
npm run golden -- --places 1 --zooms 18 --fills partial,wireframe,full
```

At each place, zoom and area fill it takes iD's own SVG drawing of its areas and lines and the engine's canvas drawing iD's map
alone (`LaneStudio.engine.mapOnly`, its labels left out with `labels(false)`, as iD's are) from the same view, and fails a view where more than 3% of the pixels differ
(`--threshold`, `--tolerance`). The pictures, their differences and `results.json` go to `test/golden/`
(git-ignored). It reads the speed harness's data cache, and takes `--browser <path>` as it does.

```sh
npm run golden:screens -- --out test/golden/before       # every pane, window and sidebar state, light and dark
npm run golden:screens -- --against test/golden/before   # after a change or an iD merge: which screens moved
```

The restyle reaches iD's components by their classes, so a screen that changed shows markup iD moved. `--only
road,layers` and `--themes dark` take fewer; `--scale 2` takes sharp ones to show someone.

## Yardstick

```sh
npm run yardstick                   # the rework: today's drawing of about 500 junctions, scored by ten checks
```

The report goes to `test/yardstick/out/report.md`; options, the junctions and the checks: [Yardstick](Yardstick.md).

## Rust, for the engine

The rework's engine (`engine/`) is Rust, built to WebAssembly. Once:

```sh
brew install rustup                 # or the installer on rustup.rs
rustup default stable               # engine/rust-toolchain.toml adds the WebAssembly target, clippy and rustfmt
cargo install wasm-bindgen-cli --version 0.2.130 --locked
```

- wasm-bindgen's version must match `wasm-bindgen` in `engine/Cargo.lock`; the build says which to install when not.
- The build looks for rustup's Rust and in `~/.cargo/bin` before the `PATH`, so Homebrew's `rust`, which can't build
  WebAssembly, can be installed too. For `cargo` in a terminal, add
  `export PATH="/opt/homebrew/opt/rustup/bin:$HOME/.cargo/bin:$PATH"` to `~/.zshrc`.
- `npm start` and `npm run build` build the engine first (`npm run build:engine`); after changing its Rust, run
  `npm run build:engine` and reload. The engine's tests in `test/spec/lanes/engine/` need it built.

## Trying the wiki

`npm ci --prefix wiki` once, then `npm run wiki` shows `docs/` as the wiki at `http://localhost:4321/wiki/`, and
`npm run wiki:build` builds it and checks every link ([The wiki](Wiki.md#try-it)).
