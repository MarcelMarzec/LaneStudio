/*
 * Lane Studio hook: the pick step (Lane Studio rework, plan step 7d). iD's behaviours find what is under the pointer
 * by reading the SVG element there: its touch targets (`.layer-touch`), and its area fills where a mode lets them be
 * clicked. With iD's map drawn on the GPU, that SVG goes, so iD's drawing code also files every target and fill it
 * draws here, with the same data joins (a partial redraw keeps what it doesn't touch), and `svgPickEvent` answers the
 * behaviours instead of the DOM: the same datum the SVG element would carry, from the same shapes (a way's target 12 px
 * wide, a vertex's circle, a point's box, a fill's band inside its edge or its whole area), topmost first as the SVG
 * stacks them. Nothing is filed, and the DOM answers as before, until Lane Studio turns it on (`svgPick.enable`).
 */
import type { coreGraph } from '../core/graph';

type Loc = [number, number];
type Point = [number, number];

/** a target's or fill's shape: a circle or box round a node, a way's line, or an area */
export type PickShape =
    | { kind: 'circle'; loc: Loc; r: number }
    | { kind: 'rect'; loc: Loc; x: number; y: number; width: number; height: number }
    | { kind: 'line'; coords: Loc[] }
    | { kind: 'fill'; rings: Loc[][]; band: number; area: number };

/** the touch layer's groups, bottom to top, and the area fills below them all */
export type PickGroup = 'fills' | 'areas' | 'lines' | 'points';
const GROUP_RANK: Record<PickGroup, number> = { fills: 0, areas: 1, lines: 2, points: 3 };

interface Entry {
    key: string;
    datum: any;
    shape: PickShape;
    classes: string;
    /** its place in its group's stacking (later on top) */
    order: number;
}

interface Projected {
    entry: Entry;
    group: PickGroup;
    box: [number, number, number, number];
    /** a line's pieces, or an area's rings, on screen */
    points?: Point[][];
    /** the rectangle iD clips an area's fill to */
    clip?: [number, number, number, number];
    at?: Point;
}

export interface PickResult {
    /** the datum the SVG element would carry (null: nothing there) */
    datum: any;
    /** the element's classes, for a behaviour that only takes some targets (`behaviorDrag.selector`) */
    classes: string;
    /** a touch target, an area's fill, or something Lane Studio draws (`PickContext.drawn`) */
    rank: 'touch' | 'fill' | 'drawn';
    /** the SVG group it would be in */
    group: PickGroup | 'drawn';
}

export interface PickContext {
    projection: (loc: Loc) => Point;
    /** the projection's transform, to tell when the shapes on screen must be worked out again */
    transform: () => { k: number; x: number; y: number };
    /** the pointer on the map, in pixels, and the map's size */
    mouse: (event: Event) => Point | null;
    dimensions: () => [number, number];
    /** the projection's clip extent: iD clips lines 5 px past it and area fills 65 px (svgPath) */
    clipExtent: () => [[number, number], [number, number]];
    /** iD's pointer type: the width of a way's target depends on it */
    pointer: () => string;
    /** the area fill setting, and whether the mode lets fills be clicked */
    fill: () => 'wireframe' | 'partial' | 'full';
    fillsClickable: () => boolean;
    /** whether touch targets take the pointer (Lane Studio's Paint, Marking and Sign tools step them aside) */
    touchAllowed?: () => boolean;
    /**
     * whether an area's fill takes the pointer, by its entity and classes (Lane Studio leaves places' fills out):
     * `whole` anywhere inside it, whatever iD's area fill setting shows
     */
    fillAllowed?: (entity: any, classes: string) => boolean | 'whole';
    /**
     * what Lane Studio's lane layer draws under a point (a lane, a shoulder, a turning head): over the area fills and
     * under the touch targets, its datum with the feature a click selects as `properties.entity`
     */
    drawn?: (p: Point) => any;
    /** the picture of a node Lane Studio draws there (a sign, a bench), over the lines iD draws: a point's own acts as its pin */
    pictured?: (p: Point) => PickResult | null;
}

