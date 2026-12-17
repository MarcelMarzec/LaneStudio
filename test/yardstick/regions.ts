/*
 * Junction regions: which OpenStreetMap nodes make one junction. The labelled set (regions.json) is proposed here from
 * the roads' structure, by the plan's rules, and then reviewed by hand; the yardstick scores the regions a drawing
 * finds against it. A region is its junction nodes: those where three or more road arms meet.
 *
 * Nodes belong to one junction when the road between them is shorter than the two roads' widths overlapping (half of
 * each, and 5 m), when it is the short cross road between the two carriageways of a dual carriageway, a link road
 * within the junction or the via way of a turn restriction, when both have traffic signals close together, or when they
 * are on one roundabout's ring (one of under 450 m round). Roads on bridges or in tunnels never join.
 *
 * These are the plan's first rules, used to propose labels. The engine's solver (engine/crates/lane_engine/src/
 * regions.rs) was tuned from them on every reviewed label at once.
 */
import type { Drawing } from './drawing';

const CAR_ROADS = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|(motorway|trunk|primary|secondary|tertiary)_link)$/;
const RING = /^(roundabout|circular)$/;
const isRoad = (way: any) => CAR_ROADS.test(way.tags.highway ?? '') && way.tags.area !== 'yes' && !/^(parking_aisle|driveway)$/.test(way.tags.service ?? '');
const raised = (way: any) => (way.tags.bridge && way.tags.bridge !== 'no') || (way.tags.tunnel && way.tags.tunnel !== 'no');
const isOneway = (way: any) => ['yes', '1', '-1'].includes(way.tags.oneway) || way.tags.highway === 'motorway' || RING.test(way.tags.junction ?? '');
const MAJOR = /^(motorway|trunk|primary|secondary|tertiary)$/;

/** a road's width in metres: its width tag, or its lanes at 3.25 m */
function widthOf(way: any) {
    const width = Number.parseFloat(way.tags.width);
    if (width > 0) return width;
    const lanes = Number(way.tags.lanes) || (isOneway(way) ? 1 : 2);
    return lanes * 3.25;
}

const RAD = Math.PI / 180;
const metres = (a: number[], b: number[]) => Math.hypot((b[0] - a[0]) * Math.cos((a[1] + b[1]) / 2 * RAD), b[1] - a[1]) * RAD * 6371008.8;

/** The roads in a graph, and each node's arms: the way, the step along it and the next node */
export function roadNetwork(graph: any, ids: string[]) {
    const ways = ids.map(id => graph.hasEntity(id)).filter((e: any) => e?.type === 'way' && isRoad(e));
    const arms = new Map<string, { way: any; i: number; step: number }[]>();
    for (const way of ways) {
        way.nodes.forEach((n: string, i: number) => {
            for (const step of [-1, 1]) {
                if (i + step < 0 || i + step >= way.nodes.length) continue;
                if (!arms.has(n)) arms.set(n, []);
                arms.get(n)!.push({ way, i, step });
            }
        });
    }
    const junction = (n: string) => (arms.get(n)?.length ?? 0) >= 3;
    const loc = (n: string): number[] => graph.entity(n).loc;
    const signals = ids.map(id => graph.hasEntity(id)).filter((e: any) => e?.type === 'node' && e.tags.highway === 'traffic_signals').map((e: any) => e.loc);
    const signalled = (n: string) => signals.some((s: number[]) => metres(s, loc(n)) <= 30);
    const restrictionVias = new Set<string>();
    for (const id of ids) {
        const r = graph.hasEntity(id);
        if (r?.type === 'relation' && r.tags.type === 'restriction') for (const m of r.members) if (m.role === 'via' && m.type === 'way') restrictionVias.add(m.id);
    }
    return { ways, arms, junction, loc, signalled, restrictionVias };
}
type Network = ReturnType<typeof roadNetwork>;

/** the ring a roundabout's way is part of: every node of the ring ways joined to it */
function ringOf(net: Network, start: any) {
    const ringWays = net.ways.filter((w: any) => RING.test(w.tags.junction ?? ''));
    const seen = new Set([start]);
    const queue = [start];
    while (queue.length) {
        const way = queue.shift();
        for (const other of ringWays) {
            if (!seen.has(other) && other.nodes.some((n: string) => way.nodes.includes(n))) {
                seen.add(other);
                queue.push(other);
            }
        }
    }
    const nodes = new Set<string>([...seen].flatMap((w: any) => w.nodes));
    const length = [...seen].reduce((sum: number, w: any) => sum + w.nodes.slice(1).reduce((s: number, n: string, i: number) => s + metres(net.loc(w.nodes[i]), net.loc(n)), 0), 0);
    return { nodes, length };
}

