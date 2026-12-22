import fs from 'node:fs';
import { load as loadYaml } from 'js-yaml';

import { relationProblems } from '../../../../modules/lanes/model/relation_checks';
import { sameStop } from '../../../../modules/lanes/model/transit_checks';
import { addStop, addWay } from '../../../../modules/lanes/osm/route_extend';
import { findPath, fitsRoute, mayRun, splitForPath } from '../../../../modules/lanes/osm/route_path';

const strings = (loadYaml(fs.readFileSync('data/lanes.yaml', 'utf8')) as any).en.relations;

/*
 * A street from west to east with points a to g 100 m apart, in three ways (abc, cde, efg), and a one-way street back
 * from g to a round by h and i, to the north. Stops: at a, d and g on the road, with a bus stop beside each; and beside b.
 */
const at = (x: number, y: number): [number, number] => [x * 0.0009, y * 0.0009];
const stop = (name: string): Tags => ({ public_transport: 'stop_position', bus: 'yes', name });
const wait = (name: string): Tags => ({ public_transport: 'platform', highway: 'bus_stop', name });
const points: Record<string, [[number, number], Tags?]> = {
    a: [at(0, 0), stop('Quay')], b: [at(1, 0), stop('Mill')], c: [at(2, 0)], d: [at(3, 0), stop('Market')], e: [at(4, 0)], f: [at(5, 0), { public_transport: 'platform', bus: 'yes' }],
    g: [at(6, 0), stop('Station')], h: [at(9, 1)], i: [at(-3, 1)], far: [at(3, 2), wait('Hill')],
    pa: [at(0, 0.1), wait('Quay')], pd: [at(3, 0.1), { ...wait('Market'), route_ref: '1;N7' }], pg: [at(6, 0.1), wait('Station')], lamp: [at(3, 0.1), { highway: 'street_lamp' }],
    off: [at(2, 0.1), stop('Lost')]
};
const road = { highway: 'residential' };
const ways: Record<string, [string, Tags]> = {
    abc: ['a b c', road], cde: ['c d e', road], efg: ['e f g', road], back: ['g h i a', { highway: 'tertiary', oneway: 'yes' }], path: ['c e', { highway: 'footway' }], new: ['c e', { highway: 'construction' }]
};
const map = new iD.coreGraph([
    ...Object.entries(points).map(([id, [loc, tags]]) => new iD.osmNode({ id: `n${id}` as any, loc, tags: tags ?? {} })),
    ...Object.entries(ways).map(([id, [nodes, tags]]) => new iD.osmWay({ id: `w${id}` as any, nodes: nodes.split(' ').map(n => `n${n}`) as any, tags }))
]);
const kinds = { n: 'node', w: 'way' } as const;
const route = (tags: string, members: string) => new iD.osmRelation({
    id: 'rtest' as any, tags: { type: 'route', route: 'bus', 'public_transport:version': '2', ...Object.fromEntries(tags.split(' ').filter(Boolean).map(tag => tag.split('='))) } as any,
    members: members.split(' ').map(m => {
        const [id, role = ''] = m.split('/');
        return { id: id as any, type: kinds[id[0] as 'n'], role };
    })
});
const problems = (r: any, graph = map) => relationProblems(graph.replace(r), r);

