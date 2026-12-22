import { actionChangeTags } from '../../actions/change_tags';
import type { coreGraph } from '../../core/graph';
import { geoPolygonContainsPolygon } from '../../geo';
import type { Vec2 } from '../../geo/vector';

import { osmJoinWays } from '../../osm/multipolygon';
import type { osmNode } from '../../osm/node';
import type { osmRelation, RelationMember } from '../../osm/relation';
import { osmTagSuggestingArea } from '../../osm/tags';
import type { osmWay } from '../../osm/way';
import type { WayId } from '../../osm';
import { utilDisplayLabel } from '../../util/utilDisplayLabel';
import { actionSortMembers, sortOptions } from '../actions/relation_members';
import { memberKind, roleFor } from '../osm/member_role';
import { routeSteps, sortMembers, type Sorted } from '../osm/route_order';
import { enforcementProblems, restrictionProblems } from './junction_checks';
import { withoutMembers, withRole, withTags, type CheckContext, type CheckMember, type RelationProblem } from './relation_problem';
import { isKnownRole, recreationalRoutes, relationType, type MemberKind } from './relation_types';
import { routeTagProblems } from './route_tags';
import { isStation, missingWay, stopRole, stopRoleProblems, transitProblems } from './transit_checks';

/*
 * What is wrong with a relation, by the wiki's page on its type (rework step 9b): its tags, its members' roles, kinds
 * and numbers, and what holds between them. Each problem has a code, whose words are in `_lanes.relations.problems`
 * and `_lanes.relations.why`, and the edits that would put it right. Only what is loaded is judged: a member that
 * isn't can't be told to be wrong.
 */

/** The key that says what a relation of a type is, which its page makes mandatory */
const mainKeys: Record<string, string[]> = {
    route: ['route'], route_master: ['route_master'], superroute: ['route'], boundary: ['boundary'], public_transport: ['public_transport'],
    enforcement: ['enforcement'], connectivity: ['connectivity'], waterway: ['waterway']
};

/** Types whose members are each in it once: twice is a slip */
const onceOnly = new Set(['multipolygon', 'boundary', 'route_master', 'public_transport', 'site', 'waterway', 'building', 'associatedStreet', 'network']);

/** tags that say nothing of what a feature is */
const saysNothing = /^(type|site|name|name:.*|alt_name|short_name|official_name|operator|operator:.*|owner|brand|website|url|contact:.*|wikidata|wikipedia|source|source:.*|ref|ref:.*|note|description|fixme|start_date|created_by|check_date)$/;

/** Everything wrong with a relation; nothing for a type the wiki has no page for here */
export function relationProblems(graph: coreGraph, relation: osmRelation): RelationProblem[] {
    const type = relationType(relation.tags);
    if (!type) return [];
    const members = relation.members.map((member, index): CheckMember => {
        const entity = graph.hasEntity(member.id) as CheckMember['entity'];
        return { ...member, index, entity, kind: entity ? memberKind(graph, member.id) : null };
    });
    const c: CheckContext = { graph, relation, type, members, complete: members.every(member => member.entity) };
    if (!members.length) return [{ code: 'empty' }];
    return [...tagProblems(c), ...roleProblems(c), ...(checksByType[type.type]?.(c) ?? [])];
}

function tagProblems({ relation, type }: CheckContext): RelationProblem[] {
    const { tags } = relation;
    const missing = (mainKeys[type.type] ?? []).filter(key => !tags[key]);
    const out: RelationProblem[] = missing.map(key => ({ code: 'tag_missing', key, values: { key, type: type.type } }));
    // (wiki: Relation:site, "the relation must have a main tag defining whatever feature the site relation describes")
    if (type.type === 'site' && !tags.site && Object.keys(tags).every(key => saysNothing.test(key))) out.push({ code: 'site_tag' });
    return out;
}

