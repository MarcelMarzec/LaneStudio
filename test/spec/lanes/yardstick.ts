/*
 * The yardstick's own parts (test/yardstick, scripts/yardstick_junctions.js): the ten checks on small drawings made
 * by hand, and the junction picker on small road maps
 */
import {
    clearJunctions, drivableMovements, lanesUsed, noCrossings, noGaps, simpleLanes, smoothJoins, squareStopLines,
    steadyDrawing, turnMatches
} from '../../yardstick/checks';
import type { Drawing, DrawnRoad, Travel, Vec } from '../../yardstick/drawing';
import { classify, junctionElements, pick, ringType, rings, roadGraph } from '../../../scripts/yardstick_junctions.js';
import fs from 'node:fs';
import { tagCoverage } from '../../yardstick/coverage';

/* ---------- drawings made by hand ---------- */

/** a straight road from a to b, its lanes 3 m wide left to right looking from a to b */
function road(id: string, a: Vec, b: Vec, travels: Travel[], ends: [string, string], extra: Partial<DrawnRoad> = {}): DrawnRoad {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const l = Math.hypot(dx, dy);
    const left: Vec = [-dy / l, dx / l];
    const half = travels.length * 1.5;
    const edge = (k: number): Vec[] => {
        const o = half - k * 3;
        return [[a[0] + left[0] * o, a[1] + left[1] * o], [b[0] + left[0] * o, b[1] + left[1] * o]];
    };
    const edges = travels.map((_, k) => edge(k)).concat([edge(travels.length)]);
    return {
        id, way: id.split(':')[0], from: ends[0], to: ends[1], nodes: [...ends], centre: [a, b],
        lanes: travels.map((travel, k) => ({ ref: `${travel}:${k}`, travel, kind: 'general', turns: [], polygon: [edges[k][0], edges[k][1], edges[k + 1][1], edges[k + 1][0]] })),
        edges, paint: edges.slice(1, -1), arrows: [], inJunction: false, onRing: false, middle: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
        ...extra
    };
}

