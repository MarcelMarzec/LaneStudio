import type { coreGraph } from '../../core/graph';
import type { Vec2 } from '../../geo/vector';
import type { EntityId, NodeId, OsmEntity, WayId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmRelation, RelationMember } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { dot, len, metricFrame, sub, type MetricFrame } from '../geometry/frame';
import { laneOneway } from '../model';
import { isTransit } from '../model/relation_kinds';

/*
 * The order of a route's members (rework step 9a; wiki: Relation:route#Order matters, Tag:route=bus#Order of members):
 * how each way joins the one listed before it, where the route has gaps, and Sort.
 *
 * Two kinds of route are told apart. A public transport route in the PTv2 scheme has a relation per direction, so its
 * ways are one line driven from its first stop to its last. Any other route can hold both directions: where they part,
 * the ways of one side follow the way before, then those of the other side from the same place, with `forward` and
 * `backward` roles (or one-way roads), and the way after joins the end of either (the wiki's note under Members).
 */

/** A stop or platform's role: `stop`, `platform`, their `_entry_only` and `_exit_only`, and PTv1's numbered and directed ones */
const besideRole = /^((forward|backward):)?(stop|platform)(_|:|$)/;

export const isStopRole = (role: string) => besideRole.test(role);

const isPlatform = (tags: Tags) =>
    tags.public_transport === 'platform' || tags.highway === 'platform' || tags.railway === 'platform';

/** Whether a member is a way the route runs along, and not a platform beside it */
export function isRouteWay(graph: coreGraph, member: RelationMember): boolean {
    if (member.type !== 'way' || isStopRole(member.role)) return false;
    const way = graph.hasEntity(member.id) as osmWay | undefined;
    return !way || !isPlatform(way.tags);
}

/** Whether a route is one direction of a line, as PTv2 has it, rather than both in one relation */
export const oneDirection = (relation: osmRelation) => relation.tags['public_transport:version'] === '2' ||
    (isTransit(relation.tags) && !relation.members.some(m => /^(forward|backward)/.test(m.role)));

/** One of a route's ways, and how it joins the one before it */
export interface RouteStep {
    /** its place among the relation's members */
    index: number;
    id: WayId;
    /** the way the route goes along it; null where nothing says */
    travel: 'forward' | 'backward' | 'ring' | null;
    /** the nodes it can be come onto and left by: one each, but for a roundabout, or a way that joins nothing */
    from: NodeId[];
    to: NodeId[];
    /** what parts it from the way before: nothing, a gap, or a way that needs splitting where they meet */
    gap: 'apart' | 'midway' | null;
    /** it starts the other side of a route whose directions part */
    otherSide: boolean;
    /** it isn't loaded, so nothing can be said of it */
    unknown: boolean;
}

interface Item { member: RelationMember; index: number; way: osmWay | null }

const nodesToJoin = (way: osmWay): NodeId[] => (way.isClosed() ? way.nodes.slice(0, -1) : [way.first(), way.last()]);

const touching = (nodes: NodeId[], open: readonly NodeId[] | null) => (open ? nodes.filter(n => open.includes(n)) : []);

/** Whether a way is driven one way only by the route: its role says so, or the road does */
const oneSided = (item: Item) => /^(forward|backward)$/.test(item.member.role) || (!item.member.role && !!item.way && !!laneOneway(item.way.tags));

/** the way a member is driven along, where its role or a one-way road says */
const driven = (item: Item) => (/^(forward|backward)$/.test(item.member.role) ? item.member.role : item.way ? laneOneway(item.way.tags) : false);

