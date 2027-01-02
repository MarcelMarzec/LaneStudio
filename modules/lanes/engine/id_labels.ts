/*
 * iD's labels on the GPU (plan step 7c): the labels of iD's map placed as iD's `svgLabels` places them, every frame.
 * The engine gives each tile's candidates (engine/crates/lane_engine/src/map_labels.rs: what is labelled, its words
 * in the language chosen, its place in iD's label stack); here they are placed by priority, each kept only where its
 * collision boxes overlap none kept before and lie on the map, as iD does: point and vertex markers first, then a
 * line's words along its middle (or 45 %, 55 % … of the way), an area's icon and words at its centroid, a point's
 * words beside it, and an address point's house number in its shield (from zoom 18, as the plan asks). Unlike iD, a
 * street of many ways has its name every NAME_REPEAT_PX, not on each of them.
 *
 * They are drawn with the lane labels' glyphs (text.ts): iD's 12 px bold words (10 px beside points) in #333 with a
 * 2.5 px white halo, the halos of every label first so one label's halo never covers another's words. Area icons
 * and address shields are signed-distance fields in the same atlas, drawn from iD's own symbols and shapes.
 */
import { localizer } from '../../core/localizer';
import type { LabelPointer, LineView } from './gpu';
import { MAP_LABEL_WORDS, POINT_WORDS, type MapLabels } from './protocol';
import { spriteName, symbolMarkup } from './sprites';
import { ATLAS_SIZE, CUTOFF, GLYPH_PX, halfBox, RADIUS, Still, textWidth, VertexList, type Glyph, type GlyphAtlas, type LabelFrame, type PlacedLabel, type Raster } from './text';

/** A tile's labels and its points (for iD's marker boxes), where its corner is on screen */
export interface TileMapLabels {
    origin: [number, number];
    labels?: MapLabels;
    points?: Float32Array;
}

export interface MapLabelOptions {
    view: LineView;
    zoom: number;
    /** iD's wireframe: no point labels, no area icons */
    wireframe: boolean;
    /** the feature filter rules iD hides (`hiddenRules` in gpu.ts) */
    hidden: number;
    /** the lane layer is drawn too: labels it shows its own way are left out */
    lanes: boolean;
    /** right-to-left text: point labels go to the left of their nodes */
    rtl?: boolean;
    /** outside browse mode, labels near the pointer are placed but not shown, so what is under them can be reached */
    pointer?: LabelPointer;
    /** the lane layer's labels, drawn over iD's, and how far the map has moved since they were placed: iD's keep clear */
    over?: { labels: PlacedLabel[]; offset: [number, number] };
}

/** a label placed: words along a path, words at a point, an area's icon, or an address point's shield */
export type PlacedMapLabel =
    | { kind: 'path'; text: string; size: number; path: [number, number][] }
    | { kind: 'text'; text: string; size: number; x: number; y: number; anchor: 'start' | 'middle' | 'end' }
    | { kind: 'icon'; icon: string; x: number; y: number }
    | { kind: 'shield'; x: number; y: number; width: number };

// map_labels.rs: the kinds of label, and the flag of one the lane layer shows its own way
const LINE = 0;
const AREA = 1;
const POINT_LABEL = 2;
const VERTEX_LABEL = 3;
const LANES_SKIP = 1;
/** the lane layer paints a parking space's number in it from this zoom, up to this many letters (`markings.rs`) */
const PAINTED_ZOOM = 20;
const PAINTED_LETTERS = 8;
// map_points.rs: a record's kind, and a node's flags
const VERTEX = 0;
const TAGGED = 1;
const ENDPOINT = 2;
const CONNECTED = 4;
const POINT = 128;
const DIRECTIONS = 256;
const ADDRESS = 1024;

/** iD's area icons are 17 pixels square, with 2 pixels to the words below */
const ICON_PX = 17;
/** an address point's words fit in this many pixels (`svgLabels`), and its house number shows from this zoom (plan 7c) */
const ADDRESS_TEXT_PX = 36;
const ADDRESS_ZOOM = 18;
/** % along a line to try its words at, in turn (`svgLabels`) */
const LINE_OFFSETS = [50, 45, 55, 40, 60, 35, 65, 30, 70, 25, 75, 20, 80, 15, 85, 10, 90, 5, 95];

const hiddenBy = (rules: number, hidden: number) => rules !== 0 && (rules & ~hidden) === 0;