const CELL = 64;

/** what a datum stands for: the entity a target, a drawn lane or a midpoint is of, or null for a note or nothing */
function entityOf(datum: any): any {
    const entity = datum?.properties?.entity ?? datum;
    return entity && ['node', 'way', 'relation', 'midpoint'].includes(entity.type) && entity.id ? entity : null;
}

function distanceToSegment(p: Point, a: Point, b: Point): number {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const length2 = dx * dx + dy * dy;
    const t = length2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length2)) : 0;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** whether a point is inside rings by the even-odd rule (iD's area fills' `fill-rule`) */
function inside(p: Point, rings: Point[][]): boolean {
    let crossings = false;
    for (const ring of rings) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [xi, yi] = ring[i], [xj, yj] = ring[j];
            if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) crossings = !crossings;
        }
    }
    return crossings;
}

/**
 * Whether a point is on a stroke along rings, `half` wide each side, with the miter joins SVG draws at its corners
 * (miter limit 4, past which a corner is bevelled): iD's partial fill is such a stroke, clipped to the area
 */
function onBand(p: Point, rings: Point[][], half: number): boolean {
    for (const ring of rings) {
        for (let i = 1; i < ring.length; i++) if (distanceToSegment(p, ring[i - 1], ring[i]) <= half) return true;
        const closed = ring.length > 3 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
        const last = closed ? ring.length - 1 : ring.length;
        for (let i = closed ? 0 : 1; i < (closed ? last : last - 1); i++) {
            const v = ring[i];
            const prev = ring[i === 0 ? last - 1 : i - 1], next = ring[i + 1];
            if (Math.hypot(p[0] - v[0], p[1] - v[1]) > half * 4) continue;
            const l1 = Math.hypot(v[0] - prev[0], v[1] - prev[1]), l2 = Math.hypot(next[0] - v[0], next[1] - v[1]);
            if (!l1 || !l2) continue;
            const d1: Point = [(v[0] - prev[0]) / l1, (v[1] - prev[1]) / l1], d2: Point = [(next[0] - v[0]) / l2, (next[1] - v[1]) / l2];
            const cross = d1[0] * d2[1] - d1[1] * d2[0];
            if (Math.abs(cross) < 1e-9) continue;
            // the join is on the outside of the turn
            const side = cross > 0 ? 1 : -1;
            const n1: Point = [d1[1] * side, -d1[0] * side], n2: Point = [d2[1] * side, -d2[0] * side];
            const a: Point = [v[0] + n1[0] * half, v[1] + n1[1] * half], b: Point = [v[0] + n2[0] * half, v[1] + n2[1] * half];
            const ratio = 1 / Math.sqrt(Math.max(1e-12, (1 + d1[0] * d2[0] + d1[1] * d2[1]) / 2));
            let join: Point[] = [v, a, b, v];
            if (ratio <= 4) {
                const mx = n1[0] + n2[0], my = n1[1] + n2[1], ml = Math.hypot(mx, my);
                join = [v, a, [v[0] + mx / ml * half * ratio, v[1] + my / ml * half * ratio], b, v];
            }
            if (inside(p, [join])) return true;
        }
    }
    return false;
}

/** a line's segments inside a rectangle, each cut at its edge (Liang–Barsky), as iD's paths are clipped */
function clipLine(line: Point[], [x0, y0, x1, y1]: [number, number, number, number]): Point[][] {
    const pieces: Point[][] = [];
    for (let i = 1; i < line.length; i++) {
        const [ax, ay] = line[i - 1], [bx, by] = line[i];
        const dx = bx - ax, dy = by - ay;
        let t0 = 0, t1 = 1;
        const edges: [number, number][] = [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]];
        let inRect = true;
        for (const [p, q] of edges) {
            if (p === 0) {
                if (q < 0) inRect = false;
            } else {
                const r = q / p;
                if (p < 0) t0 = Math.max(t0, r);
                else t1 = Math.min(t1, r);
            }
        }
        if (inRect && t0 <= t1) pieces.push([[ax + t0 * dx, ay + t0 * dy], [ax + t1 * dx, ay + t1 * dy]]);
    }
    return pieces;
}

