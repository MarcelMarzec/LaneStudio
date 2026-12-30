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

`npm start` rebuilds JavaScript, CSS and `data/lanes.yaml` on save; reload the page to see a change.

## Checks before pushing

```sh
npm run lint
npx tsc
npm run test:once                   # or npx vitest run test/spec/lanes for Lane Studio's tests only
npm run test:engine                 # the rework: the engine's formatting, clippy and Rust tests
```

Never run `npm run build:data` or `npm run all` without network: the data step deletes files when it can't download.

## Speed

```sh
npm run speed                        # times a redraw after a pan at five places and three zooms
npm run speed -- --compare ../other  # against another built checkout: fails if this one is over 10% slower
npm run speed -- --cpu 4             # as on a slower laptop
npm run speed -- --memory            # a long session: 60 junctions and back, with small budgets
```

- It drives the Chrome on this computer (`--chromium` for Playwright's own, `--browser <path>` for another) on a built
  checkout.
- The first run downloads about 50 MB into `test/speed/cache/`, so every later run draws the same data. Results go to
  `test/speed/results.json`.
- Redraws are compared by their median, the canvas by the mean of its drawing after each pan, less the slowest quarter.
  Each pan waits for the canvas to rest, so its labels are always placed afresh. A slower checkout is timed again and
  judged on both rounds.
- A measure that adds up to under 5 ms is too quick to judge: the harness says so, as it can't fail then.
- The long session fails if an edit is lost, the tile cache passes its budget (`--budget`, in MB), or frames at its first five
  junctions are more than 10% slower when it returns to them at the end.
- With no graphics card, as on GitHub, the page makes every draw call but draws no pixels.

**Check the rework** runs it on every push against the commit before, and against the last version approved at a gate
(`APPROVED` in the workflow).

## Golden screenshots

```sh
npm run golden                                           # iD's map as SVG against the GPU's: fails over 3% different
npm run golden -- --places 1 --zooms 18 --fills partial,wireframe,full
npm run golden:screens -- --out test/golden/before       # every pane, window and sidebar state, light and dark
npm run golden:screens -- --against test/golden/before   # after a change or an iD merge: which screens moved
```

Pictures and `results.json` go to `test/golden/`. `--only road,layers`, `--themes dark` and `--scale 2` narrow or sharpen the
screens. One that changed shows markup of iD's that moved under the restyle.

## Yardstick

```sh
npm run yardstick                   # the rework: today's drawing of about 500 junctions, scored by ten checks
```

The report goes to `test/yardstick/out/report.md` ([Yardstick](Yardstick.md)).

## Rust, for the engine

The rework's engine (`engine/`) is Rust, built to WebAssembly. Once:

```sh
brew install rustup                 # or the installer on rustup.rs
rustup default stable               # engine/rust-toolchain.toml adds the WebAssembly target, clippy and rustfmt
cargo install wasm-bindgen-cli --version 0.2.130 --locked
```

- The version must match `wasm-bindgen` in `engine/Cargo.lock`; the build says when it doesn't.
- Homebrew's own `rust` can't build WebAssembly. The build looks for rustup's first; for `cargo` in a terminal, add
  `export PATH="/opt/homebrew/opt/rustup/bin:$HOME/.cargo/bin:$PATH"` to `~/.zshrc`.
- `npm start` builds the engine first. After changing its Rust, run `npm run build:engine` and reload.

## Trying the wiki

`npm run wiki` shows `docs/` as the wiki, once it is set up ([The wiki](Wiki.md#try-it)).
