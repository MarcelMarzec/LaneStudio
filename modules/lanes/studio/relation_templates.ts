import type { coreGraph } from '../../core/graph';
import type { Vec2 } from '../../geo/vector';
import type { EntityId, NodeId } from '../../osm';
import { osmTagSuggestingArea } from '../../osm/tags';
import type { osmNode } from '../../osm/node';
import { osmRelation, type RelationMember } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { actionChangeTags } from '../../actions/change_tags';
import { actionAddMembers } from '../actions/relation_members';
import { metricFrame, sub } from '../geometry/frame';
import { memberKind, roleFor } from '../osm/member_role';

/*
 * What New relation makes (rework step 9b): a relation of each type the wiki has that is offered (`relation_types.ts`),
 * with the tags its page asks for, out of the features selected, each with its role and in its place.
 */

export interface RelationTemplate {
    id: string;
    group: 'areas' | 'routes' | 'stops' | 'junctions' | 'other';
    tags: Tags;
    /** it can start with nothing in it, to be added on the map */
    empty?: boolean;
    /**
     * The members it makes of the features selected, or why it can't (a key of `_lanes.relations.needs`); without it, each
     * takes the role its tags or place say
     */
    members?: (graph: coreGraph, ids: EntityId[]) => RelationMember[] | string;
    /** edits beyond the relation itself, once it is there */
    after?: (relation: osmRelation) => (graph: coreGraph) => coreGraph;
}

const line = (route: string, tags: Tags = {}): RelationTemplate => ({ id: route, group: 'routes', tags: { type: 'route', route, ...tags }, empty: true });
/** a public transport line, one relation for each direction (wiki: Public transport#Service routes) */
const service = (route: string) => line(route, { 'public_transport:version': '2' });

const asMembers = (graph: coreGraph, ids: EntityId[], role = ''): RelationMember[] => ids.map(id => ({ id, type: graph.entity(id).type, role }));

/** all of them relations with tags that fit, or why not */
const relationsOf = (fits: (tags: Tags) => boolean, needs: string) => (graph: coreGraph, ids: EntityId[]) =>
    (ids.length && ids.every(id => graph.entity(id).type === 'relation' && fits(graph.entity(id).tags)) ? asMembers(graph, ids) : needs);

/** Two roads and the node or roads between them, in the order they were selected: from, via, to */
function fromViaTo(graph: coreGraph, ids: EntityId[]): RelationMember[] | string {
    const ways = ids.filter(id => graph.entity(id).type === 'way' && !!graph.entity(id).tags.highway) as osmWay['id'][];
    const nodes = ids.filter(id => graph.entity(id).type === 'node') as NodeId[];
    if (ways.length < 2 || nodes.length > 1 || ways.length + nodes.length !== ids.length) return 'from_via_to';
    const [from, to] = [ways[0], ways[ways.length - 1]];
    const ends = (id: osmWay['id']) => {
        const way = graph.entity(id) as osmWay;
        return [way.first(), way.last()];
    };
    if (ways.length === 2) {
        const shared = ends(from).filter(node => (graph.entity(to) as osmWay).nodes.includes(node));
        const via = nodes[0] ?? shared[0];
        if (!via || !(graph.entity(from) as osmWay).nodes.includes(via) || !(graph.entity(to) as osmWay).nodes.includes(via)) return 'meet';
        return [{ id: from, type: 'way', role: 'from' }, { id: via, type: 'node', role: 'via' }, { id: to, type: 'way', role: 'to' }];
    }
    // (roads between them: each has to join the one before)
    if (ways.slice(1).some((id, i) => !ends(id).some(node => ends(ways[i]).includes(node)))) return 'meet';
    return [
        { id: from, type: 'way', role: 'from' }, ...ways.slice(1, -1).map(id => ({ id, type: 'way' as const, role: 'via' })), { id: to, type: 'way', role: 'to' }
    ];
}