/** a node's way through it running one way in and out, on a main road (one carriageway of a dual carriageway) */
const onCarriageway = (net: Network, n: string) => (net.arms.get(n) ?? []).some(a => isOneway(a.way) && MAJOR.test(a.way.tags.highway) && !RING.test(a.way.tags.junction ?? ''));

/** Each road from a junction node to the next junction node: the node, how long, and the ways on the way there */
function neighbours(net: Network, n: string) {
    const out: { node: string; length: number; ways: any[] }[] = [];
    for (const { way, i, step } of net.arms.get(n) ?? []) {
        let length = 0;
        for (let j = i + step; j >= 0 && j < way.nodes.length; j += step) {
            length += metres(net.loc(way.nodes[j - step]), net.loc(way.nodes[j]));
            if (length > 150) break;
            if (net.junction(way.nodes[j])) {
                out.push({ node: way.nodes[j], length, ways: [way] });
                break;
            }
        }
    }
    return out;
}

/** The region round a start node (or the nodes of a ring), by the rules above, as its junction nodes */
export function growRegion(net: Network, start: string[]): string[] {
    const region = new Set(start);
    const queue = [...start];
    const origin = net.loc(start[0]);
    while (queue.length && region.size < 40) {
        const u = queue.shift()!;
        const widthAt = (n: string) => Math.max(0, ...(net.arms.get(n) ?? []).map(a => widthOf(a.way)));
        for (const { node: v, length, ways } of neighbours(net, u)) {
            if (region.has(v) || metres(origin, net.loc(v)) > 250 || ways.some(raised)) continue;
            const way = ways[0];
            const ring = RING.test(way.tags.junction ?? '');
            const join = !ring && (
                length <= (widthAt(u) + widthAt(v)) / 2 + 5 ||
                (onCarriageway(net, u) && onCarriageway(net, v) && !isOneway(way) && length <= 60) ||
                (/_link$/.test(way.tags.highway) && way.tags.highway !== 'motorway_link' && length <= 100) ||
                (net.restrictionVias.has(way.id) && length <= 100) ||
                (net.signalled(u) && net.signalled(v) && length <= 60));
            if (!join) continue;
            region.add(v);
            queue.push(v);
        }
    }
    return [...region].filter(net.junction).sort();
}

/** The region proposed for a test junction: from its node, its ring, or the junction node nearest its centre */
export function proposeRegion(graph: any, ids: string[], j: { at: [number, number]; seed?: string }): string[] | null {
    const net = roadNetwork(graph, ids);
    const seedWay = j.seed?.startsWith('w') ? graph.hasEntity(j.seed) : null;
    if (seedWay && RING.test(seedWay.tags.junction ?? '')) {
        const ring = ringOf(net, seedWay);
        const nodes = [...ring.nodes].filter(net.junction);
        if (ring.length <= 450) return growRegion(net, nodes);
        return nodes.length ? growRegion(net, [nodes.sort((a, b) => metres(net.loc(a), j.at) - metres(net.loc(b), j.at))[0]]) : null;
    }
    let start = j.seed?.startsWith('n') && net.junction(j.seed) ? j.seed : null;
    if (!start) {
        const near = [...net.arms.keys()].filter(net.junction).map(n => ({ n, d: metres(net.loc(n), j.at) })).filter(x => x.d <= 60).sort((a, b) => a.d - b.d);
        start = near[0]?.n ?? null;
    }
    if (!start) return null;
    // a node on a small roundabout's ring: the whole ring
    const ringWay = (net.arms.get(start) ?? []).map(a => a.way).find((w: any) => RING.test(w.tags.junction ?? ''));
    if (ringWay) {
        const ring = ringOf(net, ringWay);
        if (ring.length <= 450) return growRegion(net, [...ring.nodes].filter(net.junction));
    }
    return growRegion(net, [start]);
}

/** The region a drawing found round a node: the junction it is in, as junction nodes */
export function drawnRegion(drawing: Drawing, node: string, isJunction: (n: string) => boolean): string[] {
    const junction = drawing.junctions.find(x => x.nodes.includes(node));
    return (junction ? junction.nodes : [node]).filter(isJunction).sort();
}

/** how alike two regions are: the nodes in both over the nodes in either */
export function overlap(a: string[], b: string[]) {
    const both = a.filter(n => b.includes(n)).length;
    return both / (new Set([...a, ...b]).size || 1);
}
