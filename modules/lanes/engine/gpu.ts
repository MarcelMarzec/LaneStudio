/*
 * The GPU renderer's common ground: what is drawn (tiles from the engine: the ways' lines, or the lane layer's meshes
 * by zoom tier) and from where (iD's projection), which tiers and tiles a view needs, the tile cache with its memory
 * budget, and picking. WebGPU (webgpu.ts) and WebGL2 (webgl2.ts) draw the same shaders, engine/shaders/*.wgsl,
 * translated for WebGL2 when the engine is built; canvas.ts picks one.
 */
import type { PatternAtlas } from './patterns';
import type { SpriteAtlas } from './sprites';
import type { EngineTile } from './protocol';

/** what the map shows: iD's projection and the canvas */
export interface LineView {
    /** iD's projection, `projection.transform()`: CSS pixels per radian of Web Mercator, and the translation */
    k: number;
    x: number;
    y: number;
    /** the canvas in CSS pixels, and device pixels per CSS pixel */
    width: number;
    height: number;
    pixelRatio: number;
}

export interface LineStyle {
    /** in CSS pixels */
    width: number;
    /** red, green, blue and alpha from 0 to 1, premultiplied by alpha */
    color: [number, number, number, number];
    /** the lane layer: shade guessed lanes */
    shade?: boolean;
    /** the lane layer: iD's area fill setting (Map Data, W), for iD's areas and the lane surfaces */
    fill?: AreaFill;
    /** the lane layer: iD's map alone, without the lanes and what goes with them */
    mapOnly?: boolean;
    /** the lane layer: the feature filter rules iD hides ([`hiddenRules`]): their areas and lines aren't drawn */
    hiddenRules?: number;
    /** the lane layer: iD's map is at its low zoom (its surface's `low-zoom` class): iD's lines are drawn thinner */
    lowZoom?: boolean;
    /** the lane layer: how its surfaces fade ([`surfaceFade`]); as they are when left out */
    fade?: [number, number];
    /** the lane layer: iD's labels (on unless false) */
    labels?: boolean;
    /** the lane layer: the pointer, outside iD's browse mode, and the features whose labels go near it (`filterLabels`) */
    labelPointer?: LabelPointer | null;
}

/** where the pointer is on the map, and whether a feature's label is hidden when it is near (iD's `filterLabels`) */
export interface LabelPointer {
    x: number;
    y: number;
    hides: (id: string) => boolean;
}

/** iD's feature filter rules (`context.features().keys()`), in its order: FEATURE_RULES in the engine's id_style.rs */
export const FEATURE_RULES = [
    'address_points', 'points', 'traffic_roads', 'service_roads', 'paths', 'buildings', 'building_parts', 'indoor',
    'landuse', 'boundaries', 'water', 'rail', 'pistes', 'aerialways', 'power', 'past_future', 'others'
];

/** What areas.wgsl reads in a draw's `width`: the rules iD hides, and whether iD's map is drawn alone (then the areas
 *  the lane layer draws itself get iD's fill too) */
export function areaFlags(style: LineStyle): number {
    return (style.hiddenRules ?? 0) + (style.mapOnly ? 1 << 17 : 0);
}

/** The rules iD hides (`context.features().hidden()`) as the bits areas.wgsl reads: an area whose every rule is hidden
 *  isn't drawn, as iD's `isHiddenFeature` */
export function hiddenRules(hidden: string[]): number {
    return hidden.reduce((bits, rule) => {
        const k = FEATURE_RULES.indexOf(rule);
        return k < 0 ? bits : bits | (1 << k);
    }, 0);
}

/** iD's area fill setting: outline (wireframe), partial or full */
export type AreaFill = 'wireframe' | 'partial' | 'full';

/**
 * How every surface is drawn at a surface opacity from 0 to 1 (Lane Studio settings): how much of its own opacity is
 * left, up to the default, and how far it is on from there to solid. `settings.surfaceOpacity()` at the default draws
 * each as its look says
 */
export function surfaceFade(opacity: number, usual: number): [number, number] {
    return [Math.min(1, opacity / usual), Math.max(0, (opacity - usual) / (1 - usual))];
}

/** what a draw's colour holds for areas.wgsl and fills.wgsl: the fade of surfaces, or none for iD's own areas */
export const fadeColour = (fade: [number, number] = [1, 0]): [number, number, number, number] => [...fade, 0, 0];

/** added to `shade` for fills.wgsl to write the surfaces' depth alone */
export const FILL_DEPTH = 2;

/** what `shade` tells areas.wgsl to draw: the outlines, partial fill, iD's wireframe outlines, or full fill */
export const AREAS_OUTLINE = 0;
export const AREAS_PARTIAL = 1;
export const AREAS_WIREFRAME = 2;
export const AREAS_FULL = 3;