/** The turn from one road to another as a restriction names it: `left_turn`, `right_turn`, `u_turn` or `straight_on` */
export function turnBetween(graph: coreGraph, members: readonly RelationMember[]): string {
    const way = (role: string) => {
        const member = members.find(m => m.role === role);
        return member && graph.hasEntity(member.id) as osmWay | undefined;
    };
    const [from, to] = [way('from'), way('to')];
    const vias = members.filter(m => m.role === 'via');
    if (!from || !to || !vias.length) return 'straight_on';
    if (from === to) return 'u_turn';
    const between = new Set(vias.flatMap(m => (m.type === 'node' ? [m.id as NodeId] : (graph.entity(m.id) as osmWay).nodes)));
    const loc = (id: NodeId) => (graph.entity(id) as osmNode).loc as Vec2;
    /** the bearing leaving the junction along a road, or (arriving) reaching it */
    const bearing = (road: osmWay, arriving: boolean) => {
        const at = road.nodes.findIndex(node => between.has(node));
        if (at < 0) return 0;
        const next = road.nodes[at === 0 ? 1 : at - 1];
        const [x, y] = sub(metricFrame(loc(road.nodes[at])).toMetres(loc(next)), [0, 0]);
        return Math.atan2(arriving ? -x : x, arriving ? -y : y) * 180 / Math.PI;
    };
    const turn = ((bearing(to, false) - bearing(from, true)) % 360 + 540) % 360 - 180;
    if (Math.abs(turn) > 165) return 'u_turn';
    return Math.abs(turn) < 30 ? 'straight_on' : turn > 0 ? 'right_turn' : 'left_turn';
}

/** The tags of the area move from the outer ways to a new multipolygon that has none of its own */
const tagsFromOuter = (relation: osmRelation) => (graph: coreGraph) => {
    const now = graph.entity(relation.id) as osmRelation;
    const outers = now.members.filter(m => m.role === 'outer' && m.type === 'way').map(m => graph.entity(m.id) as osmWay);
    const kinds = outers.map(way => osmTagSuggestingArea(way.tags));
    if (!kinds.length || !kinds[0] || kinds.some(kind => JSON.stringify(kind) !== JSON.stringify(kinds[0]))) return graph;
    const shared = Object.entries(outers[0].tags).filter(([key, value]) => key !== 'area' && outers.every(way => way.tags[key] === value));
    const keys = new Set(['area', ...shared.map(([key]) => key)]);
    let next = actionChangeTags(now.id, { ...now.tags, ...Object.fromEntries(shared) } as Tags)(graph);
    for (const way of outers) next = actionChangeTags(way.id, Object.fromEntries(Object.entries(way.tags).filter(([key]) => !keys.has(key))) as Tags)(next);
    return next;
};

const ringsOf = (graph: coreGraph, ids: EntityId[]) => {
    if (!ids.length || ids.some(id => graph.entity(id).type !== 'way')) return 'ways';
    // the widest first, so that what lies in it is known to be a hole
    const area = (id: EntityId) => {
        const extent = graph.entity(id).extent(graph);
        return extent.area();
    };
    let relation = new osmRelation({ tags: { type: 'multipolygon' } });
    for (const id of [...ids].sort((a, b) => area(b) - area(a))) {
        relation = relation.update({ members: [...relation.members, { id, type: 'way', role: roleFor(graph, relation, id) }] });
    }
    return relation.members;
};

