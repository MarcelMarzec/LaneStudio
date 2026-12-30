import fs from 'node:fs';
import zlib from 'node:zlib';

import { laneDriveSide } from '../../../../modules/lanes/core/drive_side';
import { isLaneRoad } from '../../../../modules/lanes/core/roads';
import { applyBatch, encodeBatch } from '../../../../modules/lanes/engine/encode';
import { laneLayout, setLaneWidthScale, type LaneLayout, type RoadsideStrip } from '../../../../modules/lanes/geometry/layout';

/** a run over all 500 yardstick junctions: slower on CI than the default 5 s allows */
const YARDSTICK_MS = 120_000;

type Glue = typeof import('../../../../engine/pkg/lane_engine.js');
type Engine = InstanceType<Glue['Engine']>;
type Graph = InstanceType<typeof iD.coreGraph>;
type NodeId = `n${number}`;
type WayId = `w${number}`;

const wasm = 'engine/pkg/lane_engine_bg.wasm';

/** what both give, rounded to the micrometre */
interface Layout {
    lanes: string[];
    widths: number[];
    total: number;
    edges: number[];
    shiftStart: number;
    shiftEnd: number;
    widthsAlong?: { start: number[]; end: number[] };
    joined?: { start: boolean; end: boolean };
    assumed: boolean;
    roadside: { left: Strip[]; right: Strip[]; kerbs: { left?: string; right?: string } };
}

interface Strip {
    kind: string;
    width: number;
    assumed: boolean;
    parking?: { orientation: string; position: string; markings: boolean; use?: string };
    cycle?: { lane?: string; travel: string };
}

const round = (v: number) => Math.round(v * 1e6) / 1e6 + 0;
/** the cycle lane lines only the engine reads (`pictogram`, `share_parking`: step 5i), left out to compare with today's */
const enginesOnly = new Set(['pictogram', 'share_parking']);
const todaysStrip = (s: Strip): Strip => {
    if (!s.cycle?.lane || !enginesOnly.has(s.cycle.lane)) return { ...s, width: round(s.width) };
    return { ...s, width: round(s.width), cycle: { travel: s.cycle.travel } };
};
const rounded = (l: Layout): Layout => ({
    ...l,
    widths: l.widths.map(round),
    total: round(l.total),
    edges: l.edges.map(round),
    shiftStart: round(l.shiftStart),
    shiftEnd: round(l.shiftEnd),
    ...(l.widthsAlong ? { widthsAlong: { start: l.widthsAlong.start.map(round), end: l.widthsAlong.end.map(round) } } : {}),
    roadside: {
        left: l.roadside.left.map(todaysStrip),
        right: l.roadside.right.map(todaysStrip),
        kerbs: l.roadside.kerbs
    }
});

/** today's roadside strips, as the engine writes them */
const strip = (s: RoadsideStrip): Strip => ({
    kind: s.kind,
    width: s.width,
    assumed: s.assumed,
    ...(s.parking ? {
        parking: {
            orientation: s.parking.orientation, position: s.parking.position, markings: s.parking.markings,
            ...(s.parking.use ? { use: s.parking.use } : {})
        }
    } : {}),
    ...(s.cycle ? { cycle: { ...(s.cycle.lane ? { lane: s.cycle.lane } : {}), travel: s.cycle.travel } } : {})
});

function todays(layout: LaneLayout): Layout {
    return rounded({
        lanes: layout.lanes.map(l => `${l.ref.direction}:${l.ref.index}`),
        widths: layout.lanes.map(l => l.width),
        total: layout.total,
        edges: layout.edges,
        shiftStart: layout.shiftStart,
        shiftEnd: layout.shiftEnd,
        ...(layout.widthsAlong ? { widthsAlong: layout.widthsAlong } : {}),
        ...(layout.joined ? { joined: layout.joined } : {}),
        assumed: layout.assumed,
        roadside: {
            left: layout.roadside.left.map(strip),
            right: layout.roadside.right.map(strip),
            kerbs: {
                ...(layout.kerbMarkings.left ? { left: layout.kerbMarkings.left } : {}),
                ...(layout.kerbMarkings.right ? { right: layout.kerbMarkings.right } : {})
            }
        }
    });
}

