import esbuild from 'esbuild';
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import envs from './envs.js';
import browserslistToEsbuild from 'browserslist-to-esbuild';
import { writeLanesStrings, watchLanesStrings } from '../scripts/build_lanes_strings.js';

let args = parseArgs({options: {
  watch: { type: 'boolean' },
  stats: { type: 'boolean' }
}}).values;

const context = await esbuild.context({
  define: envs,
  bundle: true,
  sourcemap: true,
  entryPoints: {
    iD: './modules/id.js',
    lanes: './modules/lanes/index.ts'
  },
  legalComments: 'none',
  logLevel: 'info',
  metafile: true,
  outdir: 'dist',
  target: browserslistToEsbuild(),
  loader: { '.DS_Store' : 'empty', '.swp' : 'empty' },
  treeShaking: false,
});

// the engine's worker, a module worker of its own that loads dist/lane_engine_bg.wasm (npm run build:engine)
const workerContext = await esbuild.context({
  bundle: true,
  sourcemap: true,
  entryPoints: { lane_engine_worker: './engine/worker.ts' },
  format: 'esm',
  legalComments: 'none',
  logLevel: 'info',
  outdir: 'dist',
  target: browserslistToEsbuild(),
});

// Lane Studio's strings are built with the code that reads them
writeLanesStrings();

if (args.watch) {
  watchLanesStrings();
  await Promise.all([context.watch(), workerContext.watch()]);
} else {
  const [build] = await Promise.all([context.rebuild(), workerContext.rebuild()]);
  if (args.stats) {
    fs.writeFileSync('./dist/esbuild.json', JSON.stringify(build.metafile, null, 2));
  }
  await Promise.all([context.dispose(), workerContext.dispose()]);
}
