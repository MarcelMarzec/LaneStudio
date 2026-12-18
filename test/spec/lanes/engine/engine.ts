import fs from 'node:fs';

import { applyBatch, encodeBatch, type EngineBatch } from '../../../../modules/lanes/engine/encode';

type Glue = typeof import('../../../../engine/pkg/lane_engine.js');
type Engine = InstanceType<Glue['Engine']>;

const wasm = 'engine/pkg/lane_engine_bg.wasm';

/** Lane Studio's engine, built as WebAssembly (npm run build:engine), with batches as the worker sends them */
describe('the engine', () => {
    let glue: Glue;
    beforeAll(async () => {
        if (!fs.existsSync(wasm)) throw new Error('The engine is not built: run npm run build:engine');
        glue = await import('../../../../engine/pkg/lane_engine.js');
        glue.initSync({ module: fs.readFileSync(wasm) });
    });

    const apply = (engine: Engine, batch: EngineBatch) =>
        applyBatch(engine, batch);
    const node = (id: iD.OsmEntity['id'], lon: number, lat: number) => new iD.osmNode({ id, loc: [lon, lat] });
    // a road of two segments of 0.001° of latitude each, about 111 m
    const road = () => [
        node('n1', 0, 51), node('n2', 0, 51.001), node('n3', 0, 51.002),
        new iD.osmWay({ id: 'w10', nodes: ['n1', 'n2', 'n3'], tags: { highway: 'primary' } })
    ];

    it('keeps a copy of the nodes and ways it is sent', () => {
        const engine = new glue.Engine();
        apply(engine, encodeBatch(road()));
        expect([engine.nodeCount(), engine.wayCount()]).toEqual([3, 1]);
        expect(Array.from(engine.takeDirty())).toEqual([10]);
        expect(engine.wayLength(10)).toBeCloseTo(222.39, 1);
        expect(glue.engineVersion()).toMatch(/^\d+\.\d+\.\d+$/);
    });

    it('reports the ways an edit touched, and only those', () => {
        const engine = new glue.Engine();
        apply(engine, encodeBatch([
            ...road(), node('n4', 1, 51), node('n5', 1, 51.001),
            new iD.osmWay({ id: 'w11', nodes: ['n4', 'n5'], tags: { highway: 'residential' } })
        ]));
        engine.takeDirty();

        // n3 moved: the road is longer
        apply(engine, encodeBatch([node('n3', 0, 51.003)]));
        expect(Array.from(engine.takeDirty())).toEqual([10]);
        expect(engine.wayLength(10)).toBeCloseTo(333.59, 1);

        // the same node again changes nothing
        apply(engine, encodeBatch([node('n3', 0, 51.003)]));
        expect(engine.takeDirty().length).toBe(0);
    });

    it('forgets deleted features, and everything on a reset', () => {
        const engine = new glue.Engine();
        apply(engine, encodeBatch(road()));
        engine.takeDirty();
        apply(engine, encodeBatch([], ['w10']));
        expect(Array.from(engine.takeDirty())).toEqual([10]);
        expect(engine.wayCount()).toBe(0);
        expect(engine.wayLength(10)).toBeNaN();

        apply(engine, encodeBatch([], [], true));
        expect(engine.nodeCount()).toBe(0);
    });

    it('files ways by tile and gives each tile\'s lines from its corner', () => {
        const engine = new glue.Engine();
        apply(engine, encodeBatch(road()));
        const tiles = Array.from(engine.updateTiles(engine.takeDirty()));
        expect(tiles).toEqual(Array.from(engine.allTiles()));
        expect(tiles).toHaveLength(1);

        // two segments, x1 y1 x2 y2 each, a few ten-thousandths of a radian from the corner at most
        const lines = engine.tileLines(tiles[0]);
        expect(lines).toHaveLength(8);
        expect(Math.max(...Array.from(lines, Math.abs))).toBeLessThan(2 * Math.PI / 2 ** 14);
        // the corner and the line put the road's first node where iD's projection does
        const [x, y] = glue.tileOrigin(tiles[0]);
        expect(x + lines[0]).toBeCloseTo(0, 9);
        expect(y + lines[1]).toBeCloseTo(Math.log(Math.tan(Math.PI / 4 + (51 * Math.PI / 180) / 2)), 9);

        // the road deleted: its tile is reported, and is empty
        apply(engine, encodeBatch([], ['w10']));
        expect(Array.from(engine.updateTiles(engine.takeDirty()))).toEqual(tiles);
        expect(engine.tileLines(tiles[0])).toHaveLength(0);
        expect(engine.allTiles()).toHaveLength(0);
    });

    it('refuses a broken batch', () => {
        const engine = new glue.Engine();
        expect(() => engine.apply(false, new Float64Array([1, 2]), '', new Float64Array(), '', new Float64Array(), new Float64Array(), new Float64Array(), ''))
            .toThrow(/triples/);
        // a country for each way, or none at all
        const batch = encodeBatch(road(), [], false, () => ({ left: true, country: 'IE' }));
        expect(batch.wayCountries).toBe('IE');
        expect(() => engine.apply(false, batch.nodes, batch.nodeTags, batch.ways, batch.wayTags, batch.deletedNodes, batch.deletedWays,
            batch.leftWays, 'IEGB')).toThrow(/countries/);
    });

    it('takes in an edit in well under 10 ms with a city centre loaded (phase 0\'s gate)', () => {
        // 60,000 nodes on 6,000 ways of ten nodes each
        const entities = [];
        for (let w = 0; w < 6000; w++) {
            const ids: `n${number}`[] = [];
            for (let n = 0; n < 10; n++) {
                const id = `n${w * 10 + n + 1}` as const;
                entities.push(node(id, (w % 100) * 0.001 + n * 0.0001, 51.5 + Math.floor(w / 100) * 0.001));
                ids.push(id);
            }
            entities.push(new iD.osmWay({ id: `w${w + 1}`, nodes: ids, tags: { highway: 'residential' } }));
        }
        const engine = new glue.Engine();
        apply(engine, encodeBatch(entities));
        engine.takeDirty();

        // a node dragged: encoded, applied and its way reported, best of five
        const times = [];
        for (let i = 0; i < 5; i++) {
            const start = performance.now();
            apply(engine, encodeBatch([node('n15', 0.0004 + i * 0.00001, 51.5002)]));
            const dirty = engine.takeDirty();
            times.push(performance.now() - start);
            expect(Array.from(dirty)).toEqual([2]);
        }
        expect(Math.min(...times)).toBeLessThan(10);
    });
});