/** Roles its type doesn't have, on what can't have them, and too few or many of one */
function roleProblems(c: CheckContext): RelationProblem[] {
    const { graph, relation, type, members } = c;
    const out: RelationProblem[] = [];
    const unknown = new Map<string, CheckMember[]>();
    const misplaced = new Map<string, CheckMember[]>();
    for (const member of members) {
        const { role } = member;
        if (!isKnownRole(type, role)) {
            unknown.set(role, [...(unknown.get(role) ?? []), member]);
        } else if (member.kind) {
            const of = type.roles.filter(r => r.role === role).flatMap(r => r.of);
            // (a multipolygon can be any member a relation can, and a closed way any that a way can)
            const fits = !of.length || of.includes(member.kind) || (member.kind === 'area' && of.includes(member.type as MemberKind));
            if (!fits && !type.open) misplaced.set(role, [...(misplaced.get(role) ?? []), member]);
        }
    }
    for (const [role, list] of unknown) {
        // what the features themselves say they are, when that is one role for all of them
        const likely = new Set(list.map(m => (m.entity ? roleFor(graph, relation, m.id) : null)));
        const [to] = [...likely];
        const known = likely.size === 1 && to !== null && isKnownRole(type, to);
        out.push({
            code: role ? 'role_unknown' : 'role_none', key: role, members: list.map(m => m.index), values: { role, n: list.length, type: type.type },
            fixes: known ? [{
                id: to ? 'set_role' : 'clear_role', values: { role: to! },
                action: g => list.reduce((g2, m) => withRole(g2.entity(relation.id) as osmRelation, m.index, to!)(g2), g)
            }] : []
        });
    }
    for (const [role, list] of misplaced) {
        out.push({ code: role ? 'role_kind' : 'member_kind', key: role, members: list.map(m => m.index), values: { role, n: list.length, type: type.type } });
    }
    for (const { role, min, max } of type.roles) {
        // (a member with no role is what the relation is made of: one with a role that is unknown is there all the same)
        const n = members.filter(m => (role ? m.role === role || (role === 'outer' && m.role === '') : type.roles.some(r => !r.role && r.of.includes(m.type as MemberKind)))).length;
        if (min && n < min) out.push({ code: role ? 'role_missing' : 'member_missing', key: role, values: { role, type: type.type } });
        if (max && n > max) out.push({ code: 'role_many', key: role, values: { role, n, max }, members: members.filter(m => m.role === role).map(m => m.index) });
    }
    if (onceOnly.has(type.type)) {
        const seen = new Set<string>();
        const again = members.filter(m => {
            const twice = seen.has(m.id);
            seen.add(m.id);
            return twice;
        }).map(m => m.index);
        if (again.length) out.push({ code: 'member_twice', members: again, values: { n: again.length }, fixes: [{ id: 'remove_again', action: withoutMembers(relation, again) }] });
    }
    return out;
}


/* ---------- areas ---------- */

interface Ring { nodes: Vec2[]; members: CheckMember[]; role: 'outer' | 'inner' }

const isRingRole = (role: string) => role === 'outer' || role === 'inner' || role === '';

