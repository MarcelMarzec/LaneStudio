import fs from 'node:fs';
import {
    gapsIn, movedMembers, placeFor, routeLine, routeSteps, sortMembers, stopsOutOfOrder, isStopRole
} from '../../../../modules/lanes/osm/route_order';
import { actionAddMembers, actionRemoveMembers, actionSortMembers } from '../../../../modules/lanes/actions/relation_members';
import { roleFor } from '../../../../modules/lanes/osm/member_role';

type Loc = [number, number];
/** places on a grid of about 100 m */
const at = (x: number, y: number): Loc => [x * 0.0014, y * 0.0009];

/** a graph from nodes (`a: [x, y]`) and ways (`ab: ['a', 'b']`, or with tags) */
function network(nodes: Record<string, Loc>, ways: Record<string, string[] | { nodes: string[]; tags: Tags }>) {
    return new iD.coreGraph([
        ...Object.entries(nodes).map(([id, [x, y]]) => new iD.osmNode({ id: `n${id}` as any, loc: at(x, y) })),
        ...Object.entries(ways).map(([id, way]) => new iD.osmWay({
            id: `w${id}` as any, nodes: (Array.isArray(way) ? way : way.nodes).map(n => `n${n}`) as any,
            tags: { highway: 'residential', ...(Array.isArray(way) ? {} : way.tags) }
        }))
    ]);
}

const route = (members: string[], tags: Tags = {}) => new iD.osmRelation({
    id: 'r1' as any, tags: { type: 'route', route: 'bus', 'public_transport:version': '2', ...tags },
    members: members.map(m => {
        const [id, role = ''] = m.split('/');
        return { id: id as any, type: id[0] === 'n' ? 'node' : 'way', role };
    })
});
const order = (members: { id: string; role: string }[]) => members.map(m => m.id + (m.role ? `/${m.role}` : '')).join(' ');
const gaps = (graph: iD.Graph, relation: any) => gapsIn(routeSteps(graph, relation));

const plain: Record<string, Loc> = { a: [0, 0], b: [1, 0], c: [2, 0], d: [3, 0], e: [4, 0], s: [1.2, 0.1], t: [3.4, 0.1], x: [9, 9], y: [9, 10] };

