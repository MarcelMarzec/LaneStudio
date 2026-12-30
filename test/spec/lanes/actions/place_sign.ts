import { actionPlaceSign } from '../../../../modules/lanes/actions/add_sign';
import { signRoadAhead } from '../../../../modules/lanes/actions/apply_sign';
import { actionChangeSign, signValue, type SignState } from '../../../../modules/lanes/actions/change_sign';
import { signTable } from '../../../../modules/lanes/model/sign_rules';
import { signTags } from '../../../../modules/lanes/model/signs';
import { signCatalogue, signVersions } from '../../../../modules/lanes/ui/sign_catalogue';

/*
 * A sign put up by the road writes what it restricts there, and changing the sign changes that. A road in London runs
 * 200 m north from n1 to a crossroads at n0; w2 leaves east there and w3 goes on north.
 */
const rules = signTable({
    '626.2A': 'Weak bridge | maxweightrating=N | t', 612: 'No right turn | relation:type=restriction + relation:restriction=no_right_turn |',
    616: 'No entry | oneway=-1 |', 670: 'Maximum speed | maxspeed=N mph | mph', 619: 'No motor vehicles | motor_vehicle=no |'
});
const rule = (code: string) => rules.find(r => r.code === code)!;
const at = (x: number, y: number): [number, number] => [-0.128 + x / 69_400, 51.507 + y / 111_320];
const base = { highway: 'unclassified', name: 'Test Street' };
const graph = (tags: Tags = base) => new iD.coreGraph([
    new iD.osmNode({ id: 'n0', loc: at(0, 0) }),
    new iD.osmNode({ id: 'n1', loc: at(0, -200) }),
    new iD.osmNode({ id: 'n2', loc: at(100, 0) }),
    new iD.osmNode({ id: 'n3', loc: at(0, 100) }),
    new iD.osmWay({ id: 'w1', nodes: ['n1', 'n0'], tags }),
    new iD.osmWay({ id: 'w2', nodes: ['n0', 'n2'], tags: base }),
    new iD.osmWay({ id: 'w3', nodes: ['n0', 'n3'], tags: base })
]);
const ways = (g: any) => Object.values<any>(g.entities).concat(Object.values<any>(g.base().entities)).filter(e => e?.type === 'way').map(e => g.hasEntity(e.id)).filter(Boolean)
    .filter((way, i, all) => all.indexOf(way) === i);
const place = (g: any, code: string, value: string, to: 'from' | 'whole' | 'none', travel: 'forward' | 'backward' = 'forward') => {
    const choice = `GB:${code}` as const;
    return actionPlaceSign('w1' as any, at(0, -120), travel, choice, g, { tags: signTags(choice, value && `${value} mph`, code === '670' ? '' : value), rule: rule(code), value, to });
};

describe('a sign put up by a road', () => {
    it('writes its limit from the sign on, splitting the road there', () => {
        const before = graph();
        const placed = place(before, '626.2A', '7.5', 'from');
        const g = placed.action(before);
        expect(g.entity(placed.nodeID).tags).toMatchObject({ traffic_sign: 'GB:626.2A[7.5]', direction: '180' });
        const limited = ways(g).filter(way => way.tags.maxweightrating === '7.5');
        expect(limited).toHaveLength(1);
        expect(limited[0].last()).toBe('n0');
        expect(ways(g)).toHaveLength(4);
        expect(placed.road).toEqual({ maxweightrating: '7.5' });
    });

    it('writes it on the part the other way\'s traffic drives on to', () => {
        const before = graph();
        const g = place(before, '626.2A', '7.5', 'from', 'backward').action(before);
        const limited = ways(g).filter(way => way.tags.maxweightrating === '7.5');
        expect(limited).toHaveLength(1);
        expect(limited[0].first()).toBe('n1');
    });

    it('writes it on the whole road, or nowhere, when asked to', () => {
        const before = graph();
        const whole = place(before, '626.2A', '7.5', 'whole').action(before);
        expect(whole.entity('w1').tags.maxweightrating).toBe('7.5');
        expect(ways(whole)).toHaveLength(3);
        const none = place(before, '626.2A', '7.5', 'none');
        expect(ways(none.action(before)).some(way => way.tags.maxweightrating)).toBe(false);
        expect(none.road).toEqual({});
    });

    it('leaves a road that says so already as it is', () => {
        const before = graph({ ...base, maxweightrating: '7.5' });
        const placed = place(before, '626.2A', '7.5', 'from');
        expect(placed.road).toEqual({});
        expect(ways(placed.action(before))).toHaveLength(3);
    });

    it('bans the turn at the junction ahead, once, and says when there is none', () => {
        const before = graph();
        const placed = place(before, '612', '', 'from');
        const g = placed.action(before);
        const bans = g.parentRelations(g.entity('w1')).filter((r: any) => r.tags.type === 'restriction');
        expect(bans).toHaveLength(1);
        expect(bans[0].tags.restriction).toBe('no_right_turn');
        expect(bans[0].memberByRole('to')?.id).toBe('w2');
        expect(place(g, '612', '', 'from').relation).toEqual({});
        expect(place(before, '612', '', 'from', 'backward').noJunction).toBe(true);
    });

    it('faces No entry on a one-way road to those who would drive in against it', () => {
        const before = graph({ ...base, oneway: 'yes' });
        const placed = place(before, '616', '', 'whole');
        const g = placed.action(before);
        expect(g.entity(placed.nodeID).tags.direction).toBe('0');
        expect(g.entity('w1').tags).toEqual({ ...base, oneway: 'yes' });
        expect(g.entity('w1').nodes).toEqual(['n1', 'n0']);
    });
});

