import type { coreGraph } from '../../../../modules/core/graph';
import type { NodeId, OsmEntity, RelationId, WayId } from '../../../../modules/osm';
import type { osmRelation } from '../../../../modules/osm/relation';
import type { osmWay } from '../../../../modules/osm/way';
import {
    actionJoinSections, actionSameAsPreviousSection, actionSectionRoundabout, joinableSections, roundaboutRing,
    sectionRoundaboutPlan
} from '../../../../modules/lanes/actions/section_roundabout';

/*
 * A roundabout drawn as one closed way w1 (n1, n2, n3, n4, round in that order) with four two-way arms: West Rd (w2) at n1,
 * North St (w3) at n2, East Rd (w4) at n3 and South Rd (w5) at n4.
 */
function roundabout(relations: OsmEntity[] = []): coreGraph {
    const node = (id: NodeId, x: number, y: number) => new iD.osmNode({ id, loc: [x / 1000, y / 1000] });
    const road = (id: WayId, nodes: NodeId[], name: string) => new iD.osmWay({ id, nodes, tags: { highway: 'primary', name } });
    return new iD.coreGraph([
        node('n1', -0.2, 0), node('n2', 0, 0.2), node('n3', 0.2, 0), node('n4', 0, -0.2),
        node('n5', -1, 0), node('n6', 0, 1), node('n7', 1, 0), node('n8', 0, -1),
        new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2', 'n3', 'n4', 'n1'], tags: { highway: 'primary', junction: 'roundabout', lanes: '2' } }),
        road('w2', ['n5', 'n1'], 'West Rd'), road('w3', ['n2', 'n6'], 'North St'), road('w4', ['n3', 'n7'], 'East Rd'),
        road('w5', ['n4', 'n8'], 'South Rd'),
        ...relations
    ]);
}

const relation = (id: RelationId, tags: Tags, members: [string, string][]) => new iD.osmRelation({
    id, tags, members: members.map(([role, ref]) => ({ id: ref as never, type: ref[0] === 'n' ? 'node' : 'way', role }))
});

/** a relation's ring members, as their first and last nodes */
function ringMembers(graph: coreGraph, id: RelationId, role?: string) {
    return (graph.entity(id) as osmRelation).members
        .filter(m => m.type === 'way' && (graph.entity(m.id) as osmWay).tags.junction && (role === undefined || m.role === role))
        .map(m => {
            const way = graph.entity(m.id) as osmWay;
            return `${way.first()}-${way.last()}`;
        });
}

