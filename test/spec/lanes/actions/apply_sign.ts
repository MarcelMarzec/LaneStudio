import fs from 'node:fs';

import { actionApplySign, bannedTurn, bearingOf, signRoad, signSplit, signTravel } from '../../../../modules/lanes/actions/apply_sign';
import { signRule, signTable, signWrites, type SignRule } from '../../../../modules/lanes/model/sign_rules';

type Glue = typeof import('../../../../engine/pkg/lane_engine.js');

const wasm = 'engine/pkg/lane_engine_bg.wasm';

/*
 * Plan step 5c: every sign in the UK profile's table writes exactly its tags. A crossroads in London: w1 runs north
 * into the junction n0, w2 leaves east, w3 west, w4 north; the sign stands left of w1, facing south (direction=180),
 * so the traffic reading it travels north, along w1.
 */
const base = { highway: 'unclassified', name: 'Test Street' };

const graph = () => {
    const at = (x: number, y: number): [number, number] => [-0.128 + x / 69_400, 51.507 + y / 111_320];
    return new iD.coreGraph([
        new iD.osmNode({ id: 'n0', loc: at(0, 0) }),
        new iD.osmNode({ id: 'n1', loc: at(0, -100) }),
        new iD.osmNode({ id: 'n2', loc: at(100, 0) }),
        new iD.osmNode({ id: 'n3', loc: at(-100, 0) }),
        new iD.osmNode({ id: 'n4', loc: at(0, 100) }),
        new iD.osmNode({ id: 'n9', loc: at(-6, -60), tags: { traffic_sign: 'GB:616', direction: '180' } }),
        new iD.osmWay({ id: 'w1', nodes: ['n1', 'n0'], tags: base }),
        new iD.osmWay({ id: 'w2', nodes: ['n0', 'n2'], tags: base }),
        new iD.osmWay({ id: 'w3', nodes: ['n0', 'n3'], tags: base }),
        new iD.osmWay({ id: 'w4', nodes: ['n0', 'n4'], tags: base })
    ]);
};

/** the number a test types for a sign, in the unit the sign shows */
const numberFor = (rule: SignRule) =>
    rule.variant === 'light' ? '3' : ({ mph: '30', t: '7.5', lt: '25', ft: '14\'6"', m: '4.4' } as Record<string, string>)[rule.unit] ?? '';

