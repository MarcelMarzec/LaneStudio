import fs from 'node:fs';
import zlib from 'node:zlib';

import { applyBatch, encodeBatch } from '../../../../modules/lanes/engine/encode';

/** a run over all 500 yardstick junctions: slower on CI than the default 5 s allows */
const YARDSTICK_MS = 120_000;

type Glue = typeof import('../../../../engine/pkg/lane_engine.js');

const wasm = 'engine/pkg/lane_engine_bg.wasm';

type NodeId = `n${number}`;
type WayId = `w${number}`;

interface Junction {
    nodes: Record<NodeId, { loc: [number, number]; tags: Record<string, string> }>;
    ways: Record<WayId, { nodes: NodeId[]; tags: Record<string, string> }>;
}

interface RoadSummary {
    id: number;
    ways: number[];
    tightest: number | null;
    deviation: number;
    merged: number;
    squeezed: number;
    cusps: number;
    maxTurn: number;
    nodes: number;
    points: number;
    narrowest: number;
    widest: number;
}

/** the yardstick's junctions, as iD's entities */
function yardstickJunctions() {
    const junctions: { name: string; entities: (iD.OsmNode | iD.OsmWay)[] }[] = [];
    for (const group of ['uk', 'eu', 'world']) {
        const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(`test/yardstick/data/${group}.json.gz`)).toString()) as {
            junctions: Record<string, Junction>;
        };
        for (const [name, junction] of Object.entries(data.junctions)) {
            const entities: (iD.OsmNode | iD.OsmWay)[] = [];
            for (const [id, node] of Object.entries(junction.nodes) as [NodeId, Junction['nodes'][NodeId]][]) entities.push(new iD.osmNode({ id, loc: node.loc, tags: node.tags }));
            for (const [id, way] of Object.entries(junction.ways) as [WayId, Junction['ways'][WayId]][]) entities.push(new iD.osmWay({ id, nodes: way.nodes, tags: way.tags }));
            junctions.push({ name, entities });
        }
    }
    return junctions;
}

/**
 * Step 2b of the rework: the engine chains lane roads into roads from junction node to junction node, and gives each
 * a reference line that never turns more than 2° at a point but where the road turns back on itself (the yardstick's
 * check 3, per road), is never rounded tighter than half the road's width but where the way's own corners are closer
 * than that, and never strays further from the way than the road is wide.
 */
