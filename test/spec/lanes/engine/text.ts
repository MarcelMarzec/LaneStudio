import type { LineView } from '../../../../modules/lanes/engine/gpu';
import {
    ATLAS_SIZE, FADE_MS, GlyphAtlas, LABEL_WORDS, PLACE_MS, TEXT_WORDS, TextLayer, badgeSize, labelVertices, pictureAt, placeLabels, railSignal, signedDistance,
    type PlacedLabel, type Raster,
    type TileLabels, VertexList
} from '../../../../modules/lanes/engine/text';

/** The lane layer's labels: glyph fields, the atlas, placement without overlaps and the triangles drawn */
describe('the lane layer\'s labels', () => {
    const view: LineView = { k: 1000, x: 0, y: 0, width: 800, height: 600, pixelRatio: 1 };
    // every character a 10 × 12 px square, 8 px apart at the glyphs' own size
    const square = (): Raster => ({ alpha: new Uint8ClampedArray(18 * 20).fill(255), width: 18, height: 20, left: -4, top: 16, advance: 8 });
    const width = (text: string, size: number) => text.length * 8 * size / 24;

    /** a tile at the screen's corner with labels: x, y in CSS pixels (the tile's units are pixels / 1000) */
    const tile = (labels: { x: number; y: number; angle?: number; zoom?: number; priority?: number; text: string; kind?: number }[]): TileLabels => {
        const data = new Float32Array(labels.length * LABEL_WORDS);
        const bits = new Uint32Array(data.buffer);
        labels.forEach((l, i) => {
            data.set([l.x / 1000, -l.y / 1000, l.angle ?? 0, l.kind ?? 0, l.zoom ?? 16, l.priority ?? 1], i * LABEL_WORDS);
            bits[i * LABEL_WORDS + 6] = 0xffffffff;
            bits[i * LABEL_WORDS + 7] = 0xff000000;
        });
        return { origin: [0, 0], labels: data, text: labels.map(l => l.text) };
    };

    it('makes a field 0.75 at a glyph\'s edge, more inside and less outside', () => {
        // a 4 px wide bar in the middle of 20 px
        const alpha = new Uint8Array(20 * 20);
        for (let y = 0; y < 20; y++) for (let x = 8; x < 12; x++) alpha[y * 20 + x] = 255;
        const field = signedDistance(alpha, 20, 20);
        const at = (x: number) => field[10 * 20 + x];
        expect(at(10)).toBeGreaterThan(191);
        expect(at(2)).toBeLessThan(at(6));
        expect(at(6)).toBeLessThan(191);
        expect(at(0)).toBeGreaterThanOrEqual(0);
    });

    it('packs glyphs into the atlas once each, beside its solid corner', () => {
        let drawn = 0;
        const atlas = new GlyphAtlas(() => {
            drawn++;
            return square();
        });
        const a = atlas.glyph('A')!;
        expect(atlas.glyph('A')).toBe(a);
        expect(drawn).toBe(1);
        const b = atlas.glyph('B')!;
        expect(b.x).toBeGreaterThanOrEqual(a.x + a.width);
        expect(atlas.data[0]).toBe(255);
        expect(atlas.dirty).toBe(true);
        // a glyph the browser can't draw is remembered as missing
        expect(new GlyphAtlas(() => null).glyph('x')).toBeNull();
        expect(ATLAS_SIZE).toBe(2048);
    });

    it('moves a direction sign to where there is room, out from its road or along it', () => {
        const sign = { x: 300, y: 300, angle: Math.PI / 2, kind: 17, priority: 7.5, text: 'way|GB|trunk|forward|2\u001edestination=Hull\u001fw7' };
        const alone = placeLabels([tile([sign])], view, 18, width)[0];
        expect(alone.node).toBe('w7');
        const [, moved] = placeLabels([tile([{ x: alone.x, y: alone.y, text: 'A1', priority: 8 }, sign])], view, 18, width);
        // (out from the road, which is to its west)
        expect(moved.node).toBe('w7');
        expect(Math.hypot(moved.x - alone.x, moved.y - alone.y)).toBeGreaterThan(10);
        expect(moved.x).toBeGreaterThanOrEqual(alone.x - 1e-6);
    });

    it('keeps the more important of two labels that would overlap, and both when apart', () => {
        const placed = placeLabels([tile([
            { x: 100, y: 100, text: 'Leeds', priority: 1 },
            { x: 105, y: 102, text: 'A1', priority: 5 },
            { x: 400, y: 300, text: 'York' }
        ])], view, 19, width);
        expect(placed.map(p => p.text)).toEqual(['A1', 'York']);
    });

    it('shows a road number again only well away from where it was shown', () => {
        const shields = tile([
            { x: 100, y: 100, text: 'A1', kind: 1 },
            { x: 200, y: 100, text: 'A1', kind: 1 },
            { x: 600, y: 100, text: 'A1', kind: 1 }
        ]);
        expect(placeLabels([shields], view, 19, width).map(p => Math.round(p.x))).toEqual([100, 600]);
    });

    it('gives a road number a plate for each number, as wide as they are', () => {
        const [one, two] = ['A46', 'A46|box|#00703c|#ffd200|#ffffff\u001eM69|box|#1d5ca8|#ffffff|#ffffff'].map(text => placeLabels([tile([{ x: 300, y: 300, text, kind: 1 }])], view, 19, width)[0]);
        expect(one.height).toBe(20);
        expect(two.height).toBe(20);
        expect(two.width).toBeGreaterThan(2 * one.width);
        // upright, and no node of its own to click
        expect([two.angle, two.node]).toEqual([0, '']);
    });

    it('keeps street furniture apart: the same words again only well away, and a margin round each', () => {
        const benches = tile([
            { x: 100, y: 100, text: 'BENCH', priority: 4 },
            { x: 100, y: 130, text: 'BENCH', priority: 4 },
            { x: 400, y: 100, text: 'BENCH', priority: 4 },
            // a sign is never held back by a bench's words
            { x: 100, y: 200, text: 'BENCH', priority: 8 }
        ]);
        expect(placeLabels([benches], view, 19, width).map(p => [Math.round(p.x), Math.round(p.y)])).toEqual([[100, 200], [100, 100], [400, 100]]);
        // two boxes 2 px apart: plain labels both stay, points keep their margins and only the first stays
        const close = (priority: number) => tile([
            { x: 100, y: 100, text: 'CCTV', priority },
            { x: 100, y: 117, text: 'BIN', priority }
        ]);
        expect(placeLabels([close(9)], view, 19, width)).toHaveLength(2);
        expect(placeLabels([close(4)], view, 19, width)).toHaveLength(1);
    });

    it('shows a label from its zoom, and none off the canvas', () => {
        const labels = tile([{ x: 100, y: 100, text: 'Leeds', zoom: 19 }, { x: -500, y: 100, text: 'Hull' }]);
        expect(placeLabels([labels], view, 18, width)).toEqual([]);
        expect(placeLabels([labels], view, 19, width).map(p => p.text)).toEqual(['Leeds']);
    });

    it('turns a label pointing left round, so its words read left to right', () => {
        const [placed] = placeLabels([tile([{ x: 100, y: 100, text: 'Leeds', angle: Math.PI * 0.9 }])], view, 19, width);
        expect(Math.abs(placed.angle)).toBeLessThanOrEqual(Math.PI / 2);
    });

    it('draws each label as its box and a quad per glyph', () => {
        const atlas = new GlyphAtlas(square);
        const placed = placeLabels([tile([{ x: 100, y: 100, text: 'A1' }])], view, 19, width);
        const vertices = labelVertices(placed, atlas);
        // a box and two glyphs, two triangles each
        expect(vertices.length).toBe(3 * 6 * TEXT_WORDS);
        // the box samples the solid corner
        expect(vertices[2]).toBeCloseTo(atlas.solid[0]);
    });

    it('draws a railway signal as its head, with its words on a plate under it', () => {
        expect(railSignal('GYR|C12 · main')).toEqual({ head: 'GYR', words: 'C12 · main' });
        const place = (text: string, zoom: number) => placeLabels([tile([{ x: 100, y: 100, text, kind: 11 }])], view, zoom, width)[0];
        const atlas = new GlyphAtlas(square, square);
        const count = (label: PlacedLabel) => labelVertices([label], atlas).length / TEXT_WORDS;
        // no letter of the head is written; its words are, zoomed right in: three glyphs
        expect(count(place('GYR|C12', 19))).toBe(count(place('GYR|', 19)));
        expect(count(place('GYR|C12', 21)) - count(place('GYR|', 21))).toBe(3 * 6);
        // three lamps are a taller head than two
        expect(place('GYR|', 21).height).toBeGreaterThan(place('GR|', 21).height);
    });

    it('draws a badge as its picture, and as a dot where a sign leaves no room', () => {
        const badge = `maki-bench||${'\u001f'}n5`;
        const alone = placeLabels([tile([{ x: 100, y: 100, text: badge, kind: 13, angle: 1000, priority: 4 }])], view, 19, width);
        expect(alone).toHaveLength(1);
        expect(alone[0]).toMatchObject({ node: 'n5', width: badgeSize(19) });
        const crowded = placeLabels([tile([
            { x: 100, y: 100, text: badge, kind: 13, angle: 1000, priority: 4 },
            { x: 100 + badgeSize(19) * 0.9, y: 100, text: 'maki-bin||', kind: 13, angle: 1000, priority: 5 }
        ])], view, 19, width);
        expect(crowded.map(label => !!label.dot)).toEqual([false, true]);
    });

    it('finds the node a picture is of under the pointer', () => {
        const placed = placeLabels([tile([{ x: 100, y: 100, text: `maki-bench||${'\u001f'}n5`, kind: 13, angle: 1000 }])], view, 19, width);
        expect(pictureAt(placed, [103, 98])).toBe('n5');
        expect(pictureAt(placed, [140, 100])).toBeNull();
    });

    it('tries a label again shortly while its icon\'s sheet loads, and does not call that fading', () => {
        let loaded = false;
        const layer = new TextLayer(new GlyphAtlas(square, () => (loaded ? square() : 'wait')));
        const badge = { ...tile([{ x: 100, y: 100, text: `maki-bench||${'\u001f'}n5`, kind: 13, angle: 1000 }]), key: 7 };
        layer.frame([badge], view, 19, 1000);
        const before = layer.frame([badge], view, 19, 1000 + 2 * FADE_MS).vertices;
        expect([layer.waiting, layer.fading]).toEqual([true, false]);
        loaded = true;
        expect(layer.frame([badge], view, 19, 1000 + 3 * FADE_MS).vertices.length).toBeGreaterThan(before.length);
        expect([layer.waiting, layer.fading]).toEqual([false, false]);
    });

    it('fades a label in when it is placed and out when another takes its place', () => {
        const layer = new TextLayer(new GlyphAtlas(square));
        // the fill's alpha byte of the first vertex
        const alpha = (v: Float32Array) => new Uint32Array(v.buffer)[4] >>> 24;
        const one = { ...tile([{ x: 100, y: 100, text: 'A1' }]), key: 7 };
        layer.frame([one], view, 19, 1000);
        // shown at once on the first frame; the next frame it is new to fades in
        expect(layer.fading).toBe(false);
        const both = { ...tile([{ x: 100, y: 100, text: 'A1' }, { x: 104, y: 100, text: 'B2', priority: 5 }]), key: 7 };
        const v = layer.frame([both], view, 19, 1000 + FADE_MS / 2).vertices;
        expect(layer.fading).toBe(true);
        layer.fading = false;
        // A1 (fading out, drawn first) is half gone, B2 half in
        expect(alpha(v)).toBeGreaterThan(100);
        expect(alpha(v)).toBeLessThan(160);
        const done = layer.frame([both], view, 19, 1000 + 2 * FADE_MS);
        expect(layer.fading).toBe(false);
        // B2 all in, though the page took it that nothing was fading (it does before each frame), and nothing is made again
        expect(alpha(done.vertices)).toBe(255);
        expect(layer.frame([both], view, 19, 1000 + 3 * FADE_MS).vertices).toBe(done.vertices);
    });

    it('moves the labels with the map, and places them again now and then and once it stops', () => {
        const layer = new TextLayer(new GlyphAtlas(square));
        const at = (x: number, now: number, tiles = [here]) => layer.frame(tiles, { ...view, x: view.x + x }, 19, now);
        const here = { ...tile([{ x: 100, y: 100, text: 'A1' }]), key: 7 };
        const first = at(0, 1000);
        const moved = at(5, 1000 + PLACE_MS / 2);
        expect(moved.vertices).toBe(first.vertices);
        expect(moved).toMatchObject({ offset: [5, 0], stale: true });
        // moving still, but placed too long ago
        expect(at(9, 1000 + PLACE_MS)).toMatchObject({ offset: [0, 0], stale: false });
        expect(at(12, 1001 + PLACE_MS)).toMatchObject({ offset: [3, 0], stale: true });
        // at rest: placed for where the map is, then left
        const rest = at(12, 1002 + PLACE_MS);
        expect(rest).toMatchObject({ offset: [0, 0], stale: false });
        expect(at(12, 1500).vertices).toBe(rest.vertices);
        // a tile that has come since is placed at once
        expect(at(12, 1501, [here, { ...tile([{ x: 200, y: 100, text: 'B2' }]), key: 8 }]).labels).toHaveLength(2);
    });

    it('keeps every vertex of a long list, and draws a shape as two triangles', () => {
        const list = new VertexList();
        for (let i = 0; i < 3000; i++) list.add(i, i + 0.5, 0, 0, 1, 2, 3, 4);
        list.quad([[0, 0], [10, 0], [10, 5], [0, 5]], [0.1, 0.2, 0.3, 0.4], 1, 2, 3, 4);
        const floats = list.floats();
        const bits = new Uint32Array(floats.buffer, floats.byteOffset, floats.length);
        expect(list.count).toBe(3006);
        expect(floats).toHaveLength(3006 * TEXT_WORDS);
        for (const i of [0, 1023, 1024, 2999]) {
            const at = i * TEXT_WORDS;
            expect([...floats.subarray(at, at + 4), ...bits.subarray(at + 4, at + 6), ...floats.subarray(at + 6, at + 8)]).toEqual([i, i + 0.5, 0, 0, 1, 2, 3, 4]);
        }
        const corners = Array.from({ length: 6 }, (_, k) => [...floats.subarray((3000 + k) * TEXT_WORDS, (3000 + k) * TEXT_WORDS + 2)]);
        expect(corners).toEqual([[0, 0], [10, 0], [10, 5], [0, 0], [10, 5], [0, 5]]);
    });

    it('keeps a colour\'s bytes as they are: white is not a number as a float, and Safari would change it', () => {
        const placed = placeLabels([tile([{ x: 100, y: 100, text: 'A57' }])], view, 19, width);
        const vertices = labelVertices(placed, new GlyphAtlas(square));
        const colours = new Uint32Array(vertices.buffer, vertices.byteOffset, vertices.length).filter((_, i) => i % TEXT_WORDS === 4);
        // (the last glyph's own colour, 0xffffffff in the tile)
        expect(colours[colours.length - 1]).toBe(0xffffffff);
    });
});