/** The targets and fills iD draws, kept as its SVG keeps them, and what is under a point of the map */
export class PickIndex {
    private sets = new Map<string, { group: PickGroup; entries: Map<string, Entry> }>();
    private counter = 0;
    private grid: Map<number, Projected[]> | null = null;
    private gridFor = '';

    /** whether anything is filed */
    get size(): number {
        let n = 0;
        for (const set of this.sets.values()) n += set.entries.size;
        return n;
    }

    /**
     * Files a draw's targets as d3's data join keeps its elements (`selectAll(selector).filter(filter).data(data, key)`):
     * those the filter takes and the data leaves out go, the data's are added (on top) or updated (in place). With
     * `reorder`, those in the data are restacked in its order, as `selection.order()` does.
     */
    join<T>(selector: string, group: PickGroup, data: T[], key: (d: T) => string,
        shape: (d: T, old: PickShape | undefined) => PickShape | null, filter: (d: T) => boolean,
        classes: string | ((d: T) => string), reorder = false) {
        const classesOf = typeof classes === 'string' ? () => classes : classes;
        let set = this.sets.get(selector);
        if (!set) {
            set = { group, entries: new Map() };
            this.sets.set(selector, set);
        }
        const keep = new Set(data.map(key));
        for (const [k, entry] of set.entries) {
            if (!keep.has(k) && filter(entry.datum)) set.entries.delete(k);
        }
        // d3 puts an added element just before the next element of the data it already had, or last when there is none
        let stack: Entry[] | null = null;
        const before = (entry: Entry, anchor: Entry) => this.putBefore(stack ??= this.stack(group), entry, anchor);
        const added: Entry[] = [];
        let next: Entry | null = null;
        for (let i = data.length - 1; i >= 0; i--) {
            const d = data[i];
            const k = key(d);
            const old = set.entries.get(k);
            const s = shape(d, old?.shape);
            if (!s) {
                set.entries.delete(k);
                stack = null;
            } else if (old) {
                Object.assign(old, { datum: d, shape: s, classes: classesOf(d) });
                next = old;
            } else {
                const entry: Entry = { key: k, datum: d, shape: s, classes: classesOf(d), order: NaN };
                set.entries.set(k, entry);
                if (next) {
                    before(entry, next);
                    next = entry;
                } else {
                    added.push(entry);
                }
            }
        }
        for (let i = added.length - 1; i >= 0; i--) {
            added[i].order = ++this.counter;
            (stack as Entry[] | null)?.push(added[i]);
        }
        if (reorder) {
            // as `selection.order()`: going back through the data, an element not before the next is put just before it
            const entries = data.map(d => set.entries.get(key(d))).filter((e): e is Entry => !!e);
            for (let i = entries.length - 2; i >= 0; i--) {
                if (!(entries[i].order < entries[i + 1].order)) before(entries[i], entries[i + 1]);
            }
        }
        this.grid = null;
    }

    /** a group's targets as their SVG parent holds them, bottom to top */
    private stack(group: PickGroup): Entry[] {
        const entries: Entry[] = [];
        for (const set of this.sets.values()) {
            if (set.group === group) for (const entry of set.entries.values()) if (!Number.isNaN(entry.order)) entries.push(entry);
        }
        return entries.sort((a, b) => a.order - b.order);
    }

