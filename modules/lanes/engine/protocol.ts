/* The messages between Lane Studio and the engine's worker (engine/worker.ts). */
import type { EngineBatch } from './encode';

/** to the worker: a batch of changes, or whether to send the tiles' lines for the canvas (canvas.ts) */
export type EngineRequest =
    | { kind: 'batch'; seq: number; batch: EngineBatch }
    | { kind: 'lines'; on: boolean };

/** A tile's lines, measured from its corner (engine/crates/lane_engine/src/tiles.rs) */
export interface EngineTile {
    /** the zoom 14 tile, as `column * 2^14 + row` */
    key: number;
    /** its north-west corner in iD's Web Mercator */
    origin: [x: number, y: number];
    /** the box around its lines, from the corner: min x, min y, max x, max y */
    bounds: [number, number, number, number];
    /** x1, y1, x2, y2 for each segment; none when the tile has nothing left */
    segments: Float32Array;
}

/** from the worker */
export type EngineReply =
    | { kind: 'ready'; version: string }
    | {
        kind: 'applied';
        seq: number;
        /** the engine's counts after the batch */
        nodes: number;
        ways: number;
        /** lane roads chained from junction node to junction node, each with its reference line */
        roads: number;
        /** how many ways the batch changed */
        dirty: number;
        /** the changed ways' lengths in metres, as the engine measures them, for batches of up to 50 ways */
        lengths: [id: number, metres: number][];
        /** time spent in the engine */
        engineMs: number;
    }
    /** tiles whose lines changed, while the lines are on: all of them when they are turned on */
    | { kind: 'tiles'; seq?: number; tiles: EngineTile[]; meshMs: number }
    | { kind: 'error'; seq?: number; message: string };