describe('a sign on the map changed', () => {
    const state = (code: string, value = ''): SignState => ({
        code: code.includes(':') || code === 'message' ? code : `GB:${code}`, value, rule: rules.find(r => r.code === code), numbered: /^6(26|70)/.test(code) || code === 'camera:speed'
    });
    const change = (g: any, id: string, from: SignState, to: SignState, limit?: string) => {
        const done = actionChangeSign(g.entity(id), from, to, limit, ways(g), g);
        return { ...done, g: done.action(g) };
    };

    it('changes the road ahead with it, and not the road behind', () => {
        const before = graph();
        const placed = place(before, '626.2A', '7.5', 'from');
        const up = placed.action(before);
        expect(signRoadAhead(up.entity(placed.nodeID), ways(up), up)!.way.tags.maxweightrating).toBe('7.5');
        const { g, writes } = change(up, placed.nodeID, state('626.2A', '7.5'), state('626.2A', '18'));
        expect(writes).toEqual({ maxweightrating: '18' });
        expect(g.entity(placed.nodeID).tags.traffic_sign).toBe('GB:626.2A[18]');
        expect(ways(g).map(way => way.tags.maxweightrating).filter(Boolean)).toEqual(['18']);
        // another sign takes the old one's tags with it
        const other = change(g, placed.nodeID, state('626.2A', '18'), state('619'));
        expect(ways(other.g).some(way => way.tags.maxweightrating)).toBe(false);
        expect(ways(other.g).filter(way => way.tags.motor_vehicle === 'no')).toHaveLength(1);
        expect(other.g.entity(placed.nodeID).tags.traffic_sign).toBe('GB:619');
    });

    it('leaves alone a road that didn\'t say what the old sign did', () => {
        const before = graph({ ...base, maxspeed: '20 mph' });
        const placed = place(before, '670', '30', 'none');
        const { g, road } = change(placed.action(before), placed.nodeID, state('670', '30'), state('670', '40'), '40 mph');
        expect(road).toBeUndefined();
        expect(g.entity('w1').tags.maxspeed).toBe('20 mph');
        expect(g.entity(placed.nodeID).tags).toMatchObject({ traffic_sign: 'GB:670', maxspeed: '40 mph' });
    });

    it('makes a sign a speed camera, a red light camera with its relation, and a message sign', () => {
        const before = graph();
        const placed = place(before, '670', '30', 'none');
        const speed = change(placed.action(before), placed.nodeID, state('670', '30'), state('camera:speed', '30'), '30 mph').g;
        expect(speed.entity(placed.nodeID).tags).toEqual({ highway: 'speed_camera', maxspeed: '30 mph', direction: '180' });
        const red = change(speed, placed.nodeID, state('camera:speed', '30'), state('camera:red_light')).g;
        expect(red.entity(placed.nodeID).tags).toEqual({
            man_made: 'surveillance', 'surveillance:type': 'camera', 'surveillance:zone': 'traffic', 'camera:direction': '180'
        });
        expect(red.parentRelations(red.entity(placed.nodeID)).map((r: any) => r.tags)).toEqual([{ type: 'enforcement', enforcement: 'traffic_signals' }]);
        const message = change(red, placed.nodeID, state('camera:red_light'), state('message')).g;
        expect(message.entity(placed.nodeID).tags).toEqual({ traffic_sign: 'variable_message', direction: '180' });
        expect(message.parentRelations(message.entity(placed.nodeID))).toEqual([]);
    });

    it('keeps the other signs on the post', () => {
        const before = graph();
        const sign = new iD.osmNode({ id: 'n9', loc: at(-6, -60), tags: { traffic_sign: 'GB:626.2A[7.5];GB:954.4', direction: '180' } });
        const { g } = change(before.replace(sign), 'n9', state('626.2A', '7.5'), state('626.2A', '12'));
        expect(g.entity('n9').tags.traffic_sign).toBe('GB:626.2A[12];GB:954.4');
    });

    it('reads its number from the brackets, the limit, or the key it means', () => {
        expect(signValue({ maxspeed: '30 mph' }, 'GB:670', '', rule('670'))).toBe('30');
        expect(signValue({}, 'GB:626.2A', '7.5', rule('626.2A'))).toBe('7.5');
        expect(signValue({ maxweightrating: '3 t' }, 'GB:626.2A', '', rule('626.2A'))).toBe('3');
        expect(signValue({}, 'GB:616', '', rule('616'))).toBe('');
    });
});

describe('the signs to pick from', () => {
    it('lists every sign once, cameras among them, each with a name and a group', () => {
        const all = signCatalogue('GB', rules);
        expect(new Set(all.map(entry => entry.code)).size).toBe(all.length);
        expect(all.map(entry => entry.code)).toEqual(expect.arrayContaining(['GB:670', 'GB:626.2A', 'camera:speed', 'camera:red_light', 'message']));
        expect(all.filter(entry => !entry.name || !entry.group)).toEqual([]);
    });

    it('shows the versions of a sign together', () => {
        const all = signCatalogue('GB', rules);
        const versions = (code: string) => signVersions(all, all.find(entry => entry.code === code)!).map(entry => entry.code);
        expect(versions('camera:speed')).toEqual(['camera:speed', 'camera:red_light', 'message']);
        expect(versions('GB:626.2A')).toContain('GB:626.2');
        expect(versions('GB:616')).toEqual([]);
    });
});