type Box = [number, number, number, number];

/**
 * Kept boxes in a grid of cells over the map, so a test looks at its neighbours only (iD keeps them in an R-tree). A box
 * is only ever tested where it lies on the map, so the parts of kept ones outside it don't matter
 */
class Boxes {
    private static CELL = 64;
    private cells: (Box[] | undefined)[] = [];
    private columns: number;
    private rows: number;

    constructor(width: number, height: number) {
        this.columns = Math.floor(width / Boxes.CELL) + 1;
        this.rows = Math.floor(height / Boxes.CELL) + 1;
    }

    private column = (x: number) => Math.max(0, Math.min(this.columns - 1, Math.floor(x / Boxes.CELL)));
    private row = (y: number) => Math.max(0, Math.min(this.rows - 1, Math.floor(y / Boxes.CELL)));

    collides(b: Box): boolean {
        const [x0, y0, x1, y1] = [this.column(b[0]), this.row(b[1]), this.column(b[2]), this.row(b[3])];
        for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) {
                const list = this.cells[y * this.columns + x];
                if (!list) continue;
                for (const o of list) if (o[0] <= b[2] && b[0] <= o[2] && o[1] <= b[3] && b[1] <= o[3]) return true;
            }
        }
        return false;
    }

    insert(b: Box) {
        const [x0, y0, x1, y1] = [this.column(b[0]), this.row(b[1]), this.column(b[2]), this.row(b[3])];
        for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) {
                const cell = y * this.columns + x;
                const list = this.cells[cell];
                if (list) list.push(b);
                else this.cells[cell] = [b];
            }
        }
    }
}

/** a tile's labels by their place in iD's label stack, worked out once for each tile */
const tileStacks = new WeakMap<Float32Array, Map<number, number[]>>();
function stacksOf(records: Float32Array): Map<number, number[]> {
    let stacks = tileStacks.get(records);
    if (!stacks) {
        stacks = new Map();
        for (let i = 0; (i + 1) * MAP_LABEL_WORDS <= records.length; i++) {
            const stack = records[i * MAP_LABEL_WORDS + 1];
            const list = stacks.get(stack);
            if (list) list.push(i);
            else stacks.set(stack, [i]);
        }
        tileStacks.set(records, stacks);
    }
    return stacks;
}

/** the same name along a street's ways again only this far from where it is already written, in pixels */
export const NAME_REPEAT_PX = 600;

/** what there is to know of a tile's lines to pass one over without laying its words out: each one's length and box, in the tile's radians */
const LINE_WORDS = 5;
const tileLines = new WeakMap<Float32Array, Float32Array>();
function linesOf(records: Float32Array, coords: Float32Array): Float32Array {
    let lines = tileLines.get(records);
    if (!lines) {
        lines = new Float32Array(records.length / MAP_LABEL_WORDS * LINE_WORDS);
        for (let o = 0, at = 0; o < records.length; o += MAP_LABEL_WORDS, at += LINE_WORDS) {
            if (records[o] !== LINE) continue;
            let [length, x0, y0, x1, y1] = [0, Infinity, Infinity, -Infinity, -Infinity];
            for (let k = records[o + 8]; k < records[o + 8] + records[o + 9]; k++) {
                const x = coords[2 * k], y = coords[2 * k + 1];
                if (k > records[o + 8]) length += Math.sqrt((x - coords[2 * k - 2]) ** 2 + (y - coords[2 * k - 1]) ** 2);
                x0 = Math.min(x0, x); y0 = Math.min(y0, y);
                x1 = Math.max(x1, x); y1 = Math.max(y1, y);
            }
            lines.set([length, x0, y0, x1, y1], at);
        }
        tileLines.set(records, lines);
    }
    return lines;
}

/**
 * The order the labels of these tiles are placed in, as pairs of a tile's place in the list and a label's in the tile:
 * by stack, a stack's longest lines first, so that a street's name stays put as the map moves (what isn't a line has no
 * length). Kept from frame to frame, as the same tiles are drawn over and over.
 */