function walk(items: Item[], bothWays: boolean): RouteStep[] {
    const steps: RouteStep[] = [];
    /** where the route has got to, where its directions parted, and where the side listed first ended */
    let open: NodeId[] | null = null;
    let parted: NodeId[] | null = null;
    let other: NodeId[] | null = null;
    items.forEach((item, i) => {
        const { way } = item;
        const step: RouteStep = {
            index: item.index, id: item.member.id as WayId, travel: null, from: [], to: [], gap: null, otherSide: false, unknown: !way
        };
        steps.push(step);
        if (!way || way.nodes.length < 2) {
            open = null;
            parted = null;
            other = null;
            return;
        }
        const ends = nodesToJoin(way);
        const sided = bothWays && oneSided(item);
        let at = touching(ends, open);
        if (open && !at.length) {
            if (sided && parted && !other && touching(ends, parted).length) {
                step.otherSide = true;
                other = open;
                at = touching(ends, parted);
            } else if (!sided && other) {
                at = touching(ends, other);
            }
        }
        if (open && !at.length) {
            const before = items[i - 1].way!;
            step.gap = touching(before.nodes, way.nodes).length ? 'midway' : 'apart';
            parted = null;
            other = null;
        }
        const wasOpen: NodeId[] | null = at.length ? open : null;
        if (way.isClosed()) {
            step.travel = 'ring';
            step.from = at.length ? at : ends;
            step.to = ends;
        } else {
            const [first, last] = ends;
            let forward: boolean | null = at.length === 1 ? at[0] === first : null;
            if (forward === null) {
                // the first way, or one that joins the way before at both ends: the way after says which way it goes
                const next = items[i + 1]?.way;
                const after = next && next.id !== way.id ? nodesToJoin(next) : [];
                const [onFirst, onLast] = [after.includes(first), after.includes(last)];
                const oneway = laneOneway(way.tags);
                if (sided && !at.length) forward = driven(item) === 'forward';
                else if (onFirst !== onLast) forward = onLast;
                else if (oneway) forward = oneway === 'forward';
                else if (at.length || onLast) forward = true;
            }
            step.travel = forward === null ? null : forward ? 'forward' : 'backward';
            step.from = forward === null ? ends : [forward ? first : last];
            step.to = forward === null ? ends : [forward ? last : first];
        }
        if (!sided) {
            parted = null;
            other = null;
        } else if (!parted) {
            parted = wasOpen ?? step.from;
        }
        open = step.to;
    });
    return steps;
}

const itemsOf = (graph: coreGraph, members: RelationMember[]): Item[] => members
    .map((member, index) => ({ member, index, way: member.type === 'way' ? graph.hasEntity(member.id) as osmWay ?? null : null }))
    .filter(item => isRouteWay(graph, item.member));

/** Roles of ways that leave the route's line, or join two: branches, each on its own (wiki: Roles for recreational route relations) */
const branchRoles = /^(alternative|excursion|approach|connection|link|shortcut|variant)$/;
export const isBranchRole = (role: string) => branchRoles.test(role);
const mainLine = (items: Item[]) => items.filter(item => !isBranchRole(item.member.role));

/** The ways of a route in the order listed, each with how it joins the one before; a branch joins the line anywhere */
export function routeSteps(graph: coreGraph, relation: osmRelation, members = relation.members): RouteStep[] {
    const items = itemsOf(graph, members);
    const bothWays = !oneDirection(relation);
    const main = mainLine(items);
    const steps = walk(main, bothWays);
    if (main.length === items.length) return steps;
    const branches = walk(items.filter(item => isBranchRole(item.member.role)), bothWays).map(step => ({ ...step, gap: null }));
    return [...steps, ...branches].sort((a, b) => a.index - b.index);
}

export const gapsIn = (steps: RouteStep[]) => steps.filter(s => s.gap).length;


/* ---------- sorting ways ---------- */

interface Step extends RouteStep { item: Item }
/** ways that follow one another; `at` is where the first of them was listed */
interface Run { steps: Step[]; at: number }

const flip = (step: Step): Step => ({
    ...step, from: step.to, to: step.from, travel: step.travel === 'forward' ? 'backward' : step.travel === 'backward' ? 'forward' : step.travel
});
const reversed = (run: Run): Run => ({ ...run, steps: run.steps.map(flip).reverse() });
const start = (run: Run) => run.steps[0].from;
const end = (run: Run) => run.steps[run.steps.length - 1].to;

const direct = (step: Step) => driven(step.item);
/** how many of its ways a run goes along the wrong way of a one-way road */
const wrongWay = (steps: Step[]) => steps.filter(s => s.travel && s.travel !== 'ring' && direct(s) && direct(s) !== s.travel).length;