export const relationTemplates: RelationTemplate[] = [
    { id: 'multipolygon', group: 'areas', tags: { type: 'multipolygon' }, members: ringsOf, after: tagsFromOuter },
    { id: 'boundary', group: 'areas', tags: { type: 'boundary', boundary: 'administrative' }, members: ringsOf },
    service('bus'), service('tram'), service('subway'), service('train'), service('ferry'),
    line('hiking'), line('bicycle'), line('mtb'), line('horse'), line('road'),
    { id: 'route_master', group: 'routes', tags: { type: 'route_master' }, members: relationsOf(tags => tags.type === 'route', 'routes') },
    { id: 'superroute', group: 'routes', tags: { type: 'superroute' }, members: relationsOf(tags => ['route', 'superroute'].includes(tags.type), 'routes') },
    { id: 'stop_area', group: 'stops', tags: { type: 'public_transport', public_transport: 'stop_area' }, empty: true },
    {
        id: 'stop_area_group', group: 'stops', tags: { type: 'public_transport', public_transport: 'stop_area_group' },
        members: relationsOf(tags => tags.public_transport === 'stop_area', 'stop_areas')
    },
    { id: 'restriction', group: 'junctions', tags: { type: 'restriction' }, members: fromViaTo },
    { id: 'connectivity', group: 'junctions', tags: { type: 'connectivity' }, members: fromViaTo },
    {
        id: 'destination_sign', group: 'junctions', tags: { type: 'destination_sign' }, members: (graph, ids) => {
            const members = fromViaTo(graph, ids);
            return typeof members === 'string' ? members : members.map(m => (m.role === 'via' && m.type === 'node' ? { ...m, role: 'intersection' } : m));
        }
    },
    {
        id: 'enforcement', group: 'junctions', tags: { type: 'enforcement' },
        members: (graph, ids) => (ids.length === 1 && memberKind(graph, ids[0]) === 'node' ? [{ id: ids[0], type: 'node', role: 'device' }] : 'camera')
    },
    {
        id: 'traffic_mirror', group: 'junctions', tags: { type: 'traffic_mirror' }, members: (graph, ids) => {
            const mirror = ids.find(id => graph.entity(id).type === 'node');
            const roads = ids.filter(id => graph.entity(id).type === 'way');
            return mirror && roads.length === ids.length - 1 ? [{ id: mirror, type: 'node', role: 'mirror' }, ...asMembers(graph, roads, 'visible')] : 'mirror';
        }
    },
    { id: 'site', group: 'other', tags: { type: 'site' }, empty: true },
    {
        id: 'waterway', group: 'other', tags: { type: 'waterway' }, members: (graph, ids) =>
            (ids.length && ids.every(id => graph.entity(id).type === 'way' && !!graph.entity(id).tags.waterway) ? asMembers(graph, ids) : 'waterways')
    }
];

/** Tags a relation takes from the features it is made of: what they all are and are called */
function tagsFrom(template: RelationTemplate, graph: coreGraph, members: readonly RelationMember[]): Tags {
    const entities = members.map(member => graph.entity(member.id));
    const shared = (...keys: string[]): Tags => Object.fromEntries(keys.flatMap(key => {
        const values = new Set(entities.map(entity => entity.tags[key]));
        const [value] = values;
        return values.size === 1 && value ? [[key, value]] : [];
    }));
    switch (template.id) {
        case 'route_master': {
            const { route, ...rest } = shared('route', 'ref', 'network', 'operator', 'colour');
            return { ...rest, ...(route ? { route_master: route } : {}) } as Tags;
        }
        case 'superroute': return shared('route', 'name', 'network');
        case 'waterway': return shared('waterway', 'name', 'destination');
        case 'stop_area': case 'stop_area_group': return shared('name', 'network', 'operator');
        case 'restriction': return { restriction: `no_${turnBetween(graph, members)}` };
        case 'enforcement': {
            const camera = entities[0]?.tags ?? {};
            return camera.highway === 'speed_camera' ? { enforcement: 'maxspeed', ...(camera.maxspeed ? { maxspeed: camera.maxspeed } : {}) } as Tags : {};
        }
        default: return {};
    }
}

/** Why a template can't be used with the features selected (a key of `_lanes.relations.needs`), or null when it can */
export function templateProblem(template: RelationTemplate, graph: coreGraph, ids: EntityId[]): string | null {
    if (!ids.length && template.empty) return null;
    if (!template.members) return ids.length ? null : 'features';
    const members = template.members(graph, ids);
    return typeof members === 'string' ? members : null;
}

/** The relation a template makes of the features selected, and the edit that adds it with all in it in place */
export function fromTemplate(template: RelationTemplate, graph: coreGraph, ids: EntityId[]): { relation: osmRelation; action: (graph: coreGraph) => coreGraph } | null {
    if (templateProblem(template, graph, ids)) return null;
    const members = template.members?.(graph, ids) as RelationMember[] | undefined;
    const picked = members ?? asMembers(graph, ids);
    const relation = new osmRelation({ tags: { ...template.tags, ...tagsFrom(template, graph, picked) }, members: members ?? [] } as any);
    return {
        relation,
        action: g => {
            let next = g.replace(relation);
            if (!members) next = actionAddMembers(relation.id, ids)(next);
            return template.after?.(relation)(next) ?? next;
        }
    };
}
