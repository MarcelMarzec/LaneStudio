/*
 * The engine's worker: runs Lane Studio's engine (this folder, Rust built as WebAssembly) off the main thread and applies
 * each batch of changes bridge.ts sends. Built on its own as dist/lane_engine_worker.js, a module worker, which loads
 * dist/lane_engine_bg.wasm beside it.
 */
import init, { Engine, engineVersion } from './pkg/lane_engine.js';
import type { EngineReply, EngineRequest } from '../modules/lanes/engine/protocol';

const scope = globalThis as unknown as {
    postMessage(message: EngineReply): void;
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

// batches are applied in the order they came: each waits for the same promise, and its callbacks run in turn
scope.onmessage = event => {
    const { seq, batch } = event.data;
    ready.then(engine => {
        const start = performance.now();
        engine.apply(batch.reset, batch.nodes, batch.nodeTags, batch.ways, batch.wayTags, batch.deletedNodes, batch.deletedWays);
        const dirty = engine.takeDirty();
        const lengths = dirty.length <= 50 ? Array.from(dirty, (id): [number, number] => [id, engine.wayLength(id)]) : [];
        scope.postMessage({
            kind: 'applied', seq, nodes: engine.nodeCount(), ways: engine.wayCount(), dirty: dirty.length, lengths,
            engineMs: performance.now() - start
        });
    }).catch(error => scope.postMessage({ kind: 'error', seq, message: String(error) }));
};
