import fs from 'node:fs';
import { isLaneRoad } from '../../../../modules/lanes/core/roads';
import { metricFrame } from '../../../../modules/lanes/geometry/frame';
import { streetGeometry } from '../../../../modules/lanes/geometry/street';
import { laneLayout, laneWidthScale, setLaneWidthScale } from '../../../../modules/lanes/geometry/layout';
import { isLanePart, lanePartKind, roadGeometry } from '../../../../modules/lanes/geometry/road_geometry';
import { vehicleRoutes } from '../../../../modules/lanes/geometry/routing';
import { isTrafficIsland } from '../../../../modules/lanes/model/street_features';

/** The roads, islands and barriers round two Lincoln junctions: Carholme Road at Brayford Way, and Ropewalk (A57) */
function lincoln(name: 'lincoln_carholme_road' | 'lincoln_ropewalk') {
    const data = JSON.parse(fs.readFileSync(`test/spec/lanes/fixtures/${name}.json`, 'utf8'));
    const entities: any[] = [
        ...Object.entries<any>(data.nodes).map(([id, n]) => new iD.osmNode({ id: id as never, loc: n.loc, tags: n.tags })),
        ...Object.entries<any>(data.ways).map(([id, w]) => new iD.osmWay({ id: id as never, nodes: w.nodes, tags: w.tags })),
        ...Object.entries<any>(data.relations).map(([id, r]) => new iD.osmRelation({ id: id as never, tags: r.tags, members: r.members }))
    ];
    const graph = new iD.coreGraph(entities) as any;
    const all = entities.map(e => graph.entity(e.id));
    const islands = all.filter((e: any) => e.type === 'way' && e.isClosed() && isTrafficIsland(e.tags));
    const parts = all.filter((e: any) => isLanePart(e) && !isLaneRoad(e));
    return { graph, all, geometry: roadGeometry(all.filter(isLaneRoad), graph, [], islands, parts) };
}

/** Each route from a lane, as `way[lane]` joined by spaces */
function routesFrom(graph: any, wayID: string, lane: number): string[] {
    const last = graph.entity(wayID).nodes.length - 1;
    return vehicleRoutes(graph, wayID as never, { direction: 'forward', index: lane }, 0, last, 'car').routes
        .map(route => route.runs.map(run => `${run.wayID}[${run.enter.index}]`).join(' '));
}