let lastOrder: { records: Float32Array[]; order: Uint32Array } | null = null;
function placingOrder(tiles: NonNullable<TileMapLabels['labels']>[]): Uint32Array {
    if (lastOrder && lastOrder.records.length === tiles.length && tiles.every((tile, i) => tile.records === lastOrder!.records[i])) return lastOrder.order;
    const all: { tile: number; i: number; stack: number; length: number }[] = [];
    tiles.forEach(({ records, coords }, tile) => {
        const lines = linesOf(records, coords);
        for (const [stack, labels] of stacksOf(records)) for (const i of labels) all.push({ tile, i, stack, length: lines[i * LINE_WORDS] });
    });
    all.sort((a, b) => a.stack - b.stack || b.length - a.length);
    const order = new Uint32Array(all.length * 2);
    all.forEach(({ tile, i }, n) => order.set([tile, i], 2 * n));
    lastOrder = { records: tiles.map(tile => tile.records), order };
    return order;
}

// (these run for every line's name on every frame, and `Math.hypot` takes many times as long as a square root)
const length = (a: [number, number], b: [number, number]) => Math.sqrt((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2);

/** how far along a path each of its points is */
function distancesAlong(points: [number, number][]): number[] {
    const along = [0];
    for (let i = 1; i < points.length; i++) along.push(along[i - 1] + length(points[i - 1], points[i]));
    return along;
}

/** the part of a path from one distance along it to another (iD's `subpath`), where `along` is `distancesAlong` it */
function subpath(points: [number, number][], along: number[], from: number, to: number): [number, number][] {
    const result: [number, number][] = [];
    const at = (i: number, distance: number): [number, number] => {
        const [a, b] = [points[i - 1], points[i]];
        const portion = (distance - along[i - 1]) / (along[i] - along[i - 1] || 1);
        return [a[0] + portion * (b[0] - a[0]), a[1] + portion * (b[1] - a[1])];
    };
    let i = 1;
    while (i < points.length && along[i] < from) i++;
    if (i < points.length) result.push(at(i, from));
    while (i < points.length && along[i] < to) result.push(points[i++]);
    if (i < points.length) result.push(at(i, to));
    return result;
}

/** iD's words read left to right: a path running leftwards (or turning back) is reversed */
function reversed(p: [number, number][]): boolean {
    const angle = Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]);
    return !(p[0][0] < p[p.length - 1][0] && angle < Math.PI / 2 && angle > -Math.PI / 2);
}

/** a label's words cut to fit `max` pixels, with an ellipsis (an address point's, as `svgLabels`) */
function truncated(text: string, size: number, max: number, width: (text: string, size: number) => number): [string, number] {
    let w = width(text, size);
    const chars = [...text];
    let n = chars.length - 1;
    while (w > max && n > 0) {
        text = `${chars.slice(0, n--).join('')}…`;
        w = width(text, size);
    }
    return [text, w];
}

/**
 * The labels iD would draw in this view, as it places them: marker boxes round its points and interesting vertices,
 * then each label in label stack order, kept where its boxes overlap nothing kept and lie on the map
 */
