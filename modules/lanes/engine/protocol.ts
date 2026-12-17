/* The messages between Lane Studio and the engine's worker (engine/worker.ts). */
import type { EngineBatch } from './encode';

/** what the canvas shows: the engine's copy of every way as a line (phase 0), or the lane layer (step 2d) */
export type EngineLayer = 'lines' | 'lanes';

/**
 * to the worker: a batch of changes, which layer's tiles to send for the canvas (canvas.ts; none when it is off), or
 * tiles to send again that the canvas's cache let go
 */
export type EngineRequest =
    | { kind: 'batch'; seq: number; batch: EngineBatch }
    | { kind: 'layer'; layer: EngineLayer | null }
    | { kind: 'tiles'; keys: number[] };

/** A lane layer tile's mesh for one zoom tier (engine/crates/lane_engine/src/mesh.rs) */
export interface LaneTier {
    /** triangles: x, y and the colour's four bytes, for each vertex */
    fills: Float32Array;
    /** the lanes' edges: x1, y1, x2, y2 for each segment */
    lines: Float32Array;
    /** for each lane: way, direction (0 forward, 1 backward, 2 both ways), index, box, first vertex, vertex count */
    picks: Float64Array;
}

/** A tile's lines, measured from its corner (engine/crates/lane_engine/src/tiles.rs) */
export interface EngineTile {
    /** the zoom 14 tile, as `column * 2^14 + row` */
    key: number;
    /** its north-west corner in iD's Web Mercator */
    origin: [x: number, y: number];
    /** the box around what it draws, from the corner: min x, min y, max x, max y */
    bounds: [number, number, number, number];
    /** the ways' lines: x1, y1, x2, y2 for each segment; none in the lane layer, or when the tile has nothing left */
    segments: Float32Array;
    /** the lane layer: the tile's mesh for each zoom tier; none when it has nothing left */
    tiers?: LaneTier[];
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
    /** tiles of the layer shown that changed: all of them when it is turned on, and those asked for again */
    | { kind: 'tiles'; seq?: number; tiles: EngineTile[]; meshMs: number }
    | { kind: 'error'; seq?: number; message: string };