/** Rings that don't close, rings with the wrong role for where they lie (wiki: Relation:multipolygon#Valid multipolygon conditions) */
function ringProblems(c: CheckContext): RelationProblem[] {
    const { graph, relation, members } = c;
    const ways = members.filter(m => m.type === 'way' && isRingRole(m.role));
    if (!ways.length || ways.some(m => !m.entity)) return [];
    const once = [...new Map(ways.map(m => [m.id, m])).values()];
    const rings: Ring[] = [];
    const out: RelationProblem[] = [];
    for (const role of ['outer', 'inner'] as const) {
        const own = once.filter(m => (m.role || 'outer') === role);
        for (const line of osmJoinWays(own as RelationMember[], graph) as unknown as (CheckMember[] & { nodes: osmNode[] })[]) {
            const { nodes } = line;
            if (nodes[0].id !== nodes[nodes.length - 1].id) {
                out.push({ code: 'ring_open', key: `${line[0].id}`, at: nodes[0].loc as Vec2, members: line.map(m => m.index), values: { role } });
            } else {
                rings.push({ nodes: nodes.map(node => node.loc as Vec2), members: [...line], role });
            }
        }
    }
    // (a coast's thousands of islands would take too long, and are checked elsewhere)
    if (out.length || rings.length < 2 || rings.length > 200) return out;
    for (const ring of rings) {
        const around = rings.filter(other => other !== ring && geoPolygonContainsPolygon(other.nodes, ring.nodes));
        const outers = around.filter(other => other.role === 'outer').length;
        const inners = around.length - outers;
        const wrong = ring.role === 'inner' ? outers <= inners : outers > inners;
        if (!wrong) continue;
        const to = ring.role === 'inner' ? 'outer' : 'inner';
        out.push({
            code: ring.role === 'inner' ? 'inner_outside' : 'outer_inside', key: ring.members[0].id, at: ring.nodes[0], members: ring.members.map(m => m.index),
            fixes: [{ id: 'set_role', values: { role: to }, action: g => ring.members.reduce((g2, m) => withRole(g2.entity(relation.id) as osmRelation, m.index, to)(g2), g) }]
        });
    }
    return out;
}

/** Tags of the area left on its outer way, which would make it two areas, or none (wiki: Relation:multipolygon#Tagging) */
function outerTagProblems({ relation, members }: CheckContext): RelationProblem[] {
    const outers = [...new Map(members.filter(m => m.role !== 'inner' && m.type === 'way').map(m => [m.id, m])).values()];
    if (!outers.length || outers.some(m => !m.entity)) return [];
    const kindOf = (tags: Tags) => osmTagSuggestingArea(tags);
    const own = kindOf(relation.tags);
    if (own) {
        const same = outers.filter(m => (m.entity as osmWay).isClosed() && Object.entries(own).every(([key, value]) => m.entity!.tags[key] === value));
        return same.length ? [{
            code: 'tags_twice', members: same.map(m => m.index), values: { tag: Object.entries(own).map(tag => tag.join('=')).join(' ') },
            fixes: [{ id: 'tags_off_way', action: g => same.reduce((g2, m) => {
                const way = g2.entity(m.id) as osmWay;
                const tags = Object.fromEntries(Object.entries(way.tags).filter(([key, value]) => relation.tags[key] !== value)) as Tags;
                return actionChangeTags(way.id, tags)(g2);
            }, g) }]
        }] : [];
    }
    // the relation says nothing of what it is, and every outer way says the same
    if (Object.keys(relation.tags).some(key => !saysNothing.test(key))) return [];
    const said = outers.map(m => kindOf(m.entity!.tags));
    const [first] = said;
    if (!first || said.some(tags => JSON.stringify(tags) !== JSON.stringify(first))) return [{ code: 'area_untagged' }];
    const shared = Object.fromEntries(Object.entries(outers[0].entity!.tags).filter(([key, value]) => outers.every(m => m.entity!.tags[key] === value))) as Tags;
    return [{
        code: 'tags_on_outer', members: outers.map(m => m.index), values: { tag: Object.entries(first).map(tag => tag.join('=')).join(' ') },
        fixes: [{ id: 'tags_to_relation', action: g => outers.reduce((g2, m) => {
            const way = g2.entity(m.id) as osmWay;
            return actionChangeTags(way.id, Object.fromEntries(Object.entries(way.tags).filter(([key]) => !(key in shared))) as Tags)(g2);
        }, actionChangeTags(relation.id, { ...shared, ...relation.tags })(g)) }]
    }];
}

function boundaryProblems(c: CheckContext): RelationProblem[] {
    const { tags } = c.relation;
    const out = ringProblems(c);
    if (tags.boundary === 'administrative') {
        if (!tags.admin_level) out.push({ code: 'admin_level_missing' });
        else if (!/^([2-9]|1[0-2])$/.test(tags.admin_level)) out.push({ code: 'admin_level_value', values: { value: tags.admin_level } });
    }
    return out;
}


/* ---------- groups of routes ---------- */

