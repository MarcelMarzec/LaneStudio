/* eslint-disable no-process-env */
// Builds Lane Studio's engine (engine/, Rust) for the browser: cargo compiles it to WebAssembly, wasm-bindgen writes
// its JavaScript glue and TypeScript types to engine/pkg/, and the .wasm is copied to dist/, where the worker loads it.
// The renderer's shaders (engine/shaders/, WGSL) are checked and translated for WebGL2 into engine/pkg/shaders.js.
// `--check` runs the engine's checks instead: formatting, clippy and its tests.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const args = parseArgs({ options: { check: { type: 'boolean' } } }).values;

// Where rustup's Rust and cargo's installs are, looked in before the PATH: Homebrew's rustup is keg-only, and its `rust`,
// which can't build WebAssembly, is often on the PATH
const toolDirs = [
  process.env.CARGO_HOME && path.join(process.env.CARGO_HOME, 'bin'),
  path.join(os.homedir(), '.cargo', 'bin'),
  '/opt/homebrew/opt/rustup/bin',
  '/usr/local/opt/rustup/bin'
].filter(Boolean);
const env = { ...process.env, PATH: [...toolDirs, process.env.PATH].join(path.delimiter) };

function run(command, commandArgs, { capture = false } = {}) {
  const result = spawnSync(command, commandArgs, { cwd: 'engine', env, stdio: capture ? 'pipe' : 'inherit', encoding: 'utf8' });
  if (result.error?.code === 'ENOENT') {
    console.error(`${command} is not installed. Lane Studio's engine needs Rust: see docs/develop/Running-Locally.md`);
    process.exit(1);
  }
  if (result.status !== 0) {
    if (capture) console.error(result.stderr);
    process.exit(result.status ?? 1);
  }
  return result.stdout;
}

if (args.check) {
  run('cargo', ['fmt', '--check']);
  run('cargo', ['clippy', '--all-targets', '--', '-D', 'warnings']);
  run('cargo', ['test', '--quiet']);
} else {
  // wasm-bindgen's command line must be the same version as the crate the engine is built with
  const lock = fs.readFileSync('engine/Cargo.lock', 'utf8');
  const crateVersion = lock.match(/name = "wasm-bindgen"\nversion = "([^"]+)"/)?.[1];
  const result = spawnSync('wasm-bindgen', ['--version'], { env, encoding: 'utf8' });
  const cliVersion = result.stdout?.trim().split(' ')[1];
  if (!crateVersion || cliVersion !== crateVersion) {
    console.error(`The engine is built with wasm-bindgen ${crateVersion}; ${cliVersion ? `found ${cliVersion}` : 'none installed'}.`);
    console.error(`Install it with: cargo install wasm-bindgen-cli --version ${crateVersion} --locked`);
    process.exit(1);
  }

  run('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown', '-p', 'lane_engine_web']);
  // (without the function names, a quarter of the file: a panic's message still names its place in the source)
  run('wasm-bindgen', ['--target', 'web', '--remove-name-section', '--out-dir', 'pkg', '--out-name', 'lane_engine',
    'target/wasm32-unknown-unknown/release/lane_engine_web.wasm']);
  // the renderer's shaders, checked and translated for WebGL2: engine/pkg/shaders.js
  run('cargo', ['run', '--quiet', '-p', 'lane_shaders', '--', 'shaders', 'pkg']);
  fs.mkdirSync('dist', { recursive: true });
  fs.copyFileSync('engine/pkg/lane_engine_bg.wasm', 'dist/lane_engine_bg.wasm');
  const size = fs.statSync('dist/lane_engine_bg.wasm').size;
  console.error(`Engine built: dist/lane_engine_bg.wasm, ${(size / 1024).toFixed(0)} KB`);
}