    /** puts a target just before another in their group's stack (`insertBefore`), numbering the stack again when need be */
    private putBefore(stack: Entry[], entry: Entry, anchor: Entry) {
        const find = (e: Entry) => {
            let lo = 0, hi = stack.length;
            while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (stack[mid].order < e.order) lo = mid + 1;
                else hi = mid;
            }
            while (lo < stack.length && stack[lo] !== e && stack[lo].order === e.order) lo++;
            return stack[lo] === e ? lo : -1;
        };
        if (!Number.isNaN(entry.order)) {
            const at = find(entry);
            if (at !== -1) stack.splice(at, 1);
        }
        const at = find(anchor);
        if (at === -1) return;
        if (at > 0 && anchor.order - stack[at - 1].order < 1e-9) {
            stack.forEach((e, i) => { e.order = i + 1; });
            this.counter = Math.max(this.counter, stack.length);
        }
        const below = at > 0 ? stack[at - 1].order : anchor.order - 1;
        entry.order = (below + anchor.order) / 2;
        stack.splice(at, 0, entry);
    }

    /** forgets a selector's targets (`selectAll(selector).remove()`) */
    clear(selector?: string) {
        if (selector) this.sets.delete(selector);
        else this.sets.clear();
        this.grid = null;
    }

    /** the shapes on screen, in a grid of cells, worked out again when the targets or the view change */
    private screen(context: PickContext, wayWidth: number): Map<number, Projected[]> {
        const t = context.transform();
        const [[ex0, ey0], [ex1, ey1]] = context.clipExtent();
        const view = `${t.k},${t.x},${t.y},${wayWidth},${context.dimensions().join(',')},${ex0},${ey0},${ex1},${ey1}`;
        if (this.grid && this.gridFor === view) return this.grid;
        const grid = new Map<number, Projected[]>();
        const project = context.projection;
        const [width, height] = context.dimensions();
        const [maxX, maxY] = [Math.ceil(width / CELL) + 1, Math.ceil(height / CELL) + 1];
        for (const { group, entries } of this.sets.values()) {
            for (const entry of entries.values()) {
                const s = entry.shape;
                let item: Projected;
                if (s.kind === 'circle') {
                    const at = project(s.loc);
                    item = { entry, group, at, box: [at[0] - s.r - 5, at[1] - s.r - 5, at[0] + s.r + 5, at[1] + s.r + 5] };
                } else if (s.kind === 'rect') {
                    const at = project(s.loc);
                    item = { entry, group, at, box: [at[0] + s.x, at[1] + s.y, at[0] + s.x + s.width, at[1] + s.y + s.height] };
                } else {
                    const points = s.kind === 'line'
                        ? clipLine(s.coords.map(project), [ex0 - 5, ey0 - 5, ex1 + 5, ey1 + 5])
                        : s.rings.map(ring => ring.map(project));
                    const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
                    for (const ring of points) {
                        for (const [x, y] of ring) {
                            box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y);
                            box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
                        }
                    }
                    const pad = s.kind === 'line' ? wayWidth / 2 : 0;
                    item = { entry, group, points, box: [box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad] };
                    if (s.kind === 'fill') item.clip = [ex0 - 65, ey0 - 65, ex1 + 65, ey1 + 65];
                }
                const [x0, y0, x1, y1] = item.box;
                if (!(x1 >= x0 && y1 >= y0)) continue;
                // (only in the cells on screen: a shape bigger than the screen isn't filed past it)
                const cx0 = Math.max(Math.floor(x0 / CELL), -1), cx1 = Math.min(Math.floor(x1 / CELL), maxX);
                const cy0 = Math.max(Math.floor(y0 / CELL), -1), cy1 = Math.min(Math.floor(y1 / CELL), maxY);
                for (let cx = cx0; cx <= cx1; cx++) {
                    for (let cy = cy0; cy <= cy1; cy++) {
                        const cell = cx * 100003 + cy;
                        const list = grid.get(cell);
                        if (list) list.push(item);
                        else grid.set(cell, [item]);
                    }
                }
            }
        }
        this.grid = grid;
        this.gridFor = view;
        return grid;
    }

    /** what is under a point of the map, topmost first as iD's SVG stacks it; null for nothing. `takes` leaves out the rest */
    pick(p: Point, context: PickContext, takes: ((entity: any) => boolean) | null = null): PickResult | null {
        const pointer = context.pointer();
        const wayWidth = pointer === 'touch' ? 32 : pointer === 'pen' ? 18 : 12;
        const touchVertex = pointer === 'touch' ? 5 : 0;
        const touch = context.touchAllowed?.() ?? true;
        const fill = context.fill();
        const fills = context.fillsClickable();
        const candidates = this.screen(context, wayWidth).get(Math.floor(p[0] / CELL) * 100003 + Math.floor(p[1] / CELL)) ?? [];
        let best: Projected | null = null;
        const above = (a: Projected, b: Projected | null) => {
            if (!b) return true;
            const ra = GROUP_RANK[a.group], rb = GROUP_RANK[b.group];
            if (ra !== rb) return ra > rb;
            // a smaller fill is drawn over a bigger one
            if (a.group === 'fills') return (a.entry.shape as { area: number }).area < (b.entry.shape as { area: number }).area;
            return a.entry.order > b.entry.order;
        };
        for (const item of candidates) {
            if (!above(item, best)) continue;
            const [x0, y0, x1, y1] = item.box;
            if (p[0] < x0 || p[1] < y0 || p[0] > x1 || p[1] > y1) continue;
            const s = item.entry.shape;
            let hit = false;
            if (item.group === 'fills') {
                if (!fills || s.kind !== 'fill') continue;
                const allowed = context.fillAllowed?.(item.entry.datum, item.entry.classes) ?? true;
                if (!allowed || (fill === 'wireframe' && allowed !== 'whole')) continue;
                const [cx0, cy0, cx1, cy1] = item.clip!;
                const half = s.band / 2;
                hit = inside(p, item.points!) && p[0] >= cx0 && p[1] >= cy0 && p[0] <= cx1 && p[1] <= cy1 && (fill === 'full' || allowed === 'whole' ||
                    onBand(p, item.points!, half) || Math.min(p[0] - cx0, p[1] - cy0, cx1 - p[0], cy1 - p[1]) <= half);
            } else {
                if (!touch) continue;
                if (s.kind === 'circle') hit = Math.hypot(p[0] - item.at![0], p[1] - item.at![1]) <= s.r + touchVertex;
                else if (s.kind === 'rect') hit = true;
                else if (s.kind === 'line') {
                    for (const [a, b] of item.points!) {
                        if (distanceToSegment(p, a, b) <= wayWidth / 2) {
                            hit = true;
                            break;
                        }
                    }
                }
            }
            if (hit && (!takes || takes(entityOf(item.entry.datum)))) best = item;
        }
        return best ? {
            datum: best.entry.datum, classes: best.entry.classes, rank: best.group === 'fills' ? 'fill' : 'touch', group: best.group
        } : null;
    }
}