/** Joins runs end to end where they meet, starting from the first listed and keeping each run's own order */
function chain(runs: Run[], bothWays: boolean): Run[] {
    const left = new Set(runs);
    const at = new Map<NodeId, Set<Run>>();
    const file = (run: Run, add: boolean) => {
        for (const node of new Set([...start(run), ...end(run)])) {
            if (!at.has(node)) at.set(node, new Set());
            if (add) at.get(node)!.add(run);
            else at.get(node)!.delete(run);
        }
    };
    for (const run of runs) file(run, true);
    const out: Run[] = [];

    /** the best run to go on with from an open end, turned round if need be */
    const next = (from: Step, open: NodeId[], backwards: boolean): { run: Run; taken: Run } | null => {
        let best: { run: Run; taken: Run; score: number } | null = null;
        for (const taken of new Set(open.flatMap(node => [...(at.get(node) ?? [])]))) {
            for (const run of [taken, reversed(taken)]) {
                const meets = backwards ? end(run) : start(run);
                if (!touching(meets, open).length) continue;
                const joining = backwards ? run.steps[run.steps.length - 1] : run.steps[0];
                // not the wrong way along a one-way road; where the directions join again, on with the road rather than
                // back down the other side; then the run listed nearest
                const against = !bothWays && wrongWay(run.steps) ? 1000000 : 0;
                const back = bothWays && direct(from) && direct(joining) && from.travel && joining.travel &&
                    (direct(from) === from.travel) !== (direct(joining) === joining.travel) ? 100000 : 0;
                // off the end of one side, on with the road both share; and down the side that goes this way first
                const side = bothWays && oneSided(from.item) && oneSided(joining.item) ? 20000 : 0;
                const wrong = bothWays && direct(joining) && joining.travel && direct(joining) !== joining.travel ? 10000 : 0;
                const gap = backwards ? from.item.index - joining.item.index : joining.item.index - from.item.index;
                const score = against + back + side + wrong + (gap > 0 ? gap : 5000 - gap) + (run === taken ? 0 : 0.5);
                if (!best || score < best.score) best = { run, taken, score };
            }
        }
        return best;
    };

    for (const first of runs) {
        if (!left.has(first)) continue;
        left.delete(first);
        file(first, false);
        let run = !bothWays && wrongWay(first.steps) > wrongWay(reversed(first).steps) ? reversed(first) : first;
        const steps = [...run.steps];
        for (;;) {
            const found = next(steps[steps.length - 1], steps[steps.length - 1].to, false);
            if (!found) break;
            left.delete(found.taken);
            file(found.taken, false);
            steps.push(...found.run.steps);
        }
        const before: Step[][] = [];
        for (let head = steps[0]; ;) {
            const found = next(head, head.from, true);
            if (!found) break;
            left.delete(found.taken);
            file(found.taken, false);
            before.unshift(found.run.steps);
            head = found.run.steps[0];
        }
        run = { steps: [...before.flat(), ...steps], at: run.at };
        out.push(run);
    }
    return out;
}

/** The nodes where the way before place `k` of a run gives way to the one at `k` */
const joint = (steps: Step[], k: number) => [...(steps[k - 1]?.to ?? []), ...(steps[k]?.from ?? [])];

/**
 * Puts runs that hang off the middle of another where they belong: a loop back to the same place, there; the other side
 * of a route whose directions part, after the side listed. What fits nowhere is left as a run of its own.
 */
function insertRuns(runs: Run[], bothWays: boolean): Run[] {
    const out: Run[] = [];
    // (longest first: the rest go into it)
    for (const run of [...runs].sort((a, b) => b.steps.length - a.steps.length || a.at - b.at)) {
        const placed = out.some((into, i) => {
            for (const r of [run, reversed(run)]) {
                if (!bothWays && wrongWay(r.steps)) continue;
                const starts: number[] = [];
                const ends: number[] = [];
                for (let k = 0; k <= into.steps.length; k++) {
                    const nodes = joint(into.steps, k);
                    if (touching(start(r), nodes).length) starts.push(k);
                    if (touching(end(r), nodes).length) ends.push(k);
                }
                const loop = starts.find(k => ends.includes(k));
                if (loop !== undefined && (!bothWays || !r.steps.every(s => oneSided(s.item)) || touching(start(r), end(r)).length)) {
                    out[i] = { ...into, steps: [...into.steps.slice(0, loop), ...r.steps, ...into.steps.slice(loop)] };
                    return true;
                }
                if (!bothWays || !r.steps.every(s => oneSided(s.item))) continue;
                for (const a of starts) {
                    const b = ends.find(k => k > a && into.steps.slice(a, k).every(s => oneSided(s.item)));
                    if (b === undefined) continue;
                    // the side that goes the way the route is listed first
                    const side = into.steps.slice(a, b);
                    const both = wrongWay(side) > wrongWay(r.steps) ? [...r.steps, ...side] : [...side, ...r.steps];
                    out[i] = { ...into, steps: [...into.steps.slice(0, a), ...both, ...into.steps.slice(b)] };
                    return true;
                }
            }
            return false;
        });
        if (!placed) out.push(run);
    }
    return out;
}