// main's placement tests' roads (test/spec/lanes/geometry/placement.ts): the wiki's examples near Berlin, sections of
// 40 m running west to east, each its own way
const m = 1 / 111320;
const mx = m / Math.cos(52.52 * Math.PI / 180);
const at = (dx: number, dy: number): [number, number] => [13.40 + dx * mx, 52.52 + dy * m];
type Tags = Record<string, string>;
function road(sections: { tags: Tags; reversed?: boolean }[]): Graph {
    const nodes = sections.concat([{ tags: {} }]).map((_, i) => new iD.osmNode({ id: `n${i + 1}` as NodeId, loc: at(i * 40, 0) }));
    const ways = sections.map(({ tags, reversed }, i) => {
        const ids = [`n${i + 1}`, `n${i + 2}`] as NodeId[];
        return new iD.osmWay({ id: `w${i + 1}` as WayId, nodes: reversed ? ids.reverse() : ids, tags });
    });
    return new iD.coreGraph([...nodes, ...ways]);
}
const motorway = (tags: Tags): Tags => ({ highway: 'motorway', oneway: 'yes', ...tags });
const primary = (tags: Tags): Tags => ({ highway: 'primary', ...tags });
const placementRoads = (): Graph[] => [
    road([
        { tags: motorway({ lanes: '1' }) },
        { tags: motorway({ lanes: '2', placement: 'middle_of:1' }) },
        { tags: motorway({ lanes: '4', placement: 'middle_of:2' }) },
        { tags: motorway({ lanes: '3', placement: 'transition' }) },
        { tags: motorway({ lanes: '3', placement: 'right_of:1' }) }
    ]),
    road([
        { tags: primary({ lanes: '3', 'lanes:backward': '2', 'lanes:forward': '1', 'placement:forward': 'left_of:1' }) },
        { tags: primary({ lanes: '3', 'lanes:backward': '1', 'lanes:forward': '2', 'placement:forward': 'left_of:1' }) },
        { tags: primary({ lanes: '3', 'lanes:backward': '1', 'lanes:forward': '2', placement: 'transition' }) },
        { tags: primary({ lanes: '4', 'lanes:backward': '1', 'lanes:forward': '3', 'placement:forward': 'left_of:2' }) },
        { tags: primary({ lanes: '3', 'lanes:backward': '1', 'lanes:forward': '2', 'placement:backward': 'middle_of:1' }) }
    ]),
    road([{ tags: primary({ lanes: '3', 'lanes:backward': '2', 'lanes:forward': '1', 'placement:backward': 'left_of:1' }) }]),
    road([
        { tags: primary({ lanes: '3', 'lanes:backward': '2', 'lanes:forward': '1', 'placement:forward': 'left_of:1' }) },
        { tags: primary({ lanes: '3', 'lanes:backward': '1', 'lanes:forward': '2', placement: 'transition' }), reversed: true },
        { tags: primary({ lanes: '4', 'lanes:backward': '1', 'lanes:forward': '3', 'placement:forward': 'left_of:2' }) }
    ]),
    road([
        { tags: motorway({ lanes: '3', placement: 'middle_of:2' }) },
        { tags: motorway({ lanes: '4', placement: 'transition' }) },
        { tags: motorway({ lanes: '4', placement: 'middle_of:2' }) }
    ]),
    road([{ tags: primary({ oneway: '-1', lanes: '2', placement: 'middle_of:1' }) }]),
    road([{ tags: primary({ lanes: '3', 'lanes:backward': '2', 'lanes:forward': '1', placement: 'right_of:2' }) }]),
    road([{ tags: motorway({ lanes: '4', 'placement:start': 'middle_of:2', 'placement:end': 'right_of:2' }) }]),
    road([{ tags: primary({ lanes: '4', 'placement:forward:start': 'left_of:2', 'placement:forward': 'left_of:1' }) }]),
    road([
        { tags: motorway({ lanes: '3', placement: 'middle_of:2' }) },
        { tags: motorway({ lanes: '4', 'placement:end': 'middle_of:2' }) }
    ]),
    road([
        { tags: motorway({ lanes: '4', placement: 'middle_of:2' }) },
        { tags: motorway({ lanes: '4', 'placement:start': 'middle_of:1' }) }
    ]),
    road([
        { tags: primary({ lanes: '2', width: '9', 'width:lanes': '3|' }) },
        { tags: primary({ lanes: '3', 'width:lanes:start': '3|3|0', 'width:lanes:end': '3|3|3' }) },
        { tags: motorway({ lanes: '2', width: '3' }) }
    ]),
    // widths given at the ends (wiki: Proposal:Suffix start and end), with a cycle lane, a lane of its own, and placement
    road([
        { tags: primary({ lanes: '2', 'width:start': '6', 'width:end': '9' }) },
        { tags: primary({ lanes: '2', width: '8', 'width:end': '6.5', 'cycleway:left': 'lane' }) },
        { tags: primary({ lanes: '3', 'lanes:forward': '2', 'width:start': '7', 'width:lanes:forward:start': '|0' }) },
        { tags: motorway({ lanes: '2', 'width:lanes:start': '|0', placement: 'right_of:1' }) },
        { tags: motorway({ lanes: '2', 'width:lanes': '3|3', 'width:carriageway:start': '1', 'width:lanes:start': '3|' }) },
        { tags: motorway({ lanes: '2', 'width:start': 'narrow', 'est_width:end': '10', placement: 'middle_of:2' }), reversed: true }
    ])
];