/** the width of the band iD's partial fill draws inside an area's edge, by its tag classes (css/70_fills.css) */
export function svgFillBand(classes: string): number {
    const has = (name: string) => classes.split(' ').includes(name);
    if (has('tag-amenity-parking_space')) return 30;
    if (has('tag-indoor')) return 20;
    if (has('tag-building_part') || has('tag-cemetery-sector')) return 40;
    return 60;
}

/** an area's rings, as iD's fill path draws them (a way's ring, a multipolygon's outers and inners) */
export function svgFillRings(entity: any, graph: coreGraph): Loc[][] {
    const geometry = entity.asGeoJSON(graph);
    if (geometry.type === 'Polygon') return geometry.coordinates;
    if (geometry.type === 'MultiPolygon') return geometry.coordinates.flat();
    if (geometry.type === 'LineString') return [geometry.coordinates];
    return [];
}

let _context: PickContext | null = null;
let _only: (() => ((entity: any) => boolean) | null) | null = null;
/** the answer where what is there can't be pressed: as the map's own empty background */
const NOTHING: PickResult = { datum: 0, classes: '', rank: 'drawn', group: 'drawn' };
let _enabled = false;
let _active = false;
let _drawless = false;
let _apart = false;
// the features whose SVG is still made while drawless, by why: hovered, selected (with members and the focused
// parent), highlighted from the sidebar
const _shown: Record<'hover' | 'select' | 'highlight', Set<string>> = { hover: new Set(), select: new Set(), highlight: new Set() };
let _onShown: ((ids: string[]) => void) | null = null;

