import fs from 'node:fs';
import { load as loadYaml } from 'js-yaml';

import { relationProblems } from '../../../../modules/lanes/model/relation_checks';
import { relationTypes } from '../../../../modules/lanes/model/relation_types';
import { fromTemplate, relationTemplates, templateProblem } from '../../../../modules/lanes/studio/relation_templates';
import { turnBetween } from '../../../../modules/lanes/osm/turn_between';

const strings = (loadYaml(fs.readFileSync('data/lanes.yaml', 'utf8')) as any).en.relations;

/*
 * The map the examples are on, places about 100 m apart:
 *   a square a b c d with a smaller one p q r s in it and a third t u v w in that; a road x1 x2 x3 with one off it, x2 y
 */
const places: Record<string, [number, number]> = {
    a: [0, 0], b: [10, 0], c: [10, 10], d: [0, 10], p: [2, 2], q: [8, 2], r: [8, 8], s: [2, 8], t: [4, 4], u: [6, 4], v: [6, 6], w: [4, 6],
    x1: [20, 0], x2: [21, 0], x3: [22, 0], y: [21, 1], z: [21, -1]
};
type Way = [nodes: string, tags?: Tags];
const road: Tags = { highway: 'residential' };
const ways: Record<string, Way> = {
    ab: ['a b'], bcd: ['b c d'], da: ['d a'], big: ['a b c d a'], hole: ['p q r s p'], island: ['t u v w t'],
    wood: ['a b c d a', { landuse: 'forest', name: 'Old Wood' }], in: ['x1 x2', road], on: ['x2 x3', road], off: ['x2 y', road], down: ['x2 z', road], up: ['y x2', road], thru: ['x1 x2 x3', road], one: ['x2 x1', { highway: 'residential', oneway: 'yes' }],
    stream: ['x1 x2', { waterway: 'stream', name: 'Fen Drain' }], house: ['p q r s p', { building: 'church' }], tower: ['t u v w t', { 'building:part': 'yes' }],
    mill: ['x1 x2', { highway: 'residential', name: 'Mill Lane' }], span: ['p q r s p', { area: 'yes' }]
};
const nodes: Record<string, Tags> = {
    town: { place: 'town' }, mirror: { highway: 'traffic_mirror' }, pole: { highway: 'street_lamp' }, camera: { highway: 'speed_camera', maxspeed: '30 mph' },
    halt: { public_transport: 'stop_position', bus: 'yes' }, wait: { public_transport: 'platform', highway: 'bus_stop' }, spring: { natural: 'spring' }
};
const relations: Record<string, Tags> = {
    bus1: { type: 'route', route: 'bus', ref: '1' }, bus2: { type: 'route', route: 'bus', ref: '2' }, tram1: { type: 'route', route: 'tram', ref: '1' },
    copy: { type: 'route', route: 'hiking' }, area: { type: 'public_transport', public_transport: 'stop_area', name: 'Market Place' }, wood: { type: 'multipolygon', landuse: 'forest' }
};
const map = new iD.coreGraph([
    ...Object.entries(places).map(([id, [x, y]]) => new iD.osmNode({ id: `n${id}` as any, loc: [x * 0.0014, y * 0.0009] })),
    ...Object.entries(nodes).map(([id, tags]) => new iD.osmNode({ id: `n${id}` as any, loc: [0.029, 0.0003], tags })),
    ...Object.entries(ways).map(([id, [list, tags]]) => new iD.osmWay({ id: `w${id}` as any, nodes: list.split(' ').map(n => `n${n}`) as any, tags: tags ?? {} })),
    ...Object.entries(relations).map(([id, tags]) => new iD.osmRelation({
        id: `r${id}` as any, tags, members: id === 'copy' ? ['win', 'woff'].map(way => ({ id: way as any, type: 'way' as const, role: '' })) : []
    }))
]);
const kinds = { n: 'node', w: 'way', r: 'relation' } as const;
/** `wab/outer wbc/outer`, with the tags as `type=route route=bus` */
const relation = (tags: string, members: string) => new iD.osmRelation({
    id: 'rtest' as any, tags: Object.fromEntries(tags.split(' ').map(tag => tag.replace('order_members', 'order members').split('='))) as any,
    members: members.split(' ').filter(Boolean).map(m => {
        const [id, role = ''] = m.split('/');
        return { id: id as any, type: kinds[id[0] as 'n'], role };
    })
});
const problems = (r: iD.OsmRelation, graph = map) => relationProblems(graph.replace(r), r as any);