export function placeMapLabels(tiles: TileMapLabels[], options: MapLabelOptions, width: (text: string, size: number) => number): PlacedMapLabel[] {
    const { view, zoom, wireframe, hidden, lanes } = options;
    const [w, h] = [view.width, view.height];
    const drawn = new Boxes(w, h);
    const onMap = (b: Box) => b[0] >= 0 && b[1] >= 0 && b[2] <= w && b[3] <= h;
    const tryInsert = (boxes: Box[]) => {
        for (const b of boxes) if (!onMap(b) || drawn.collides(b)) return false;
        for (const b of boxes) drawn.insert(b);
        return true;
    };
    const screen = (tile: TileMapLabels, x: number, y: number): [number, number] => [tile.origin[0] + x * view.k, tile.origin[1] - y * view.k];

    for (const label of options.over?.labels ?? []) {
        // (2 pixels of overlap don't show, and a bus stop's name starts that near its own sign)
        const [halfW, halfH] = halfBox(label).map(half => half - 2);
        const [x, y] = [label.x + options.over!.offset[0], label.y + options.over!.offset[1]];
        if (x + halfW >= 0 && y + halfH >= 0 && x - halfW <= w && y - halfH <= h) drawn.insert([x - halfW, y - halfH, x + halfW, y + halfH]);
    }

    // iD's marker boxes: 10 pixels round each point and interesting vertex, and 20 more above a pin
    for (const tile of tiles) {
        const p = tile.points;
        if (!p) continue;
        for (let o = 0; o + POINT_WORDS <= p.length; o += POINT_WORDS) {
            if (p[o + 2] !== VERTEX) continue;
            const flags = p[o + 5];
            if (flags & ADDRESS || hiddenBy(p[o + 6], hidden)) continue;
            const [x, y] = screen(tile, p[o], p[o + 1]);
            if (x < -10 || y < -10 || x > w + 10 || y > h + 30) continue;
            const isPoint = (flags & POINT) !== 0;
            if (!isPoint && !(flags & (TAGGED | ENDPOINT | CONNECTED))) continue;
            const pin = isPoint && !wireframe && !(zoom >= 18 && flags & DIRECTIONS);
            drawn.insert([x - 10, y - 10 - (pin ? 20 : 0), x + 10, y + 10]);
        }
    }

    // the candidates in label stack order (in each place, tile by tile as the engine lists them)
    // iD's `filterLabels`: a label whose boxes come within 20 pixels of the pointer is hidden, if its feature's is
    const pointer = options.pointer;
    const near = pointer && [pointer.x - 20, pointer.y - 20, pointer.x + 20, pointer.y + 20];
    let id = '';
    const nearPointer = (boxes: Box[]) => !!near && boxes.some(b => b[0] <= near[2] && near[0] <= b[2] && b[1] <= near[3] && near[1] <= b[3]) &&
        pointer.hides(id);
    const labelled = tiles.filter(tile => tile.labels);

    const placed: PlacedMapLabel[] = [];
    const rtl = options.rtl ?? false;

    // a point's or vertex's words beside it, or an address point's in its shield
    const pointLabel = (tile: TileMapLabels, r: Float32Array, o: number, text: string, size: number) => {
        const kind = r[o];
        // no point labels in wireframe, no vertex labels below zoom 17 (vertices have no icons there)
        if (wireframe || !text) return;
        const flags = r[o + 5];
        const asVertex = kind === VERTEX_LABEL || (zoom >= 18 && (flags & DIRECTIONS) !== 0);
        if (asVertex && zoom < 17) return;
        const isAddress = (flags & ADDRESS) !== 0;
        if (isAddress && zoom < ADDRESS_ZOOM) return;
        const [nx, ny] = screen(tile, r[o + 3], r[o + 4]);
        // (its words would lie off the map, where none are shown)
        if (nx < -20 || ny < -20 || nx > w + 20 || ny > h + 20) return;
        let textWidthPx = width(text, size);
        if (isAddress) [text, textWidthPx] = truncated(text, size, ADDRESS_TEXT_PX, width);
        const padding = 2;
        if (isAddress && !asVertex) {
            const [x, y] = [nx, ny + 1];
            const box: Box = [x - textWidthPx / 2 - padding, y - size / 2 - padding, x + textWidthPx / 2 + padding, y + size / 2 + padding];
            if (tryInsert([box]) && !nearPointer([box])) {
                // the shield is the address point's marker, as wide as its words allow (`svgPoints`)
                placed.push({ kind: 'shield', x: nx, y: ny, width: Math.min(34, Math.max(10, textWidthPx)) + 8 });
                placed.push({ kind: 'text', text, size, x, y, anchor: 'middle' });
            }
            return;
        }
        const x = nx + (rtl ? -15 : 15), y = ny + (asVertex ? 0 : -12);
        const box: Box = rtl
            ? [x - textWidthPx - padding, y - size / 2 - padding, x + padding, y + size / 2 + padding]
            : [x - padding, y - size / 2 - padding, x + textWidthPx + padding, y + size / 2 + padding];
        const marker: Box = [nx - 10, ny - (asVertex ? 10 : 30), nx + 10, ny + 10];
        if (tryInsert([box]) && !nearPointer([box, marker])) placed.push({ kind: 'text', text, size, x, y, anchor: rtl ? 'end' : 'start' });
    };

    // where each line's name is written already
    const written = new Map<string, [number, number][]>();
    // a line's words along it, in its middle or as near as they fit, unless the same name is near
    const lineLabel = (tile: TileMapLabels, r: Float32Array, c: Float32Array, o: number, text: string, size: number) => {
        if (!text) return;
        const lines = linesOf(r, c), at = o / MAP_LABEL_WORDS * LINE_WORDS;
        const [x0, y1] = screen(tile, lines[at + 1], lines[at + 2]), [x1, y0] = screen(tile, lines[at + 3], lines[at + 4]);
        // (nowhere on the map: the words would fit nowhere)
        if (x1 < 0 || y1 < 0 || x0 > w || y0 > h) return;
        const textWidthPx = width(text, size);
        // (a pixel over, for what single floats lose: the same is asked of its true length below)
        if (lines[at] * view.k < textWidthPx + 19) return;
        // the same name is near all of it
        const same = written.get(text);
        if (same?.some(([x, y]) => Math.max(x - x0, x1 - x) ** 2 + Math.max(y - y0, y1 - y) ** 2 < NAME_REPEAT_PX ** 2)) return;
        const first = r[o + 8], count = r[o + 9];
        const points: [number, number][] = [];
        for (let k = first; k < first + count; k++) points.push(screen(tile, c[2 * k], c[2 * k + 1]));
        const along = distancesAlong(points);
        const total = along[along.length - 1];
        if (total < textWidthPx + 20) return;
        for (const offset of LINE_OFFSETS) {
            const start = offset / 100 * total - textWidthPx / 2;
            if (start < 0 || start + textWidthPx > total) continue;
            let sub = subpath(points, along, start, start + textWidthPx);
            if (sub.length < 2 || sub.every(p => p[0] < 0 || p[1] < 0 || p[0] > w || p[1] > h)) continue;
            const [middle] = subpath(points, along, start + textWidthPx / 2, start + textWidthPx / 2);
            if (same?.some(near => length(near, middle) < NAME_REPEAT_PX)) continue;
            if (reversed(sub)) sub = sub.reverse();
            // small collision boxes along the words
            const boxes: Box[] = [];
            const half = (size + 2) / 2, pad = 3;
            for (let j = 0; j < sub.length - 1; j++) {
                const [a, b] = [sub[j], sub[j + 1]];
                const num = Math.max(1, Math.floor(length(a, b) / half / 2));
                for (let n = 0; n < num; n++) {
                    const px = a[0] + n / num * (b[0] - a[0]), py = a[1] + n / num * (b[1] - a[1]);
                    boxes.push([px - half - pad, py - half - pad, px + half + pad, py + half + pad]);
                }
            }
            if (tryInsert(boxes)) {
                if (same) same.push(middle);
                else written.set(text, [middle]);
                if (!nearPointer(boxes)) placed.push({ kind: 'path', text, size, path: sub });
                return;
            }
        }
    };

    // an area's icon at its centroid, its words below (or its words alone there)
    const areaLabel = (tile: TileMapLabels, r: Float32Array, o: number, text: string, size: number) => {
        const areaWidth = r[o + 5] * view.k;
        if (areaWidth < 20) return;
        const [cx, cy] = screen(tile, r[o + 3], r[o + 4]);
        if (cx < 0 || cy < 0 || cx > w || cy > h) return;
        const icon = r[o + 6] ? spriteName(r[o + 6]) : '';
        const skipIcon = lanes && (r[o + 10] & LANES_SKIP) !== 0;
        // (a parking space's number is painted in it from there on, `markings.rs`)
        if (skipIcon && zoom >= PAINTED_ZOOM && text.length <= PAINTED_LETTERS) text = '';
        const textWidthPx = text ? width(text, size) : 0;
        const padding = 2;
        const addLabel = (dy: number) => {
            if (!text || areaWidth < textWidthPx + 20) return;
            const y = cy + dy;
            const box: Box = [cx - textWidthPx / 2 - padding, y - size / 2 - padding, cx + textWidthPx / 2 + padding, y + size / 2 + padding];
            if (tryInsert([box]) && !nearPointer([box])) {
                placed.push({ kind: 'text', text, size, x: cx, y, anchor: 'middle' });
            }
        };
        if (!icon) {
            addLabel(0);
            return;
        }
        const [ix, iy] = [cx - ICON_PX / 2, cy - ICON_PX / 2];
        const iconBox: Box = [ix, iy, ix + ICON_PX, iy + ICON_PX];
        if (tryInsert([iconBox])) {
            if (!wireframe && !skipIcon && !nearPointer([iconBox])) placed.push({ kind: 'icon', icon, x: ix, y: iy });
            addLabel(ICON_PX + padding);
        }
    };

    const place = (tile: TileMapLabels, i: number) => {
        const { records: r, coords: c, text: words, ids } = tile.labels!;
        const o = i * MAP_LABEL_WORDS;
        const kind = r[o];
        if (hiddenBy(r[o + 7], hidden)) return;
        if (lanes && r[o + 10] & LANES_SKIP && kind !== AREA) return;
        id = ids?.[i] ?? '';
        const text = words[i] ?? '';
        if (kind === POINT_LABEL || kind === VERTEX_LABEL) pointLabel(tile, r, o, text, r[o + 2]);
        else if (kind === LINE) lineLabel(tile, r, c, o, text, r[o + 2]);
        else if (kind === AREA) areaLabel(tile, r, o, text, r[o + 2]);
    };
    const order = placingOrder(labelled.map(tile => tile.labels!));
    for (let n = 0; n < order.length; n += 2) place(labelled[order[n]], order[n + 1]);
    return placed;
}