/** The pick step: iD's drawing files its targets here once it is enabled, and behaviours ask it while it is active */
export const svgPick = {
    index: new PickIndex(),
    /** whether targets are being filed */
    get enabled() {
        return _enabled && !_apart;
    },
    /** whether behaviours ask the pick step rather than the DOM */
    get active() {
        return svgPick.enabled && _active;
    },
    /** starts filing targets (iD's map must be drawn again to file them all), or stops and forgets them */
    enable(context: PickContext | null) {
        _context = context;
        _enabled = !!context;
        if (!context) svgPick.index.clear();
    },
    /** behaviours ask the pick step (iD's map on the GPU), or the DOM again */
    activate(on: boolean) {
        _active = on;
    },
    /**
     * Lane Studio (rework step 7h): whether iD's drawing makes SVG for OSM data. While drawless (the canvas draws
     * iD's map and the pick step answers alone) it makes none, but for the shadows of the features hovered,
     * selected or highlighted (`keeps`), and the selection's vertices and midpoints; its targets are filed all the
     * same. iD's map must be drawn again in full after a change.
     */
    get drawless() {
        return svgPick.active && _drawless;
    },
    setDrawless(on: boolean) {
        _drawless = on;
    },
    /**
     * Draws with iD's drawing code somewhere other than the map (the turn restrictions field's junction): the canvas
     * draws none of it, so its SVG is made as iD makes it, and none of its targets are filed among the map's.
     * `draw` must do all its drawing before it returns.
     */
    apart<T>(draw: () => T): T {
        const before = _apart;
        _apart = true;
        try {
            return draw();
        } finally {
            _apart = before;
        }
    },
    /** whether iD's drawing makes SVG for this feature: always, unless drawless and it is not hovered, selected or highlighted */
    keeps(id: string) {
        return !svgPick.drawless || _shown.hover.has(id) || _shown.select.has(id) || _shown.highlight.has(id);
    },
    /**
     * The features hovered, selected or highlighted (`add` true or false adds or removes `ids`, else they replace
     * the set): while drawless, those that come or go are drawn again at once (`onShown`), so their classes can be
     * set on them
     */
    show(why: 'hover' | 'select' | 'highlight', ids: string[], add?: boolean) {
        const set = _shown[why];
        const changed = new Set<string>();
        if (add === undefined) {
            const next = new Set(ids);
            for (const id of set) {
                if (!next.has(id)) {
                    changed.add(id);
                    set.delete(id);
                }
            }
        }
        for (const id of ids) {
            if (add === false) {
                if (set.delete(id)) changed.add(id);
            } else if (!set.has(id)) {
                set.add(id);
                changed.add(id);
            }
        }
        if (changed.size && svgPick.drawless && _onShown) _onShown([...changed]);
    },
    /** what draws iD's map again for features that start or stop being kept (renderer/map.js) */
    onShown(listener: ((ids: string[]) => void) | null) {
        _onShown = listener;
    },
    /**
     * Lane Studio: which features the tool in use takes, asked at every pick (null: all of them). The others can't be
     * hovered, selected or dragged, and what lies under them is found (studio/pressable.ts)
     */
    only(rule: (() => ((entity: any) => boolean) | null) | null) {
        _only = rule;
    },
    /** whether there is a feature under the pointer, but none the tool in use takes */
    blocked(event: Event): boolean {
        const takes = _only?.();
        if (!takes) return false;
        if (!svgPick.active || !_context) {
            const entity = entityOf((event.target as any)?.__data__);
            return !!entity && !takes(entity);
        }
        const p = _context.mouse(event);
        return !!p && !svgPick.at(p) && !!svgPick.at(p, undefined, null);
    },
    /** files a draw's targets, while enabled (`PickIndex.join`) */
    join<T>(selector: string, group: PickGroup, data: T[], key: (d: T) => string,
        shape: (d: T, old: PickShape | undefined) => PickShape | null, filter: (d: T) => boolean,
        classes: string | ((d: T) => string), reorder = false) {
        if (svgPick.enabled) svgPick.index.join(selector, group, data, key, shape, filter, classes, reorder);
    },
    /**
     * what is at a point of the map: a touch target, else what Lane Studio's lane layer draws there, else an area's fill
     * (null: nothing). `over` says whether something of its own drawn over the lanes and fills is there, in the DOM;
     * `takes` which features count (those the tool in use takes, `only`)
     */
    at(p: Point, over: () => boolean = () => false, takes: ((entity: any) => boolean) | null = _only?.() ?? null): PickResult | null {
        if (!_context) return null;
        const hit = svgPick.index.pick(p, _context, takes);
        const picture = hit?.rank === 'touch' && hit.group !== 'lines' && hit.group !== 'areas' ? null : _context.pictured?.(p);
        if (picture && (!takes || takes(entityOf(picture.datum))) && !over()) return picture;
        if (hit?.rank === 'touch') return hit;
        if (over()) return null;
        const datum = _context.drawn?.(p);
        return datum && (!takes || takes(entityOf(datum))) ? { datum, classes: '', rank: 'drawn', group: 'drawn' } : hit;
    },
    /** forgets a selector's targets, or all of them */
    clear(selector?: string) {
        if (svgPick.enabled) svgPick.index.clear(selector);
    }
};