/** each check: what is right, and the same thing gone wrong; and what is left of it once its first fix is used */
const examples: Record<string, { good: [string, string]; bad: [string, string]; fixed?: true }> = {
    admin_level_missing: { good: ['type=boundary boundary=administrative admin_level=8', 'wbig/outer'], bad: ['type=boundary boundary=administrative', 'wbig/outer'] },
    admin_level_value: { good: ['type=boundary boundary=administrative admin_level=10', 'wbig/outer'], bad: ['type=boundary boundary=administrative admin_level=district', 'wbig/outer'] },
    area_no_stops: { good: ['type=public_transport public_transport=stop_area', 'nwait/platform'], bad: ['type=public_transport public_transport=stop_area', 'win'] },
    area_untagged: { good: ['type=multipolygon natural=wood', 'wbig/outer whole/inner'], bad: ['type=multipolygon', 'wbig/outer whole/inner'] },
    bridge_tag: { good: ['type=bridge', 'win/across wspan/outline'], bad: ['type=bridge man_made=bridge', 'win/across wspan/outline'], fixed: true },
    building_outline: { good: ['type=building', 'whouse/outline wtower/part'], bad: ['type=building', 'wspan/outline wtower/part'] },
    building_part: { good: ['type=building', 'whouse/outline wtower/part'], bad: ['type=building', 'whouse/outline wspan/part'] },
    camera_from: { good: ['type=enforcement enforcement=maxspeed', 'nx2/device nx1/from'], bad: ['type=enforcement enforcement=maxspeed', 'nx2/device nx3/to'] },
    camera_kind: { good: ['type=enforcement enforcement=traffic_signals', 'nx2/device nx1/from'], bad: ['type=enforcement enforcement=red_light', 'nx2/device nx1/from'] },
    camera_limit: { good: ['type=enforcement enforcement=maxspeed maxspeed=50', 'nx2/device nx1/from'], bad: ['type=enforcement enforcement=traffic_signals maxspeed=50', 'nx2/device nx1/from'] },
    camera_off_road: { good: ['type=enforcement enforcement=maxspeed', 'ncamera/device nx1/from nx3/to'], bad: ['type=enforcement enforcement=maxspeed', 'ncamera/device nx1/from nwait/to'] },
    camera_to: { good: ['type=enforcement enforcement=maxspeed', 'ncamera/device nx1/from nx3/to'], bad: ['type=enforcement enforcement=maxspeed', 'ncamera/device nx1/from'] },
    empty: { good: ['type=site amenity=university', 'nwait'], bad: ['type=site amenity=university', ''] },
    group_not_area: { good: ['type=public_transport public_transport=stop_area_group', 'rarea'], bad: ['type=public_transport public_transport=stop_area_group', 'rarea rbus1'] },
    group_not_route: { good: ['type=superroute route=bus', 'rbus1 rbus2'], bad: ['type=superroute route=bus', 'rbus1 rwood'], fixed: true },
    group_other_kind: { good: ['type=route_master route_master=tram', 'rtram1'], bad: ['type=route_master route_master=tram', 'rtram1 rbus1'] },
    inner_outside: { good: ['type=multipolygon landuse=grass', 'wbig/outer whole/inner'], bad: ['type=multipolygon landuse=grass', 'wisland/outer whole/inner'], fixed: true },
    line_closed: { good: ['type=multilinestring name=Rows', 'wab wbcd'], bad: ['type=multilinestring name=Rows', 'wab whole'] },
    master_not_route: { good: ['type=route_master route_master=bus', 'rbus1'], bad: ['type=route_master route_master=bus', 'rbus1 rarea'], fixed: true },
    master_other_ref: { good: ['type=route_master route_master=bus ref=1', 'rbus1'], bad: ['type=route_master route_master=bus ref=1', 'rbus1 rbus2'] },
    member_kind: { good: ['type=route_master route_master=bus', 'rbus1'], bad: ['type=route_master route_master=bus', 'rbus1 win'] },
    member_missing: { good: ['type=route_master route_master=bus', 'rbus1'], bad: ['type=route_master route_master=bus', 'win'] },
    member_twice: { good: ['type=route_master route_master=bus', 'rbus1'], bad: ['type=route_master route_master=bus', 'rbus1 rbus1'], fixed: true },
    mirror_tag: { good: ['type=traffic_mirror', 'nmirror/mirror nx1/from nx2/to won/visible'], bad: ['type=traffic_mirror', 'npole/mirror nx1/from nx2/to won/visible'], fixed: true },
    mirror_visible: { good: ['type=traffic_mirror', 'nmirror/mirror nx1/from nx2/to won/visible'], bad: ['type=traffic_mirror', 'nmirror/mirror nx1/from nx2/to'] },
    network_not_route: { good: ['type=network network=rcn', 'rbus1 nx1'], bad: ['type=network network=rcn', 'rbus1 rwood'] },
    osmc_background: { good: ['type=route route=hiking osmc:symbol=red:red_round:white_dot', 'win won'], bad: ['type=route route=hiking osmc:symbol=red:red_oval:white_dot', 'win won'] },
    osmc_figure: { good: ['type=route route=hiking osmc:symbol=blue:white:hiker', 'win won'], bad: ['type=route route=hiking osmc:symbol=blue:white:blue_wheelchair', 'win won'] },
    osmc_form: { good: ['type=route route=hiking osmc:symbol=red:white:red_bar', 'win won'], bad: ['type=route route=hiking osmc:symbol=red', 'win won'] },
    osmc_text_alone: { good: ['type=route route=hiking osmc:symbol=blue:blue::ICT:white', 'win won'], bad: ['type=route route=hiking osmc:symbol=blue:blue:ICT:white', 'win won'], fixed: true },
    osmc_text_colour: { good: ['type=route route=hiking osmc:symbol=red:white::7:black', 'win won'], bad: ['type=route route=hiking osmc:symbol=red:white::7', 'win won'] },
    osmc_text_long: { good: ['type=route route=hiking osmc:symbol=red:white:red_bar:PRA:red', 'win won'], bad: ['type=route route=hiking osmc:symbol=red:white:red_bar:Praag:red', 'win won'] },
    osmc_way_colour: { good: ['type=route route=hiking osmc:symbol=red:white', 'win won'], bad: ['type=route route=hiking osmc:symbol=pink:white', 'win won'] },
    osmc_way_white: { good: ['type=route route=hiking osmc:symbol=brown:brown:white_triangle', 'win won'], bad: ['type=route route=hiking osmc:symbol=white:brown:white_triangle', 'win won'] },
    outer_inside: { good: ['type=multipolygon landuse=grass', 'wbig/outer whole/inner wisland/outer'], bad: ['type=multipolygon landuse=grass', 'wbig/outer whole/outer'], fixed: true },
    ring_open: { good: ['type=multipolygon landuse=grass', 'wab/outer wbcd/outer wda/outer'], bad: ['type=multipolygon landuse=grass', 'wab/outer wbcd/outer'] },
    role_kind: { good: ['type=route route=hiking', 'win won/forward'], bad: ['type=route route=hiking', 'win nx2/forward'] },
    role_many: { good: ['type=boundary boundary=place', 'wbig/outer ntown/admin_centre'], bad: ['type=boundary boundary=place', 'wbig/outer ntown/admin_centre nwait/admin_centre'] },
    role_missing: { good: ['type=associatedStreet', 'win/street nwait/house'], bad: ['type=associatedStreet', 'nwait/house'] },
    role_none: { good: ['type=traffic_mirror', 'nmirror/mirror nx1/from nx2/to won/visible'], bad: ['type=traffic_mirror', 'nmirror/mirror nx1/from nx2/to won/visible win'] },
    role_unknown: { good: ['type=route route=bus', 'nwait/platform win'], bad: ['type=route route=bus', 'nwait/bus_stop win'], fixed: true },
    route_access: { good: ['type=route route=road', 'win won'], bad: ['type=route route=road access=private', 'win won'] },
    route_climb: { good: ['type=route route=hiking ascent=850', 'win won'], bad: ['type=route route=hiking ascent=850m', 'win won'], fixed: true },
    route_colour: { good: ['type=route route=bus colour=#008080', 'win won'], bad: ['type=route route=bus colour=008080', 'win won'], fixed: true },
    route_fixme: { good: ['type=route route=road', 'win won'], bad: ['type=route route=road fixme:relation=order_members', 'win won'], fixed: true },
    route_gap: { good: ['type=route route=road', 'win won'], bad: ['type=route route=road', 'win wab'] },
    route_interval: { good: ['type=route route=bus interval=10', 'win won'], bad: ['type=route route=hiking interval=10', 'win won'] },
    route_length: { good: ['type=route route=hiking distance=12.5', 'win won'], bad: ['type=route route=hiking distance=12,5km', 'win won'], fixed: true },
    route_roles_mixed: { good: ['type=route route=hiking', 'win won woff/alternative'], bad: ['type=route route=hiking', 'win/forward won woff/alternative'] },
    route_scope: { good: ['type=route route=hiking network=rwn', 'win won'], bad: ['type=route route=hiking network=rcn', 'win won'], fixed: true },
    route_time: { good: ['type=route route=bus duration=00:42', 'win won'], bad: ['type=route route=bus duration=42min', 'win won'], fixed: true },
    route_twice: { good: ['type=route route=hiking', 'win won'], bad: ['type=route route=hiking', 'win woff'] },
    site_tag: { good: ['type=site power=plant', 'nwait'], bad: ['type=site name=Fen', 'nwait'] },
    street_name: { good: ['type=street name=Mill_Lane', 'win/street'], bad: ['type=street name=Mill_Road', 'wmill/street'] },
    tag_missing: { good: ['type=route route=road', 'win won'], bad: ['type=route', 'win won'] },
    tags_on_outer: { good: ['type=multipolygon landuse=forest', 'wbig/outer whole/inner'], bad: ['type=multipolygon', 'wwood/outer whole/inner'], fixed: true },
    tags_twice: { good: ['type=multipolygon landuse=forest', 'wbig/outer whole/inner'], bad: ['type=multipolygon landuse=forest', 'wwood/outer whole/inner'], fixed: true },
    turn_apart: { good: ['type=restriction restriction=no_left_turn', 'win/from nx2/via woff/to'], bad: ['type=restriction restriction=no_left_turn', 'win/from nx2/via wab/to'] },
    turn_backwards: { good: ['type=restriction restriction=only_straight_on', 'won/from nx2/via wone/to'], bad: ['type=restriction restriction=only_straight_on', 'wone/from nx2/via won/to'], fixed: true },
    turn_except: { good: ['type=restriction restriction=no_left_turn except=bicycle;psv', 'win/from nx2/via woff/to'], bad: ['type=restriction restriction=no_left_turn except=delivery', 'win/from nx2/via woff/to'] },
    turn_except_list: { good: ['type=restriction restriction=no_left_turn except=bicycle;psv', 'win/from nx2/via woff/to'], bad: ['type=restriction restriction=no_left_turn except=bicycle,psv', 'win/from nx2/via woff/to'], fixed: true },
    turn_many: { good: ['type=restriction restriction=no_entry', 'win/from won/from nx2/via woff/to'], bad: ['type=restriction restriction=no_left_turn', 'win/from won/from nx2/via woff/to'] },
    turn_mode: { good: ['type=restriction restriction:hgv=no_left_turn', 'win/from nx2/via woff/to'], bad: ['type=restriction restriction:lorry=no_left_turn', 'win/from nx2/via woff/to'] },
    turn_not_road: { good: ['type=restriction restriction=no_left_turn', 'win/from nx2/via woff/to'], bad: ['type=restriction restriction=no_straight_on', 'win/from nx2/via wstream/to'] },
    turn_old_times: { good: ['type=restriction restriction=no_left_turn', 'win/from nx2/via woff/to'], bad: ['type=restriction restriction=no_left_turn day_on=Monday day_off=Friday hour_on=07:30 hour_off=09:30', 'win/from nx2/via woff/to'], fixed: true },
    turn_side: { good: ['type=restriction restriction=no_left_turn', 'win/from nx2/via woff/to'], bad: ['type=restriction restriction=no_right_turn', 'win/from nx2/via woff/to'], fixed: true },
    turn_split: { good: ['type=restriction restriction=no_left_turn', 'win/from nx2/via woff/to'], bad: ['type=restriction restriction=no_left_turn', 'wthru/from nx2/via woff/to'], fixed: true },
    turn_value: { good: ['type=restriction restriction=no_left_turn', 'win/from nx2/via woff/to'], bad: ['type=restriction restriction=No_Left_Turn', 'win/from nx2/via woff/to'], fixed: true },
    turn_via: { good: ['type=restriction restriction=no_left_turn', 'win/from nx2/via woff/to'], bad: ['type=restriction restriction=no_left_turn', 'win/from nx1/via nx2/via woff/to'] },
    waterway_way: { good: ['type=waterway waterway=stream', 'wstream nspring/spring'], bad: ['type=waterway waterway=stream', 'wstream won'] }
};

