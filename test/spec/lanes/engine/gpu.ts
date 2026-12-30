import {
    DRAW_FLOATS, TileCache, areaRun, fillDraws, pickDrawn, placeTiles, surfaceFade, tierAt, writeDraw, type LineView, type TileArea
} from '../../../../modules/lanes/engine/gpu';
import { layerFromAddress } from '../../../../modules/lanes/engine/canvas';
import type { EngineTile } from '../../../../modules/lanes/engine/protocol';

/** What the WebGPU and WebGL2 renderers share: which tiles are in view, and each draw's uniforms */
describe('the GPU renderer', () => {
    // a 1000 × 800 px map at about zoom 18: 2^18 × 256 / 2π pixels per radian
    const view: LineView = { k: 2 ** 18 * 256 / (2 * Math.PI), x: 500, y: 400, width: 1000, height: 800, pixelRatio: 2 };
    const tile = (key: number, origin: [number, number], bounds: [number, number, number, number]) =>
        ({ tile: { key, origin, bounds, segments: new Float32Array(4) } as EngineTile });

    it('places a tile\'s corner on screen as iD\'s projection does', () => {
        // a corner at Web Mercator (0.00001, 0.00002) lands 0.00001 k right of and 0.00002 k above the translation
        const [placed] = placeTiles([tile(1, [0.00001, 0.00002], [0, -0.0001, 0.0001, 0])], view, 3);
        expect(placed.origin[0]).toBeCloseTo(500 + 0.00001 * view.k, 6);
        expect(placed.origin[1]).toBeCloseTo(400 - 0.00002 * view.k, 6);
    });

    it('leaves out tiles whose lines are all off screen', () => {
        const size = 2 * Math.PI / 2 ** 14;
        const inView = tile(1, [0, 0], [0, -size, size, 0]);
        // a whole tile's width to the right of the view, and one below it
        const right = tile(2, [3000 / view.k, 0], [0, -size, size, 0]);
        const below = tile(3, [0, -3000 / view.k], [0, -size, size, 0]);
        expect(placeTiles([inView, right, below], view, 3).map(placed => placed.entry.tile.key)).toEqual([1]);
    });

    it('lays out a draw\'s uniforms as lines.wgsl reads them', () => {
        const out = new Float32Array(DRAW_FLOATS * 2);
        writeDraw(out, DRAW_FLOATS, [10, 20], view, { width: 3, color: [0.5, 0, 0.5, 0.5] });
        expect(Array.from(out.slice(DRAW_FLOATS))).toEqual([10, 20, Math.fround(view.k), 3, 1000, 800, 2, 0, 0.5, 0, 0.5, 0.5]);
        expect(Array.from(out.slice(0, DRAW_FLOATS)).every(value => value === 0)).toBe(true);
    });

    it('draws the lane layer from zoom 16, one tier from each tier\'s lowest zoom', () => {
        expect([15.9, 16, 17.9, 18, 19.5, 20, 22].map(tierAt)).toEqual([null, 0, 0, 1, 1, 2, 2]);
    });

    it('fades every surface alike: to nothing at 0, its own look at the default, solid at 1', () => {
        expect(surfaceFade(0, 0.35)).toEqual([0, 0]);
        expect(surfaceFade(0.35, 0.35)).toEqual([1, 0]);
        expect(surfaceFade(1, 0.35)).toEqual([1, 1]);
        const [low, high] = surfaceFade(0.675, 0.35);
        expect(low).toBe(1);
        expect(high).toBeCloseTo(0.5);
    });

    it('draws fills pass by pass across every tile, each triangle numbered after those under it', () => {
        const tiers = { a: { under: 6, over: 12, total: 15 }, b: { under: 0, over: 9, total: 9 } };
        const draws = fillDraws(['a', 'none', 'b'] as const, place => place === 'none' ? null : tiers[place]);
        expect(draws.map(d => [d.place, d.pass, d.first, d.count])).toEqual([['a', 0, 0, 6], ['a', 1, 6, 6], ['b', 1, 0, 9], ['a', 2, 12, 3]]);
        // the numbers run on from one draw to the next, though each starts part of the way through its tile
        let next = 0;
        for (const d of draws) {
            expect(d.first / 3 + d.order).toBe(next);
            next += d.count / 3;
        }
    });

    it('finds each run of a tile\'s areas', () => {
        expect([0, 1, 2].map(run => areaRun([4, 0, 3], run, 7))).toEqual([[0, 4], [4, 0], [4, 3]]);
        // (a tile sent without runs is all in iD's look)
        expect([0, 1].map(run => areaRun(undefined, run, 7))).toEqual([[0, 7], [7, 0]]);
    });

    it('keeps its tiles within a budget, letting the least recently drawn go and asking for them back in view', () => {
        const freed: number[] = [];
        const cache = new TileCache<{ tile: TileArea; key: number }>(300, entry => freed.push(entry.key));
        const size = 2 * Math.PI / 2 ** 14;
        // tiles side by side eastwards from the view's corner, each a tile wide
        const area = (i: number): TileArea => ({ key: i, origin: [(i * 3000 - 500) / view.k, 400 / view.k], bounds: [0, -size, size, 0] });
        for (let i = 0; i < 10; i++) {
            cache.set(i, { tile: area(i), key: i }, 100, i);
            cache.trim(new Set([0]));
            // never over budget, and the tile in view stays
            expect(cache.bytes).toBeLessThanOrEqual(300);
            expect(cache.get(0)).toBeDefined();
        }
        expect(cache.size).toBe(3);
        expect(freed).toEqual([1, 2, 3, 4, 5, 6, 7]);
        // tile 0 is in view: none let go is wanted; with the view moved onto tile 1, it is asked for, once
        expect(cache.wanted(view, 0)).toEqual([]);
        const moved = { ...view, x: view.x - 3000 };
        expect(cache.wanted(moved, 0)).toEqual([1]);
        expect(cache.wanted(moved, 0)).toEqual([]);
        // a tile replaced or removed is freed
        cache.delete(0);
        expect(freed.at(-1)).toBe(0);
        cache.clear();
        expect(cache.bytes).toBe(0);
    });

    it('picks the lane whose triangles are under the point', () => {
        // one tile with its corner at the view's corner: lane forward:1 of w42, a 10 by 10 pixel square
        const px = 1 / view.k;
        const origin: [number, number] = [-view.x / view.k, view.y / view.k];
        const corners = [[0, 0], [10, 0], [10, -10], [0, 0], [10, -10], [0, -10]];
        const fills = new Float32Array(corners.flatMap(([x, y]) => [x * px, y * px, 0, 0]));
        const box = [0, -10 * px, 10 * px, 0];
        const picks = new Float64Array([42, 0, 1, 2, 5, ...box, 0, 6]);
        expect(pickDrawn([{ origin, fills, picks }], view, 5, 5)).toEqual({ kind: 'lane', way: 'w42', ref: 'forward:1', from: 2, to: 5 });
        expect(pickDrawn([{ origin, fills, picks }], view, 15, 5)).toBeNull();
        // a shoulder, and a turning head's node, where no lane lies over them
        const shoulder = [42, 3, 1, 2, 5, ...box, 0, 6];
        const head = [7, 4, 0, 0, 0, ...box, 0, 6];
        const pick = (...records: number[][]) => pickDrawn([{ origin, fills, picks: new Float64Array(records.flat()) }], view, 5, 5);
        expect(pick(shoulder)).toEqual({ kind: 'shoulder', way: 'w42', side: 'right' });
        expect(pick(head)).toEqual({ kind: 'node', node: 'n7' });
        expect(pick(head, Array.from(picks))).toMatchObject({ kind: 'lane' });
    });
});

describe('the canvas\'s layer', () => {
    it('is the lane layer unless the address says otherwise', () => {
        expect(layerFromAddress('#map=18/51.5/-0.1')).toBe('lanes');
        expect(layerFromAddress('')).toBe('lanes');
        expect(layerFromAddress('#engine=lanes')).toBe('lanes');
        expect(layerFromAddress('#engine=lines')).toBe('lines');
        expect(layerFromAddress('#engine=off')).toBeNull();
    });
});