/* ---------- drawing ---------- */

// iD's label look (css/20_map.css): #333 words, a white halo 5 pixels wide at 70 %; area icons #222 at 80 % with a
// #999 halo 2 pixels wide at 60 %; an address point's shield white with a 1 pixel #444 edge (as its points)
const TEXT_FILL = 0xff333333;
const TEXT_HALO = Math.round(0.7 * 255) * 2 ** 24 + 0xffffff;
const ICON_FILL = Math.round(0.8 * 255) * 2 ** 24 + 0x222222;
const ICON_HALO = Math.round(0.6 * 255) * 2 ** 24 + 0x999999;
const SHIELD_FILL = 0xffffffff;
const SHIELD_EDGE = 0xff444444;
/** pictures (icons, shields) are made at this many texels per pixel */
const PICTURE_SCALE = 2;
const PICTURE_PAD = 8;
/** where the middle of the words sits, below the line through them (iD's `dominant-baseline: middle`) */
const MIDDLE = 0.27;

/** where an edge `px` pixels outside a glyph's (inside, for less than 0) falls in its field, at a text size */
function edgeAt(px: number, texelsPerPixel: number): number {
    return 1 - CUTOFF - px * texelsPerPixel / RADIUS;
}

/** a colour as text.wgsl reads it: its four bytes, red first, as one number (`VertexList.add`) */
function bytesOf(argb: number): number {
    const a = Math.floor(argb / 2 ** 24) & 0xff, r = (argb >> 16) & 0xff, g = (argb >> 8) & 0xff, b = argb & 0xff;
    return (r | (g << 8) | (b << 16) | (a << 24)) >>> 0;
}

