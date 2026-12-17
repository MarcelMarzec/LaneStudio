/*
 * The engine's worker: runs Lane Studio's engine (this folder, Rust built as WebAssembly) off the main thread and applies
 * each batch of changes bridge.ts sends. Built on its own as dist/lane_engine_worker.js, a module worker, which loads
 * dist/lane_engine_bg.wasm beside it.
 *
 * While the canvas shows the engine's lines, the tiles each batch changed are sent back with their lines.
 */
import init, { Engine, engineVersion, tileOrigin } from './pkg/lane_engine.js';
import type { EngineReply, EngineRequest, EngineTile } from '../modules/lanes/engine/protocol';

const scope = globalThis as unknown as {
    postMessage(message: EngineReply, transfer?: Transferable[]): void;
    onmessage: ((event: MessageEvent<EngineRequest>) => void) | null;
};

// the page passes Lane Studio's version, so a new version's engine is fetched rather than an old one from the cache
const version = new URL(import.meta.url).searchParams.get('v');
const wasm = new URL(`lane_engine_bg.wasm${version ? `?v=${version}` : ''}`, import.meta.url);

const ready = init({ module_or_path: wasm }).then(() => {
    scope.postMessage({ kind: 'ready', version: engineVersion() });
    return new Engine();
});
ready.catch(error => scope.postMessage({ kind: 'error', message: `the engine did not load: ${error}` }));

let linesOn = false;

/** the given tiles' lines, with their corners and the box around them */
function tiles(engine: Engine, keys: ArrayLike<number>): EngineTile[] {
    return Array.from(keys, key => {
        const segments = engine.tileLines(key);
        const [x, y] = tileOrigin(key);
        let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
        for (let i = 0; i < segments.length; i += 2) {
            minX = Math.min(minX, segments[i]);
            maxX = Math.max(maxX, segments[i]);
            minY = Math.min(minY, segments[i + 1]);
            maxY = Math.max(maxY, segments[i + 1]);
        }
        return { key, origin: [x, y], bounds: [minX, minY, maxX, maxY], segments };
    });
}

function sendTiles(engine: Engine, keys: ArrayLike<number>, seq?: number) {
    const start = performance.now();
    const meshed = tiles(engine, keys);
    scope.postMessage(
        { kind: 'tiles', seq, tiles: meshed, meshMs: performance.now() - start },
        meshed.map(tile => tile.segments.buffer)
    );
}

// requests are handled in the order they came: each waits for the same promise, and its callbacks run in turn
scope.onmessage = event => {
    const request = event.data;
    ready.then(engine => {
        if (request.kind === 'lines') {
            linesOn = request.on;
            if (linesOn) sendTiles(engine, engine.allTiles());
            return;
        }
        const { seq, batch } = request;
        const start = performance.now();
        engine.apply(batch.reset, batch.nodes, batch.nodeTags, batch.ways, batch.wayTags, batch.deletedNodes, batch.deletedWays, batch.leftWays);
        const dirty = engine.takeDirty();
        // the tiles are kept up to date whether or not the lines are shown, so turning them on needs no catching up
        const changed = engine.updateTiles(dirty);
        // the roads and their reference lines, rebuilt where the batch changed them
        engine.updateRoads(dirty);
        const lengths = dirty.length <= 50 ? Array.from(dirty, (id): [number, number] => [id, engine.wayLength(id)]) : [];
        scope.postMessage({
            kind: 'applied', seq, nodes: engine.nodeCount(), ways: engine.wayCount(), roads: engine.roadCount(), dirty: dirty.length, lengths,
            engineMs: performance.now() - start
        });
        if (linesOn && changed.length) sendTiles(engine, changed, seq);
    }).catch(error => scope.postMessage({ kind: 'error', seq: request.kind === 'batch' ? request.seq : undefined, message: String(error) }));
};