/** A route's own tags, against the wiki's table of them (`model/route_tags.ts`) */
function ownTagProblems({ relation }: CheckContext): RelationProblem[] {
    return routeTagProblems(relation.tags).map(({ code, key, values, fixed }) => ({
        code, key, values,
        fixes: fixed === undefined ? [] : [{ id: 'set_tag', values: { tag: `${key}=${fixed}` }, action: withTags(relation, { [key]: fixed }) }]
    }));
}

/** Another walking, cycling or riding route of the same kind with the very same members (PT_Assistant's test 31) */
function sameRoute({ graph, relation, members }: CheckContext): osmRelation | undefined {
    const [first] = members;
    if (!first?.entity || !recreationalRoutes.includes(relation.tags.route)) return undefined;
    return (graph.parentRelations(first.entity) as osmRelation[]).find(other => other.id !== relation.id && other.tags.type === 'route' && other.tags.route === relation.tags.route &&
        other.members.length === members.length && other.members.every((m, i) => m.id === members[i].id && m.role === members[i].role));
}

/** Roles that say what part of the route a way is, and those that say which way along it is followed */
const partRoles = ['alternative', 'excursion', 'approach', 'connection'];
const directionRoles = ['forward', 'backward'];

/** Ways that don't meet or are out of order (wiki: Relation:route#Order matters), and roles that don't go together */
function routeProblems(c: CheckContext): RelationProblem[] {
    const { graph, relation, members } = c;
    const out = ownTagProblems(c);
    const parts = members.filter(m => m.type === 'way' && partRoles.includes(m.role));
    if (parts.length && members.some(m => m.type === 'way' && directionRoles.includes(m.role))) {
        out.push({ code: 'route_roles_mixed', members: parts.map(m => m.index), values: { role: parts[0].role } });
    }
    // (every way has to be here to tell a gap from a way not loaded)
    if (members.some(m => m.type === 'way' && !m.entity)) return out;
    const steps = routeSteps(graph, relation);
    const gaps = steps.filter(step => step.gap);
    if (gaps.length) {
        const [gap] = gaps;
        // (one gap at a time, the first: the next is offered once this one is closed)
        let missing: WayId | null | undefined;
        const way = () => (missing === undefined ? missing = missingWay(graph, relation, steps[steps.indexOf(gap) - 1], gap) : missing);
        let sorted: Sorted | undefined;
        const sort = () => (sorted ??= sortMembers(graph, relation, sortOptions(graph, relation)));
        const at = graph.hasEntity(gaps[0].from[0]) as osmNode | undefined;
        out.push({
            code: 'route_gap', members: gaps.map(step => step.index), at: at?.loc as Vec2 | undefined, values: { n: gaps.length },
            fixes: [{ id: 'sort_members', when: () => sort().after < sort().before, action: actionSortMembers(relation.id) }, {
                id: 'add_way', when: () => !!way(), action: g => g.replace(relation.addMember({ id: way()!, type: 'way', role: '' }, gap.index))
            }]
        });
    }
    // (PT_Assistant's test 18)
    if (relation.tags['fixme:relation'] === 'order members') {
        out.push({ code: 'route_fixme', fixes: [{ id: 'sort_members', action: g => withTags(g.entity(relation.id) as osmRelation, { 'fixme:relation': undefined })(actionSortMembers(relation.id)(g)) }] });
    }
    const same = sameRoute(c);
    if (same) out.push({ code: 'route_twice', values: { other: utilDisplayLabel(same, graph) } });
    return out;
}

const tagsOf = (member: CheckMember) => (member.entity as osmRelation).tags;

/** Whether a route's number is its line's, however it is spaced; a line can have several (`EC 98;EC 99`) */
const sameRef = (ref: string, own: string) => {
    const list = (value: string) => value.split(';').map(part => part.replace(/\s+/g, '').toLowerCase());
    return list(ref).every(part => list(own).includes(part)) || list(own).join(';') === list(ref).join(';');
};