/**
 * One line through every way, each once, with the fewest gaps: tried when joining runs leaves gaps, as a route that crosses itself can be
 * joined into a dead end. Null where there is none (a side road, or a real gap), or none is found soon.
 */
function trail(items: Item[], respectOneways: boolean, gapsOf: (order: Item[]) => number): Item[] | null {
    // (a roundabout's nodes are one place, which it is a loop at)
    const place = new Map<NodeId, NodeId>();
    const find = (node: NodeId): NodeId => {
        let root = node;
        while (place.has(root)) root = place.get(root)!;
        return root;
    };
    for (const { way } of items) {
        if (!way?.isClosed()) continue;
        for (const node of way.nodes) if (find(node) !== find(way.nodes[0])) place.set(find(node), find(way.nodes[0]));
    }
    const edges = items.map((item, i) => {
        const [a, b] = [find(item.way!.first()), find(item.way!.last())];
        const oneway = respectOneways && !item.way!.isClosed() ? laneOneway(item.way!.tags) : false;
        return { i, item, a: oneway === 'backward' ? b : a, b: oneway === 'backward' ? a : b, oneway: !!oneway };
    });
    type Edge = typeof edges[number];
    const at = new Map<NodeId, Edge[]>();
    for (const edge of edges) {
        for (const node of new Set([edge.a, edge.b])) at.set(node, [...(at.get(node) ?? []), edge]);
    }
    const odd = [...at].filter(([node, list]) => list.filter(e => e.a !== e.b).length % 2 && node).map(([node]) => node);
    if (odd.length > 2) return null;
    const starts = odd.length ? odd : [...new Set([edges[0].a, edges[0].b])];
    let budget = 60000;
    let tries = 40;
    let best: Item[] | null = null;
    let fewest = Infinity;
    for (const from of starts) {
        const used = new Set<Edge>();
        const path: { edge: Edge; node: NodeId; options: Edge[] }[] = [];
        const options = (node: NodeId, last: number) => (at.get(node) ?? [])
            .filter(e => !used.has(e) && (!e.oneway || e.a === node))
            // (loops at a place first, then those listed after the last)
            .sort((x, y) => Number(x.a !== x.b) - Number(y.a !== y.b) || Number(x.i < last) - Number(y.i < last) || x.i - y.i);
        let choices = options(from, -1);
        let here = from;
        while (budget-- > 0) {
            if (used.size === edges.length) {
                // (a roundabout is left where it is come onto: it can't be gone round to where the next way starts)
                const order = path.map(p => p.edge.item);
                const count = gapsOf(order);
                if (count < fewest) [best, fewest] = [order, count];
                if (!count || !tries--) return best;
            }
            const edge = choices.shift();
            if (edge) {
                used.add(edge);
                path.push({ edge, node: here, options: choices });
                here = edge.a === here ? edge.b : edge.a;
                choices = options(here, edge.i);
            } else {
                const back = path.pop();
                if (!back) break;
                used.delete(back.edge);
                here = back.node;
                choices = back.options;
            }
        }
    }
    return best;
}

/** how much of the listed order a new one keeps: pairs of neighbours still the same way round, less those turned round */
function agreement(items: Item[]): number {
    let sum = 0;
    for (let i = 1; i < items.length; i++) sum += Math.sign(items[i].index - items[i - 1].index);
    return sum;
}

