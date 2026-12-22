import type { coreGraph } from '../../core/graph';
import type { Vec2 } from '../../geo/vector';
import type { NodeId, OsmEntity, RelationId, WayId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { laneDriveSide } from '../core/drive_side';
import { dot, len, metricFrame, sub } from '../geometry/frame';
import { actionAddMembers } from '../actions/relation_members';
import { laneOneway } from '../model/parse';
import { findPath, fitsRoute, mayRun, runsOnRoads, splitForPath, type Leg, type Past } from './route_path';
import { isStopRole, memberLoc, passes, routeLine, routeSteps } from './route_order';

/*
 * A route made longer (rework step 9d): its ways carried on from where it ends to a stop or a way, along what its
 * vehicle may use. Ways it leaves part way along are split there.
 */

/** A place on a way, and how far it is from what it was looked for */
interface Beside extends Past { distance: number }

/** how far from the road or track a stop can be, in metres */
const BESIDE = 60;

/** The place on a way nearest a point, and which way along has the point on the side vehicles stop at */
function besideWay(graph: coreGraph, way: osmWay, loc: Vec2, leftHand: boolean): Beside | null {
    const frame = metricFrame(loc);
    let best: Beside | null = null;
    const at = way.nodes.map(id => {
        const node = graph.hasEntity(id) as osmNode | undefined;
        return node && frame.toMetres(node.loc as Vec2);
    });
    for (let i = 0; i + 1 < at.length; i++) {
        const [a, b] = [at[i], at[i + 1]];
        if (!a || !b) continue;
        const along = sub(b, a);
        const back = sub([0, 0], a);
        const t = Math.max(0, Math.min(1, dot(back, along) / (dot(along, along) || 1)));
        const off = sub(back, [along[0] * t, along[1] * t]);
        const distance = len(off);
        if (best && distance >= best.distance) continue;
        // (a point on the road itself is on neither side)
        const onLeft = along[0] * back[1] - along[1] * back[0] > 0;
        best = { way: way.id, after: i, distance, travel: distance < 1 ? undefined : onLeft === leftHand ? 'forward' : 'backward' };
    }
    return best;
}

/** The nearest of the ways a route's vehicle uses to a stop (those a stop position is on, else those near by): more than one where they meet there */
function besideStop(graph: coreGraph, route: string, id: string, near: readonly OsmEntity[]): Past[] {
    const loc = memberLoc(graph, id);
    if (!loc) return [];
    const fits = (way: OsmEntity): way is osmWay => way.type === 'way' && fitsRoute(way.tags, route) === true;
    const own = id[0] === 'n' ? (graph.parentWays(graph.entity(id as NodeId)) as osmWay[]).filter(fits) : [];
    const found = (own.length ? own : near.filter(fits)).map(way => besideWay(graph, way, loc, runsOnRoads(route) && laneDriveSide(way, graph) === 'left'))
        .filter((place): place is Beside => !!place && place.distance <= BESIDE).sort((a, b) => a.distance - b.distance);
    return found.filter(place => place.distance <= found[0].distance + 1).map(({ way, after, travel }) => ({ way, after, travel: runsOnRoads(route) ? travel : undefined }));
}

/** What the route has gone along where it ends: its last way, as far as its last stop (or, with none on it, from where it comes onto it) */
function headsOf(graph: coreGraph, relation: osmRelation, near: readonly OsmEntity[]): { heads: Leg[]; replaces: WayId | null } {
    const { route } = relation.tags;
    const stops = relation.members.filter(m => isStopRole(m.role) && graph.hasEntity(m.id));
    const steps = routeSteps(graph, relation);
    const last = steps[steps.length - 1];
    const both = (way: osmWay, at: Past | null, whole: boolean): Leg[] => {
        const end = way.nodes.length - 1;
        const ahead: Leg = { way: way.id, from: whole ? 0 : at?.after ?? 0, to: (at?.after ?? 0) + 1 };
        const back: Leg = { way: way.id, from: whole ? end : (at?.after ?? end - 1) + 1, to: at?.after ?? end - 1 };
        return [ahead, back].filter((_, i) => mayRun(way.tags, route, i ? 'backward' : 'forward'));
    };
    if (!last) {
        const places = stops.length ? besideStop(graph, route, stops[stops.length - 1].id, near) : [];
        return { heads: places.flatMap(place => both(graph.entity(place.way) as osmWay, place, false)), replaces: null };
    }
    const way = graph.hasEntity(last.id) as osmWay | undefined;
    if (!way) return { heads: [], replaces: null };
    if (last.travel === 'ring') {
        const at = way.nodes.indexOf(last.from[0]);
        const back = laneOneway(way.tags) === 'backward';
        return { heads: back ? [{ way: way.id, from: at || way.nodes.length - 1, to: (at || way.nodes.length - 1) - 1 }] : [{ way: way.id, from: at, to: at + 1 }], replaces: way.id };
    }
    const stop = (stops.length ? besideStop(graph, route, stops[stops.length - 1].id, [way]) : []).find(place => place.way === way.id);
    const heads = both(way, stop ?? null, true);
    return { heads: heads.filter(leg => !last.travel || (last.travel === 'forward') === leg.to > leg.from), replaces: way.id };
}

export interface Extended {
    graph: coreGraph;
    /** the ways it now goes on along */
    added: WayId[];
}

/** The route carried on until it has gone past one of these places, or null when there is no way there among what is loaded */
export function extendTo(graph: coreGraph, id: RelationId, past: readonly Past[], near: readonly OsmEntity[]): Extended | null {
    const relation = graph.entity(id) as osmRelation;
    const { heads, replaces } = headsOf(graph, relation, near);
    if (!heads.length) {
        if (replaces) return null;
        // (nothing to come from: it starts here)
        const [{ way }] = past;
        return { graph: graph.replace(relation.addMember({ id: way, type: 'way', role: '' }, relation.members.length)), added: [way] };
    }
    const legs = findPath(graph, { route: relation.tags.route, heads, past });
    if (!legs) return null;
    if (replaces) graph = graph.replace(relation.removeMember(relation.members.map(m => m.id as string).lastIndexOf(replaces)));
    const split = splitForPath(graph, legs);
    const now = split.graph.entity(id) as osmRelation;
    const members = [...now.members, ...split.ways.map(way => ({ id: way, type: 'way' as const, role: '' }))];
    return { graph: split.graph.replace(now.update({ members })), added: split.ways.filter(way => way !== replaces) };
}

/** Whether a route, as far as it goes, passes a place */
function passesBy(graph: coreGraph, relation: osmRelation, loc: Vec2): boolean {
    const steps = routeSteps(graph, relation);
    const line = steps.length ? routeLine(graph, steps) : null;
    return !!line && passes(line, loc, runsOnRoads(relation.tags.route) ? 30 : BESIDE).length > 0;
}

/**
 * Puts a stop in a route: in its place where the route already passes it, else at its end, with the ways to it. The
 * second says whether a way there was found.
 */
export function addStop(graph: coreGraph, id: RelationId, stop: string, near: readonly OsmEntity[]): { graph: coreGraph; found: boolean } {
    const relation = graph.entity(id) as osmRelation;
    const loc = memberLoc(graph, stop);
    const others = relation.members.some(m => isStopRole(m.role));
    const added = actionAddMembers(id, [stop])(graph);
    if (!loc || passesBy(graph, relation, loc)) return { graph: added, found: true };
    // (the first stop: the ways start with the second)
    if (!others && !relation.members.length) return { graph: added, found: true };
    const past = besideStop(graph, relation.tags.route, stop, near);
    const longer = past.length ? extendTo(graph, id, past, near) : null;
    if (!longer) return { graph: added, found: false };
    return { graph: actionAddMembers(id, [stop])(longer.graph), found: true };
}

/** Carries a route on to a way, by the ways between where its vehicle may go; past the place clicked, where that is known */
export function addWay(graph: coreGraph, id: RelationId, way: WayId, near: readonly OsmEntity[], loc?: Vec2): Extended | null {
    const place = loc && besideWay(graph, graph.entity(way) as osmWay, loc, false);
    return extendTo(graph, id, [{ way, after: place ? place.after : 0 }], near);
}