const stops = 'na/stop npa/platform nd/stop npd/platform ng/stop npg/platform';
const line = 'wabc wcde wefg';
/** each check: the same route gone wrong, and whether its fix puts it right */
const examples: Record<string, { tags?: string; bad: string; good?: string; fixed?: true }> = {
    pt_construction: { bad: `${stops} wabc wnew wefg` },
    pt_direction_role: { bad: `${stops} wabc/forward wcde wefg`, fixed: true },
    pt_first_stop: { bad: 'nd/stop ng/stop wabc wcde wefg', good: 'nd/stop ng/stop wcde wefg' },
    pt_from: { tags: 'from=Station to=Station', bad: `${stops} ${line}` },
    pt_last_stop: { bad: 'na/stop nb/stop wabc wcde wefg', good: 'na/stop nd/stop wabc wcde' },
    pt_no_stops: { bad: line },
    pt_not_a_stop: { bad: `${stops} nlamp/platform ${line}` },
    pt_not_served: { bad: `na/stop npa/platform nfar/platform ng/stop ${line}` },
    pt_oneway: { bad: 'na/stop ng/stop wback wefg', good: 'ng/stop na/stop wback wabc' },
    pt_platform_on_way: { bad: `na/stop nf/platform ng/stop ${line}`, fixed: true },
    pt_role: { bad: `na/platform nd/stop ng/stop ${line}`, fixed: true },
    pt_route_ref: { tags: 'ref=2', bad: `${stops} ${line}`, fixed: true },
    pt_split_first: { bad: 'nb/stop nd/stop ng/stop wabc wcde wefg', fixed: true },
    pt_split_last: { bad: 'na/stop nb/stop nd/stop wabc wcde', fixed: true },
    pt_stop_off_way: { bad: `na/stop noff/stop ng/stop ${line}` },
    pt_stop_order: { bad: `na/stop ng/stop nd/stop ${line}`, fixed: true },
    pt_stops_after_ways: { bad: `na/stop ng/stop ${line} nd/stop`, fixed: true },
    pt_to: { tags: 'to=Quay from=Quay', bad: `${stops} ${line}` },
    pt_way: { bad: `${stops} wabc wpath wefg` }
};