export type GpuBackend = 'webgpu' | 'webgl2';

/** what one frame drew, and the tiles it wanted that the cache had let go */
export interface Drawn {
    tiles: number;
    segments: number;
    triangles: number;
    wanted: number[];
    /** whether a label is still fading: another frame is wanted soon */
    fading?: boolean;
}

export interface LineRenderer {
    readonly backend: GpuBackend;
    /** adds, replaces or (with nothing in it) removes a tile */
    setTile(tile: EngineTile): void;
    /** iD's fill patterns' pictures, a layer each, numbered as the engine numbers them (`patterns.ts`) */
    setPatterns(atlas: PatternAtlas): void;
    /** iD's pins, cones and preset icons, a layer each, numbered as the page numbers them (`sprites.ts`) */
    setSprites(atlas: SpriteAtlas): void;
    /** draws the tiles in view, clearing the canvas first: the ways' lines in `style`, or the lane layer */
    draw(view: LineView, style: LineStyle): Drawn;
    /** the lane under a point on the map, in CSS pixels, as the last frame drew it */
    pick(view: LineView, x: number, y: number): Picked | null;
    /** the tiles held and the bytes they take, on the GPU and for picking */
    held(): { tiles: number; bytes: number; segments: number; triangles: number };
    /** frees the GPU's memory; the canvas is the caller's to remove */
    destroy(): void;
}

/** where a tile is, without its lines: what the renderers keep once the lines are on the GPU */
export type TileArea = Pick<EngineTile, 'key' | 'origin' | 'bounds'>;

/* ---------- the lane layer's zoom tiers ---------- */

/** The lowest zoom of each tier (engine/crates/lane_engine/src/mesh.rs, TIER_ZOOMS) */
export const TIER_ZOOMS = [16, 18, 20];
/** the lane layer's painted lines are drawn from this zoom */
export const LANE_LINES_ZOOM = 17;
/**
 * A lane tier's fills are drawn in three passes over every tile, since a road may run into another tile: what is under
 * the roads, the roads, then what is filled over them
 */
export const FILL_PASSES = [0, 1, 2] as const;

/** Which of a tile's fill vertices one of `FILL_PASSES` draws: the first, and how many */
export function fillRange(pass: typeof FILL_PASSES[number], tier: { under: number; over: number }, total: number): [number, number] {
    const cuts = [0, Math.min(tier.under, total), Math.min(tier.over, total), total];
    return [cuts[pass], cuts[pass + 1] - cuts[pass]];
}

/** One draw of a tile's fills: its first vertex, how many, and what fills.wgsl adds to a triangle's number for its depth */
export interface FillDraw<T> {
    place: T;
    pass: typeof FILL_PASSES[number];
    first: number;
    count: number;
    order: number;
}

/** A frame's draws of fills in turn: pass by pass, each across every tile, its triangles numbered on from the last */
export function fillDraws<T>(placed: T[], tierOf: (place: T) => { under: number; over: number; total: number } | null): FillDraw<T>[] {
    const draws: FillDraw<T>[] = [];
    let drawn = 0;
    for (const pass of FILL_PASSES) {
        for (const place of placed) {
            const tier = tierOf(place);
            if (!tier) continue;
            const [first, count] = fillRange(pass, tier, tier.total);
            if (count <= 0) continue;
            draws.push({ place, pass, first, count, order: drawn - first / 3 });
            drawn += count / 3;
        }
    }
    return draws;
}

/** The first piece of one of a tile's runs of areas ([`AREA_RUNS`]), and how many */
export function areaRun(runs: number[] | undefined, run: number, total: number): [number, number] {
    if (!runs) return run ? [total, 0] : [0, total];
    return [runs.slice(0, run).reduce((a, b) => a + b, 0), runs[run]];
}

/** What one painted segment holds, in 32-bit words (engine/crates/lane_engine/src/mesh.rs, PAINT_WORDS) */
export const PAINT_WORDS = 9;

/** iD's zoom for a projection scale */
export const zoomOf = (k: number) => Math.log2(k * 2 * Math.PI / 256);

/** The tier to draw at a zoom, or null below the first (iD loads no data there) */
export function tierAt(zoom: number): number | null {
    let tier: number | null = null;
    TIER_ZOOMS.forEach((lowest, i) => {
        if (zoom >= lowest - 1e-9) tier = i;
    });
    return tier;
}

/* ---------- the tile cache ---------- */