/** which tags make an area, as iD's presets say once loaded */
const areaKeys = () => {
    const { osmAreaKeys } = iD as any;
    beforeAll(() => { (iD as any).osmSetAreaKeys({ landuse: {}, natural: {}, building: {} }); });
    afterAll(() => { (iD as any).osmSetAreaKeys(osmAreaKeys); });
};

describe('the relation checks', () => {
    areaKeys();

    it.each(Object.entries(examples))('%s: flags the bad example and not the good one', (code, { good, bad, fixed }) => {
        expect(problems(relation(...good))).toEqual([]);
        const wrong = relation(...bad);
        const found = problems(wrong);
        expect(found.map(p => p.code)).toContain(code);
        const fix = found.find(p => p.code === code)!.fixes?.find(f => f.when?.() ?? true);
        expect(!!fix).toBe(!!fixed);
        if (!fix) return;
        const after = fix.action(map.replace(wrong));

        expect(relationProblems(after, after.entity('rtest' as any) as any).map(p => p.code)).not.toContain(code);
    });

    it('flags a stop that is in two stop areas, and not one in its own', () => {
        const own = relation('type=public_transport public_transport=stop_area', 'nhalt/stop nwait/platform');
        expect(problems(own)).toEqual([]);
        const other = new iD.osmRelation({ id: 'rother' as any, tags: { type: 'public_transport', public_transport: 'stop_area', name: 'Quay' }, members: [{ id: 'nhalt' as any, type: 'node', role: 'stop' }] });
        const found = problems(own, map.replace(other));
        expect(found.map(p => [p.code, p.members, p.values!.area])).toEqual([['two_areas', [0], 'Quay']]);
    });

    it('offers to sort a route only when that joins its ways', () => {
        const fix = (members: string) => {
            const [gap] = problems(relation('type=route route=road', members));
            expect([gap.code, gap.members]).toEqual(['route_gap', expect.any(Array)]);
            return gap.fixes!.filter(f => f.when!());
        };
        expect(fix('win wab')).toEqual([]);
        const [sort] = fix('win wab won wbcd');
        const wrong = relation('type=route route=road', 'win wab won wbcd');
        const after = sort.action(map.replace(wrong)).entity('rtest' as any) as any;
        expect(after.members.map((m: any) => m.id)).toEqual(['win', 'won', 'wab', 'wbcd']);
    });

    it('says nothing of members that aren\'t loaded, or of types the wiki has no page for', () => {
        expect(problems(relation('type=multipolygon landuse=grass', 'wab/outer wmissing/outer'))).toEqual([]);
        expect(problems(relation('type=route_master route_master=bus', 'rmissing'))).toEqual([]);
        expect(problems(relation('type=theatre', 'wab/stage'))).toEqual([]);
    });

    it('has words for every problem, its reason and its fixes', () => {
        const read = (file: string) => fs.readFileSync(`modules/lanes/model/${file}.ts`, 'utf8');
        const source = read('relation_checks') + read('route_tags') + read('osmc_symbol') + read('junction_checks');
        const codes = new Set([...source.matchAll(/code: (?:[^,}]*\? )?'([a-z_]+)'(?: : '([a-z_]+)')?/g)].flatMap(m => [m[1], m[2]]).filter(Boolean));
        expect(codes.size).toBeGreaterThan(25);
        for (const code of codes) {
            expect(strings.problems[code], code).toBeTruthy();
            expect(strings.why[code], code).toBeTruthy();
            expect(code in examples || code === 'two_areas', `${code} has an example`).toBe(true);
        }
        for (const [, id] of source.matchAll(/\{ id: (?:to \? )?'([a-z_]+)'/g)) expect(strings.fixes[id], id).toBeTruthy();
    });
});