/** A route master's or superroute's members are routes, of its kind and number (wiki: Relation:route_master, Relation:superroute) */
function routeGroupProblems({ relation, type, members }: CheckContext): RelationProblem[] {
    const out: RelationProblem[] = [];
    const loaded = members.filter(m => m.type === 'relation' && m.entity);
    const isMaster = type.type === 'route_master';
    const allowed = isMaster ? ['route'] : ['route', 'superroute'];
    const others = loaded.filter(m => !allowed.includes(tagsOf(m).type));
    if (others.length) {
        out.push({
            code: isMaster ? 'master_not_route' : 'group_not_route', members: others.map(m => m.index), values: { n: others.length },
            fixes: [{ id: 'remove_members', values: { n: others.length }, action: withoutMembers(relation, others.map(m => m.index)) }]
        });
    }
    const kind = isMaster ? relation.tags.route_master : relation.tags.route;
    const routes = loaded.filter(m => allowed.includes(tagsOf(m).type));
    for (const m of routes) {
        const { route, ref } = tagsOf(m);
        if (kind && route && route !== kind) out.push({ code: 'group_other_kind', key: m.id, members: [m.index], values: { route, kind } });
        // (a superroute's parts have numbers of their own: a European route is made of national ones)
        if (isMaster && relation.tags.ref && ref && !sameRef(ref, relation.tags.ref)) {
            out.push({ code: 'master_other_ref', key: m.id, members: [m.index], values: { ref, own: relation.tags.ref } });
        }
    }
    return out;
}

/** A network's members are routes, their masters, or its nodes (wiki: Relation:network#How to Map) */
function networkProblems({ relation, members }: CheckContext): RelationProblem[] {
    if (relation.tags.network === undefined && !members.some(m => m.type === 'relation')) return [];
    const others = members.filter(m => m.type === 'relation' && m.entity && !['route', 'route_master', 'superroute', 'network'].includes(tagsOf(m).type));
    return others.length ? [{ code: 'network_not_route', members: others.map(m => m.index), values: { n: others.length } }] : [];
}


/* ---------- the other types ---------- */

/** Members with a role that should carry a tag, and don't */
const untagged = (members: CheckMember[], role: string, fits: (tags: Tags) => boolean) =>
    members.filter(m => m.role === role && m.entity && !fits(m.entity.tags));

/** (wiki: Relation:waterway, "Each way must be tagged with waterway") */
function waterwayProblems({ members }: CheckContext): RelationProblem[] {
    const dry = members.filter(m => m.type === 'way' && m.entity && !m.entity.tags.waterway && m.entity.tags.natural !== 'water');
    return dry.length ? [{ code: 'waterway_way', members: dry.map(m => m.index), values: { n: dry.length } }] : [];
}

/** (wiki: Relation:building#For 3D modelling) */
function buildingProblems({ members }: CheckContext): RelationProblem[] {
    const outline = untagged(members, 'outline', tags => !!tags.building);
    const parts = untagged(members, 'part', tags => !!tags['building:part']);
    return [
        ...(outline.length ? [{ code: 'building_outline', members: outline.map(m => m.index) }] : []),
        ...(parts.length ? [{ code: 'building_part', members: parts.map(m => m.index), values: { n: parts.length } }] : [])
    ];
}

/** (wiki: Relation:bridge: `man_made=bridge` goes on the outline, never on the relation) */
function bridgeProblems({ relation, type, members }: CheckContext): RelationProblem[] {
    const tag = type.type === 'bridge' ? 'bridge' : 'tunnel';
    const outline = members.find(m => m.role === 'outline' && m.entity);
    if (relation.tags.man_made !== tag) return [];
    return [{
        code: 'bridge_tag', values: { tag: `man_made=${tag}` },
        fixes: outline ? [{ id: 'tag_to_outline', values: { tag: `man_made=${tag}` }, action: g => actionChangeTags(outline.id, { ...g.entity(outline.id).tags, man_made: tag })(withTags(relation, { man_made: undefined })(g)) }] : []
    }];
}