function sortWays(items: Item[], bothWays: boolean): Item[] {
    const steps = walk(items, bothWays);
    if (items.some(item => !item.way) || (!gapsIn(steps) && (bothWays || !wrongWay(withItems(steps, items))))) return items;
    // where more than two ways meet, the one listed next needn't be the one that goes on: the two sides of a route part there
    const meeting = new Map<NodeId, number>();
    for (const { way } of items) for (const node of nodesToJoin(way!)) meeting.set(node, (meeting.get(node) ?? 0) + 1);
    const branches = (step: Step) => step.from.some(node => meeting.get(node)! > 2);
    const runs: Run[] = [];
    withItems(steps, items).forEach((step, i) => {
        // a way with nothing to say which way it is gone along is taken as drawn, and turned round if need be
        if (!step.travel) Object.assign(step, { travel: 'forward', from: [step.item.way!.first()], to: [step.item.way!.last()] });
        // (a side that starts over from where the directions parted is a run of its own)
        if (!i || step.gap || step.otherSide || (bothWays && branches(step))) runs.push({ steps: [step], at: i });
        else runs[runs.length - 1].steps.push(step);
    });
    let joined = chain(runs, bothWays);
    // (one put in its place can be where another belongs)
    for (let count = Infinity; joined.length > 1 && joined.length < count;) {
        count = joined.length;
        joined = insertRuns(joined, bothWays);
    }
    joined.sort((a, b) => a.at - b.at);
    const list = () => joined.flatMap(run => run.steps.map(s => s.item));
    let best = list();
    const gaps = () => gapsIn(walk(best, bothWays));
    if (gaps()) {
        for (const respect of bothWays ? [false] : [true, false]) {
            const line = trail(items, respect, order => gapsIn(walk(order, bothWays)));
            if (!line || gapsIn(walk(line, bothWays)) >= gaps()) continue;
            best = line;
            joined = [];
            break;
        }
    }
    // (each piece the way round that keeps most of the order there was)
    if (joined.length > 1) {
        joined = joined.map(run => (agreement(run.steps.map(s => s.item)) < 0 && (bothWays || !wrongWay(reversed(run).steps)) ? reversed(run) : run));
        const turned = list();
        if (gapsIn(walk(turned, bothWays)) <= gaps()) best = turned;
    }
    const other = [...best].reverse();
    const cost = (order: Item[]) => {
        const walked = walk(order, bothWays);
        const count = gapsIn(walked);
        // (a route of both directions that keeps gaps whatever its order isn't turned round to be rid of one of them)
        const each = bothWays ? 40 : 1000000;
        return (count ? 1000000 + count * each : 0) + (bothWays ? 0 : wrongWay(withItems(walked, order)) * 10000) - agreement(order);
    };
    best = cost(other) < cost(best) ? other : best;
    // never worse than it was
    return cost(best) < cost(items) ? best : items;
}

const withItems = (steps: RouteStep[], items: Item[]): Step[] => steps.map((step, i) => ({ ...step, item: items[i] }));


/* ---------- stops along the line ---------- */

/** A route's line in metres, driven from its first way to its last */
export interface RouteLine {
    frame: MetricFrame;
    points: Vec2[];
    /** how far along each point is; a gap adds nothing, but is marked in `breaks` */
    along: number[];
    /** the points that start a new piece, after a gap */
    breaks: Set<number>;
    length: number;
}

/** The nodes a step goes along, in order (a roundabout from where it is entered to where the next way leaves it) */
export function stepNodes(graph: coreGraph, step: RouteStep, next?: RouteStep): NodeId[] {
    const way = graph.hasEntity(step.id) as osmWay | undefined;
    if (!way) return [];
    if (step.travel !== 'ring') return step.travel === 'backward' ? [...way.nodes].reverse() : way.nodes;
    const ring = way.nodes.slice(0, -1);
    const backwards = laneOneway(way.tags) === 'backward';
    const nodes = backwards ? [...ring].reverse() : ring;
    const enter = Math.max(0, nodes.indexOf(step.from[0]));
    const out = next?.from.find(n => nodes.includes(n));
    const count = out === undefined || out === step.from[0] ? nodes.length : (nodes.indexOf(out) - enter + nodes.length) % nodes.length;
    return Array.from({ length: count + 1 }, (_, k) => nodes[(enter + k) % nodes.length]);
}

export function routeLine(graph: coreGraph, steps: RouteStep[]): RouteLine | null {
    const known = steps.filter(s => !s.unknown && !s.otherSide);
    const first = known.length ? graph.hasEntity((graph.entity(known[0].id) as osmWay).first()) as osmNode | undefined : undefined;
    if (!first) return null;
    const frame = metricFrame(first.loc as Vec2);
    const line: RouteLine = { frame, points: [], along: [], breaks: new Set(), length: 0 };
    known.forEach((step, i) => {
        const points = stepNodes(graph, step, known[i + 1]).flatMap(id => {
            const node = graph.hasEntity(id) as osmNode | undefined;
            return node ? [frame.toMetres(node.loc as Vec2)] : [];
        });
        points.forEach((p, k) => {
            const last = line.points[line.points.length - 1];
            const apart = last ? len(sub(p, last)) : 0;
            if (k === 0 && last && apart < 0.01) return;
            if (k === 0 && last) line.breaks.add(line.points.length);
            else line.length += apart;
            line.points.push(p);
            line.along.push(line.length);
        });
    });
    return line.points.length > 1 ? line : null;
}

/** Where a stop could be along a line, nearest first: every pass of the line close to it */
export interface Pass { along: number; distance: number; side: 'left' | 'right' }