/** The engine's lanes across each way give `laneLayout`'s answers, placement included (step 2c) */
describe('the engine\'s lanes across the road', () => {
    let glue: Glue;
    beforeAll(async () => {
        if (!fs.existsSync(wasm)) throw new Error('The engine is not built: run npm run build:engine');
        glue = await import('../../../../engine/pkg/lane_engine.js');
        glue.initSync({ module: fs.readFileSync(wasm) });
    });

    const load = (engine: Engine, graph: Graph, entities: iD.OsmEntity[]) => {
        // Great Britain's lane widths everywhere, as today's layout has them, so the two compare
        const batch = encodeBatch(entities, [], true, way => ({ left: laneDriveSide(way, graph) === 'left', country: 'GB' }));
        applyBatch(engine, batch);
    };
    const engines = (engine: Engine, id: string) => {
        const json = JSON.parse(engine.wayLayout(Number(id.slice(1)))) as Layout | null;
        return json && rounded(json);
    };

    it('places the way as main does on the wiki\'s placement examples', () => {
        const engine = new glue.Engine();
        for (const graph of placementRoads()) {
            const entities = Object.values(graph.base().entities).filter(Boolean) as iD.OsmEntity[];
            load(engine, graph, entities);
            for (const way of entities.filter(e => e.type === 'way')) {
                expect(engines(engine, way.id), `${way.id} ${JSON.stringify(way.tags)}`).toEqual(todays(laneLayout(way as iD.OsmWay, graph)));
            }
        }
        engine.free();
    });

    it('draws every lane as many times its width as the Lane width setting says', () => {
        const engine = new glue.Engine();
        const graph = placementRoads()[0];
        const entities = Object.values(graph.base().entities).filter(Boolean) as iD.OsmEntity[];
        load(engine, graph, entities);
        const ways = entities.filter(e => e.type === 'way');
        engine.takeDirty();
        const tagged = ways.map(way => engines(engine, way.id));
        try {
            setLaneWidthScale(0.5);
            engine.setLaneWidth(0.5);
            // every road is built again
            expect(engine.takeDirty().length).toBe(ways.length);
            for (const way of ways) expect(engines(engine, way.id), way.id).toEqual(todays(laneLayout(way as iD.OsmWay, graph)));
            expect(ways.map(way => engines(engine, way.id))).not.toEqual(tagged);
        } finally {
            setLaneWidthScale(1);
        }
        engine.setLaneWidth(1);
        expect(ways.map(way => engines(engine, way.id))).toEqual(tagged);
        engine.free();
    });

    it('gives main\'s lanes across every road in the yardstick', () => {
        const engine = new glue.Engine();
        const differ: string[] = [];
        let compared = 0;
        for (const group of ['uk', 'eu', 'world']) {
            const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(`test/yardstick/data/${group}.json.gz`)).toString()) as {
                junctions: Record<string, { nodes: Record<NodeId, { loc: [number, number]; tags: Tags }>; ways: Record<WayId, { nodes: NodeId[]; tags: Tags }> }>;
            };
            for (const [name, junction] of Object.entries(data.junctions)) {
                const entities: iD.OsmEntity[] = [
                    ...(Object.entries(junction.nodes) as [NodeId, { loc: [number, number]; tags: Tags }][]).map(([id, n]) => new iD.osmNode({ id, loc: n.loc, tags: n.tags })),
                    ...(Object.entries(junction.ways) as [WayId, { nodes: NodeId[]; tags: Tags }][]).map(([id, w]) => new iD.osmWay({ id, nodes: w.nodes, tags: w.tags }))
                ];
                const graph = new iD.coreGraph(entities);
                load(engine, graph, entities);
                for (const way of entities) {
                    if (way.type !== 'way' || !isLaneRoad(way)) continue;
                    const today = laneLayout(way, graph);
                    compared++;
                    const a = engines(engine, way.id);
                    const b = todays(today);
                    if (JSON.stringify(a) !== JSON.stringify(b)) differ.push(`${name} ${way.id}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
                }
            }
        }
        engine.free();
        expect(compared).toBeGreaterThan(5000);
        expect(differ.slice(0, 5)).toEqual([]);
    }, YARDSTICK_MS);
});