describe('Section roundabout', () => {
    it('splits the ring where each arm joins, copying its tags and adding no oneway', () => {
        const graph = roundabout();
        const plan = sectionRoundaboutPlan(graph, 'w1')!;
        expect(plan.splitAt).toEqual(['n1', 'n2', 'n3', 'n4']);
        const after = actionSectionRoundabout('w1')(graph);
        const ring = roundaboutRing(after, 'w1')!;
        expect(ring.map(w => `${w.first()}-${w.last()}`).sort()).toEqual(['n1-n2', 'n2-n3', 'n3-n4', 'n4-n1']);
        expect(ring.every(w => w.tags.junction === 'roundabout' && w.tags.lanes === '2' && !w.tags.oneway)).toBe(true);
        expect(plan.sections).toHaveLength(4);
    });

    it('gives a route only the sections it travels, in travel order, roles kept', () => {
        const graph = roundabout([
            relation('r1', { type: 'route', route: 'bus', 'public_transport:version': '2' }, [['', 'w2'], ['', 'w1'], ['', 'w3']]),
            relation('r2', { type: 'route', route: 'road' }, [['forward', 'w2'], ['forward', 'w1'], ['forward', 'w5']])
        ]);
        const plan = sectionRoundaboutPlan(graph, 'w1')!;
        expect(plan.relations.find(r => r.id === 'r1')).toMatchObject({ change: 'travelled', sections: [1] });
        expect(plan.relations.find(r => r.id === 'r2')).toMatchObject({ change: 'travelled', sections: [1, 2, 3] });
        const after = actionSectionRoundabout('w1')(graph);
        expect(ringMembers(after, 'r1')).toEqual(['n1-n2']);
        expect(ringMembers(after, 'r2', 'forward')).toEqual(['n1-n2', 'n2-n3', 'n3-n4']);
        expect((after.entity('r1') as osmRelation).members.map(m => m.id)[0]).toBe('w2');
        expect((after.entity('r1') as osmRelation).members.map(m => m.id).at(-1)).toBe('w3');
    });

    it('adds every section in ring order and flags a route whose way through can\'t be told', () => {
        const graph = roundabout([relation('r3', { type: 'route', route: 'bicycle' }, [['', 'w1']])]);
        expect(sectionRoundaboutPlan(graph, 'w1')!.relations[0]).toMatchObject({ change: 'flagged', sections: [1, 2, 3, 4] });
        expect(ringMembers(actionSectionRoundabout('w1')(graph), 'r3')).toEqual(['n1-n2', 'n2-n3', 'n3-n4', 'n4-n1']);
    });

    it('moves a restriction\'s from and to on the ring to the sections at its via', () => {
        const graph = roundabout([
            relation('r4', { type: 'restriction', restriction: 'no_right_turn' }, [['from', 'w1'], ['via', 'n2'], ['to', 'w3']]),
            relation('r5', { type: 'restriction', restriction: 'no_entry' }, [['from', 'w2'], ['via', 'n1'], ['to', 'w1']]),
            relation('r6', { type: 'connectivity', connectivity: '1:1' }, [['from', 'w1'], ['via', 'n3'], ['to', 'w4']])
        ]);
        const after = actionSectionRoundabout('w1')(graph);
        expect(ringMembers(after, 'r4', 'from')).toEqual(['n1-n2']);
        expect(ringMembers(after, 'r5', 'to')).toEqual(['n1-n2']);
        expect(ringMembers(after, 'r6', 'from')).toEqual(['n2-n3']);
        expect((after.entity('r6') as osmRelation).members.map(m => m.role)).toEqual(['from', 'via', 'to']);
    });

    it('makes a via way on the ring the sections between, in order', () => {
        const graph = roundabout([
            relation('r7', { type: 'restriction', restriction: 'no_u_turn' }, [['from', 'w2'], ['via', 'w1'], ['to', 'w4']])
        ]);
        expect(ringMembers(actionSectionRoundabout('w1')(graph), 'r7', 'via')).toEqual(['n1-n2', 'n2-n3']);
    });

    it('adds every section to other relations, where the ring was', () => {
        const graph = roundabout([relation('r8', { type: 'street', name: 'Circus' }, [['street', 'w2'], ['street', 'w1']])]);
        const after = actionSectionRoundabout('w1')(graph);
        expect((after.entity('r8') as osmRelation).members.map(m => m.role)).toEqual(['street', 'street', 'street', 'street', 'street']);
        expect(ringMembers(after, 'r8')).toHaveLength(4);
    });

    it('splits at exits only when asked', () => {
        const graph = roundabout();
        const oneway = graph.replace((graph.entity('w3') as osmWay).update({ tags: { highway: 'primary', oneway: 'yes' } }))
            .replace((graph.entity('w4') as osmWay).update({ nodes: ['n7', 'n3'], tags: { highway: 'primary', oneway: 'yes' } }));
        // East Rd is one-way into the ring: no exit
        expect(sectionRoundaboutPlan(oneway, 'w1', 'exits')!.splitAt).toEqual(['n1', 'n2', 'n4']);
    });

    it('is one undo', () => {
        const context = iD.coreContext().assetPath('../dist/').init();
        const all = Object.values(roundabout([
            relation('r1', { type: 'route', route: 'bus', 'public_transport:version': '2' }, [['', 'w2'], ['', 'w1'], ['', 'w3']])
        ]).base().entities).filter(Boolean) as OsmEntity[];
        context.perform(...all.map(e => iD.actionAddEntity(e)), 'Add the roundabout');
        const before = context.graph();
        context.perform(actionSectionRoundabout('w1'), 'Section roundabout');
        expect(roundaboutRing(context.graph(), 'w1')).toHaveLength(4);
        context.undo();
        expect(context.graph()).toBe(before);
    });

    it('joins neighbouring sections whose tags match, keeping the relations they are in, in one action', () => {
        const route = relation('r1', { type: 'route', route: 'bus' }, [['', 'w2'], ['', 'w1'], ['', 'w3']]);
        const split = actionSectionRoundabout('w1')(roundabout([route]));
        let ring = roundaboutRing(split, 'w1')!;
        expect(ring).toHaveLength(4);
        // one section gets three lanes, and the bus travels another: the two left are one run
        const odd = ring.find(w => w.first() === 'n2')!;
        const graph = iD.actionChangeTags(odd.id, { ...odd.tags, lanes: '3' })(split);
        ring = roundaboutRing(graph, ring[0].id)!;
        expect(ringMembers(graph, 'r1')).toEqual(['n1-n2']);
        expect(joinableSections(graph, ring).map(run => run.map(w => `${w.first()}-${w.last()}`))).toEqual([['n3-n4', 'n4-n1']]);
        let joined = -1;
        const after = actionJoinSections(ring[0].id, n => { joined = n; })(graph);
        expect(joined).toBe(1);
        expect(roundaboutRing(after, odd.id)).toHaveLength(3);
        // the route still runs over its section
        expect(ringMembers(after, 'r1')).toEqual(['n1-n2']);
    });

    it('copies the lanes of the section before, turn:lanes too', () => {
        const split = actionSectionRoundabout('w1')(roundabout());
        const ring = roundaboutRing(split, 'w1')!;
        const graph = iD.actionChangeTags(ring[0].id, { ...ring[0].tags, lanes: '3', 'turn:lanes': 'left|through|through;right' })(split);
        const after = actionSameAsPreviousSection(ring[1].id)(graph);
        expect(after.entity(ring[1].id).tags).toMatchObject({ lanes: '3', 'turn:lanes': 'left|through|through;right', junction: 'roundabout' });
    });
});
