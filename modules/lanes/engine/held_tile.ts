/*
 * What a renderer (webgpu.ts, webgl2.ts) holds of a tile, and how a tile from the engine takes its place. While something
 * is drawn or dragged, the engine sends only the parts of a tile that changed and show (engine/worker.ts); the rest of
 * what is held stays as it is.
 */
import { FILL_WORDS, PAINT_WORDS, tileArea, type PickData, type TileArea, type TileCache } from './gpu';
import type { EngineTile, LaneTier, MapLabels } from './protocol';
import { engineLabelWords } from './words';

/** what each part of a tile takes in bytes: iD's map, each zoom tier's lanes, and the finest tier's kept for picking */
export interface TileBytes { map: number; tiers: number[]; pick: number }

/** The bytes a tile takes, a part at a time; `held`: those of the tile it is put with, for the parts it leaves out */
export function partBytes(tile: EngineTile, held?: TileBytes): TileBytes {
    const finest = tile.tiers?.[tile.tiers.length - 1];
    return {
        map: tile.keepMap ? held?.map ?? 0 : tile.segments.byteLength + (tile.map?.byteLength ?? 0) + (tile.mapLines?.byteLength ?? 0) + (tile.mapPoints?.byteLength ?? 0) +
            (tile.mapLabels ? tile.mapLabels.records.byteLength + tile.mapLabels.coords.byteLength : 0),
        tiers: (tile.tiers ?? []).map((tier, i) => (tier ? tier.fills.byteLength + tier.lines.byteLength + (tier.labels?.byteLength ?? 0) : held?.tiers[i] ?? 0)),
        // picking keeps the finest tier's triangles and the pick records on the main thread too
        pick: finest ? finest.fills.byteLength + finest.picks.byteLength : finest === null ? held?.pick ?? 0 : 0
    };
}

/** All of a tile's bytes */
export const totalBytes = ({ map, tiers, pick }: TileBytes) => tiers.reduce((sum, bytes) => sum + bytes, map + pick);

/** What a renderer holds of a tile: `B` is a buffer on its GPU */
export interface HeldTile<B> {
    tile: TileArea;
    bytes: TileBytes;
    /** the ways' lines (one instance per segment) */
    lines: B | null;
    /** the lane layer: per tier, its triangles (vertices) and its painted lines (instances) */
    tiers: HeldTier<B>[];
    /** iD's areas, a piece per instance */
    map: B | null;
    mapRuns: number[] | undefined;
    /** iD's lines, a segment per instance, in groups (layers, casings then strokes) */
    mapLines: B | null;
    lineGroups: number[] | undefined;
    /** iD's points and vertices, a record per instance, in groups (vertices, then points) */
    mapPoints: B | null;
    pointGroups: number[] | undefined;
    /** iD's labels, and its points' records (for the marker boxes labels keep clear of), placed each frame */
    labels: MapLabels | null;
    pointRecords: Float32Array | null;
    pick: PickData | null;
}

export interface HeldTier<B> { fills: B | null; under: number; over: number; underLines: B | null; lines: B | null; labels: Float32Array; text: string[] }

/** how a renderer puts a tile's numbers on its GPU, by what they are, and frees them */
export interface TileBuffers<B> {
    make(what: 'segments' | 'fills' | 'paint' | 'areas' | 'lines' | 'points', data: Float32Array): B | null;
    free(buffer: B | null): void;
}

const freeTier = <B>(buffers: TileBuffers<B>, tier: HeldTier<B>) => [tier.fills, tier.underLines, tier.lines].forEach(buffers.free);
const freeMap = <B>(buffers: TileBuffers<B>, held: HeldTile<B>) => [held.lines, held.map, held.mapLines, held.mapPoints].forEach(buffers.free);

