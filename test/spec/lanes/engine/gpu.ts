import { DRAW_FLOATS, placeTiles, writeDraw, type LineView } from '../../../../modules/lanes/engine/gpu';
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
});
