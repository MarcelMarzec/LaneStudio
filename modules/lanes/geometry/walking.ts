import type { coreGraph } from '../../core/graph';
import type { Vec2 } from '../../geo/vector';
import type { NodeId, WayId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import { closedValues } from '../core/route_rules';
import { metricFrame, scale } from './frame';

/* Where people can walk to from a footway, path or pavement, for the Route tool. */

const footHighways = new Set(['footway', 'path', 'pedestrian', 'steps', 'bridleway', 'track', 'living_street', 'cycleway', 'corridor']);
const quietRoads = new Set(['residential', 'service', 'unclassified', 'living_street', 'road']);

/** Whether people can walk along a way: paths, quiet streets, and roads with a pavement mapped on them */
export function walkable(way: osmWay): boolean {
    const tags = way.tags;
    const highway = tags.highway ?? '';
    if (!highway || highway === 'motorway' || highway === 'motorway_link') return false;
    if (tags.foot === 'no' || tags.foot === 'private') return false;
    if (tags.foot === 'yes' || tags.foot === 'designated' || tags.foot === 'permissive') return true;
    if (closedValues.has(tags.access ?? '')) return false;
    if (highway === 'cycleway') return tags.foot !== undefined || tags.segregated !== undefined;
    if (footHighways.has(highway) || quietRoads.has(highway)) return true;
    const pavement = ['sidewalk', 'sidewalk:both', 'sidewalk:left', 'sidewalk:right']
        .map(key => tags[key]).some(v => v && !['no', 'none', 'separate'].includes(v));
    return pavement;
}

export interface WalkSegment {
    wayID: WayId;
    /** the stretch walked, as map points, from nearer the start to further away */
    points: Vec2[];
}

export interface WalkingRoutes {
    segments: WalkSegment[];
    /** crossings reached: nodes tagged as crossings, and crossing paths */
    crossings: Vec2[];
    /** names of the streets and paths reached */
    reached: string[];
    /** metres */
    reach: number;
}

/**
 * Where someone walking from a way can get to within `reach` metres, along footways, paths, quiet streets and
 * pavements, across crossings: the shortest walk to each point, as the stretches of way walked.
 */
export function walkingRoutes(graph: coreGraph, wayID: WayId, reach = 250): WalkingRoutes {
    const start = graph.entity(wayID) as osmWay;
    const dist = new Map<string, number>();
    const queue: { nodeID: string; d: number }[] = [];
    for (const id of start.nodes) {
        dist.set(id, 0);
        queue.push({ nodeID: id, d: 0 });
    }
    const segments: WalkSegment[] = [];
    const seenSegments = new Set<string>();
    const crossings: Vec2[] = [];
    const crossingSeen = new Set<string>();
    const reached = new Set<string>();
    const loc = (id: string) => (graph.entity(id as NodeId) as osmNode).loc;

    // the start way itself, walked whole
    segments.push({ wayID, points: start.nodes.map(loc) });
    if (start.tags.name) reached.add(start.tags.name);

    while (queue.length) {
        queue.sort((a, b) => a.d - b.d);
        const { nodeID, d } = queue.shift()!;
        if (d > (dist.get(nodeID) ?? Infinity)) continue;
        const node = graph.entity(nodeID as NodeId) as osmNode;
        if ((node.tags.highway === 'crossing' || node.tags.crossing) && !crossingSeen.has(nodeID)) {
            crossingSeen.add(nodeID);
            crossings.push(node.loc);
        }
        for (const way of graph.parentWays(node) as osmWay[]) {
            if (!walkable(way)) continue;
            way.nodes.forEach((id, i) => {
                if (id !== nodeID) return;
                for (const step of [1, -1]) {
                    const k = i + step;
                    if (k < 0 || k >= way.nodes.length) continue;
                    const nextID = way.nodes[k];
                    const frame = metricFrame(node.loc);
                    const p = frame.toMetres(loc(nextID));
                    const length = Math.hypot(p[0], p[1]);
                    const key = `${way.id}:${Math.min(i, k)}`;
                    const remaining = reach - d;
                    if (remaining <= 0) continue;
                    if (!seenSegments.has(key)) {
                        seenSegments.add(key);
                        const t = Math.min(1, remaining / Math.max(length, 1e-6));
                        segments.push({ wayID: way.id, points: [node.loc, frame.toLoc(scale(p, t))] });
                        if (way.tags.name) reached.add(way.tags.name);
                        if (way.tags.footway === 'crossing' && !crossingSeen.has(way.id)) {
                            crossingSeen.add(way.id);
                            crossings.push(frame.toLoc(scale(p, 0.5 * t)));
                        }
                    }
                    const nd = d + length;
                    if (nd < (dist.get(nextID) ?? Infinity) && nd <= reach) {
                        dist.set(nextID, nd);
                        queue.push({ nodeID: nextID, d: nd });
                    }
                }
            });
        }
    }
    return { segments, crossings, reached: [...reached], reach };
}