/** Puts a tile from the engine among those held */
export function setHeldTile<B>(buffers: TileBuffers<B>, tiles: TileCache<HeldTile<B>>, tile: EngineTile, frame: number) {
    // (part of a tile let go: all of it is asked for when it is in view again)
    if (isPartial(tile) && tiles.isLetGo(tile.key)) return;
    const next = holdTile(buffers, tile, tiles.take(tile.key));
    if (next) tiles.set(tile.key, next, totalBytes(next.bytes), frame);
}

/** whether a tile leaves some of itself out, for the page to keep what it has */
const isPartial = (tile: EngineTile) => !!tile.keepMap || !!tile.tiers?.includes(null);

/** Frees all a renderer holds of a tile */
export function freeTile<B>(buffers: TileBuffers<B>, held: HeldTile<B>) {
    freeMap(buffers, held);
    for (const tier of held.tiers) freeTier(buffers, tier);
}

function holdTier<B>(buffers: TileBuffers<B>, tier: LaneTier): HeldTier<B> {
    const under = (tier.underLines ?? 0) * PAINT_WORDS;
    return {
        fills: buffers.make('fills', tier.fills), over: tier.over ?? tier.fills.length / FILL_WORDS, under: tier.under ?? 0,
        underLines: buffers.make('paint', tier.lines.subarray(0, under)), lines: buffers.make('paint', tier.lines.subarray(under)),
        labels: tier.labels ?? new Float32Array(), text: engineLabelWords(tier.labelText ?? [])
    };
}

/**
 * Puts a tile on the GPU, in place of the one held: the parts it leaves out (`keepMap`, a null tier) stay as they are,
 * the others' buffers are freed. Null when there is nothing left in it to draw.
 */
export function holdTile<B>(buffers: TileBuffers<B>, tile: EngineTile, held: HeldTile<B> | undefined): HeldTile<B> | null {
    const finest = tile.tiers?.[tile.tiers.length - 1];
    const none: HeldTier<B> = { fills: null, under: 0, over: 0, underLines: null, lines: null, labels: new Float32Array(), text: [] };
    if (held) {
        if (!tile.keepMap) freeMap(buffers, held);
        held.tiers.forEach((tier, i) => { if (tile.tiers?.[i] !== null) freeTier(buffers, tier); });
    }
    const map = tile.keepMap
        ? { lines: held?.lines ?? null, map: held?.map ?? null, mapRuns: held?.mapRuns, mapLines: held?.mapLines ?? null, lineGroups: held?.lineGroups,
            mapPoints: held?.mapPoints ?? null, pointGroups: held?.pointGroups, labels: held?.labels ?? null, pointRecords: held?.pointRecords ?? null }
        : {
            lines: buffers.make('segments', tile.segments),
            map: tile.map ? buffers.make('areas', tile.map) : null, mapRuns: tile.mapRuns,
            mapLines: tile.mapLines ? buffers.make('lines', tile.mapLines) : null, lineGroups: tile.lineGroups,
            mapPoints: tile.mapPoints ? buffers.make('points', tile.mapPoints) : null, pointGroups: tile.pointGroups,
            labels: tile.mapLabels ?? null, pointRecords: tile.mapPoints ?? null
        };
    const next: HeldTile<B> = {
        tile: tileArea(held && isPartial(tile) ? { ...tile, bounds: around(held.tile.bounds, tile.bounds) } : tile),
        bytes: partBytes(tile, held?.bytes),
        ...map,
        tiers: (tile.tiers ?? []).map((tier, i) => (tier ? holdTier(buffers, tier) : held?.tiers[i] ?? none)),
        pick: finest === null ? held?.pick ?? null : finest?.fills.length ? { origin: tile.origin, fills: finest.fills, picks: finest.picks } : null
    };
    if (next.lines || next.map || next.mapLines || next.mapPoints || next.labels || next.tiers.some(tier => tier.fills)) return next;
    freeTile(buffers, next);
    return null;
}

/** the box around two boxes */
const around = (a: TileArea['bounds'], b: TileArea['bounds']): TileArea['bounds'] =>
    [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
