import type { LineView } from '../../../../modules/lanes/engine/gpu';
import { LabelPictures, mapLabelVertices, placeMapLabels, type MapLabelOptions, type TileMapLabels } from '../../../../modules/lanes/engine/id_labels';
import { MAP_LABEL_WORDS, POINT_WORDS } from '../../../../modules/lanes/engine/protocol';
import { spriteNumber } from '../../../../modules/lanes/engine/sprites';
import { GlyphAtlas, TEXT_WORDS, type Raster } from '../../../../modules/lanes/engine/text';

/** iD's labels on the GPU: placed as iD's svgLabels places them, and drawn halos first */
describe('iD\'s labels on the GPU', () => {
    // the tile's units are pixels / 1024 (exact in 32-bit floats), y northwards
    const view: LineView = { k: 1024, x: 0, y: 0, width: 800, height: 600, pixelRatio: 1 };
    const options = (more: Partial<MapLabelOptions> = {}): MapLabelOptions => ({ view, zoom: 18, wireframe: false, hidden: 0, lanes: false, ...more });
    // every character 6 px wide
    const width = (text: string) => text.length * 6;
    const at = (x: number, y: number) => [x / 1024, -y / 1024];

    interface Candidate {
        kind: number;
        stack?: number;
        size?: number;
        x?: number;
        y?: number;
        /** an area's width in pixels, or a node's flags */
        extra?: number;
        icon?: number;
        rules?: number;
        line?: [number, number][];
        flags?: number;
        text: string;
        id?: string;
    }

    const tile = (labels: Candidate[], points: { x: number; y: number; flags: number }[] = []): TileMapLabels => {
        const records = new Float32Array(labels.length * MAP_LABEL_WORDS);
        const coords: number[] = [];
        labels.forEach((l, i) => {
            const first = coords.length / 2;
            for (const [x, y] of l.line ?? []) coords.push(...at(x, y));
            const extra = l.kind === 1 ? (l.extra ?? 0) / 1024 : l.extra ?? 0;
            records.set([l.kind, l.stack ?? 0, l.size ?? 12, ...at(l.x ?? 0, l.y ?? 0), extra, l.icon ?? 0, l.rules ?? 0, first, l.line?.length ?? 0, l.flags ?? 0, 0],
                i * MAP_LABEL_WORDS);
        });
        const p = new Float32Array(points.length * POINT_WORDS);
        points.forEach((pt, i) => p.set([...at(pt.x, pt.y), 0, 0, 0, pt.flags, 0, 0], i * POINT_WORDS));
        return { origin: [0, 0], labels: { records, coords: Float32Array.from(coords), text: labels.map(l => l.text), ids: labels.map((l, i) => l.id ?? `n${i}`) },
            points: p };
    };

    it('puts a line\'s words in its middle, reading left to right', () => {
        const placed = placeMapLabels([tile([{ kind: 0, text: 'High Street', line: [[700, 300], [100, 300]] }])], options(), width);
        expect(placed).toHaveLength(1);
        expect(placed[0].kind).toBe('path');
        const label = placed[0] as { path: [number, number][] };
        // 66 px of words centred on 400, turned to run left to right
        expect(label.path[0][0]).toBeCloseTo(367);
        expect(label.path[label.path.length - 1][0]).toBeCloseTo(433);
    });

    it('writes a road\'s name once where its pieces are close, on the longest, and again further on', () => {
        const piece = (x0: number, x1: number, y = 300) => ({ kind: 0, text: 'High St', line: [[x0, y], [x1, y]] as [number, number][] });
        const near = placeMapLabels([tile([piece(0, 100), piece(110, 400), piece(410, 500)])], options(), width);
        expect(near).toHaveLength(1);
        expect((near[0] as { path: [number, number][] }).path[0][0]).toBeGreaterThan(200);
        const far = placeMapLabels([tile([piece(0, 100), piece(700, 790)])], options(), width);
        expect(far).toHaveLength(2);
        // another street beside it is named too
        expect(placeMapLabels([tile([piece(0, 300), { ...piece(0, 300, 340), text: 'Low St' }])], options(), width)).toHaveLength(2);
    });

    it('leaves out a line shorter than its words and 20 px, and tries further along where the middle is taken', () => {
        expect(placeMapLabels([tile([{ kind: 0, text: 'High Street', line: [[100, 300], [180, 300]] }])], options(), width)).toHaveLength(0);
        const placed = placeMapLabels([tile([
            { kind: 2, stack: 0, size: 10, x: 385, y: 312, text: 'Cafe' },
            { kind: 0, stack: 5, text: 'High Street', line: [[100, 300], [700, 300]] }
        ])], options(), width);
        expect(placed.map(p => p.kind)).toEqual(['text', 'path']);
        expect((placed[1] as { path: [number, number][] }).path[0][0]).not.toBeCloseTo(367);
    });

    it('moves a street\'s name along where a road number or sign is drawn over its middle', () => {
        const shield = { x: 390, y: 300, angle: 0, width: 40, height: 16, kind: 1, text: 'A38', colour: 0, background: 0 };
        const street = tile([{ kind: 0, text: 'High Street', line: [[100, 300], [700, 300]] }]);
        const [label] = placeMapLabels([street], options({ over: { labels: [shield], offset: [10, 0] } }), width) as { path: [number, number][] }[];
        const [from, to] = [label.path[0][0], label.path[label.path.length - 1][0]];
        expect(from > 420 || to < 380).toBe(true);
    });

    it('puts an area\'s icon at its centroid and its words below, if the area is wide enough', () => {
        const placed = placeMapLabels([tile([{ kind: 1, x: 400, y: 300, extra: 200, icon: spriteNumber('maki-park'), text: 'Park' }])], options(), width);
        expect(placed.map(p => p.kind)).toEqual(['icon', 'text']);
        expect(placed[0]).toMatchObject({ x: 391.5, y: 291.5 });
        expect(placed[1]).toMatchObject({ x: 400, y: 319, anchor: 'middle' });
        const narrow = placeMapLabels([tile([{ kind: 1, x: 400, y: 300, extra: 30, text: 'A long name' }])], options(), width);
        expect(narrow).toHaveLength(0);
        // no icon in wireframe, but its words still keep below where it would be
        const wireframe = placeMapLabels([tile([{ kind: 1, x: 400, y: 300, extra: 200, icon: spriteNumber('maki-park'), text: 'Park' }])], options({ wireframe: true }), width);
        expect(wireframe).toMatchObject([{ kind: 'text', y: 319 }]);
    });

    it('puts a point\'s words to its right, none in wireframe, and a vertex\'s only from zoom 17', () => {
        const point = tile([{ kind: 2, size: 10, x: 100, y: 100, text: 'Cafe' }]);
        expect(placeMapLabels([point], options(), width)).toMatchObject([{ kind: 'text', x: 115, y: 88, anchor: 'start' }]);
        expect(placeMapLabels([point], options({ rtl: true }), width)).toMatchObject([{ x: 85, anchor: 'end' }]);
        expect(placeMapLabels([point], options({ wireframe: true }), width)).toHaveLength(0);
        const vertex = tile([{ kind: 3, size: 10, x: 100, y: 100, text: 'Stop' }]);
        expect(placeMapLabels([vertex], options({ zoom: 16.5 }), width)).toHaveLength(0);
        expect(placeMapLabels([vertex], options({ zoom: 17 }), width)).toMatchObject([{ x: 115, y: 100 }]);
    });

    it('keeps labels clear of points\' markers and of each other, in label stack order', () => {
        // a pin 10 px from the words' start, reaching 30 px above its node
        const placed = placeMapLabels([tile([
            { kind: 2, stack: 30, size: 10, x: 100, y: 100, text: 'Second' },
            { kind: 2, stack: 1, size: 10, x: 102, y: 102, text: 'First' }
        ], [{ x: 120, y: 95, flags: 128 }])], options(), width);
        expect(placed).toHaveLength(0);
        const clear = placeMapLabels([tile([
            { kind: 2, stack: 30, size: 10, x: 100, y: 100, text: 'Second' },
            { kind: 2, stack: 1, size: 10, x: 102, y: 102, text: 'First' }
        ])], options(), width);
        expect(clear).toMatchObject([{ text: 'First' }]);
    });

    it('shows an address point\'s number in its shield from zoom 18, cut to fit', () => {
        const address = tile([{ kind: 2, size: 10, x: 100, y: 100, extra: 128 | 1024, text: '1234567' }]);
        expect(placeMapLabels([address], options({ zoom: 17.5 }), width)).toHaveLength(0);
        const placed = placeMapLabels([address], options(), width);
        expect(placed).toMatchObject([{ kind: 'shield', x: 100, y: 100, width: 42 }, { kind: 'text', text: '12345…', x: 100, y: 101, anchor: 'middle' }]);
    });

    it('leaves out what iD hides, and with the lane layer what it shows its own way', () => {
        const labels = tile([
            { kind: 2, size: 10, x: 100, y: 100, rules: 2, text: 'Hidden' },
            { kind: 2, size: 10, x: 100, y: 300, flags: 1, text: 'Junction' }
        ]);
        expect(placeMapLabels([labels], options({ hidden: 2 }), width).map(p => p.kind === 'text' && p.text)).toEqual(['Junction']);
        expect(placeMapLabels([labels], options({ lanes: true }), width).map(p => p.kind === 'text' && p.text)).toEqual(['Hidden']);
    });

    it('hides labels near the pointer whose features it says, still keeping their room', () => {
        const labels = [{ kind: 2, x: 100, y: 100, text: 'Near', id: 'n1' }, { kind: 2, x: 400, y: 300, text: 'Far', id: 'n2' },
            { kind: 2, x: 104, y: 104, text: 'Behind', id: 'n3' }];
        const pointer = { x: 120, y: 90, hides: (id: string) => id !== 'n9' };
        const texts = (more: Partial<MapLabelOptions>) => placeMapLabels([tile(labels)], options(more), width).map(l => (l as { text: string }).text);
        expect(texts({})).toEqual(['Near', 'Far']);
        // `Near` is hidden but still takes its room: `Behind` stays out
        expect(texts({ pointer })).toEqual(['Far']);
        expect(texts({ pointer: { ...pointer, hides: id => id !== 'n1' } })).toEqual(['Near', 'Far']);
    });

    it('draws every halo first, then the words', () => {
        const square = (): Raster => ({ alpha: new Uint8ClampedArray(18 * 20).fill(255), width: 18, height: 20, left: -4, top: 16, advance: 8 });
        const atlas = new GlyphAtlas(square);
        const { vertices, halos } = mapLabelVertices([{ kind: 'text', text: 'ab', size: 12, x: 10, y: 10, anchor: 'start' }], atlas, new LabelPictures(atlas, () => {}, null));
        // two glyphs: a halo quad each, then a fill quad each
        expect(halos).toBe(12);
        expect(vertices.length / TEXT_WORDS).toBe(24);
        // a halo has no fill colour; a fill has no halo
        expect(vertices[4]).toBe(0);
        expect(vertices[halos * TEXT_WORDS + 5]).toBe(0);
    });
});