/** how far from the line a stop or platform can be and still be on it, in metres */
const NEAR = 60;

export function passes(line: RouteLine, loc: Vec2, near = NEAR): Pass[] {
    const p = line.frame.toMetres(loc);
    const out: Pass[] = [];
    let current: Pass | null = null;
    for (let i = 1; i < line.points.length; i++) {
        const a = line.points[i - 1];
        const d = sub(line.points[i], a);
        const l = len(d);
        const t = l ? Math.max(0, Math.min(1, dot(sub(p, a), d) / (l * l))) : 0;
        const foot: Vec2 = [a[0] + d[0] * t, a[1] + d[1] * t];
        const distance = len(sub(p, foot));
        if (line.breaks.has(i) || distance > near) {
            if (current) out.push(current);
            current = null;
            continue;
        }
        const cross = d[0] * (p[1] - a[1]) - d[1] * (p[0] - a[0]);
        const pass: Pass = { along: line.along[i - 1] + l * t, distance, side: cross > 0 ? 'left' : 'right' };
        if (current && pass.along - current.along > 2 * near) {
            // (a road that turns back on itself within reach passes twice)
            out.push(current);
            current = pass;
        } else if (!current || distance < current.distance) {
            current = pass;
        }
    }
    if (current) out.push(current);
    return out.sort((a, b) => a.distance - b.distance);
}

/** A place for a member that isn't a way of the route: a node, or the middle of a platform */
export function memberLoc(graph: coreGraph, id: string): Vec2 | null {
    const entity = graph.hasEntity(id as EntityId) as OsmEntity | undefined;
    if (!entity) return null;
    if (entity.type === 'node') return (entity as osmNode).loc as Vec2;
    const extent = entity.extent(graph);
    return extent && isFinite(extent[0][0]) ? extent.center() as Vec2 : null;
}

/** how far back along the line a member may be from the one listed before it, in metres */
const BACK = 40;
/** and a platform from a stop position: a train stops with its front at the end of a long platform, whose middle is behind */
const PLATFORM_BACK = 120;

export const isPlatformRole = (role: string) => /platform/.test(role);

/** The members listed before one that the line passes first, by their place in the list; empty when all are in order */
export function stopsOutOfOrder(graph: coreGraph, line: RouteLine, stops: RelationMember[]): number[] {
    const at = { stop: -Infinity, platform: -Infinity };
    const out: number[] = [];
    stops.forEach((member, i) => {
        const loc = memberLoc(graph, member.id);
        const found = loc ? passes(line, loc) : [];
        if (!found.length) return;
        const [own, other] = isPlatformRole(member.role) ? ['platform', 'stop'] as const : ['stop', 'platform'] as const;
        const on = found.map(p => p.along).sort((a, b) => a - b)
            .find(along => along >= at[own] - BACK && along >= at[other] - PLATFORM_BACK);
        if (on === undefined) out.push(i);
        else at[own] = Math.max(at[own], on);
    });
    return out;
}

/** Stops and platforms in the order the line passes them, each stop position before its platform */
function sortStops(graph: coreGraph, line: RouteLine, stops: RelationMember[], leftHand: boolean): RelationMember[] {
    if (!stopsOutOfOrder(graph, line, stops).length) return stops;
    const locs = stops.map(m => memberLoc(graph, m.id));
    const placed = stops.map((member, i) => {
        const found = locs[i] ? passes(line, locs[i]!) : [];
        // a platform is on the side the vehicle pulls in to, which tells the way there from the way back
        const kerb = isPlatformRole(member.role) ? found.find(p => p.side === (leftHand ? 'left' : 'right') && p.distance < 25) : undefined;
        return { member, i, along: (kerb ?? found[0])?.along ?? null };
    });
    // (one that isn't near the line stays after the one it was listed after)
    placed.forEach((p, i) => {
        p.along ??= i ? placed[i - 1].along : 0;
    });
    const positions = placed.filter(p => !isPlatformRole(p.member.role)).sort((a, b) => a.along! - b.along! || a.i - b.i);
    const out: { along: number; members: RelationMember[] }[] = positions.map(p => ({ along: p.along!, members: [p.member] }));
    for (const p of placed.filter(x => isPlatformRole(x.member.role)).sort((a, b) => a.along! - b.along! || a.i - b.i)) {
        const own = out.filter(o => o.members.length === 1 && !isPlatformRole(o.members[0].role) && Math.abs(o.along - p.along!) < PLATFORM_BACK)
            .sort((a, b) => Math.abs(a.along - p.along!) - Math.abs(b.along - p.along!))[0];
        if (own) own.members.push(p.member);
        else out.push({ along: p.along!, members: [p.member] });
    }
    return out.sort((a, b) => a.along - b.along).flatMap(o => o.members);
}


