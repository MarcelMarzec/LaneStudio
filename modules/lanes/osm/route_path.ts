import { actionSplit } from '../../actions/split';
import type { coreGraph } from '../../core/graph';
import type { Vec2 } from '../../geo/vector';
import type { NodeId, WayId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import { onewayExcepted, restrictionAt, roadOpen, routingProfiles, viaWayRestriction } from '../geometry/routing';
import { len, metricFrame, sub } from '../geometry/frame';
import { laneRoadHighways } from '../core/roads';
import { laneOneway } from '../model/parse';

/*
 * The way a route's vehicle goes from one place to another (rework step 9d): the quickest along the ways it may use,
 * keeping to one-way roads and turn restrictions, never turning back on itself in the road. Buses follow roads, the
 * rest the kind of track or line they run on.
 */

/** What each kind of route runs on: the value of `railway`, of `route` for a ferry, or `aerialway` */
const tracks: Record<string, string[]> = {
    tram: ['tram', 'light_rail', 'rail'],
    light_rail: ['light_rail', 'tram', 'subway', 'rail'],
    subway: ['subway', 'light_rail', 'rail'],
    train: ['rail', 'light_rail', 'narrow_gauge', 'subway'],
    railway: ['rail', 'light_rail', 'narrow_gauge'],
    monorail: ['monorail'],
    funicular: ['funicular']
};
const roads = ['bus', 'trolleybus', 'minibus', 'share_taxi', 'coach', 'road'];

/** Whether a kind of route runs on roads */
export const runsOnRoads = (route: string) => roads.includes(route);

/** Whether a way is what a kind of route runs on; null for a route whose ways can be anything */
export function fitsRoute(tags: Tags, route: string): boolean | null {
    if (runsOnRoads(route)) {
        // (a ferry can carry the bus across)
        if (tags.route === 'ferry') return true;
        const highway = tags.highway ?? '';
        if (!highway) return false;
        const own = ['bus', 'psv', 'trolleybus', 'coach', 'minibus', 'share_taxi'].some(key => ['yes', 'designated', 'official', 'permissive'].includes(tags[key]));
        // (a street for people on foot, a path or a track can be a bus's when it says so)
        if (!laneRoadHighways.has(highway) || highway === 'busway' || highway === 'bus_guideway') return own || ['busway', 'bus_guideway'].includes(highway);
        return own || roadOpen(tags, routingProfiles.bus);
    }
    if (route === 'ferry') return tags.route === 'ferry' || !!tags.waterway || tags.ferry !== undefined;
    if (route === 'aerialway') return !!tags.aerialway;
    const kinds = tracks[route];
    if (!kinds) return null;
    return kinds.includes(tags.railway);
}

/** Whether a route may go along a way against the way it is drawn, or with it */
export function mayRun(tags: Tags, route: string, travel: 'forward' | 'backward'): boolean {
    if (!runsOnRoads(route)) return true;
    const oneway = laneOneway(tags);
    if (!oneway || oneway === travel) return true;
    if (['alternating', 'reversible'].includes(tags.oneway)) return true;
    // a contraflow bus lane, however it is tagged
    return onewayExcepted(tags, 'bus') || ['busway', 'busway:left', 'busway:right'].some(key => /^opposite/.test(tags[key] ?? '')) ||
        ['psv', 'bus'].some(key => tags[`lanes:${key}:${travel}`] !== undefined || ['yes', 'designated'].includes(tags[`${key}:${travel}`]));
}

/** A stretch of a way a route goes along, from one of its nodes to another */
export interface Leg { way: WayId; from: number; to: number }

/** Having come to a node of a way from the one beside it */
interface State { way: osmWay; from: number; at: number; cost: number; before: State | null }

/** how much slower, at most, a road is than the best one: the search's scale for a metre */
const slowness: Record<string, number> = {
    motorway: 0.7, trunk: 0.75, primary: 0.85, secondary: 0.9, tertiary: 0.95, unclassified: 1, residential: 1.15, living_street: 1.6, service: 1.8, track: 2.5
};

export interface PathOptions {
    route: string;
    /** where it starts: a node, reached along a way (so that it doesn't turn straight back)… */
    from?: NodeId;
    along?: WayId;
    /** …or stretches it has gone along already, one of which the way found carries on from (and has in it) */
    heads?: readonly Leg[];
    /** where it may end: any of these nodes… */
    to?: ReadonlySet<NodeId>;
    /** …or having gone past any of these places on ways */
    past?: readonly Past[];
}

/** A place on a way, between a node and the next; and the way along it that has it on the side vehicles stop at */
export interface Past { way: WayId; after: number; travel?: 'forward' | 'backward' }

/** what going past a stop on the far side of the road costs, in metres: a bus goes round for one, but not all day */
const FAR_SIDE = 400;

/** how many places the search looks at before it gives up */
const MOST = 60000;

/** The quickest way there, or null when there is none among the ways loaded */
export function findPath(graph: coreGraph, { route, from, along, heads = [], to, past }: PathOptions): Leg[] | null {
    const ends = past ? past.flatMap(({ way, after }) => (graph.entity(way) as osmWay).nodes.slice(after, after + 2)) : [...to ?? []];
    const start = from ?? (heads.length ? (graph.entity(heads[0].way) as osmWay).nodes[heads[0].to] : undefined);
    const first = start && graph.hasEntity(start) as osmNode | undefined;
    if (!first || !ends.length) return null;
    const frame = metricFrame(first.loc as Vec2);
    const spots = new Map<NodeId, Vec2 | null>();
    const spot = (id: NodeId) => {
        let found = spots.get(id);
        if (found === undefined) {
            const node = graph.hasEntity(id) as osmNode | undefined;
            spots.set(id, found = node ? frame.toMetres(node.loc as Vec2) : null);
        }
        return found;
    };
    const goals = ends.map(spot).filter(p => !!p) as Vec2[];
    // (never more than the cost there is, so the first way found is the best)
    const ahead = (id: NodeId) => {
        const p = spot(id);
        return p ? Math.min(...goals.map(goal => len(sub(goal, p)))) * 0.7 : Infinity;
    };
    const isPast = (way: osmWay, a: number, b: number) => past?.find(place => place.way === way.id && place.after === Math.min(a, b));
    const farSide = (way: osmWay, a: number, b: number) => {
        const travel = isPast(way, a, b)?.travel;
        return travel && (b > a) !== (travel === 'forward') ? FAR_SIDE : 0;
    };
    const done = new Set<string>();
    const queue = new Heap();
    const bus = runsOnRoads(route);
    const usable = new Map<WayId, boolean>();
    const canUse = (way: osmWay) => {
        let answer = usable.get(way.id);
        if (answer === undefined) usable.set(way.id, answer = fitsRoute(way.tags, route) === true);
        return answer;
    };
    const waysOf = (state: State | null, limit = 4) => {
        const out: string[] = [];
        for (let s = state; s && out.length < limit; s = s.before) if (out[0] !== s.way.id) out.unshift(s.way.id);
        return out;
    };
    /** from a node, one step along each way through it */
    const leave = (node: NodeId, state: State | null, cost: number, arrived?: WayId, back?: NodeId) => {
        for (const way of graph.parentWays(graph.entity(node)) as osmWay[]) {
            if (!canUse(way)) continue;
            const { nodes } = way;
            for (let i = 0; i < nodes.length; i++) {
                if (nodes[i] !== node) continue;
                for (const step of [1, -1]) {
                    const next = nodes[i + step];
                    if (!next || next === back || !mayRun(way.tags, route, step > 0 ? 'forward' : 'backward')) continue;
                    if (arrived && arrived !== way.id && bus) {
                        const old = graph.entity(arrived) as osmWay;
                        if (restrictionAt(graph, old, node, way, 'bus') || viaWayRestriction(graph, state ? waysOf(state) : [arrived], way, 'bus')) continue;
                    }
                    const [a, b] = [spot(node), spot(next)];
                    if (!a || !b) continue;
                    let price = len(sub(b, a)) * (bus ? slowness[way.tags.highway?.replace('_link', '') ?? ''] ?? 1 : way.tags.service ? 2 : 1);
                    // (changing track is a set of points gone over, not a turn)
                    if (state && state.way !== way) price += bus ? 15 : 2;
                    const total = cost + price + farSide(way, i, i + step);
                    queue.push({ state: { way, from: i, at: i + step, cost: total, before: state }, rank: total + ahead(next) });
                }
            }
        }
    };
    if (from) {
        const way = along && graph.hasEntity(along) as osmWay | undefined;
        const at = way ? way.nodes.indexOf(from) : -1;
        // (at the end of the way it came by, the node before is where it came from)
        leave(from, null, 0, along, way && at >= 0 && !way.isClosed() ? way.nodes[at === 0 ? 1 : at - 1] : undefined);
    }
    for (const head of heads) {
        const way = graph.entity(head.way) as osmWay;
        const step = Math.sign(head.to - head.from);
        const states: State[] = [];
        for (let i = head.from; i !== head.to; i += step) states.push({ way, from: i, at: i + step, cost: 0, before: states[states.length - 1] ?? null });
        const state = states.pop();
        if (state) queue.push({ state, rank: ahead(way.nodes[head.to]) });
    }
    for (let count = 0; count < MOST; count++) {
        const state = queue.pop();
        if (!state) return null;
        const node = state.way.nodes[state.at];
        // (where it is and how it got there: a turn can be banned one way in and not another)
        const key = `${node}|${state.way.id}|${state.from}`;
        if (done.has(key)) continue;
        done.add(key);
        if (to?.has(node) || isPast(state.way, state.from, state.at)) return legsOf(state);
        leave(node, state, state.cost, state.way.id, state.way.nodes[state.from]);
    }
    return null;
}

/** The steps joined into one leg per way, in order */
function legsOf(end: State): Leg[] {
    const states: State[] = [];
    for (let s: State | null = end; s; s = s.before) states.unshift(s);
    const legs: Leg[] = [];
    for (const { way, from, at } of states) {
        const last = legs[legs.length - 1];
        if (last?.way === way.id && last.to === from && Math.sign(at - from) === Math.sign(last.to - last.from)) last.to = at;
        else legs.push({ way: way.id, from, to: at });
    }
    return legs;
}

/** The least first */
class Heap {
    private items: { state: State; rank: number }[] = [];
    push(item: { state: State; rank: number }) {
        const { items } = this;
        let i = items.push(item) - 1;
        while (i > 0) {
            const up = (i - 1) >> 1;
            if (items[up].rank <= item.rank) break;
            items[i] = items[up];
            i = up;
        }
        items[i] = item;
    }
    pop(): State | null {
        const { items } = this;
        const top = items[0];
        const last = items.pop();
        if (!top || !last) return null;
        if (items.length) {
            let i = 0;
            for (;;) {
                let next = 2 * i + 1;
                if (next >= items.length) break;
                if (next + 1 < items.length && items[next + 1].rank < items[next].rank) next++;
                if (items[next].rank >= last.rank) break;
                items[i] = items[next];
                i = next;
            }
            items[i] = last;
        }
        return top.state;
    }
}


/* ---------- putting it in the route ---------- */

/**
 * Splits the ways a path leaves or joins part way along, so that the route has whole ways only (wiki: Relation:route,
 * PT_Assistant's "needs to be split"), and says which ways it goes along. The first and last way are split only where
 * `ends` says so.
 */
export function splitForPath(graph: coreGraph, legs: readonly Leg[], ends = false): { graph: coreGraph; ways: WayId[] } {
    const cuts = new Map<WayId, Set<NodeId>>();
    const nodesOf = legs.map(leg => (graph.entity(leg.way) as osmWay).nodes.slice(Math.min(leg.from, leg.to), Math.max(leg.from, leg.to) + 1));
    legs.forEach((leg, i) => {
        const way = graph.entity(leg.way) as osmWay;
        // (a roundabout is kept whole, as most routes have it: Section roundabout splits it)
        if (way.isClosed()) return;
        const cut = (at: number) => {
            if (at > 0 && at < way.nodes.length - 1) cuts.set(way.id, (cuts.get(way.id) ?? new Set()).add(way.nodes[at]));
        };
        if (i || ends) cut(leg.from);
        if (i < legs.length - 1 || ends) cut(leg.to);
    });
    const pieces = new Map<WayId, WayId[]>();
    for (const [id, nodes] of cuts) {
        const split = (actionSplit([...nodes]) as any).limitWays([id]);
        if (split.disabled(graph)) continue;
        graph = split(graph);
        pieces.set(id, [id, ...(split.getCreatedWayIDs() as WayId[])]);
    }
    const ways = legs.flatMap((leg, i) => {
        const own = pieces.get(leg.way);
        if (!own) return [leg.way];
        const nodes = nodesOf[i];
        const steps = new Set(nodes.slice(1).map((node, k) => `${nodes[k]}|${node}`));
        const place = (id: WayId) => {
            const piece = (graph.entity(id) as osmWay).nodes;
            return Math.min(...[piece[0], piece[piece.length - 1]].map(node => nodes.indexOf(node)));
        };
        const along = own.filter(id => (graph.entity(id) as osmWay).nodes.some((node, k, all) => k > 0 && steps.has(`${all[k - 1]}|${node}`)))
            .sort((a, b) => place(a) - place(b));
        return leg.to < leg.from ? along.reverse() : along;
    });
    return { graph, ways: ways.filter((id, i) => id !== ways[i - 1]) };
}