describe('the public transport checks', () => {
    it('has nothing to say of a route as the wiki has it, or of one that isn\'t version 2', () => {
        expect(problems(route('ref=1 from=Quay to=Station', `${stops} ${line}`))).toEqual([]);
        expect(problems(route('ref=N7', 'ng/stop npg/platform_entry_only na/stop_exit_only wback'))).toEqual([]);
        expect(problems(route('public_transport:version=1', `${line} na/stop`))).toEqual([]);
    });

    it.each(Object.entries(examples))('%s: flags the bad example and not the good one', (code, { tags = '', bad, good, fixed }) => {
        expect(problems(route('', good ?? `${stops} ${line}`)).map(p => p.code)).not.toContain(code);
        const wrong = route(tags, bad);
        const found = problems(wrong);
        expect(found.map(p => p.code)).toContain(code);
        const fix = found.find(p => p.code === code)!.fixes?.[0];
        expect(!!fix).toBe(!!fixed);
        if (!fix) return;
        const after = fix.action(map.replace(wrong));
        expect(relationProblems(after, after.entity('rtest' as any) as any).map(p => p.code)).not.toContain(code);
    });

    it('splits the last way at the last stop, and keeps only the part before it', () => {
        const wrong = route('', 'na/stop nb/stop nd/stop wabc wcde');
        const [found] = problems(wrong).filter(p => p.code === 'pt_split_last');
        const after = found.fixes![0].action(map.replace(wrong));
        const members = (after.entity('rtest' as any) as any).members.filter((m: any) => m.type === 'way');
        expect(members.map((m: any) => (after.entity(m.id) as any).nodes)).toEqual([['na', 'nb', 'nc'], ['nc', 'nd']]);
    });

    it('offers the one way that closes a gap', () => {
        const wrong = route('', 'na/stop ng/stop wabc wefg');
        const gap = problems(wrong).find(p => p.code === 'route_gap')!;
        const fixes = gap.fixes!.filter(f => f.when?.() ?? true);
        expect(fixes.map(f => f.id)).toEqual(['add_way']);
        const after = fixes[0].action(map.replace(wrong));
        expect((after.entity('rtest' as any) as any).members.map((m: any) => m.id)).toEqual(['na', 'ng', 'wabc', 'wcde', 'wefg']);
    });

    it('knows a stop by a longer or shorter name', () => {
        expect(['Zürich, Bahnhofplatz/HB|Bahnhofplatz/HB', 'Central Bus Station|Bus Station Central', 'Quay|quay'].map(pair => sameStop(...pair.split('|') as [string, string]))).toEqual([true, true, true]);
        expect(sameStop('Quay', 'Station')).toBe(false);
    });

    it('has words and an example for every problem and fix', () => {
        const source = fs.readFileSync('modules/lanes/model/transit_checks.ts', 'utf8');
        const codes = new Set([...source.matchAll(/'?(pt_[a-z_]+)'?/g)].map(m => m[1]));
        expect([...codes].sort()).toEqual(Object.keys(examples).sort());
        for (const code of codes) expect(strings.problems[code] && strings.why[code], code).toBeTruthy();
        for (const [, id] of source.matchAll(/\{\s*id: '([a-z_]+)'/g)) expect(strings.fixes[id], id).toBeTruthy();
    });
});

describe('the way a route goes', () => {
    const path = (from: string, to: string, kind = 'bus') => findPath(map, { route: kind, from: `n${from}` as any, to: new Set([`n${to}` as any]) })?.map(leg => leg.way) ?? null;

    it('follows the roads its vehicle may use, with the traffic', () => {
        expect(path('a', 'g')).toEqual(['wabc', 'wcde', 'wefg']);
        expect(path('h', 'b')).toEqual(['wback', 'wabc']);
        expect(path('b', 'h')).toEqual(['wabc', 'wcde', 'wefg', 'wback']);
        expect(path('a', 'g', 'tram')).toBe(null);
    });

    it('knows what each kind of route runs on, and a contraflow bus lane', () => {
        expect([fitsRoute({ highway: 'footway' }, 'bus'), fitsRoute({ highway: 'pedestrian', bus: 'yes' }, 'bus'), fitsRoute({ railway: 'tram' }, 'tram'), fitsRoute({ highway: 'path' }, 'hiking')])
            .toEqual([false, true, true, null]);
        expect([mayRun({ oneway: 'yes' }, 'bus', 'backward'), mayRun({ oneway: 'yes', 'oneway:bus': 'no' }, 'bus', 'backward'), mayRun({ oneway: 'yes' }, 'bus', 'forward')]).toEqual([false, true, true]);
    });

    it('splits the ways it leaves part way along', () => {
        const legs = findPath(map, { route: 'bus', from: 'nb' as any, to: new Set(['nd' as any]) })!;
        const nodes = ({ graph, ways: ids }: any) => ids.map((id: any) => graph.entity(id).nodes.join(' '));
        expect(nodes(splitForPath(map, legs))).toEqual(['na nb nc', 'nc nd ne']);
        expect(nodes(splitForPath(map, legs, true))).toEqual(['nb nc', 'nc nd']);
    });
});

describe('a route made longer', () => {
    const near = Object.keys(ways).map(id => map.entity(`w${id}` as any));
    const members = (graph: any) => graph.entity('rtest').members.map((m: any) => {
        const role = m.role ? `/${m.role}` : '';
        return m.type === 'way' ? graph.entity(m.id).nodes.map((n: string) => n[1]).join('') : m.id + role;
    }).join(' ');
    const empty = () => map.replace(new iD.osmRelation({ id: 'rtest' as any, tags: { type: 'route', route: 'bus', 'public_transport:version': '2' } }));

    it('goes from stop to stop by the roads between them', () => {
        let graph = empty();
        for (const [stop, says] of [['npa', 'npa/platform'], ['npd', 'npa/platform npd/platform abc cde'], ['npg', 'npa/platform npd/platform npg/platform abc cde efg']]) {
            const done = addStop(graph, 'rtest' as any, stop, near);
            expect([done.found, members(done.graph)]).toEqual([true, says]);
            graph = done.graph;
        }
        // (one it passes already goes in its place, and one no road leads to is added alone)
        expect(members(addStop(graph, 'rtest' as any, 'nb', near).graph)).toBe('npa/platform nb/stop npd/platform npg/platform abc cde efg');
        expect(addStop(graph, 'rtest' as any, 'nfar', near)).toMatchObject({ found: false });
    });

    it('goes on to a way that is clicked, and splits those it leaves part way', () => {
        const start = addWay(empty(), 'rtest' as any, 'wback' as any, near)!;
        expect(members(start.graph)).toBe('ghia');
        const on = addWay(start.graph, 'rtest' as any, 'wefg' as any, near)!;
        expect(members(on.graph)).toBe('ghia abc cde efg');
        const turn = new iD.osmWay({ id: 'wturn' as any, nodes: ['nb', 'nfar'] as any, tags: road });
        const left = addWay(on.graph.replace(turn).replace((empty().entity('rtest' as any) as any).update({ members: [{ id: 'wabc', type: 'way', role: '' }] })), 'rtest' as any, turn.id, [...near, turn])!;
        expect(members(left.graph)).toBe('ab bf');
        expect(addWay(on.graph, 'rtest' as any, 'wpath' as any, near)).toBe(null);
    });
});