/** what the GPU and picking hold for a lane layer tile, in bytes */
export function tileBytes(tile: EngineTile): number {
    let bytes = tile.segments.byteLength;
    for (const tier of tile.tiers ?? []) bytes += tier.fills.byteLength + tier.lines.byteLength + (tier.labels?.byteLength ?? 0);
    // picking keeps the finest tier's triangles and the pick records on the main thread too
    const finest = tile.tiers?.[tile.tiers.length - 1];
    if (finest) bytes += finest.fills.byteLength + finest.picks.byteLength;
    if (tile.map) bytes += tile.map.byteLength;
    if (tile.mapLines) bytes += tile.mapLines.byteLength;
    if (tile.mapPoints) bytes += tile.mapPoints.byteLength;
    if (tile.mapLabels) bytes += tile.mapLabels.records.byteLength + tile.mapLabels.coords.byteLength;
    return bytes;
}

/** The GPU's memory budget to start with: the plan's 300 MB for buffers, less on a phone */
export const DEFAULT_BUDGET_BYTES = 300 * 1024 * 1024;

/**
 * Tiles held for drawing, up to a budget of bytes. Each frame touches the tiles it drew; once the cache is over its
 * budget, the least recently drawn tiles not in view are let go (their GPU buffers freed) and remembered by area, so
 * a frame that needs one again can ask the engine for it.
 */
export class TileCache<T extends { tile: TileArea }> {
    private entries = new Map<number, { entry: T; bytes: number; used: number }>();
    private gone = new Map<number, TileArea>();
    private total = 0;

    constructor(private budget: number, private free: (entry: T) => void) {}

    get bytes() {
        return this.total;
    }

    get size() {
        return this.entries.size;
    }

    /** the tiles let go and not asked for again yet */
    get letGo() {
        return this.gone.size;
    }

    values(): T[] {
        return Array.from(this.entries.values(), held => held.entry);
    }

    get(key: number): T | undefined {
        return this.entries.get(key)?.entry;
    }

    /** adds or replaces a tile (counted as just drawn, so a tile asked for is not let go at once) */
    set(key: number, entry: T, bytes: number, frame: number) {
        this.delete(key);
        this.entries.set(key, { entry, bytes, used: frame });
        this.total += bytes;
    }

    /** removes a tile for good: the engine has nothing there now */
    delete(key: number) {
        this.gone.delete(key);
        const held = this.entries.get(key);
        if (!held) return;
        this.free(held.entry);
        this.total -= held.bytes;
        this.entries.delete(key);
    }

    touch(key: number, frame: number) {
        const held = this.entries.get(key);
        if (held) held.used = frame;
    }

    /** lets go of the least recently drawn tiles, none of those in `keep`, until the cache is within its budget */
    trim(keep: Set<number>) {
        if (this.total <= this.budget) return;
        const oldest = [...this.entries].filter(([key]) => !keep.has(key)).sort((a, b) => a[1].used - b[1].used);
        for (const [key, held] of oldest) {
            if (this.total <= this.budget) break;
            this.free(held.entry);
            this.total -= held.bytes;
            this.entries.delete(key);
            this.gone.set(key, held.entry.tile);
        }
    }

    /** the tiles let go that a view needs again: forgotten as let go, so each is asked for once */
    wanted(view: LineView, margin: number): number[] {
        const keys = placeTiles(Array.from(this.gone.values(), tile => ({ tile })), view, margin).map(placed => placed.entry.tile.key);
        for (const key of keys) this.gone.delete(key);
        return keys;
    }

    clear() {
        for (const key of [...this.entries.keys()]) this.delete(key);
        this.gone.clear();
    }
}

/* ---------- picking ---------- */

/** a lane as the way's tags number it: `forward:0` is the first forward lane from the left */
export interface PickedLane {
    way: string;
    ref: string;
    /** the places in the way's nodes of the piece picked: its first and last, in the way's order */
    from: number;
    to: number;
}

/** what the lane layer drew under a point: a lane, a shoulder, or a node drawn as a surface (a turning head, a bay, a mini-roundabout) */
export type Picked =
    | ({ kind: 'lane' } & PickedLane)
    | { kind: 'shoulder'; way: string; side: 'left' | 'right' }
    /**
     * a turning head's or mini-roundabout's node, or (`picture`) one drawn as a picture over the map; a direction sign's
     * (`sign`) is the road or relation it is of
     */
    | { kind: 'node'; node: string; picture?: true; sign?: { direction: 'forward' | 'backward'; lanes: boolean } };

/** what picking keeps of a tile: its corner, the finest tier's triangles and the pick records */
export interface PickData {
    origin: [number, number];
    fills: Float32Array;
    picks: Float64Array;
}

/** numbers in each pick record and words in each fill vertex (mesh.rs's PICK_NUMBERS and FILL_WORDS) */
const PICK_NUMBERS = 11;
export const FILL_WORDS = 4;
const DIRECTIONS = ['forward', 'backward', 'both_ways'];
const PICK_SHOULDER = 3;