describe('Lincoln: Carholme Road and Brayford Way', () => {
    const { graph, all, geometry } = lincoln('lincoln_carholme_road');
    const runs = (id: string) => geometry.visuals.get(id)?.runs ?? [];

    it('runs roads on straight out of the lanes they carry on', () => {
        // w779435949's left;through lane into the one-lane w1262519356, 3.5 m left of its line
        const through = runs('w1262519356').find(r => r.atStart)!;
        expect(through.edges[0]).toBeCloseTo(-5.25, 1);
        expect(through.edges[1]).toBeCloseTo(-1.75, 1);
        // w1262525505's two lanes into w1262519355 and w1262519357, a lane each
        expect(runs('w1262519355')[0]?.edges[1]).toBeCloseTo(0, 1);
        expect(runs('w1262519357')[0]?.edges[0]).toBeCloseTo(0, 1);
        // the bridge (w836171439) into w779435952 away and the one-lane w1459384668 back
        expect(runs('w779435952').find(r => r.atStart)?.cut).toBeDefined();
        const back = runs('w1459384668').find(r => !r.atStart)!;
        expect(back.cut).toBeDefined();
        expect(Math.abs(back.edges[1]! - back.edges[0]!)).toBeCloseTo(3.5, 0);
    });

    it('routes each lane only where its arrows go', () => {
        // both right-turn lanes of w779435949, each keeping to its lane; its left;through lane never turns right
        expect(routesFrom(graph, 'w779435949', 1)).toEqual([expect.stringMatching(/^w779435949\[1\] w1262519351\[0\] w779435951\[0\]/)]);
        expect(routesFrom(graph, 'w779435949', 2)).toEqual([expect.stringMatching(/^w779435949\[2\] w1262519351\[1\] w779435951\[1\]/)]);
        expect(routesFrom(graph, 'w779435949', 0).every(r => !r.includes('w1262519351'))).toBe(true);
        // w779334173's through;right lane only into w1262519357, not the left turn
        const routes = routesFrom(graph, 'w779334173', 1);
        expect(routes.length).toBeGreaterThan(0);
        expect(routes.every(r => r.includes('w1262519357') && !r.includes('w1262519355'))).toBe(true);
    });

    it('moves the crossing at an island\'s nose with the road, but not the road for a fence a metre in', () => {
        const frame = metricFrame(graph.entity('n324653291').loc);
        const crossing = streetGeometry(all, graph, geometry.visuals).markings.find(m => m.key === 'n324653291-crossing')!;
        const middle = crossing.points.map(p => frame.toMetres(p)).reduce((sum, p) => [sum[0] + p[0] / 4, sum[1] + p[1] / 4], [0, 0]);
        expect(Math.hypot(middle[0], middle[1])).toBeGreaterThan(0.8);
        for (const id of ['w1262525504', 'w779334173', 'w1262525505']) expect(geometry.visuals.get(id)?.parts ?? []).toHaveLength(0);
    });

    it('carries the kerb round the bend where the road divides without folding back', () => {
        const way = graph.entity('w1262525505');
        const frame = metricFrame(graph.entity(way.first()).loc);
        const [a, b] = [way.first(), way.nodes[1]].map((id: string) => frame.toMetres(graph.entity(id).loc));
        const kerb = geometry.pieces.find(p => p.wayID === 'w1262525505')!.boundaries[0].map(p => frame.toMetres(p));
        for (let i = 1; i < kerb.length; i++) {
            expect((kerb[i][0] - kerb[i - 1][0]) * (b[0] - a[0]) + (kerb[i][1] - kerb[i - 1][1]) * (b[1] - a[1])).toBeGreaterThanOrEqual(-1e-6);
        }
    });
});

describe('Lincoln: Ropewalk', () => {
    it('routes into the turn lane added where the road widens', () => {
        // w1589747429's right lane into lanes 2 and 3 of w108897351, and right into The Sidings (w836171448)
        const { graph } = lincoln('lincoln_ropewalk');
        const routes = routesFrom(graph, 'w1589747429', 1);
        expect(routes.some(r => r.includes('w108897351[2]') && r.includes('w836171448'))).toBe(true);
        expect(routes.some(r => r.includes('w108897351[1]'))).toBe(true);
        expect(routesFrom(graph, 'w1589747429', 0).every(r => !r.includes('w836171448'))).toBe(true);
    });

    it('routes into every lane of the road it widens into that leads on the same way, out to the last lane', () => {
        // westbound: two lanes (w1589747424) widen to four, through|through|right|right (w951231045), before the
        // roundabout; from the right lane, right goes by either right-turn lane, the outer one included
        const { graph } = lincoln('lincoln_ropewalk');
        const last = graph.entity('w1589747424').nodes.length - 1;
        const { routes } = vehicleRoutes(graph, 'w1589747424' as never, { direction: 'forward', index: 1 }, 0, last, 'car');
        const widened = routes.map(route => route.runs.find(run => run.wayID === 'w951231045')!).filter(Boolean);
        const lanesOf = (run: typeof widened[number]) => [run.enter.index, ...(run.also ?? []).map(a => a.enter.index)].sort();
        // straight on in its own lane; round the roundabout to the right in lanes 3 and 4 (indexes 2 and 3)
        expect(widened.map(lanesOf)).toEqual(expect.arrayContaining([[1], [2, 3]]));
        // one route each, not one per lane: the panel lists each way on once
        expect(new Set(routes.map(r => r.moves.map(m => m.toWayID).join())).size).toBe(routes.length);
        // the lane started in is never another lane
        expect(routes.every(route => !route.runs[0].also)).toBe(true);
    });
});

