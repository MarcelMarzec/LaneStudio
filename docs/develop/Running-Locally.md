# Running locally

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

## Rust, for the engine

The rework's engine (`engine/`) is Rust, built to WebAssembly. Once:

```sh
brew install rustup                 # or the installer on rustup.rs
rustup default stable               # engine/rust-toolchain.toml adds the WebAssembly target, clippy and rustfmt
cargo install wasm-bindgen-cli --version 0.2.130 --locked
```

- wasm-bindgen's version must match `wasm-bindgen` in `engine/Cargo.lock`; the build says which to install when not.
- Homebrew's rustup isn't on the `PATH`; the build finds it and `~/.cargo/bin` anyway. For `cargo` in a terminal, add
  `export PATH="/opt/homebrew/opt/rustup/bin:$HOME/.cargo/bin:$PATH"` to `~/.zshrc`.
- `npm start` and `npm run build` build the engine first (`npm run build:engine`); after changing its Rust, run
  `npm run build:engine` and reload. The engine's tests in `test/spec/lanes/engine/` need it built.

## Trying the wiki

```sh
node scripts/build_wiki.js <folder>
```

writes the wiki's pages from `docs/` into a folder (see [Releasing](../RELEASING.md#the-wiki)).
