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
    | { kind: 'tiles'; keys: number[] }
    /** why a lane is drawn as it is (`ref` as `forward:0`) */
    | { kind: 'why'; id: number; way: number; ref: string }
    /** what the lane graph's checks find (engine/crates/lane_engine/src/graph.rs) */
    | { kind: 'checks' };

/**
 * one thing the lane graph shows is wrong: an arrow pointing to no road (`arrow_nowhere`), a lane leading nowhere at a
 * junction (`lane_nowhere`) or that nothing leads into (`lane_from_nowhere`), or a connectivity relation the junction
 * can't follow (`connectivity_syntax`, `connectivity_from_lane`, `connectivity_to_lane`, `connectivity_banned`)
 */
export interface LaneGraphCheck {
    code: string;
    /** the lane's way, its direction (`forward`, `backward`, `both_ways`) and place from the left */
    way?: number;
    direction?: string;
    index?: number;
    /** the junction node */
    node?: number;
    arrow?: string;
    relation?: number;
}

/** one reason a lane is drawn as it is (engine/crates/lane_engine/src/why.rs) */
export interface LaneReason {
    topic: 'lanes' | 'direction' | 'width' | 'turns' | 'position' | 'tag';
    text: string;
    /** the tag it was read from, as key=value (several separated by commas) */
    tag: string | null;
    guess: boolean;
}

/** A lane layer tile's mesh for one zoom tier (engine/crates/lane_engine/src/mesh.rs) */
export interface LaneTier {
    /** triangles: x, y, the colour's four bytes and 1 for a guessed lane (else 0), for each vertex */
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
    | { kind: 'why'; id: number; reasons: LaneReason[] | null }
    | { kind: 'checks'; checks: LaneGraphCheck[]; ms: number }
    | { kind: 'error'; seq?: number; message: string };