/** an address point's shield (iD's marker path in `svgPoints`), `width` pixels wide and 16 high */
function shieldPath(width: number): string {
    const w = width;
    return `M ${w - 3.5} 0 a 3.5 3.5 0 0 0 3.5 3.5 l 0 9 a 3.5 3.5 0 0 0 -3.5 3.5 l -${w - 7} 0 a 3.5 3.5 0 0 0 -3.5 -3.5 l 0 -9 a 3.5 3.5 0 0 0 3.5 -3.5 z`;
}

/** a canvas to draw pictures on */
function canvas2d(width: number, height: number) {
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height)
        : typeof document !== 'undefined' ? Object.assign(document.createElement('canvas'), { width, height }) : null;
    return c?.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null | undefined;
}

/** a picture's alpha as a raster for the atlas, from a 2D canvas */
function rasterOf(context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, width: number, height: number): Raster {
    const data = context.getImageData(0, 0, width, height).data;
    const alpha = new Uint8ClampedArray(width * height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = data[4 * i + 3];
    return { alpha, width, height, left: -PICTURE_PAD, top: PICTURE_PAD, advance: 0 };
}

/**
 * The pictures labels use, as signed-distance fields in the glyph atlas: area icons (drawn from iD's symbols, which
 * load as an image, so an icon is ready a frame or two after it is first asked for) and address shields
 */
export class LabelPictures {
    private rasters = new Map<string, Raster | null | 'loading'>();
    /** how many have loaded, as labels placed before one did lack it */
    made = 0;

    constructor(private atlas: GlyphAtlas, private ready: () => void = () => pictureListener?.(),
        private root: Document | null = typeof document !== 'undefined' ? document : null) {}

    /** an icon's glyph, or null while it loads (or if it won't) */
    icon(name: string): Glyph | null {
        const key = `\u0000icon:${name}`;
        const raster = this.rasters.get(key);
        if (raster === undefined) this.load(key, name);
        if (!raster || raster === 'loading') return null;
        return this.atlas.picture(key, raster);
    }

    /** an address shield's glyph, `width` pixels wide */
    shield(width: number): Glyph | null {
        const w = Math.round(width);
        const key = `\u0000shield:${w}`;
        let raster = this.rasters.get(key);
        if (raster === undefined) {
            const [pw, ph] = [(w + 1) * PICTURE_SCALE + 2 * PICTURE_PAD, 17 * PICTURE_SCALE + 2 * PICTURE_PAD];
            const context = canvas2d(pw, ph);
            raster = null;
            if (context && typeof Path2D !== 'undefined') {
                context.translate(PICTURE_PAD + 0.5 * PICTURE_SCALE, PICTURE_PAD + 0.5 * PICTURE_SCALE);
                context.scale(PICTURE_SCALE, PICTURE_SCALE);
                context.fill(new Path2D(shieldPath(w)));
                raster = rasterOf(context, pw, ph);
            }
            this.rasters.set(key, raster);
        }
        return raster && raster !== 'loading' ? this.atlas.picture(key, raster) : null;
    }

    private load(key: string, name: string) {
        this.rasters.set(key, 'loading');
        const markup = this.root ? symbolMarkup(name, this.root, ICON_PX * PICTURE_SCALE) : null;
        if (!markup || typeof Image === 'undefined') {
            this.rasters.set(key, null);
            return;
        }
        const size = ICON_PX * PICTURE_SCALE + 2 * PICTURE_PAD;
        const image = new Image();
        image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
            `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${size}" height="${size}"><g transform="translate(${PICTURE_PAD}, ${PICTURE_PAD})">${markup}</g></svg>`)}`;
        image.decode().then(() => {
            this.made++;
            const context = canvas2d(size, size);
            if (!context) throw new Error('no canvas');
            context.drawImage(image, 0, 0, size, size);
            this.rasters.set(key, rasterOf(context, size, size));
            this.ready();
        }).catch(() => this.rasters.set(key, null));
    }
}

/**
 * The triangles of iD's labels (`TEXT_WORDS` a vertex): every label's halo first, then shields, icons and words.
 * Halos are drawn with the stencil so where two overlap they are drawn once, as one SVG stroke is: the count of halo
 * vertices is returned with them.
 */
export function mapLabelVertices(placed: PlacedMapLabel[], atlas: GlyphAtlas, pictures: LabelPictures): { vertices: Float32Array; halos: number } {
    const halos = new VertexList();
    const fills = new VertexList();
    const none = 0;
    const quad = (out: VertexList, corners: [number, number][], g: Glyph, fill: number, halo: number, fillEdge: number, haloEdge: number) =>
        out.quad(corners, [g.x / ATLAS_SIZE, g.y / ATLAS_SIZE, (g.x + g.width) / ATLAS_SIZE, (g.y + g.height) / ATLAS_SIZE], fill, halo, fillEdge, haloEdge);
    const textFill = bytesOf(TEXT_FILL), textHalo = bytesOf(TEXT_HALO);
    // a glyph's words, its halo and its fill, at `at` (its pen, on the baseline) turned by `angle`
    const glyph = (g: Glyph, size: number, x: number, y: number, angle: number) => {
        if (!g.width || !g.height) return;
        const scale = size / GLYPH_PX;
        const cos = Math.cos(angle), sin = Math.sin(angle);
        const at = (dx: number, dy: number): [number, number] => [x + dx * cos - dy * sin, y + dx * sin + dy * cos];
        const x0 = g.left * scale, y0 = -g.top * scale, x1 = x0 + g.width * scale, y1 = y0 + g.height * scale;
        const corners = [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
        const texels = 1 / scale;
        quad(halos, corners, g, none, textHalo, 1, edgeAt(2.5, texels));
        quad(fills, corners, g, textFill, none, edgeAt(0, texels), 0);
    };
    for (const label of placed) {
        if (label.kind === 'text') {
            const total = textWidth(atlas, label.text, label.size);
            let pen = label.x - (label.anchor === 'middle' ? total / 2 : label.anchor === 'end' ? total : 0);
            const scale = label.size / GLYPH_PX;
            for (const char of label.text) {
                const g = atlas.glyph(char);
                if (!g) continue;
                glyph(g, label.size, pen, label.y + MIDDLE * label.size, 0);
                pen += g.advance * scale;
            }
        } else if (label.kind === 'path') {
            // each glyph at its middle's place along the path, turned with it (as an SVG textPath)
            const path = label.path;
            const lengths = distancesAlong(path);
            const total = lengths[lengths.length - 1];
            const scale = label.size / GLYPH_PX;
            let pen = (total - textWidth(atlas, label.text, label.size)) / 2;
            let segment = 1;
            for (const char of label.text) {
                const g = atlas.glyph(char);
                if (!g) continue;
                const advance = g.advance * scale;
                const middle = pen + advance / 2;
                while (segment < path.length - 1 && lengths[segment] < middle) segment++;
                const [a, b] = [path[segment - 1], path[segment]];
                const span = lengths[segment] - lengths[segment - 1] || 1;
                const t = (middle - lengths[segment - 1]) / span;
                const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
                const [mx, my] = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
                // from the glyph's middle back to its pen, and down to the baseline
                const [dx, dy] = [-advance / 2, MIDDLE * label.size];
                glyph(g, label.size, mx + dx * Math.cos(angle) - dy * Math.sin(angle), my + dx * Math.sin(angle) + dy * Math.cos(angle), angle);
                pen += advance;
            }
        } else if (label.kind === 'icon') {
            const g = pictures.icon(label.icon);
            if (!g) continue;
            const s = 1 / PICTURE_SCALE;
            const [x0, y0] = [label.x - PICTURE_PAD * s, label.y - PICTURE_PAD * s];
            const [x1, y1] = [x0 + g.width * s, y0 + g.height * s];
            const corners: [number, number][] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
            quad(halos, corners, g, none, bytesOf(ICON_HALO), 1, edgeAt(1, PICTURE_SCALE));
            quad(fills, corners, g, bytesOf(ICON_FILL), none, edgeAt(0, PICTURE_SCALE), 0);
        } else {
            const g = pictures.shield(label.width);
            if (!g) continue;
            const s = 1 / PICTURE_SCALE;
            // (the shield's path starts half a pixel in, its edge drawn half inside and half outside it)
            const [x0, y0] = [label.x - label.width / 2 - PICTURE_PAD * s - 0.5, label.y - 8 - PICTURE_PAD * s - 0.5];
            const [x1, y1] = [x0 + g.width * s, y0 + g.height * s];
            const corners: [number, number][] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
            quad(fills, corners, g, bytesOf(SHIELD_FILL), bytesOf(SHIELD_EDGE), edgeAt(-0.5, PICTURE_SCALE), edgeAt(0.5, PICTURE_SCALE));
        }
    }
    return { vertices: halos.followedBy(fills), halos: halos.count };
}

/** called when a label's picture (an area icon) has loaded, so the map is drawn again with it */
let pictureListener: (() => void) | null = null;
export function onLabelPicture(listener: (() => void) | null) {
    pictureListener = listener;
}

/** iD's labels of a frame, placed and as triangles */
export class MapLabelLayer {
    readonly pictures: LabelPictures;
    private last: { still: Still; vertices: Float32Array; halos: number } | null = null;

    constructor(readonly atlas: GlyphAtlas) {
        this.pictures = new LabelPictures(atlas);
    }

    /** The frame's labels: the last frame's, moved with the map, while `Still` allows, else placed again */
    frame(tiles: TileMapLabels[], options: MapLabelOptions, now = performance.now()): LabelFrame & { halos: number } {
        const look = () => [options.wireframe, options.hidden, options.lanes, this.atlas.generation, this.pictures.made].join();
        const content = [options.over?.labels, ...tiles.flatMap(tile => [tile.labels, tile.points])];
        const offset = this.last?.still.offset(options.view, look(), options.pointer ? null : content, now);
        if (this.last && offset) {
            const { vertices, halos } = this.last;
            return { vertices, halos, offset, stale: offset[0] !== 0 || offset[1] !== 0 };
        }
        const placed = placeMapLabels(tiles, { rtl: localizer.textDirection() === 'rtl', ...options },
            (text, size) => textWidth(this.atlas, text, size));
        const made = mapLabelVertices(placed, this.atlas, this.pictures);
        this.last = { still: new Still(options.view, look(), content, now), ...made };
        return { ...made, offset: [0, 0], stale: false };
    }
}
