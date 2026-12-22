import { actionAddMidpoint } from '../../actions/add_midpoint';
import { t } from '../../core/localizer';
import { geoChooseEdge } from '../../geo';
import type { Vec2 } from '../../geo/vector';
import type { OsmEntity } from '../../osm';
import { osmNode } from '../../osm/node';
import type { osmRelation, RelationMember } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { svgIcon } from '../../svg/icon';
import { utilHighlightEntities } from '../../util/util';
import { utilDisplayLabel } from '../../util/utilDisplayLabel';
import { memberKind } from '../osm/member_role';
import type { MemberKind } from '../model/relation_types';
import { addingWith, addMembersOnMap } from '../studio/members_mode';

type Selection = d3.Selection<any>;

/*
 * The members of a junction's relation by what they are in it (rework step 9e): a row for each role, with who has it
 * and a button to pick it on the map. Used in the sidebar of turn restrictions, lane connections, direction signs and
 * cameras.
 */

export interface RoleRow {
    role: string;
    kinds: MemberKind[];
    /** more than one can have it: each pick adds one; else a pick takes the place of the one there */
    several?: boolean;
    /** a click on a road, where a point is wanted, puts a point on the road there */
    onRoad?: boolean;
}

/** how near a road's own point a click is taken to be on it, in pixels */
const NEAR = 10;

/** The road's point at a place clicked, or a new one put there, and the edit that puts it there */
function pointOnRoad(context: iD.Context, way: osmWay, loc: Vec2): { id: string; put: (graph: any) => any } {
    const graph = context.graph();
    const { projection } = context;
    const nodes = graph.childNodes(way) as osmNode[];
    const [x, y] = projection(loc);
    const near = nodes.map(node => ({ node, away: Math.hypot(projection(node.loc)[0] - x, projection(node.loc)[1] - y) })).sort((a, b) => a.away - b.away)[0];
    if (near.away <= NEAR) return { id: near.node.id, put: g => g };
    const edge = geoChooseEdge(nodes as any, [x, y] as any, projection as any)!;
    const node = new osmNode({} as any);
    return { id: node.id, put: actionAddMidpoint({ loc: edge.loc, edge: [way.nodes[edge.index - 1], way.nodes[edge.index]] } as any, node) as any };
}

/** A relation's members with one put in a role: in place of the one there, or beside them; a point between two roads in place of roads, and roads in place of a point */
export function putInRole(graph: iD.Graph, relation: osmRelation, id: string, row: RoleRow): RelationMember[] {
    const { type } = graph.entity(id as any);
    const member: RelationMember = { id: id as any, type, role: row.role };
    const { members } = relation;
    if (members.some(m => m.role === row.role && m.id === id)) return members;
    const goes = (m: RelationMember) => m.role === row.role && (!row.several || (row.role === 'via' && (type === 'node' || m.type === 'node')));
    const at = members.findIndex(m => m.role === row.role);
    const last = members.map(m => m.role).lastIndexOf(row.role);
    const place = at < 0 ? members.length : members.some(goes) ? at : last + 1;
    const next = members.map((m, i) => ({ m, i })).filter(({ m }) => !goes(m));
    const index = next.findIndex(({ i }) => i >= place);
    const list = next.map(({ m }) => m);
    list.splice(index < 0 ? list.length : index, 0, member);
    return list;
}

function pick(context: iD.Context, relation: osmRelation, row: RoleRow) {
    const kindOf = (entity: OsmEntity) => memberKind(context.graph(), entity.id);
    const asPoint = (entity: OsmEntity) => !!row.onRoad && entity.type === 'way' && !!entity.tags.highway;
    addMembersOnMap(context, relation.id, {
        tool: `role-${row.role}`, keep: true,
        takes: entity => row.kinds.includes(kindOf(entity)!) || asPoint(entity),
        add: (now, id, _shift, loc) => {
            const entity = context.entity(id as any) as OsmEntity;
            const point = asPoint(entity) && !row.kinds.includes(kindOf(entity)!) ? pointOnRoad(context, entity as osmWay, loc) : { id, put: (g: any) => g };
            context.perform((graph: any) => {
                const next = point.put(graph);
                const relationNow = next.entity(now.id) as osmRelation;
                return next.replace(relationNow.update({ members: putInRole(next, relationNow, point.id, row) }));
            }, t('_lanes.annotation.set_role', { role: row.role }));
            if (!row.several) addMembersOnMap(context, null);
        }
    });
}

/** Draws a row for each role */
export function roleRows(context: iD.Context, wrap: Selection, relation: osmRelation, rows: RoleRow[]) {
    const graph = context.graph();
    const list = wrap.append('ul').attr('class', 'lanes-role-rows');
    for (const row of rows) {
        const item = list.append('li').attr('class', `lanes-role-row lanes-role-${row.role}`);
        const name = t(`_lanes.junction_relations.roles.${row.role}`);
        item.append('span').attr('class', 'lanes-role-name').attr('title', t(`_lanes.junction_relations.role_tips.${relation.tags.type}.${row.role}`)).text(name);
        const who = item.append('span').attr('class', 'lanes-role-members');
        const own = relation.members.map((m, index) => ({ m, index })).filter(({ m }) => m.role === row.role);
        for (const { m, index } of own) {
            const entity = graph.hasEntity(m.id);
            const label = entity ? utilDisplayLabel(entity, graph) : t('_lanes.junction_relations.not_loaded');
            const chip = who.append('span').attr('class', 'lanes-role-member')
                .on('mouseenter', () => utilHighlightEntities([m.id], true, context))
                .on('mouseleave', () => utilHighlightEntities([m.id], false, context));
            chip.append('span').text(label);
            chip.append('button').attr('type', 'button').attr('title', t('icons.remove')).attr('aria-label', `${t('icons.remove')}: ${name}, ${label}`)
                .call(svgIcon('#iD-operation-delete') as any)
                .on('click', () => {
                    utilHighlightEntities([m.id], false, context);
                    context.perform((g: any) => g.replace((g.entity(relation.id) as osmRelation).removeMember(index)), t('operations.delete_member.annotation', { n: 1 }));
                });
        }
        if (!own.length) who.append('span').attr('class', 'lanes-role-none').text(t('_lanes.junction_relations.nobody'));
        const active = addingWith(context) === `role-${row.role}`;
        item.append('button').attr('type', 'button').attr('class', 'lanes-role-pick').classed('active', active).attr('aria-pressed', active)
            .attr('aria-label', `${t(`_lanes.junction_relations.${active ? 'done' : 'pick'}`)}: ${name}`)
            .text(t(`_lanes.junction_relations.${active ? 'done' : 'pick'}`))
            .on('click', () => (active ? addMembersOnMap(context, null) : pick(context, relation, row)));
    }
    return list;
}