/* ---------- the whole relation ---------- */

export interface Sorted {
    members: RelationMember[];
    /** gaps before and after, and how many members changed place */
    before: number;
    after: number;
    moved: number;
}

/** Which relations have an order to sort: routes, and what is drawn as lines or rings end to end */
export function sortKind(tags: Tags): 'route' | 'rings' | 'lines' | null {
    switch (tags.type) {
        case 'route': return 'route';
        case 'multipolygon': case 'boundary': return 'rings';
        case 'waterway': case 'multilinestring': return 'lines';
        default: return null;
    }
}

const sameOrder = (a: RelationMember[], b: RelationMember[]) => a.length === b.length && a.every((m, i) => m === b[i]);

/** The fewest members that have to move to get from one order to the other */
export function movedMembers(before: RelationMember[], after: RelationMember[]): Set<RelationMember> {
    // the longest run of members, neighbours or not, that keep their order stays; the rest moved
    const index = new Map(before.map((m, i) => [m, i]));
    const order = after.map(m => index.get(m)!);
    const tails: number[] = [];
    const previous: number[] = [];
    order.forEach((v, i) => {
        let lo = 0;
        let hi = tails.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (order[tails[mid]] < v) lo = mid + 1;
            else hi = mid;
        }
        previous[i] = lo ? tails[lo - 1] : -1;
        tails[lo] = i;
    });
    const stay = new Set<number>();
    for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = previous[i]) stay.add(i);
    return new Set(after.filter((_, i) => !stay.has(i)));
}

/** Ways end to end, group by group; with rings, each closed before the next starts */
function sortGroups(graph: coreGraph, members: RelationMember[], roles: string[][]): RelationMember[] {
    const items = itemsOf(graph, members).filter(item => roles.some(group => group.includes(item.member.role)));
    if (items.some(item => !item.way)) return members;
    const groups = roles.map(group => sortWays(items.filter(item => group.includes(item.member.role)), false));
    const wanted = groups.flat().map(item => item.member);
    // (already in order within each group: left as listed, though the groups may be mixed)
    if (groups.every(group => group.every((item, i) => !i || item.index > group[i - 1].index))) return members;
    const sorted = new Set(wanted);
    const first = members.findIndex(m => sorted.has(m));
    const rest = members.filter(m => !sorted.has(m));
    return [...rest.slice(0, first), ...wanted, ...rest.slice(first)];
}

export interface SortOptions {
    /** traffic keeps left, so platforms are on the left */
    leftHand?: boolean;
}

/**
 * The order Sort gives a relation's members. A relation already in order comes back with the very members it had; one
 * with a member that isn't loaded can't be sorted, and comes back as it is.
 */
export function sortMembers(graph: coreGraph, relation: osmRelation, { leftHand = false }: SortOptions = {}): Sorted {
    const { members } = relation;
    const kind = sortKind(relation.tags);
    const unsorted = { members, before: 0, after: 0, moved: 0 };
    if (!kind) return unsorted;
    let next = members;
    if (kind === 'rings') next = sortGroups(graph, members, [['outer', ''], ['inner']]);
    else if (kind === 'lines') next = sortGroups(graph, members, relation.tags.type === 'waterway' ? [['', 'main_stream'], ['side_stream', 'anabranch']] : [['']]);
    else {
        const bothWays = !oneDirection(relation);
        // (a branch keeps its place)
        const items = mainLine(itemsOf(graph, members));
        const ways = sortWays(items, bothWays);
        const isWay = new Set(items.map(item => item.member));
        const stops = members.filter(m => !isWay.has(m) && isStopRole(m.role));
        let ordered = ways;
        const line = ways.every(item => item.way) ? routeLine(graph, walk(ways, bothWays)) : null;
        let sortedStops = stops;
        if (line && !bothWays && stops.length > 1 && !gapsIn(walk(ways, false))) {
            if (stopsOutOfOrder(graph, line, stops).length) {
                // the ways can be listed from the wrong end: the stops, in the timetable's order, say which end is first
                const back = [...ways].reverse();
                const backSteps = walk(back, false);
                const backLine = routeLine(graph, backSteps);
                const clean = !gapsIn(backSteps) && wrongWay(withItems(backSteps, back)) <= wrongWay(withItems(walk(ways, false), ways));
                if (backLine && clean && !stopsOutOfOrder(graph, backLine, stops).length) ordered = back;
                else sortedStops = sortStops(graph, line, stops, leftHand);
            }
        }
        const wayMembers = ordered.map(item => item.member);
        const others = members.filter(m => !isWay.has(m) && !stops.includes(m));
        const inOrder = sameOrder(sortedStops, stops) && ordered.every((item, i) => !i || item.index > ordered[i - 1].index);
        const lastStop = members.reduce((at, m, i) => (stops.includes(m) ? i : at), -1);
        if (!bothWays && stops.length) {
            // PTv2: every stop before the ways
            if (!inOrder || (items.length && lastStop > items[0].index)) next = [...sortedStops, ...wayMembers, ...others];
        } else if (!inOrder) {
            // each kind of member takes the places its kind had
            const [w, s] = [[...wayMembers], [...sortedStops]];
            next = members.map(m => (isWay.has(m) ? w.shift()! : stops.includes(m) ? s.shift()! : m));
        }
    }
    const count = (list: RelationMember[]) => (kind === 'route' ? gapsIn(routeSteps(graph, relation, list)) : 0);
    return { members: next, before: count(members), after: count(next), moved: movedMembers(members, next).size };
}