describe('a route\'s order', () => {
    const graph = network(plain, { ab: ['a', 'b'], cb: ['c', 'b'], cd: ['c', 'd'], de: ['d', 'e'], xy: ['x', 'y'] });

    it('says which way each way is gone along, and where one doesn\'t join the one before', () => {
        const steps = routeSteps(graph, route(['wab', 'wcb', 'wcd']));
        expect(steps.map(s => s.travel)).toEqual(['forward', 'backward', 'forward']);
        expect(gapsIn(steps)).toBe(0);
        const broken = routeSteps(graph, route(['wab', 'wcd', 'wde']));
        expect(broken.map(s => s.gap)).toEqual([null, 'apart', null]);
    });

    it('sorts ways end to end from the first stop, stops in the order the line passes them, before the ways', () => {
        const sorted = sortMembers(graph, route(['wcd', 'nt/platform', 'wab', 'wde', 'ns/platform', 'wcb']));
        expect(sorted.after).toBe(0);
        expect(sorted.before).toBeGreaterThan(0);
        // (listed T first, so the route runs from E to A)
        expect(order(sorted.members)).toBe('nt/platform ns/platform wde wcd wcb wab');
    });

    it('gives a relation already in order back with the very same members', () => {
        const relation = route(['ns/platform', 'nt/platform', 'wab', 'wcb', 'wcd', 'wde']);
        const sorted = sortMembers(graph, relation);
        expect(sorted.members).toBe(relation.members);
        expect(sorted.moved).toBe(0);
        const g = graph.replace(relation);
        expect(actionSortMembers('r1' as any)(g)).toBe(g);
    });

    it('sorts nothing while a member isn\'t loaded, and leaves a real gap as it is', () => {
        const missing = route(['wcd', 'wab', 'wzz']);
        expect(sortMembers(graph, missing).members).toBe(missing.members);
        const apart = sortMembers(graph, route(['wab', 'wcb', 'wxy']));
        expect([apart.before, apart.after, apart.moved]).toEqual([1, 1, 0]);
    });

    it('knows a way that is met part way along, which needs splitting', () => {
        const g = network(plain, { ac: ['a', 'b', 'c'], bs: ['b', 's'] });
        expect(routeSteps(g, route(['wac', 'wbs']))[1].gap).toBe('midway');
    });

    it('goes through a roundabout, and uses a road twice', () => {
        const g = network({ a: [0, 0], r1: [1, 0], r2: [2, 1], r3: [3, 0], r4: [2, -1], b: [4, 0], s: [2, 1.05] }, {
            in: ['a', 'r1'], ring: { nodes: ['r1', 'r4', 'r3', 'r2', 'r1'], tags: { junction: 'roundabout' } }, out: ['r3', 'b']
        });
        expect(gaps(g, route(['win', 'wring', 'wout']))).toBe(0);
        const steps = routeSteps(g, route(['win', 'wring', 'wout']));
        const line = routeLine(g, steps)!;
        // the ring is followed round to the exit alone: two of its four sides
        expect(line.points.length).toBe(5);
        const back = sortMembers(g, route(['wout', 'win', 'wring', 'win']));
        expect([back.before, back.after]).toEqual([1, 0]);
    });

    it('takes both directions in one relation, parted and joined again, without a gap', () => {
        const g = network({ a: [0, 0], b: [1, 0], n: [2, 1], s: [2, -1], c: [3, 0], d: [4, 0] }, {
            ab: ['a', 'b'], bn: { nodes: ['b', 'n'], tags: { oneway: 'yes' } }, nc: { nodes: ['n', 'c'], tags: { oneway: 'yes' } },
            cs: { nodes: ['c', 's'], tags: { oneway: 'yes' } }, sb: { nodes: ['s', 'b'], tags: { oneway: 'yes' } }, cd: ['c', 'd']
        });
        const tags = { route: 'bicycle', 'public_transport:version': '' };
        const good = route(['wab', 'wbn/forward', 'wnc/forward', 'wsb/forward', 'wcs/forward', 'wcd'], tags);
        expect(gaps(g, good)).toBe(0);
        const sorted = sortMembers(g, route(['wab', 'wcd', 'wbn/forward', 'wsb/forward', 'wnc/forward', 'wcs/forward'], tags));
        expect(order(sorted.members)).toBe('wab wbn/forward wnc/forward wsb/forward wcs/forward wcd');
        expect(sorted.after).toBe(0);
    });

    it('sorts rings, the outer ones first, and a river\'s ways', () => {
        const g = network({ a: [0, 0], b: [4, 0], c: [4, 4], d: [0, 4], p: [1, 1], q: [2, 1], r: [2, 2] }, {
            ab: ['a', 'b'], bc: ['b', 'c'], cd: ['c', 'd'], da: ['d', 'a'], pq: ['p', 'q'], qr: ['q', 'r'], rp: ['r', 'p']
        });
        const rings = sortMembers(g, route(['wab/outer', 'wcd/outer', 'wpq/inner', 'wbc/outer', 'wqr/inner', 'wda/outer', 'wrp/inner'], { type: 'multipolygon' }));
        expect(order(rings.members)).toBe('wab/outer wbc/outer wcd/outer wda/outer wpq/inner wqr/inner wrp/inner');
        const river = sortMembers(g, route(['wab', 'wcd', 'wbc'], { type: 'waterway' }));
        expect(order(river.members)).toBe('wab wbc wcd');
    });

    it('moves the fewest members it can', () => {
        const members = route(['wab', 'wcb', 'wcd', 'wde']).members;
        const after = [members[1], members[2], members[3], members[0]];
        expect([...movedMembers(members, after)]).toEqual([members[0]]);
    });
});