/** a touch target that lies along a way (`svgSegmentWay`'s features) */
export function svgPickSegment(d: { geometry: { coordinates: Loc[] } }): PickShape {
    return { kind: 'line', coords: d.geometry.coordinates };
}

/**
 * What a behaviour finds under the pointer: the pick step's answer where iD's SVG would have answered (a touch target
 * over everything but notes, QA markers and turn targets; then what Lane Studio's lane layer draws there, then an
 * area's fill, both under other data layers), or undefined to read the DOM as before
 */
export function svgPickEvent(event: Event | null | undefined): PickResult | undefined {
    if (!event) return undefined;
    const target = event.target as Element | null;
    if (!svgPick.active || !_context) return svgPick.blocked(event) ? NOTHING : undefined;
    const closest = (selector: string) => !!(target && typeof target.closest === 'function' && target.closest(selector));
    if (closest('.layer-touch.markers, .layer-touch.turns')) return undefined;
    const p = _context.mouse(event);
    if (!p) return undefined;
    // other data layers (notes, photos, custom data) and Lane Studio's logos lie over iD's fills and the lanes, and so
    // do the lines between the selected road's lanes, which it draws as targets of their own
    const over = () => (closest('.data-layer:not(.osm)') && !closest('.layer-touch, .data-layer.osm .layer-osm')) ||
        closest('.brand-logo, .divider-target');
    // (while a tool takes some features alone, the DOM must not answer with another)
    return svgPick.at(p, over) ?? (_only?.() && !over() ? NOTHING : undefined);
}

/** the datum the pick step finds under the pointer, or the DOM element's */
export function svgEventDatum(event: Event | null | undefined): any {
    const picked = svgPickEvent(event);
    if (picked) return picked.datum;
    const target = event?.target as (Element & { __data__?: any }) | null | undefined;
    return target ? target.__data__ : undefined;
}

/**
 * whether a picked target's classes, with its SVG group's, match a selector's (every class it names:
 * `.layer-touch.points .target`)
 */
export function svgPickMatches(result: PickResult, selector: string): boolean {
    if (result.rank === 'drawn') return false;
    const group = result.rank === 'fill' ? 'layer-osm areas area-fill' : `layer-touch ${result.group}`;
    const have = new Set(`${result.classes} ${group}`.split(/\s+/));
    return selector.split(',').some(part => (part.match(/\.[\w-]+/g) ?? []).every(c => have.has(c.slice(1))) && /\.[\w-]+/.test(part));
}