/**
 * What is drawn under a point on screen, from the tiles' pick data: exact to the triangles drawn at the finest tier. A
 * lane lies over a shoulder or a surface.
 */
export function pickDrawn(tiles: Iterable<PickData>, view: LineView, x: number, y: number): Picked | null {
    let under: Picked | null = null;
    for (const { origin, fills, picks } of tiles) {
        // the point in the tile's own coordinates, y northwards
        const px = (x - view.x) / view.k - origin[0];
        const py = (view.y - y) / view.k - origin[1];
        for (let r = 0; r < picks.length; r += PICK_NUMBERS) {
            if (px < picks[r + 5] || py < picks[r + 6] || px > picks[r + 7] || py > picks[r + 8]) continue;
            const [id, kind, index, from, to] = picks.subarray(r, r + 5);
            if (under && kind >= PICK_SHOULDER) continue;
            const [first, count] = [picks[r + 9], picks[r + 10]];
            for (let v = first; v < first + count; v += 3) {
                const at = (i: number) => [fills[(v + i) * FILL_WORDS], fills[(v + i) * FILL_WORDS + 1]];
                if (!inTriangle(px, py, at(0), at(1), at(2))) continue;
                if (kind < PICK_SHOULDER) return { kind: 'lane', way: `w${id}`, ref: `${DIRECTIONS[kind]}:${index}`, from, to };
                under = kind === PICK_SHOULDER ? { kind: 'shoulder', way: `w${id}`, side: index ? 'right' : 'left' } : { kind: 'node', node: `n${id}` };
                break;
            }
        }
    }
    return under;
}

function inTriangle(x: number, y: number, a: number[], b: number[], c: number[]) {
    const side = (p: number[], q: number[]) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
    const [d1, d2, d3] = [side(a, b), side(b, c), side(c, a)];
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

/** a tile's area, with its lines left behind */
export const tileArea = ({ key, origin, bounds }: TileArea): TileArea => ({ key, origin, bounds });

/** the uniforms of one draw, as `struct Draw` in lines.wgsl lays them out: 12 floats, 48 bytes */
export const DRAW_FLOATS = 12;

/** A tile on screen: where its corner is, in CSS pixels */
export interface PlacedTile<T> {
    entry: T;
    origin: [number, number];
}

/**
 * The tiles whose lines can be seen, with their corners placed on screen. The corner is placed in 64-bit floats here,
 * so the GPU only adds the tile's own small coordinates to it.
 */
export function placeTiles<T extends { tile: TileArea }>(tiles: Iterable<T>, view: LineView, margin: number): PlacedTile<T>[] {
    const placed: PlacedTile<T>[] = [];
    for (const entry of tiles) {
        const { origin: [ox, oy], bounds: [minX, minY, maxX, maxY] } = entry.tile;
        const x = ox * view.k + view.x;
        const y = view.y - oy * view.k;
        // y grows northwards in Web Mercator and downwards on screen
        if (x + maxX * view.k < -margin || x + minX * view.k > view.width + margin) continue;
        if (y - minY * view.k < -margin || y - maxY * view.k > view.height + margin) continue;
        placed.push({ entry, origin: [x, y] });
    }
    return placed;
}

/** writes one draw's uniforms at `offset` (in floats) */
export function writeDraw(out: Float32Array, offset: number, origin: [number, number], view: LineView, style: LineStyle, shade?: number) {
    out.set([origin[0], origin[1], view.k, style.width, view.width, view.height, view.pixelRatio, shade ?? (style.shade ? 1 : 0), ...style.color], offset);
}

/** whether a tile has anything to draw: the ways' lines, the lane layer's finest tier, or iD's areas or lines */
export function tileHasDrawing(tile: EngineTile): boolean {
    return !!tile.segments.length || !!tile.tiers?.[tile.tiers.length - 1]?.fills.length || !!tile.map?.length || !!tile.mapLines?.length ||
        !!tile.mapPoints?.length || !!tile.mapLabels;
}

/** iD's points and vertices reach this far from their nodes, in CSS pixels: a tile is drawn for them this far out */
export const POINT_REACH = 32;

/** what map_lines.wgsl reads in a draw's `shade`: iD's low zoom, and its wireframe */
export function lineShade(style: LineStyle): number {
    return (style.lowZoom ? 1 : 0) + (style.fill === 'wireframe' ? 2 : 0);
}

/** The first segment of each of a tile's line groups, and how many it has; groups `from` to `to` (exclusive) */
export function lineGroupRanges(groups: number[] | undefined, from: number, to: number): [number, number][] {
    const out: [number, number][] = [];
    if (!groups) return out;
    let first = 0;
    for (let k = 0; k < groups.length; k++) {
        if (k >= from && k < to && groups[k]) out.push([first, groups[k]]);
        first += groups[k];
    }
    return out;
}