/** The place in a relation's order a new member goes: among the ways it joins, or the stops it is between */
export function placeFor(graph: coreGraph, relation: osmRelation, member: RelationMember): number {
    const { members } = relation;
    const kind = sortKind(relation.tags);
    if (!kind) return members.length;
    if (kind === 'route' && isStopRole(member.role)) {
        const stops = members.map((m, i) => ({ m, i })).filter(({ m }) => isStopRole(m.role));
        const steps = routeSteps(graph, relation);
        const after = stops.length ? stops[stops.length - 1].i + 1 : oneDirection(relation) ? 0 : members.length;
        const line = steps.some(s => s.unknown) ? null : routeLine(graph, steps);
        const loc = memberLoc(graph, member.id);
        if (!line || !loc) return after;
        const own = passes(line, loc)[0];
        if (!own) return after;
        // (a platform goes after its stop position, a stop position before its platform)
        const lead = isPlatformRole(member.role) ? 1 : -1;
        for (const { m, i } of stops) {
            const there = memberLoc(graph, m.id);
            const pass = there && passes(line, there)[0];
            if (!pass) continue;
            const names = [m, member].map(one => graph.hasEntity(one.id)?.tags.name);
            const pair = Math.abs(pass.along - own.along) < PLATFORM_BACK && isPlatformRole(m.role) !== isPlatformRole(member.role) &&
                (!names[0] || !names[1] || names[0] === names[1]);
            if (pair ? lead < 0 : pass.along > own.along) return i;
        }
        return after;
    }
    const way = graph.hasEntity(member.id) as osmWay | undefined;
    const ways = kind === 'route' ? mainLine(itemsOf(graph, members)) : itemsOf(graph, members);
    const last = ways.length ? ways[ways.length - 1].index + 1 : members.length;
    if (!way || member.type !== 'way' || (kind === 'route' && isBranchRole(member.role))) return members.length;
    if (kind !== 'route') {
        const joins = ways.filter(item => item.way && item.member.role === member.role && touching(nodesToJoin(way), nodesToJoin(item.way)).length);
        return joins.length ? joins[joins.length - 1].index + 1 : last;
    }
    if (ways.every(item => item.way)) {
        // where Sort would put it, as long as the rest keep their order
        const bothWays = !oneDirection(relation);
        const sorted = sortWays([...ways, { member, index: members.length, way }], bothWays);
        const at = sorted.findIndex(item => item.member === member);
        const rest = sorted.filter(item => item.member !== member);
        if (rest.every((item, i) => !i || item.index > rest[i - 1].index)) return at < rest.length ? rest[at].index : last;
    }
    // by the ends that are open: a gap it touches, else the route's start or end
    const steps = walk(ways, !oneDirection(relation));
    const ends = nodesToJoin(way);
    for (let k = 1; k < steps.length; k++) {
        if ((steps[k].gap || steps[k].unknown || steps[k - 1].unknown) && (touching(ends, steps[k - 1].to).length || touching(ends, steps[k].from).length)) return steps[k].index;
    }
    if (steps.length && !touching(ends, steps[steps.length - 1].to).length && touching(ends, steps[0].from).length) return steps[0].index;
    return last;
}
