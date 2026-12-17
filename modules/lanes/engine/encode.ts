/*
 * The engine's batches: iD's nodes and ways as numbers in flat arrays and tags in one string, the format
 * `engine/crates/lane_engine/src/batch.rs` reads, so a batch reaches the worker and WebAssembly in a few copies
 * whatever its size.
 *
 * - `nodes`: `id, lon, lat` for each node; `ways`: `id, n, node id × n` for each way.
 * - `nodeTags`, `wayTags`: one part per node or way, in the same order, joined by U+0002; a part is
 *   `key U+0001 value U+0001 …`, empty for no tags.
 * - `deletedNodes`, `deletedWays`: ids.
 * - `leftWays`: the ids of the batch's ways in left-hand traffic (the rest keep right).
 *
 * Ids are iD's without their letter: `n123` is 123 and a new node `n-1` is -1. Relations come later.
 */
import type { OsmEntity } from '../../osm';
import type { osmWay } from '../../osm/way';

export interface EngineBatch {
    /** forget everything first (iD's history was reset or restored) */
    reset: boolean;
    nodes: Float64Array;
    nodeTags: string;
    ways: Float64Array;
    wayTags: string;
    deletedNodes: Float64Array;
    deletedWays: Float64Array;
    leftWays: Float64Array;
}

const PAIR = '\u0001';
const PART = '\u0002';
// OSM data can't hold these control characters; an edit typed in iD could, so they are dropped
const clean = (text: string) => text.replaceAll(PAIR, '').replaceAll(PART, '');

/** an id without its letter: `w-3` is -3 */
export const engineId = (id: string) => Number(id.slice(1));

export const encodeTags = (tags: Record<string, string>) =>
    Object.entries(tags).map(([key, value]) => `${clean(key)}${PAIR}${clean(value)}`).join(PAIR);

/**
 * A batch of the given nodes and ways (others are left out) and the ids of deleted ones; `driveLeft` says which ways
 * are in left-hand traffic
 */
export function encodeBatch(entities: Iterable<OsmEntity>, deletedIds: Iterable<string> = [], reset = false,
    driveLeft: (way: osmWay) => boolean = () => false): EngineBatch {
    const nodes: number[] = [];
    const nodeTags: string[] = [];
    const ways: number[] = [];
    const wayTags: string[] = [];
    const leftWays: number[] = [];
    for (const entity of entities) {
        if (entity.type === 'node') {
            if (!entity.loc) continue;
            nodes.push(engineId(entity.id), entity.loc[0], entity.loc[1]);
            nodeTags.push(encodeTags(entity.tags));
        } else if (entity.type === 'way') {
            ways.push(engineId(entity.id), entity.nodes.length);
            for (const node of entity.nodes) ways.push(engineId(node));
            wayTags.push(encodeTags(entity.tags));
            if (driveLeft(entity)) leftWays.push(engineId(entity.id));
        }
    }
    const deletedNodes: number[] = [];
    const deletedWays: number[] = [];
    for (const id of deletedIds) {
        if (id[0] === 'n') deletedNodes.push(engineId(id));
        else if (id[0] === 'w') deletedWays.push(engineId(id));
    }
    return {
        reset,
        nodes: Float64Array.from(nodes),
        nodeTags: nodeTags.join(PART),
        ways: Float64Array.from(ways),
        wayTags: wayTags.join(PART),
        deletedNodes: Float64Array.from(deletedNodes),
        deletedWays: Float64Array.from(deletedWays),
        leftWays: Float64Array.from(leftWays)
    };
}

/** The arrays a batch carries, for postMessage to hand over rather than copy */
export const batchBuffers = (batch: EngineBatch): ArrayBuffer[] =>
    [batch.nodes, batch.ways, batch.deletedNodes, batch.deletedWays, batch.leftWays].map(array => array.buffer as ArrayBuffer);