describe('relation templates', () => {
    areaKeys();

    const template = (id: string) => relationTemplates.find(item => item.id === id)!;
    const made = (id: string, ids: string) => {
        const result = fromTemplate(template(id), map, ids.split(' ').filter(Boolean) as any)!;
        const graph = result.action(map);
        const r = graph.entity(result.relation.id) as any;
        return { graph, tags: r.tags as Tags, members: r.members.map((m: any) => `${m.id}${m.role ? `/${m.role}` : ''}`).join(' '), problems: relationProblems(graph, r).map(p => p.code) };
    };

    it('makes one of each type that is offered, and none of the others', () => {
        const offered = relationTypes.filter(type => type.use === 'offered').map(type => type.type).sort();
        expect([...new Set(relationTemplates.map(item => item.tags.type))].sort()).toEqual(offered);
        for (const { id, group } of relationTemplates) {
            expect(strings.templates[id], id).toBeTruthy();
            expect(strings.template_tips[id], id).toBeTruthy();
            expect(strings.groups[group], group).toBeTruthy();
        }
    });

    it('makes each of what is selected, with nothing the checks find wrong', () => {
        expect(made('multipolygon', 'whole wwood')).toMatchObject({ tags: { type: 'multipolygon', landuse: 'forest', name: 'Old Wood' }, members: 'wwood/outer whole/inner', problems: [] });
        expect(made('multipolygon', 'whole wwood').graph.entity('wwood' as any).tags).toEqual({});
        expect(made('bus', 'nwait win won')).toMatchObject({ tags: { type: 'route', route: 'bus', 'public_transport:version': '2' }, members: 'nwait/platform win won', problems: [] });
        expect(made('route_master', 'rbus1')).toMatchObject({ tags: { type: 'route_master', route_master: 'bus', ref: '1' }, members: 'rbus1', problems: [] });
        expect(made('stop_area', 'nhalt nwait')).toMatchObject({ members: 'nhalt/stop nwait/platform', problems: [] });
        expect(made('restriction', 'win woff')).toMatchObject({ tags: { type: 'restriction', restriction: 'no_left_turn' }, members: 'win/from nx2/via woff/to' });
        expect(made('restriction', 'win won woff').members).toBe('win/from won/via woff/to');
        expect(made('destination_sign', 'win won').members).toBe('win/from nx2/intersection won/to');
        expect(made('enforcement', 'ncamera')).toMatchObject({ tags: { type: 'enforcement', enforcement: 'maxspeed', maxspeed: '30 mph' }, members: 'ncamera/device' });
        expect(made('traffic_mirror', 'nmirror won').members).toBe('nmirror/mirror won/visible');
        expect(made('waterway', 'wstream')).toMatchObject({ tags: { type: 'waterway', waterway: 'stream', name: 'Fen Drain' }, members: 'wstream', problems: [] });
    });

    it('says what to select first', () => {
        const problem = (id: string, ids: string) => templateProblem(template(id), map, ids.split(' ').filter(Boolean) as any);
        expect([problem('bus', ''), problem('restriction', 'win'), problem('restriction', 'win wab'), problem('restriction', 'win wmill')]).toEqual([null, 'from_via_to', 'from_via_to', null]);
        const selections = ['', 'nwait', 'win', 'win wab', 'rarea'];
        for (const [id, ids] of relationTemplates.flatMap(item => selections.map(ids => [item.id, ids]))) {
            const says = problem(id, ids);
            expect(says === null || !!strings.needs[says], `${id} ${says}`).toBe(true);
        }
    });

    it('names each turn as it is on the ground', () => {
        const turn = (from: string, to: string) => turnBetween(map, [{ id: from as any, type: 'way', role: 'from' }, { id: 'nx2' as any, type: 'node', role: 'via' }, { id: to as any, type: 'way', role: 'to' }]);
        expect([turn('win', 'won'), turn('win', 'woff'), turn('win', 'wdown'), turn('win', 'win'), turn('wup', 'win')]).toEqual(['straight_on', 'left_turn', 'right_turn', 'u_turn', 'right_turn']);
    });
});