describe('signs write what the region\'s sign table says', () => {
    let table: SignRule[];
    beforeAll(async () => {
        const glue: Glue = await import('../../../../engine/pkg/lane_engine.js');
        glue.initSync({ module: fs.readFileSync(wasm) });
        const rules = JSON.parse(glue.regionRules('GB')) as { sections: Record<string, Record<string, string>> };
        table = signTable(rules.sections.sign);
    });

    it('reads every row of the UK table, with its variants', () => {
        expect(table.length).toBeGreaterThanOrEqual(50);
        for (const code of ['612', '616', '622.1A', '642', '670', '671', '953', '2713.1']) {
            expect(table.some(rule => rule.code === code), code).toBe(true);
        }
        expect(signRule(table, '671', { highway: 'motorway' })?.variant).toBe('motorway');
        expect(signRule(table, '671', { highway: 'trunk', dual_carriageway: 'yes' })?.variant).toBe('dual');
        expect(signRule(table, '671', { highway: 'trunk' })?.variant).toBe('');
        expect(signRule(table, '622.1A', {}, '3')?.tags).toEqual([['maxweightrating:goods', 'N']]);
        expect(signRule(table, '622.1A', {}, '18')?.tags).toEqual([['maxweightrating:hgv', 'N']]);
    });

    it('writes exactly each sign\'s tags', () => {
        for (const rule of table) {
            const g = graph();
            const sign = g.entity('n9');
            const road = signRoad(sign, [g.entity('w1'), g.entity('w2'), g.entity('w3'), g.entity('w4')], g)!;
            expect(road.way.id).toBe('w1');
            const forward = signTravel(sign, road.along);
            expect(forward).toBe(true);
            const value = numberFor(rule);
            const applied = actionApplySign(sign, road.way, forward, rule, value, g);
            const name = `${rule.code} ${rule.variant}`;
            expect(applied, name).not.toBeNull();
            const after = applied!.action(g);

            const expected = { way: {} as Tags, relation: {} as Tags, node: {} as Tags };
            for (const [key, raw] of rule.tags) {
                const v = raw.replace(/^N\b/, value);
                if (key.startsWith('relation:')) expected.relation[key.slice(9)] = v;
                else if (key.startsWith('node:')) expected.node[key.slice(5)] = v;
                else expected.way[key] = key === 'oneway' ? 'yes' : v;
            }
            const way = after.entity('w1');
            expect(way.tags, name).toEqual({ ...base, ...expected.way });
            // no entry (oneway=-1 for the traffic it faces) reverses the road, so it runs the way traffic may go
            const reversed = rule.tags.some(([k, v]) => k === 'oneway' && v === '-1');
            expect(way.nodes, name).toEqual(reversed ? ['n0', 'n1'] : ['n1', 'n0']);

            const relations = after.parentRelations(after.entity('n0'));
            const to = { no_right_turn: 'w2', no_left_turn: 'w3', no_u_turn: 'w1' }[expected.relation.restriction as string];
            const expectedRelations = Object.keys(expected.relation).length ? [{
                tags: expected.relation,
                members: [{ id: 'w1', type: 'way', role: 'from' }, { id: 'n0', type: 'node', role: 'via' }, { id: to, type: 'way', role: 'to' }]
            }] : [];
            expect(relations.map(r => ({ tags: r.tags, members: r.members })), name).toEqual(expectedRelations);
            const added = Object.values(after.entities).filter(e => e && e.type === 'node' && !g.hasEntity(e.id));
            expect(added.map(n => n!.tags), name).toEqual(Object.keys(expected.node).length ? [expected.node] : []);
        }
    });

    it('writes the wiki\'s keys for UK, German, French, Irish and US weight signs (Key:maxweight)', async () => {
        const glue: Glue = await import('../../../../engine/pkg/lane_engine.js');
        const of = (country: string) => signTable((JSON.parse(glue.regionRules(country)) as { sections: Record<string, Record<string, string>> }).sections.sign);
        const writes = (country: string, code: string, value: string) => {
            const rule = signRule(of(country), code, base, value);
            return rule ? signWrites(rule, value, true)?.way : undefined;
        };
        expect(writes('GB', '626', '25')).toEqual({ maxweight: '25 lt' });
        expect(writes('GB', '626.1', '20')).toEqual({ maxweight: '20' });
        expect(writes('GB', '626.2A', '7.5')).toEqual({ maxweightrating: '7.5' });
        expect(writes('GB', '622.1A', '7.5')).toEqual({ 'maxweightrating:hgv': '7.5' });
        expect(writes('DE', '262', '5.5')).toEqual({ maxweight: '5.5' });
        expect(writes('DE', '253,1052-35', '')).toEqual({ 'maxweightrating:hgv': '7.5' });
        expect(writes('FR', 'B13', '3.5')).toEqual({ maxweightrating: '3.5' });
        expect(writes('IE', 'RUS-053', '10')).toEqual({ maxweight: '10' });
        expect(writes('US', 'R12-1', '10')).toEqual({ maxweight: '10 st' });
        expect(writes('US', 'R12-2', '5')).toEqual({ maxaxleload: '5 st' });
        expect(writes('US', 'R12-3', '7000')).toEqual({ 'maxunladenweight:hgv': '7000 lbs' });
        expect(writes('US', 'W12-2', '12\'6"')).toEqual({ maxheight: '12\'6"' });
    });

    it('splits the road where the sign stands and writes on the part beyond it, from the sign on', () => {
        const g = graph();
        const sign = g.entity('n9');
        const road = signRoad(sign, [g.entity('w1')], g)!;
        const speed = table.find(rule => rule.code === '670')!;
        // the whole way, unless asked to split
        const whole = actionApplySign(sign, road.way, true, speed, '30', g)!.action(g);
        expect(whole.entity('w1').tags.maxspeed).toBe('30 mph');
        const after = actionApplySign(sign, road.way, true, speed, '30', g, road)!.action(g);
        const parts = (after.parentWays(after.entity('n0')) as iD.OsmWay[]).filter(w => w.nodes.includes('n0') && w.id !== 'w2' && w.id !== 'w3' && w.id !== 'w4');
        expect(parts).toHaveLength(1);
        const [beyond] = parts;
        // the part from the sign north to the junction says 30; the part south of the sign is as it was
        expect(beyond.tags.maxspeed).toBe('30 mph');
        expect(beyond.nodes).toHaveLength(2);
        const before = (after.parentWays(after.entity('n1')) as iD.OsmWay[])[0];
        expect(before.id).not.toBe(beyond.id);
        expect(before.tags.maxspeed).toBeUndefined();
        const cut = after.entity(beyond.first()) as iD.OsmNode;
        expect(cut.loc[1]).toBeCloseTo(51.507 - 60 / 111_320, 6);
        // a new limit drops the old limit's type
        const zoned = g.replace(g.entity('w1').update({ tags: { ...base, maxspeed: '20 mph', 'maxspeed:type': 'GB:zone20' } }));
        const signed = actionApplySign(sign, zoned.entity('w1'), true, speed, '30', zoned)!.action(zoned).entity('w1');
        expect(signed.tags).toEqual({ ...base, maxspeed: '30 mph' });
        // a sign by the end of its way doesn't split it
        const near = { ...road, segment: 0, k: 0.99, at: g.entity('n0').loc };
        expect(signSplit(near, g)).toBeNull();
    });

    it('needs the number on a sign that carries one, and the way it faces for one-way and turn bans', () => {
        const g = graph();
        const sign = g.entity('n9');
        const way = g.entity('w1');
        expect(actionApplySign(sign, way, true, signRule(table, '670', base)!, '', g)).toBeNull();
        expect(actionApplySign(sign, way, undefined, signRule(table, '616', base)!, '', g)).toBeNull();
        expect(actionApplySign(sign, way, undefined, signRule(table, '619', base)!, '', g)).not.toBeNull();
        // a turn ban from the far end of w2 finds no junction there
        expect(bannedTurn(g.entity('w2'), true, 'no_right_turn', g)).toBeNull();
    });

    it('reads a sign\'s facing as a bearing, a compass point or forward and backward', () => {
        expect(bearingOf('270')).toBe(270);
        expect(bearingOf('SW')).toBe(225);
        expect(bearingOf('nne')).toBe(22.5);
        expect(bearingOf('up')).toBeUndefined();
        const sign = (direction: string) => new iD.osmNode({ tags: { traffic_sign: 'GB:619', direction } });
        expect(signTravel(sign('180'), 0)).toBe(true);
        expect(signTravel(sign('N'), 0)).toBe(false);
        expect(signTravel(sign('backward'), 0)).toBe(false);
    });
});
