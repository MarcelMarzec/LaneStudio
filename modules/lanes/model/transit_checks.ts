import { actionChangeTags } from '../../actions/change_tags';
import { actionSplit } from '../../actions/split';
import type { coreGraph } from '../../core/graph';
import type { Vec2 } from '../../geo/vector';
import type { NodeId, WayId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { actionSortMembers } from '../actions/relation_members';
import { len, sub } from '../geometry/frame';
import { findPath, fitsRoute, mayRun, runsOnRoads } from '../osm/route_path';
import { isPlatformRole, isStopRole, passes, routeLine, routeSteps, stopsOutOfOrder, type RouteLine, type RouteStep } from '../osm/route_order';
import { withRole, type CheckContext, type CheckMember, type RelationProblem } from './relation_problem';

/*
 * A public transport version 2 route against the wiki (Public transport#Service routes, Relation:route) and
 * PT_Assistant's tests (JOSM/Plugins/PT Assistant). Where the two differ the wiki is followed: a stop position isn't
 * needed where a platform or bus stop is mapped, so a route may start with either (PT_Assistant's tests 6, 14 to 17).
 * Its tests against a GPX track or a timetable feed (24 to 29) need data Lane Studio doesn't have. The number after
 * each code is PT_Assistant's.
 */

const isStopPosition = (tags: Tags) => tags.public_transport === 'stop_position' || ['stop', 'tram_stop'].includes(tags.railway);
const isPlatform = (tags: Tags) => tags.public_transport === 'platform' || [tags.highway, tags.railway].includes('platform') || tags.highway === 'bus_stop';
/** Other features a stop can be when neither is mapped: a station, a halt, a ferry's or cable car's terminal */
export const isStation = (tags: Tags) => ['station', 'halt'].includes(tags.railway) || tags.public_transport === 'station' || tags.amenity === 'ferry_terminal' ||
    tags.amenity === 'bus_station' || tags.aerialway === 'station';

/** What the vehicle runs on, so that a stop position on it is one */
const runsThere = (tags: Tags) => !!(tags.highway && tags.highway !== 'platform') || !!(tags.railway && tags.railway !== 'platform') || !!tags.aerialway || tags.route === 'ferry' ||
    !!tags.waterway;

/** how far from its line a stop can be and still be served, in metres: beside a road, and beside tracks with their platforms */
const servedWithin = (route: string) => (runsOnRoads(route) ? 60 : 160);

interface Transit extends CheckContext {
    route: string;
    steps: RouteStep[];
    line: RouteLine | null;
    stops: CheckMember[];
}

/** Whether PTv2's rules hold for a route: it says so, and has a fixed way to go */
export const isVersion2 = (tags: Tags) => tags['public_transport:version'] === '2' && tags.bus !== 'on_demand';

/** Every place a member is at: a point, or an outline's corners */
function placesOf(graph: coreGraph, member: CheckMember): Vec2[] {
    const { entity } = member;
    if (!entity) return [];
    if (entity.type === 'node') return [(entity as osmNode).loc as Vec2];
    const ways = entity.type === 'way' ? [entity as osmWay] : (entity as osmRelation).members.map(m => graph.hasEntity(m.id)).filter(e => e?.type === 'way') as osmWay[];
    return ways.flatMap(way => way.nodes.map(id => (graph.hasEntity(id) as osmNode | undefined)?.loc as Vec2)).filter(Boolean);
}

export function transitProblems(c: CheckContext): RelationProblem[] {
    const { graph, relation, members } = c;
    const route = relation.tags.route;
    if (!isVersion2(relation.tags)) return [];
    const steps = routeSteps(graph, relation);
    const known = !steps.some(step => step.unknown);
    const t: Transit = {
        ...c, route, steps, line: known && steps.length ? routeLine(graph, steps) : null, stops: members.filter(m => isStopRole(m.role))
    };
    return [...memberProblems(t), ...orderProblems(t), ...wayProblems(t), ...stopProblems(t), ...endProblems(t)];
}

/** The role a stop's own tags give it, or null for what isn't one */
export const stopRole = (type: string, tags: Tags) => (type === 'node' && isStopPosition(tags) ? 'stop' : isPlatform(tags) ? 'platform' : null);

/** Stops and platforms whose role says something else than their tags, and features with a stop's role that aren't one */
export function stopRoleProblems(relation: osmRelation, members: CheckMember[]): RelationProblem[] {
    const out: RelationProblem[] = [];
    for (const m of members) {
        const { entity, role } = m;
        if (!entity || !(isStopRole(role) || (role === '' && m.type !== 'relation'))) continue;
        const { tags } = entity;
        const suffix = /(_entry_only|_exit_only)$/.exec(role)?.[0] ?? '';
        const to = stopRole(m.type, tags);
        if (to && (isStopRole(role) ? isPlatformRole(role) !== (to === 'platform') : true)) {
            // (a bus stop on the road itself is both)
            if (isStopPosition(tags) && isPlatform(tags) && isStopRole(role)) continue;
            out.push({
                code: 'pt_role', key: m.id, members: [m.index], values: { role, to: to + suffix },
                fixes: [{ id: 'set_role', values: { role: to + suffix }, action: withRole(relation, m.index, to + suffix) }]
            });
        } else if (!to && isStopRole(role) && !isStation(tags)) {
            out.push({ code: 'pt_not_a_stop', key: m.id, members: [m.index], values: { role } });
        }
    }
    return out;
}

/** Roles version 2 has done without, and those that aren't what a member is tagged as (5) */
function memberProblems({ relation, members }: Transit): RelationProblem[] {
    const out: RelationProblem[] = [];
    const directed = members.filter(m => /^(forward|backward)/.test(m.role) || m.role === 'reverse');
    if (directed.length) {
        const clear = (graph: coreGraph) => directed.reduce((g, m) => withRole(g.entity(relation.id) as osmRelation, m.index, m.role.replace(/^((forward|backward):?|reverse)/, '').replace(/:\d+$/, ''))(g), graph);
        out.push({
            code: 'pt_direction_role', members: directed.map(m => m.index), values: { role: directed[0].role },
            // (a way backed out of goes in twice, which only the order can say)
            fixes: directed.some(m => m.role === 'reverse') ? [] : [{ id: 'clear_roles', action: clear }]
        });
    }
    return [...out, ...stopRoleProblems(relation, members)];
}

/** Stops first, then the ways, each in the order they come (the wiki; 18) */
function orderProblems({ graph, relation, line, steps, stops }: Transit): RelationProblem[] {
    const out: RelationProblem[] = [];
    const sort = { id: 'sort_members', action: actionSortMembers(relation.id) };
    const firstWay = steps[0]?.index ?? Infinity;
    const late = stops.filter(m => m.index > firstWay);
    if (late.length) out.push({ code: 'pt_stops_after_ways', members: late.map(m => m.index), values: { n: late.length }, fixes: [sort] });
    if (line && !steps.some(step => step.gap)) {
        const wrong = stopsOutOfOrder(graph, line, stops).map(i => stops[i].index);
        if (wrong.length) out.push({ code: 'pt_stop_order', members: wrong, values: { n: wrong.length }, fixes: [sort] });
    }
    return out;
}

/** Ways the vehicle can't run on (1), being built (2), or one-way against it (3) */
function wayProblems({ graph, route, steps }: Transit): RelationProblem[] {
    const found: Record<string, number[]> = { pt_way: [], pt_construction: [], pt_oneway: [] };
    for (const step of steps) {
        const way = graph.hasEntity(step.id) as osmWay | undefined;
        if (!way) continue;
        const { tags } = way;
        if (tags.highway === 'construction' || tags.railway === 'construction') found.pt_construction.push(step.index);
        else if (fitsRoute(tags, route) === false) found.pt_way.push(step.index);
        else if ((step.travel === 'forward' || step.travel === 'backward') && !mayRun(tags, route, step.travel)) found.pt_oneway.push(step.index);
    }
    const at = (index: number) => {
        const way = graph.hasEntity(steps.find(step => step.index === index)!.id) as osmWay;
        return (graph.hasEntity(way.nodes[way.nodes.length >> 1]) as osmNode | undefined)?.loc as Vec2 | undefined;
    };
    return Object.entries(found).filter(([, list]) => list.length)
        .map(([code, list]) => ({ code, members: list, at: at(list[0]), values: { n: list.length, route: route.replace(/_/g, ' ') } }));
}

/** Stops off the ways (8), platforms on them (9), stops the route doesn't pass (10), and signs that leave the route out (23) */
function stopProblems({ graph, relation, route, line, stops, steps }: Transit): RelationProblem[] {
    const out: RelationProblem[] = [];
    if (!stops.length) return steps.length ? [{ code: 'pt_no_stops' }] : [];
    const missed: number[] = [];
    for (const m of stops) {
        const { entity } = m;
        if (!entity) continue;
        const on = m.type === 'node' ? (graph.parentWays(entity as osmNode) as osmWay[]).filter(way => runsThere(way.tags)) : [];
        const { tags } = entity;
        if (m.type === 'node' && isStopPosition(tags) && !on.length) {
            out.push({ code: 'pt_stop_off_way', key: m.id, members: [m.index], at: (entity as osmNode).loc as Vec2 });
        } else if (on.length && tags.public_transport === 'platform' && !isStopPosition(tags) && on.some(way => fitsRoute(way.tags, route))) {
            out.push({
                code: 'pt_platform_on_way', key: m.id, members: [m.index], at: (entity as osmNode).loc as Vec2,
                fixes: [{
                    id: 'make_stop_position', action: g => withRole(g.entity(relation.id) as osmRelation, m.index, 'stop')(
                        actionChangeTags(m.id as NodeId, { ...g.entity(m.id).tags, public_transport: 'stop_position' })(g))
                }]
            });
        }
        if (line && !line.breaks.size) {
            const places = placesOf(graph, m);
            if (places.length && !places.some(place => passes(line, place, servedWithin(route)).length)) missed.push(m.index);
        }
        // (`Flixbus 006, 007/033` lists 006, 007 and 033 too)
        const refs = tags.route_ref?.toLowerCase().split(/[;,/]/).map(ref => ref.trim());
        const { ref } = relation.tags;
        if (refs && ref && !refs.some(own => own === ref.toLowerCase() || own.endsWith(` ${ref.toLowerCase()}`))) {
            out.push({
                code: 'pt_route_ref', key: m.id, members: [m.index], values: { ref, refs: tags.route_ref },
                fixes: [{ id: 'add_route_ref', values: { ref }, action: actionChangeTags(m.id, { ...tags, route_ref: `${tags.route_ref};${ref}` }) }]
            });
        }
    }
    if (missed.length) out.push({ code: 'pt_not_served', members: missed, values: { n: missed.length } });
    return out;
}

const plain = (name: string) => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Whether a stop is the place the route says it goes from or to: `Zürich, Bahnhofplatz/HB` is the stop `Bahnhofplatz/HB` */
export function sameStop(said: string, name: string): boolean {
    const [a, b] = [plain(said), plain(name)];
    if (!a || !b || a.includes(b) || b.includes(a)) return true;
    // (`Central Bus Station` and `Bus Station Central`; `Hbf` and `Hauptbahnhof`)
    const words = new Set(a.split(' ').filter(word => word.length > 2));
    return b.split(' ').some(word => word.length > 3 && words.has(word));
}

/** The first and last stop: at the ends of the first and last way (7, 22), and the ones the route says it runs between (21) */
function endProblems({ graph, relation, line, stops, steps, route }: Transit): RelationProblem[] {
    const out: RelationProblem[] = [];
    if (stops.length < 2 || !line || line.breaks.size || steps.some(step => step.gap)) return out;
    const length = line.length;
    for (const end of ['first', 'last'] as const) {
        const first = end === 'first';
        const m = first ? stops[0] : stops[stops.length - 1];
        const step = first ? steps[0] : steps[steps.length - 1];
        const way = graph.entity(step.id) as osmWay;
        const { entity } = m;
        if (!entity) continue;
        const said = first ? relation.tags.from : relation.tags.to;
        const { name } = entity.tags;
        // (a route is often said to go to a town whose stops aren't named for it: only another of its own stops shows a slip)
        const other = said && name && !sameStop(said, name) && stops.some(s => s !== m && s.entity?.tags.name && plain(s.entity.tags.name) === plain(said));
        if (other) out.push({ code: first ? 'pt_from' : 'pt_to', members: [m.index], values: { said, name } });
        // the stop position itself, where one is mapped with its platform
        const beside = stops.slice(first ? 0 : -2, first ? 2 : undefined).find(s => s.type === 'node' && s.entity && isStopPosition(s.entity.tags) && way.nodes.includes(s.id as NodeId));
        const at = beside ? way.nodes.indexOf(beside.id as NodeId) : -1;
        const outer = step.travel === 'backward' === first ? way.nodes.length - 1 : 0;
        if (at >= 0 && at !== outer && step.travel !== 'ring') {
            // (at the inner end it isn't on this way at all, but the next)
            const inner = outer ? 0 : way.nodes.length - 1;
            const node = beside!.id as NodeId;
            out.push({
                code: first ? 'pt_split_first' : 'pt_split_last', members: [beside!.index], at: (beside!.entity as osmNode).loc as Vec2,
                fixes: [at === inner
                    ? { id: 'remove_way', action: g => dropWay(g, relation, step.id, first) }
                    : { id: 'split_at_stop', action: g => splitAtStop(g, relation, way.id, node, way.nodes[outer], first) }]
            });
            continue;
        }
        const pass = placesOf(graph, m).flatMap(place => passes(line, place, servedWithin(route)));
        if (!pass.length) continue;
        // (along the first way, give or take a vehicle: a stop needn't be where its way starts)
        const reach = wayLength(graph, line, way) + 40;
        if (!pass.some(p => (first ? p.along : length - p.along) <= reach)) out.push({ code: first ? 'pt_first_stop' : 'pt_last_stop', members: [m.index, step.index] });
    }
    return out;
}

const wayLength = (graph: coreGraph, line: RouteLine, way: osmWay) => {
    const points = way.nodes.map(id => graph.hasEntity(id) as osmNode | undefined).filter(node => !!node).map(node => line.frame.toMetres(node.loc as Vec2));
    return points.slice(1).reduce((sum, p, i) => sum + len(sub(p, points[i])), 0);
};

/** Takes a way out of the start or end of a route, once */
function dropWay(graph: coreGraph, relation: osmRelation, id: WayId, first: boolean): coreGraph {
    const now = graph.entity(relation.id) as osmRelation;
    const ids = now.members.map(m => m.id as string);
    const index = first ? ids.indexOf(id) : ids.lastIndexOf(id);
    return index < 0 ? graph : graph.replace(now.removeMember(index));
}

/** Splits the first or last way at the stop, and takes the part beyond it out of the route */
function splitAtStop(graph: coreGraph, relation: osmRelation, id: WayId, node: NodeId, beyond: NodeId, first: boolean): coreGraph {
    const split = (actionSplit([node]) as any).limitWays([id]);
    if (split.disabled(graph)) return graph;
    graph = split(graph);
    const outside = [id, ...(split.getCreatedWayIDs() as WayId[])].find(piece => {
        const { nodes } = graph.entity(piece) as osmWay;
        return [nodes[0], nodes[nodes.length - 1]].includes(beyond);
    });
    return outside ? dropWay(graph, relation, outside, first) : graph;
}

/** The one way that would close a gap, when there is just one (20) */
export function missingWay(graph: coreGraph, relation: osmRelation, before: RouteStep, after: RouteStep): WayId | null {
    const route = relation.tags.route ?? '';
    if (!after.from.length) return null;
    // (a route's first way can be gone along either way until the next is known)
    const found = new Set<WayId>();
    for (const from of before.to) {
        const legs = findPath(graph, { route, from, along: before.id, to: new Set(after.from) });
        if (legs?.length !== 1) continue;
        const { nodes } = graph.entity(legs[0].way) as osmWay;
        const ends = [legs[0].from, legs[0].to].sort((a, b) => a - b);
        if (ends[0] === 0 && ends[1] === nodes.length - 1) found.add(legs[0].way);
    }
    return found.size === 1 ? [...found][0] : null;
}