describe('the engine\'s roads', () => {
    let glue: Glue;
    beforeAll(async () => {
        if (!fs.existsSync(wasm)) throw new Error('The engine is not built: run npm run build:engine');
        glue = await import('../../../../engine/pkg/lane_engine.js');
        glue.initSync({ module: fs.readFileSync(wasm) });
    });

    it('chains ways through nodes where only two road ends meet', () => {
        const engine = new glue.Engine();
        const node = (id: NodeId, lon: number, lat: number) => new iD.osmNode({ id, loc: [lon, lat] });
        const way = (id: WayId, nodes: NodeId[]) => new iD.osmWay({ id, nodes, tags: { highway: 'primary' } });
        // a T: w1 and w2 run on through n2 into one road; w3 meets them at n3, a junction
        const batch = encodeBatch([
            node('n1', 0, 51), node('n2', 0, 51.001), node('n3', 0, 51.002), node('n4', 0, 51.003), node('n5', 0.001, 51.002),
            way('w1', ['n1', 'n2']), way('w2', ['n2', 'n3', 'n4']), way('w3', ['n3', 'n5'])
        ]);
        applyBatch(engine, batch);
        expect(engine.updateRoads(engine.takeDirty())).toBe(3);
        const roads = JSON.parse(engine.roadsSummary()) as RoadSummary[];
        expect(roads.map(r => r.ways).sort()).toEqual([[1, 2], [2], [3]]);
        engine.free();
    });

    it('lists the ways of the roads a way is on, and which run against it (corridor editing, step 3f)', () => {
        const engine = new glue.Engine();
        const node = (id: NodeId, lon: number, lat: number) => new iD.osmNode({ id, loc: [lon, lat] });
        const way = (id: WayId, nodes: NodeId[]) => new iD.osmWay({ id, nodes, tags: { highway: 'primary' } });
        // w1 is drawn south from n2, w2 north from n2 through the junction at n3
        applyBatch(engine, encodeBatch([
            node('n1', 0, 51), node('n2', 0, 51.001), node('n3', 0, 51.002), node('n4', 0, 51.003), node('n5', 0.001, 51.002),
            way('w1', ['n2', 'n1']), way('w2', ['n2', 'n3', 'n4']), way('w3', ['n3', 'n5'])
        ]));
        engine.updateRoads(engine.takeDirty());
        const road = (id: number) => (JSON.parse(engine.roadOf(id)) as { way: number; reversed: boolean }[])
            .map(r => [r.way, r.reversed]).sort();
        expect(road(1)).toEqual([[1, false], [2, true]]);
        expect(road(2)).toEqual([[1, true], [2, false]]);
        expect(road(3)).toEqual([[3, false]]);
        engine.free();
    });

    it('gives a way\'s lane edges half way along it as the layer draws them (Width on the model, step 3f)', () => {
        const engine = new glue.Engine();
        const node = (id: NodeId, lon: number, lat: number) => new iD.osmNode({ id, loc: [lon, lat] });
        applyBatch(engine, encodeBatch([
            node('n1', 0, 51), node('n2', 0.002, 51),
            new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2'], tags: { highway: 'primary', oneway: 'yes', lanes: '2', 'width:lanes': '3|4' } })
        ]));
        engine.updateRoads(engine.takeDirty());
        const answer = JSON.parse(engine.wayEdges(1)) as { edges: number[]; refs: string[]; fitted: number };
        expect(answer.refs).toEqual(['forward:0', 'forward:1']);
        expect(answer.edges.map(e => Math.round(e * 100) / 100)).toEqual([-3.5, -0.5, 3.5]);
        expect(engine.wayEdges(9)).toBe('null');
        engine.free();
    });

    it('gives every road in the yardstick a smooth reference line that keeps to the road', () => {
        const engine = new glue.Engine();
        const kinked: string[] = [];
        const tight: string[] = [];
        const astray: string[] = [];
        let roads = 0;
        let merged = 0;
        let squeezed = 0;
        let cusps = 0;
        let deviation = 0;
        for (const { name, entities } of yardstickJunctions()) {
            const batch = encodeBatch(entities, [], true);
            applyBatch(engine, batch);
            engine.updateRoads(engine.takeDirty());
            for (const road of JSON.parse(engine.roadsSummary()) as RoadSummary[]) {
                roads++;
                merged += road.merged;
                squeezed += road.squeezed;
                cusps += road.cusps;
                deviation = Math.max(deviation, road.deviation);
                const ways = `${name} w${road.ways.join(',w')}`;
                if (road.maxTurn > 2 + 1e-9) kinked.push(`${ways}: ${road.maxTurn.toFixed(2)}°`);
                // tighter only where the way's own corners are closer than the road is wide
                if (!road.squeezed && road.tightest !== null && road.tightest < road.narrowest / 2 - 1e-9) {
                    tight.push(`${ways}: ${road.tightest.toFixed(2)} m for ${road.narrowest} m`);
                }
                // and the line stays on the road: never further from a node than the road is wide
                if (road.deviation > road.widest + 1e-9) astray.push(`${ways}: ${road.deviation.toFixed(1)} m`);
            }
        }
        engine.free();
        expect(roads).toBeGreaterThan(2000);
        expect(kinked).toEqual([]);
        expect(tight).toEqual([]);
        expect(astray).toEqual([]);
        // for the record
        console.info(`yardstick roads: ${roads}; corners merged ${merged}, squeezed ${squeezed}; cusps ${cusps}; furthest from the way ${deviation.toFixed(1)} m`);
    }, YARDSTICK_MS);
});