describe('features the lanes keep to', () => {
    it('knows islands, kerbs, barriers, boundaries and pedestrian areas by their tags', () => {
        expect(lanePartKind({ road_marking: 'hatched' })).toBe('painted');
        expect(lanePartKind({ 'area:highway': 'traffic_island' })).toBe('island');
        expect(lanePartKind({ barrier: 'kerb' })).toBe('kerb');
        expect(lanePartKind({ barrier: 'guard_rail' })).toBe('barrier');
        expect(lanePartKind({ barrier: 'fence' })).toBe('boundary');
        expect(lanePartKind({ highway: 'pedestrian', area: 'yes' })).toBe('pedestrian');
        expect(lanePartKind({ highway: 'pedestrian' })).toBeNull();
        expect(lanePartKind({ barrier: 'gate' })).toBeNull();
    });

    // a two-lane road running east, its north kerb 3.25 m from its line, beside a line `kerbAt` metres north
    const at = (dx: number, dy: number): [number, number] => [-1.2 + dx / 111320 / Math.cos(52.63 * Math.PI / 180), 52.63 + dy / 111320];
    const kerb = (tags: Tags, kerbAt: number) => {
        const entities: any[] = [
            new iD.osmNode({ id: 'n1', loc: at(0, 0) }), new iD.osmNode({ id: 'n2', loc: at(120, 0) }),
            new iD.osmNode({ id: 'n3', loc: at(10, kerbAt) }), new iD.osmNode({ id: 'n4', loc: at(110, kerbAt) }),
            new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2'], tags: { highway: 'tertiary', lanes: '2' } }),
            new iD.osmWay({ id: 'w2', nodes: ['n3', 'n4'], tags })
        ];
        const graph = new iD.coreGraph(entities) as any;
        const all = entities.map(e => graph.entity(e.id));
        const piece = roadGeometry(all.filter(isLaneRoad), graph, [], [], all.filter(isLanePart)).pieces.find(p => p.wayID === 'w1')!;
        const frame = metricFrame(at(0, 0));
        return piece.boundaries[0].map(p => frame.toMetres(p)).reduce((best, p) => (Math.abs(p[0] - 60) < Math.abs(best[0] - 60) ? p : best))[1];
    };

    it('moves the road off a kerb or barrier it runs over, and in to a kerb standing off', () => {
        expect(kerb({}, 2.25)).toBeCloseTo(3.25, 1);
        expect(kerb({ barrier: 'kerb' }, 2.25)).toBeLessThan(2.5);
        expect(kerb({ barrier: 'kerb' }, 5)).toBeGreaterThan(4.5);
        expect(kerb({ barrier: 'guard_rail' }, 2.25)).toBeLessThan(2.5);
        expect(kerb({ barrier: 'guard_rail' }, 5)).toBeCloseTo(3.25, 1);
    });

    it('moves the road off a wall or fence only where it cuts well into the lanes', () => {
        expect(kerb({ barrier: 'wall' }, 2.25)).toBeCloseTo(3.25, 1);
        expect(kerb({ barrier: 'fence' }, 1.25)).toBeLessThan(2.9);
        expect(kerb({ barrier: 'wall' }, 5)).toBeCloseTo(3.25, 1);
    });
});

describe('the lane width setting', () => {
    afterEach(() => setLaneWidthScale(1));

    it('draws every lane that many times as wide, from 0.5× to 1.5× in steps of 0.05', () => {
        const graph = new iD.coreGraph([new iD.osmNode({ id: 'n1', loc: [0, 0] }), new iD.osmNode({ id: 'n2', loc: [0.001, 0] }),
            new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2'], tags: { highway: 'primary', lanes: '2', width: '7' } })]) as any;
        const width = () => { const { edges } = laneLayout(graph.entity('w1'), graph); return edges[edges.length - 1] - edges[0]; };
        expect(width()).toBeCloseTo(7, 3);
        setLaneWidthScale(1.5);
        expect(width()).toBeCloseTo(10.5, 3);
        setLaneWidthScale(0.73);
        expect(laneWidthScale()).toBe(0.75);
        setLaneWidthScale(3);
        expect(laneWidthScale()).toBe(1.5);
    });
});