/** (wiki: Relation:multilinestring, "a discontiguous series of unclosed ways") */
function linesProblems({ members }: CheckContext): RelationProblem[] {
    const closed = members.filter(m => m.type === 'way' && m.entity && (m.entity as osmWay).isClosed());
    return closed.length ? [{ code: 'line_closed', members: closed.map(m => m.index), values: { n: closed.length } }] : [];
}

/** A street's ways have its name (wiki: Relation:associatedStreet, Relation:street) */
function streetProblems({ relation, members }: CheckContext): RelationProblem[] {
    const { name } = relation.tags;
    const other = members.filter(m => m.role === 'street' && m.entity?.tags.name && name && m.entity.tags.name !== name);
    return other.length ? [{ code: 'street_name', members: other.map(m => m.index), values: { name, other: other[0].entity!.tags.name } }] : [];
}

/** (wiki: Relation:traffic_mirror#Confidence check for tagging) */
function mirrorProblems({ relation, members }: CheckContext): RelationProblem[] {
    const out: RelationProblem[] = [];
    if (!members.some(m => m.role === 'visible') && !relation.tags.description) out.push({ code: 'mirror_visible' });
    const mirror = untagged(members, 'mirror', tags => tags.highway === 'traffic_mirror');
    if (mirror.length) {
        out.push({ code: 'mirror_tag', members: mirror.map(m => m.index), fixes: mirror.map(m => ({
            id: 'tag_member', values: { tag: 'highway=traffic_mirror' }, action: actionChangeTags(m.id, { ...m.entity!.tags, highway: 'traffic_mirror' })
        })) });
    }
    return out;
}

/** Each stop and platform in one stop area, and stop areas in a group (wiki: Tag:public_transport=stop_area, =stop_area_group) */
function stopAreaProblems({ graph, relation, members }: CheckContext): RelationProblem[] {
    const kind = relation.tags.public_transport;
    if (kind === 'stop_area_group') {
        const others = members.filter(m => m.type === 'relation' && m.entity && m.entity.tags.public_transport !== 'stop_area');
        return others.length ? [{ code: 'group_not_area', members: others.map(m => m.index), values: { n: others.length } }] : [];
    }
    if (kind !== 'stop_area') return [];
    const out: RelationProblem[] = stopRoleProblems(relation, members);
    // (PT_Assistant's tests 14 and 15 want both; the wiki asks for each where it applies)
    if (!members.some(m => /stop|platform/.test(m.role) || (m.entity ? stopRole(m.type, m.entity.tags) || isStation(m.entity.tags) : true))) out.push({ code: 'area_no_stops' });
    for (const m of members) {
        if (!m.entity || !['stop', 'platform'].includes(m.role)) continue;
        const other = (graph.parentRelations(m.entity) as osmRelation[]).find(r => r.id !== relation.id && r.tags.public_transport === 'stop_area');
        if (other) {
            out.push({
                code: 'two_areas', key: m.id, members: [m.index], values: { area: other.tags.name ?? other.id.slice(1) },
                fixes: [{ id: 'remove_members', values: { n: 1 }, action: withoutMembers(relation, [m.index]) }]
            });
        }
    }
    return out;
}

/** What each type is checked for besides its tags and roles */
const checksByType: Record<string, (c: CheckContext) => RelationProblem[]> = {
    route: c => [...routeProblems(c), ...transitProblems(c)],
    multipolygon: c => [...ringProblems(c), ...outerTagProblems(c)],
    boundary: boundaryProblems,
    route_master: c => [...ownTagProblems(c), ...routeGroupProblems(c)],
    superroute: c => [...ownTagProblems(c), ...routeGroupProblems(c)],
    network: networkProblems,
    public_transport: stopAreaProblems,
    waterway: waterwayProblems,
    building: buildingProblems,
    bridge: bridgeProblems,
    tunnel: bridgeProblems,
    multilinestring: linesProblems,
    restriction: restrictionProblems,
    enforcement: enforcementProblems,
    associatedStreet: streetProblems,
    street: streetProblems,
    traffic_mirror: mirrorProblems
};

