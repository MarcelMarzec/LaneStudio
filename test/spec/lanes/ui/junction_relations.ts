import fs from 'node:fs';
import { load as loadYaml } from 'js-yaml';

import { enforcementLimits, enforcementValues, restrictionExcepts, restrictionModes, restrictionTurns, restrictionValue, withEnforcement } from '../../../../modules/lanes/model/junction_checks';
import { restrictionAtTimes, restrictionFor, toggleExcept } from '../../../../modules/lanes/ui/junction_relations';
import { putInRole } from '../../../../modules/lanes/ui/role_rows';

const strings = (loadYaml(fs.readFileSync('data/lanes.yaml', 'utf8')) as any).en.junction_relations;

describe('the fields of a junction\'s relations', () => {
    it('writes a restriction for one kind of traffic, and back for all', () => {
        const all: Tags = { type: 'restriction', restriction: 'no_left_turn', except: 'psv' };
        const lorries = restrictionFor(all, 'restriction', 'hgv');
        expect(lorries).toEqual({ type: 'restriction', 'restriction:hgv': 'no_left_turn', except: 'psv' });
        expect(restrictionFor(lorries, 'restriction:hgv', '')).toEqual(all);
        expect(restrictionFor({ 'restriction:conditional': 'no_u_turn @ (Sa)' }, 'restriction:conditional', 'bus')).toEqual({ 'restriction:bus:conditional': 'no_u_turn @ (Sa)' });
    });

    it('leaves out the plain tag when a restriction only holds at times', () => {
        const tags: Tags = { type: 'restriction', restriction: 'no_left_turn' };
        expect(restrictionAtTimes(tags, 'restriction', 'no_left_turn @ (Mo-Fr 07:00-09:00)')).toEqual({ type: 'restriction', 'restriction:conditional': 'no_left_turn @ (Mo-Fr 07:00-09:00)' });
        // (something else at times: the plain one holds the rest)
        expect(restrictionAtTimes(tags, 'restriction', 'none @ (Su)')).toEqual({ ...tags, 'restriction:conditional': 'none @ (Su)' });
        expect(restrictionAtTimes(tags, 'restriction', '')).toEqual(tags);
    });

    it('adds and takes out exceptions', () => {
        expect([toggleExcept(undefined, 'psv'), toggleExcept('psv', 'bicycle'), toggleExcept('psv; bicycle', 'psv'), toggleExcept('psv', 'psv')]).toEqual(['psv', 'psv;bicycle', 'bicycle', undefined]);
    });

    it('reads the restriction for everyone first, and one only at times', () => {
        expect(restrictionValue({ 'restriction:hgv': 'no_u_turn', restriction: 'no_left_turn' })).toEqual({ key: 'restriction', value: 'no_left_turn' });
        expect(restrictionValue({ 'restriction:conditional': 'only_straight_on @ (Mo-Fr)' })).toEqual({ key: 'restriction:conditional', value: 'only_straight_on' });
        expect(restrictionValue({ type: 'restriction' })).toBe(null);
    });

    it('puts a member in a role: in place of the one there, or beside it', () => {
        const graph = new iD.coreGraph([
            ...['na', 'nb', 'nc'].map((id, i) => new iD.osmNode({ id: id as any, loc: [i / 1000, 0] })),
            ...['w1', 'w2', 'w3', 'w4'].map(id => new iD.osmWay({ id: id as any, nodes: ['na', 'nb'] as any, tags: { highway: 'service' } }))
        ]);
        const relation = (members: string) => new iD.osmRelation({
            id: 'r1' as any, members: members.split(' ').map(m => ({ id: m.split('/')[0] as any, type: m[0] === 'n' ? 'node' as const : 'way' as const, role: m.split('/')[1] }))
        }) as any;
        const put = (members: string, id: string, role: string, several = false) =>
            putInRole(graph as any, relation(members), id, { role, kinds: [], several }).map(m => `${m.id}/${m.role}`).join(' ');
        expect(put('w1/from nb/via w2/to', 'w3', 'from')).toBe('w3/from nb/via w2/to');
        expect(put('w1/from w2/to', 'w1', 'to')).toBe('w1/from w1/to');
        expect(put('w1/from nb/via w2/to', 'w3', 'via', true)).toBe('w1/from w3/via w2/to');
        expect(put('w1/from w3/via w2/to', 'w4', 'via', true)).toBe('w1/from w3/via w4/via w2/to');
        expect(put('w1/from w3/via w4/via w2/to', 'nc', 'via', true)).toBe('w1/from nc/via w2/to');
        expect(put('na/device nb/from', 'nc', 'from', true)).toBe('na/device nb/from nc/from');
        expect(put('na/device', 'nb', 'to', true)).toBe('na/device nb/to');
    });

    it('keeps a camera\'s limit only while it enforces it', () => {
        const relation = new iD.osmRelation({ id: 'r1' as any, tags: { type: 'enforcement', enforcement: 'maxspeed', maxspeed: '50' } }) as any;
        const tags = (kind: string) => (withEnforcement(relation, kind)(new iD.coreGraph([relation])) as any).entity('r1').tags;
        expect(tags('average_speed')).toEqual({ type: 'enforcement', enforcement: 'average_speed', maxspeed: '50' });
        expect(tags('traffic_signals')).toEqual({ type: 'enforcement', enforcement: 'traffic_signals' });
    });

    it('has a name for everything it offers', () => {
        for (const value of enforcementValues) expect(strings.enforcement[value], value).toBeTruthy();
        for (const mode of [...restrictionModes, ...restrictionExcepts]) expect(strings.traffic[mode], mode).toBeTruthy();
        for (const turn of restrictionTurns) expect(strings.turn[turn], turn).toBeTruthy();
        for (const limit of Object.values(enforcementLimits)) expect(strings.limit[limit] && strings.limit_unit[limit], limit).toBeTruthy();
        for (const type of Object.values(strings.role_tips) as Record<string, string>[]) for (const role of Object.keys(type)) expect(strings.roles[role], role).toBeTruthy();
    });
});