const square = (x0: number, y0: number, x1: number, y1: number): Vec[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const drawing = (parts: Partial<Drawing>): Drawing => ({ roads: [], junctions: [], movements: [], connectors: [], stopLines: [], nodes: new Map(), ...parts });

/** a crossroads at the origin, a 12 m box, each road two lanes (in on the left, as in the UK) running out 50 m */
function crossroads(): Drawing {
    const roads = [
        road('w1:0', [-56, 0], [-6, 0], ['backward', 'forward'], ['n1', 'n0']),
        road('w2:0', [6, 0], [56, 0], ['backward', 'forward'], ['n0', 'n2']),
        road('w3:0', [0, -56], [0, -6], ['backward', 'forward'], ['n3', 'n0']),
        road('w4:0', [0, 6], [0, 56], ['backward', 'forward'], ['n0', 'n4'])
    ];
    const nodes = new Map<string, Vec>([['n0', [0, 0]], ['n1', [-56, 0]], ['n2', [56, 0]], ['n3', [0, -56]], ['n4', [0, 56]]]);
    return drawing({ roads, nodes, junctions: [{ id: 'n0', nodes: ['n0'], polygons: [square(-6, -6, 6, 6)] }] });
}

describe('yardstick checks', () => {
    it('passes lanes side by side, and fails lanes that overlap or cross themselves', () => {
        expect(simpleLanes(crossroads(), 100).failed).toBe(0);
        const d = crossroads();
        d.roads[0].lanes[1].polygon = square(-50, -1, -10, 4);   // over its neighbour, so both fail
        expect(simpleLanes(d, 100).failed).toBe(2);
        d.roads[0].lanes[1].polygon = [[-50, 0], [-10, 3], [-10, 0], [-50, 3]];   // a bow tie
        expect(simpleLanes(d, 100).examples.some(e => e.includes('crosses itself'))).toBe(true);
    });

    it('passes roads that meet their junction, and fails a gap', () => {
        expect(noGaps(crossroads(), 100).failed).toBe(0);
        const d = crossroads();
        d.roads[1] = road('w2:0', [8, 0], [56, 0], ['backward', 'forward'], ['n0', 'n2']);   // 2 m short of the box
        expect(noGaps(d, 100).failed).toBe(1);
    });

    it('measures a kink at a join beyond the ways\' own bend', () => {
        const nodes = new Map<string, Vec>([['a', [-40, 0]], ['j', [0, 0]], ['b', [40, 0]]]);
        const straight = drawing({ nodes, roads: [road('w1:0', [-40, 0], [0, 0], ['forward'], ['a', 'j']), road('w2:0', [0, 0], [40, 0], ['forward'], ['j', 'b'])] });
        expect(smoothJoins(straight, 100)).toMatchObject({ units: 1, failed: 0 });
        // the second way's edges bend 10° while its line runs straight on
        const kinked = drawing({ nodes, roads: [straight.roads[0], { ...road('w2:0', [0, 0], [40, 7], ['forward'], ['j', 'b']), centre: [[0, 0], [40, 0]] }] });
        expect(smoothJoins(kinked, 100).failed).toBe(1);
        // where the ways themselves bend, edges bending with them are smooth
        const bent = drawing({ nodes, roads: [straight.roads[0], road('w2:0', [0, 0], [40, 7], ['forward'], ['j', 'b'])] });
        expect(noGaps(bent, 100).failed + smoothJoins(bent, 100).failed).toBeLessThanOrEqual(1);
    });

    it('wants a movement from every lane arriving at a junction, and into every lane leaving', () => {
        const d = crossroads();
        expect(lanesUsed(d, 100)).toMatchObject({ units: 8, failed: 8 });
        // straight on both ways along w1–w2 and w3–w4
        d.movements = [
            { junction: 'n0', from: { road: 'w1:0', lane: 1 }, to: { road: 'w2:0', lane: 1 }, line: [[-6, -1.5], [6, -1.5]] },
            { junction: 'n0', from: { road: 'w2:0', lane: 0 }, to: { road: 'w1:0', lane: 0 }, line: [[6, 1.5], [-6, 1.5]] },
            { junction: 'n0', from: { road: 'w3:0', lane: 1 }, to: { road: 'w4:0', lane: 1 }, line: [[1.5, -6], [1.5, 6]] },
            { junction: 'n0', from: { road: 'w4:0', lane: 0 }, to: { road: 'w3:0', lane: 0 }, line: [[-1.5, 6], [-1.5, -6]] }
        ];
        expect(lanesUsed(d, 100)).toMatchObject({ units: 8, failed: 0 });
    });

    it('fails movements from one approach that cross', () => {
        const d = crossroads();
        d.roads[0] = road('w1:0', [-56, 0], [-6, 0], ['forward', 'forward'], ['n1', 'n0']);
        d.movements = [
            { junction: 'n0', from: { road: 'w1:0', lane: 0 }, to: { road: 'w3:0', lane: 0 }, line: [[-6, 1.5], [0, 0], [1.5, -6]] },
            { junction: 'n0', from: { road: 'w1:0', lane: 1 }, to: { road: 'w4:0', lane: 1 }, line: [[-6, -1.5], [0, 0], [1.5, 6]] }
        ];
        expect(noCrossings(d, 100).failed).toBe(1);
    });

    it('fails a movement off the road, or turning tighter than a car can', () => {
        const d = crossroads();
        const arc = (r: number, cx: number, cy: number) => Array.from({ length: 13 }, (_, i) => [cx + r * Math.cos(i * Math.PI / 24), cy + r * Math.sin(i * Math.PI / 24)] as Vec);
        d.movements = [{ junction: 'n0', from: { road: 'w1:0', lane: 1 }, to: { road: 'w3:0', lane: 0 }, line: arc(6, -6, -6) }];
        expect(drivableMovements(d, 100).failed).toBe(0);
        d.movements = [{ junction: 'n0', from: { road: 'w1:0', lane: 1 }, to: { road: 'w3:0', lane: 0 }, line: arc(2, -4, -4) }];
        expect(drivableMovements(d, 100).examples[0]).toMatch(/radius/);
        d.movements = [{ junction: 'n0', from: { road: 'w1:0', lane: 1 }, to: { road: 'w3:0', lane: 0 }, line: [[-6, -1.5], [-20, -20], [1.5, -6]] }];
        expect(drivableMovements(d, 100).examples[0]).toMatch(/off the road/);
    });

    it('wants stop lines square across their own lanes', () => {
        const d = crossroads();
        d.nodes.set('s', [-8, -1.5]);
        d.roads[0].nodes = ['n1', 's', 'n0'];
        d.stopLines = [{ id: 'stop', node: 's', kind: 'stop_line', line: [[-8, 0], [-8, -3]] }];
        expect(squareStopLines(d, 100)).toMatchObject({ units: 1, failed: 0 });
        d.stopLines = [{ id: 'stop', node: 's', kind: 'stop_line', line: [[-7, 0], [-9, -3]] }];
        expect(squareStopLines(d, 100).examples[0]).toMatch(/off square/);
        d.stopLines = [{ id: 'stop', node: 's', kind: 'stop_line', line: [[-8, 3], [-8, -3]] }];
        expect(squareStopLines(d, 100).examples[0]).toMatch(/the other way/);
    });

    it('fails lane lines and arrows inside a junction', () => {
        expect(clearJunctions(crossroads(), 100).failed).toBe(0);
        const d = crossroads();
        d.roads[0].paint = [[[-56, 0], [-2, 0]]];
        expect(clearJunctions(d, 100).failed).toBe(1);
    });

    it('reads turn arrows as turns of the right size and side', () => {
        expect(turnMatches('through', 10)).toBe(true);
        expect(turnMatches('left', 90)).toBe(true);
        expect(turnMatches('left', -90)).toBe(false);
        expect(turnMatches('slight_right', -30)).toBe(true);
        expect(turnMatches('merge_to_left', 0)).toBeUndefined();
    });

    it('wants the same drawing twice, and an edit to change only what it touches', () => {
        const before = crossroads();
        const moved = crossroads();
        moved.roads[1] = road('w2:0', [6, 1], [56, 1], ['backward', 'forward'], ['n0', 'n2']);
        expect(steadyDrawing(before, crossroads(), crossroads(), 'w1', ['n1', 'n0'])).toMatchObject({ units: 2, failed: 0 });
        // an edit to w1 may change the junction and the roads meeting it, but not a road beyond them
        expect(steadyDrawing(before, crossroads(), moved, 'w1', ['n1', 'n0']).failed).toBe(0);
        const far = crossroads();
        far.roads[1] = { ...far.roads[1], from: 'n5', to: 'n2', paint: [[[10, 9], [50, 9]]] };
        before.roads[1] = { ...before.roads[1], from: 'n5' };
        expect(steadyDrawing(before, before, far, 'w1', ['n1', 'n0']).failed).toBe(1);
    });
});

/* ---------- picking junctions ---------- */

/** Overpass ways with geometry from [id, tags, [[lon, lat]…]] (nodes numbered by position) */
function elements(ways: [number, Record<string, string>, [number, number][]][], nodes: { id: number; tags: Record<string, string> }[] = []): any[] {
    const ids = new Map<string, number>();
    const idOf = (p: [number, number]) => {
        const key = p.join(',');
        if (!ids.has(key)) ids.set(key, ids.size + 1);
        return ids.get(key)!;
    };
    return [
        ...ways.map(([id, tags, coords]) => ({ type: 'way', id, tags, nodes: coords.map(idOf), geometry: coords.map(([lon, lat]) => ({ lon, lat })) })),
        ...nodes.map(n => ({ type: 'node', ...n }))
    ];
}
const D = 0.001;   // about 70 to 110 m in Britain

describe('yardstick junction picker', () => {
    const at = (lon: number, lat: number): [number, number] => [lon, lat];
    const centre = at(-1, 52);
    const arm = (dx: number, dy: number) => [centre, at(-1 + dx * D, 52 + dy * D)] as [number, number][];

    it('tells crossroads, T junctions and forks apart', () => {
        const cross = roadGraph(elements([[1, { highway: 'primary' }, [at(-1 - D, 52), centre, at(-1 + D, 52)]], [2, { highway: 'residential' }, [at(-1, 52 - D), centre, at(-1, 52 + D)]]]));
        expect(classify(cross, 2)).toBe('crossroads');
        expect(classify(cross, 2, [centre])).toBe('crossroads_signals');
        const tee = roadGraph(elements([[1, { highway: 'primary' }, [at(-1 - D, 52), centre, at(-1 + D, 52)]], [2, { highway: 'residential' }, arm(0, 1)]]));
        expect(classify(tee, 2)).toBe('t_junction');
        const fork = roadGraph(elements([[1, { highway: 'primary' }, [at(-1, 52 - D), centre]], [2, { highway: 'primary' }, arm(0.2, 1)], [3, { highway: 'primary' }, arm(-0.2, 1)]]));
        expect(classify(fork, 2)).toBe('y_fork');
        const mini = roadGraph(elements([[1, { highway: 'primary' }, [at(-1 - D, 52), centre, at(-1 + D, 52)]], [2, { highway: 'residential' }, arm(0, 1)]], [{ id: 2, tags: { highway: 'mini_roundabout' } }]));
        expect(classify(mini, 2)).toBe('mini_roundabout');
    });

    it('tells a motorway\'s exits from its joins', () => {
        const exit = roadGraph(elements([[1, { highway: 'motorway' }, [at(-1, 52 - D), centre, at(-1, 52 + D)]], [2, { highway: 'motorway_link' }, arm(0.3, 1)]]));
        expect(classify(exit, 2)).toBe('motorway_diverge');
        const join = roadGraph(elements([[1, { highway: 'motorway' }, [at(-1, 52 - D), centre, at(-1, 52 + D)]], [2, { highway: 'motorway_link' }, [at(-1 + 0.3 * D, 52 - D), centre]]]));
        expect(classify(join, 2)).toBe('motorway_merge');
    });

    it('finds roundabouts and their kind', () => {
        const ring = Array.from({ length: 9 }, (_, i) => at(-1 + 0.0004 * Math.cos(i * Math.PI / 4), 52 + 0.00025 * Math.sin(i * Math.PI / 4)));
        const arms: [number, Record<string, string>, [number, number][]][] = [0, 2, 5].map((k, n) => [10 + n, { highway: 'primary' }, [ring[k], at(ring[k][0] * 1 + (ring[k][0] + 1) * 2, ring[k][1] + (ring[k][1] - 52) * 2)]]);
        const graph = roadGraph(elements([[1, { highway: 'primary', junction: 'roundabout', lanes: '2' }, ring], ...arms]));
        const [found] = rings(graph);
        expect(ringType(found)).toBe('roundabout_multi');
        expect(ringType({ ...found, turbo: true })).toBe('roundabout_turbo');
        expect(ringType({ ...found, arms: 2 })).toBeNull();
    });

    it('picks the same junctions every time, types in turn, none close together', () => {
        const all = Array.from({ length: 40 }, (_, i) => ({
            type: ['crossroads', 't_junction'][i % 2], area: `place ${i % 4}`, seed: `n${i}`, at: [-1 + (i % 10) * 0.01, 52 + Math.floor(i / 10) * 0.01], radius: 120
        }));
        all.push({ type: 'crossroads', area: 'place 0', seed: 'n99', at: [-1 + 0.0001, 52], radius: 120 });   // 7 m from n0
        const chosen = pick(all, 30);
        expect(chosen).toHaveLength(30);
        expect(pick(all, 30)).toEqual(chosen);
        expect(chosen.filter(c => c.type === 'crossroads')).toHaveLength(15);
        expect(chosen.some(c => c.seed === 'n99') && chosen.some(c => c.seed === 'n0')).toBe(false);
    });

    it('splits a place\'s data into each junction\'s share as Overpass would', () => {
        const data = elements([[1, { highway: 'primary' }, [at(-1, 52), at(-1 + D, 52)]], [2, { highway: 'primary' }, [at(-1 + 5 * D, 52), at(-1 + 6 * D, 52)]]]);
        const nodes = data.flatMap(w => w.geometry.map((g: { lat: number; lon: number }, i: number) => ({ type: 'node', id: w.nodes[i], lat: g.lat, lon: g.lon })));
        const mine = junctionElements([...data, ...nodes], [-1, 52], 150);
        expect(mine.filter(e => e.type === 'way').map(e => e.id)).toEqual([1]);
        expect(mine.filter(e => e.type === 'node')).toHaveLength(2);
    });
});

describe('tag coverage', () => {
    it('draws at least as many keys and tags in every wiki group as the yardstick\'s baseline', () => {
        if (!fs.existsSync('test/yardstick/baseline.json')) return;
        const baseline = JSON.parse(fs.readFileSync('test/yardstick/baseline.json', 'utf8')).coverage.groups as Record<string, { drawn: number }>;
        const now = tagCoverage().groups;
        const fewer = Object.entries(baseline).filter(([group, { drawn }]) => (now[group]?.drawn ?? 0) < drawn).map(([group]) => group);
        expect(fewer).toEqual([]);
    });
});