describe('adding members', () => {
    const graph = network(plain, { ab: ['a', 'b'], bc: ['b', 'c'], cd: ['c', 'd'], de: ['d', 'e'], xy: ['x', 'y'] })
        .replace(new iD.osmNode({ id: 'ns' as any, loc: at(1.2, 0.1), tags: { highway: 'bus_stop' } }))
        .replace(new iD.osmNode({ id: 'nt' as any, loc: at(3.4, 0.1), tags: { highway: 'bus_stop', public_transport: 'platform' } }))
        .replace(new iD.osmNode({ id: 'nd' as any, loc: at(3, 0), tags: { public_transport: 'stop_position', bus: 'yes' } }));

    it('puts a way in the gap it fills, or at the end it meets', () => {
        const place = (members: string[], way: string) => placeFor(graph, route(members), { id: way as any, type: 'way', role: '' });
        expect(place(['ns/platform', 'wab', 'wcd'], 'wbc')).toBe(2);
        expect(place(['wbc', 'wcd'], 'wab')).toBe(0);
        expect(place(['wab', 'wbc'], 'wcd')).toBe(2);
        expect(place(['wab', 'wbc'], 'wxy')).toBe(2);
    });

    it('puts stops where the line passes them, with the role their tags say', () => {
        const relation = route(['nt/platform', 'wab', 'wbc', 'wcd', 'wde']);
        const added = actionAddMembers('r1' as any, ['nd', 'ns'])(graph.replace(relation));
        expect(order((added.entity('r1' as any) as any).members)).toBe('ns/platform nd/stop nt/platform wab wbc wcd wde');
    });

    it('takes a member out each time it is in it, and leaves an emptied relation', () => {
        const g = graph.replace(route(['wab', 'wbc', 'wab']));
        const members = (g2: iD.Graph) => order((g2.entity('r1' as any) as any).members);
        expect(members(actionRemoveMembers('r1' as any, ['wab'])(g))).toBe('wbc');
        expect(members(actionRemoveMembers('r1' as any, ['wab', 'wbc'])(g))).toBe('');
        expect(actionRemoveMembers('r1' as any, ['wxy'])(g)).toBe(g);
    });

    it('gives a ring inside a multipolygon the inner role', () => {
        const g = network({ a: [0, 0], b: [4, 0], c: [4, 4], d: [0, 4], p: [1, 1], q: [2, 1], r: [2, 2], x: [9, 9], y: [10, 9], z: [10, 10] }, {
            big: ['a', 'b', 'c', 'd', 'a'], hole: ['p', 'q', 'r', 'p'], other: ['x', 'y', 'z', 'x']
        });
        const relation = route(['wbig/outer'], { type: 'multipolygon' });
        expect([roleFor(g, relation, 'whole'), roleFor(g, relation, 'wother')]).toEqual(['inner', 'outer']);
    });
});

describe('real routes (OpenStreetMap, December 2026)', () => {
    const routes = JSON.parse(fs.readFileSync('test/spec/lanes/fixtures/routes.json', 'utf8')) as {
        id: number; tags: Tags; members: [string, string][]; ways: [number, number[], Tags][]; nodes: [number, number, number][];
    }[];
    const load = (r: typeof routes[number]) => {
        const relation = new iD.osmRelation({ id: `r${r.id}` as any, tags: r.tags, members: r.members.map(([id, role]) => ({ id: id as any, role, type: ({ n: 'node', w: 'way', r: 'relation' } as any)[id[0]] })) });
        const graph = new iD.coreGraph([
            ...r.nodes.map(([id, lon, lat]) => new iD.osmNode({ id: `n${id}` as any, loc: [lon, lat] })),
            ...r.ways.map(([id, nodes, tags]) => new iD.osmWay({ id: `w${id}` as any, nodes: nodes.map(n => `n${n}`) as any, tags })), relation
        ]);
        return { graph, relation };
    };
    const ptv2 = routes.filter(r => r.tags['public_transport:version'] === '2');

    it.each(ptv2.map(r => [r.tags.name, r] as const))('%s is in order, and comes back byte for byte', (_, r) => {
        const { graph, relation } = load(r);
        const before = JSON.stringify(relation.asJXON({} as any));
        expect(gapsIn(routeSteps(graph, relation))).toBe(0);
        const line = routeLine(graph, routeSteps(graph, relation))!;
        expect(stopsOutOfOrder(graph, line, relation.members.filter(m => isStopRole(m.role)))).toEqual([]);
        const after = actionSortMembers(relation.id, { leftHand: true })(graph);
        expect(after).toBe(graph);
        expect(JSON.stringify((after.entity(relation.id) as any).asJXON({} as any))).toBe(before);
    });

    it.each(ptv2.map(r => [r.tags.name, r] as const))('%s is put back in order from any order', (_, r) => {
        const { graph, relation } = load(r);
        const stops = relation.members.filter(m => isStopRole(m.role));
        // (the ways listed by their numbers: no order at all)
        const ways = relation.members.filter(m => !isStopRole(m.role)).sort((a, b) => a.id.localeCompare(b.id));
        const mixed = relation.update({ members: [...ways, ...stops] });
        const sorted = sortMembers(graph.replace(mixed), mixed, { leftHand: true });
        expect(sorted.before).toBeGreaterThan(5);
        expect(sorted.after).toBeLessThanOrEqual(1);
        expect(sorted.members.slice(0, stops.length).map(m => m.id)).toEqual(stops.map(m => m.id));
        expect(sorted.members).toHaveLength(relation.members.length);
    });

    it('mends cycle routes of both directions without turning them round', () => {
        for (const r of routes.filter(route => route.tags.route === 'bicycle')) {
            const { graph, relation } = load(r);
            const sorted = sortMembers(graph, relation);
            expect(sorted.after).toBeLessThan(sorted.before);
            expect(sorted.moved).toBeLessThan(relation.members.length / 4);
            expect(new Set(sorted.members)).toEqual(new Set(relation.members));
        }
    });
});
