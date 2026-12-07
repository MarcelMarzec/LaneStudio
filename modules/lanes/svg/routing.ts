import type { Vec2 } from '../../geo/vector';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import { laneRouting, routeColours, routesFor, type RoutingFocus } from '../core/lane_routing';
import { pointAlong, pointInPolygon, polylineLength, slicePolyline, sub } from '../geometry/frame';
import type { LaneRun, Route } from '../geometry/routing';
import { junctionRules, laneLine, type LaneTurn, type RoadPiece, type WayVisual } from '../geometry/road_geometry';
import type { LaneRef } from '../model';
import { attrChanged } from './street';

type Group = d3.Selection<SVGGElement>;

const sameRef = (a: LaneRef, b: LaneRef) => a.direction === b.direction && a.index === b.index;

/** The node indexes a piece of road runs between */
function pieceSpan(piece: RoadPiece, way: osmWay): [number, number] {
    const nodes = way.nodes as string[];
    const start = piece.atWayStart ? 0 : nodes.indexOf(piece.fromNode);
    const end = piece.atWayEnd ? nodes.length - 1 : nodes.indexOf(piece.toNode, start + 1);
    return [start, end];
}

/** A lane's centre line from the drawn pieces of a way between two nodes, in the way's direction; null when not drawn */
function laneCentre(pieces: RoadPiece[], way: osmWay, from: number, to: number, ref: LaneRef): Vec2[] | null {
    const [lo, hi] = from < to ? [from, to] : [to, from];
    const points: Vec2[] = [];
    for (const piece of pieces) {
        const [start, end] = pieceSpan(piece, way);
        if (start < lo || end > hi || start < 0 || end < 0) continue;
        const k = piece.layout.lanes.findIndex(l => sameRef(l.ref, ref));
        if (k < 0) return null;
        points.push(...piece.centres[k]);
    }
    return points.length > 1 ? points : null;
}

/** How far a point is from a line, both on screen */
function distanceTo(line: Vec2[], p: Vec2): number {
    let best = Infinity;
    for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]];
        const d: Vec2 = [b[0] - a[0], b[1] - a[1]];
        const l2 = d[0] * d[0] + d[1] * d[1] || 1;
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2));
        best = Math.min(best, Math.hypot(a[0] + d[0] * t - p[0], a[1] + d[1] * t - p[1]));
    }
    return best;
}

/**
 * The lane drawn at a point on screen: the lane whose shape holds it, else the lane whose centre line passes
 * within `tolerance` pixels; or, given a way, its lane nearest the point (over the way's line where its lanes are not
 * drawn, as in a junction's mouth). Found from the drawn pieces, so whatever is drawn on top of a lane does not hide it.
 */
export function laneUnder(pieces: RoadPiece[], graph: iD.Graph, project: (loc: Vec2) => Vec2, point: Vec2, tolerance = 8,
    wayID?: string): RoutingFocus | null {
    let near: { piece: RoadPiece; k: number; d: number } | null = null;
    let hit: { piece: RoadPiece; k: number } | null = null;
    for (const piece of pieces) {
        if (wayID && piece.wayID !== wayID) continue;
        for (let k = 0; k < piece.lanes.length && !hit; k++) {
            const shape = piece.lanes[k].map(project);
            if (pointInPolygon(point, shape)) {
                hit = { piece, k };
                break;
            }
            const d = distanceTo(piece.centres[k].map(project), point);
            if (d <= tolerance && (!near || d < near.d)) near = { piece, k, d };
        }
        if (hit) break;
    }
    const found = hit ?? near;
    if (!found) return null;
    const way = graph.hasEntity(found.piece.wayID) as osmWay | undefined;
    if (!way) return null;
    const [start, end] = pieceSpan(found.piece, way);
    const ref = found.piece.layout.lanes[found.k].ref;
    return {
        kind: 'lane', wayID: found.piece.wayID, ref,
        from: ref.direction === 'backward' ? end : start, to: ref.direction === 'backward' ? start : end
    };
}

const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/**
 * A run's line on screen: along the lane driven into, moving over to the lane left by (a lane change) in its
 * middle stretch; where its lanes are not drawn (a short link inside a junction), along where the lane would be, and
 * only failing that along the road's own line.
 */
function runLine(run: LaneRun, graph: iD.Graph, piecesByWay: Map<string, RoadPiece[]>, project: (loc: Vec2) => Vec2,
    visuals?: Map<string, WayVisual>): Vec2[] {
    const way = graph.entity(run.wayID) as osmWay;
    const pieces = piecesByWay.get(run.wayID) ?? [];
    const forward = run.from <= run.to;
    const orient = (line: Vec2[]) => (forward ? line : line.slice().reverse()).map(project);
    // (in the way's direction, as the drawn lanes' centres are)
    const undrawn = (ref: LaneRef) => laneLine(way, graph, visuals?.get(run.wayID), ref, Math.min(run.from, run.to), Math.max(run.from, run.to));
    const enter = laneCentre(pieces, way, run.from, run.to, run.enter) ?? undrawn(run.enter);
    if (!enter) {
        const [lo, hi] = forward ? [run.from, run.to] : [run.to, run.from];
        return orient(way.nodes.slice(lo, hi + 1).map(id => (graph.entity(id) as osmNode).loc));
    }
    const a = orient(enter);
    const leaveLine = sameRef(run.enter, run.leave) ? null
        : laneCentre(pieces, way, run.from, run.to, run.leave) ?? undrawn(run.leave);
    if (!leaveLine) return a;
    const b = orient(leaveLine);
    const [la, lb] = [polylineLength(a), polylineLength(b)];
    const count = Math.max(8, a.length * 2);
    return Array.from({ length: count + 1 }, (_, i) => {
        const f = i / count;
        const p = pointAlong(a, f * la).point;
        const q = pointAlong(b, f * lb).point;
        const w = smooth((f - 0.25) / 0.5);
        return [p[0] + (q[0] - p[0]) * w, p[1] + (q[1] - p[1]) * w] as Vec2;
    });
}

const direction = (line: Vec2[], atEnd: boolean): Vec2 => {
    const [p, q] = atEnd ? [line[line.length - 2], line[line.length - 1]] : [line[0], line[1]];
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [(q[0] - p[0]) / d, (q[1] - p[1]) / d];
};

/**
 * Where a route's line goes on from `end` (travelling along `tangent`) into `line`. Where the next road's lanes begin
 * behind the lane driven in by (a slip lane joining a road beyond the road's own node, a link starting at the node
 * before the approach lane ends), the line joins the road further on, within a few lane widths of its start: at the
 * first point a turn reaches without doubling back, and on a turn, on to where it rounds evenly, so it curves into
 * the road as driven rather than looping back.
 */
export function joinInto(end: Vec2, tangent: Vec2, line: Vec2[]): Vec2[] {
    const total = polylineLength(line);
    const reach = Math.min(total / 2, Math.hypot(line[0][0] - end[0], line[0][1] - end[1]) * 2.5);
    const steps = 24;
    let found = -1;
    for (let i = 0; i <= steps; i++) {
        const s = reach * i / steps;
        const { point, direction: along } = pointAlong(line, s);
        const d: Vec2 = [point[0] - end[0], point[1] - end[1]];
        const cross = tangent[0] * along[1] - tangent[1] * along[0];
        // (a U-turn bends round however its ends lie)
        if (tangent[0] * along[0] + tangent[1] * along[1] < -0.7) return i ? slicePolyline(line, s, total) : line;
        if (Math.abs(cross) <= 0.1) {
            // straight on, or a step sideways: not behind the lane left
            if (d[0] * tangent[0] + d[1] * tangent[1] >= 0) return i ? slicePolyline(line, s, total) : line;
            continue;
        }
        // a turn: the two directions of travel meet ahead of the lane left and before the lane joined
        const ahead = (d[0] * along[1] - d[1] * along[0]) / cross;
        const behind = (tangent[0] * d[1] - tangent[1] * d[0]) / cross;
        if (ahead < 0 || behind < 0) {
            if (found >= 0) break;
            continue;
        }
        if (!i) return line;
        found = i;
        if (behind >= ahead) break;
    }
    return found > 0 ? slicePolyline(line, reach * found / steps, total) : line;
}

/** How far along a line its point nearest `p` is */
function nearestAlong(line: Vec2[], p: Vec2): number {
    let best = { d: Infinity, s: 0 };
    let walked = 0;
    for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]];
        const seg: Vec2 = [b[0] - a[0], b[1] - a[1]];
        const l = Math.hypot(seg[0], seg[1]);
        const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * seg[0] + (p[1] - a[1]) * seg[1]) / (l * l))) : 0;
        const d = Math.hypot(a[0] + seg[0] * t - p[0], a[1] + seg[1] * t - p[1]);
        if (d < best.d) best = { d, s: walked + l * t };
        walked += l;
    }
    return best.s;
}

/**
 * Where a route carries straight on into a road whose lane starts beside the lane it leaves (a road gaining lanes,
 * a lane added on one side) or a little behind its end, the route eases across into that lane over the length of a
 * lane change, along the road, rather than stepping sideways at the node and folding back. `metre` is pixels to a
 * metre. Null where the next lane begins well ahead (across a junction), which is joined by a curve as before.
 */
export function easeInto(end: Vec2, tangent: Vec2, line: Vec2[], metre: number): Vec2[] | null {
    const total = polylineLength(line);
    if (line.length < 2 || total <= 0) return null;
    const start = pointAlong(line, 0).direction;
    // the next lane starts ahead of the end by more than a metre or so: a gap across a junction
    if ((line[0][0] - end[0]) * start[0] + (line[0][1] - end[1]) * start[1] > Math.max(metre * 1.5, 2)) return null;
    // not heading the same way (a turn): joined by a curve
    if (tangent[0] * start[0] + tangent[1] * start[1] < Math.cos(Math.PI / 12)) return null;
    const from = Math.min(nearestAlong(line, end), total / 2);
    const rest = slicePolyline(line, from, total);
    const offset: Vec2 = [end[0] - rest[0][0], end[1] - rest[0][1]];
    const sideways = Math.hypot(offset[0], offset[1]);
    if (sideways < 0.5) return [end, ...rest.slice(1)];
    // a lane change taper: about ten times as long as the step across, at least 12 m, within the road's first 80 %
    const restLength = polylineLength(rest);
    const taper = Math.min(restLength * 0.8, Math.max(sideways * 10, metre * 12));
    const steps = Math.max(8, Math.ceil(taper / 6));
    const eased: Vec2[] = [];
    for (let i = 0; i <= steps; i++) {
        const s = taper * i / steps;
        const p = pointAlong(rest, s).point;
        const keep = 1 - smooth(s / taper);
        eased.push([p[0] + offset[0] * keep, p[1] + offset[1] * keep]);
    }
    // the rest of the road beyond the taper, as drawn
    const after = slicePolyline(rest, taper, restLength);
    return [...eased, ...after.slice(1)];
}

/** Whether a run is only along short links inside a junction (drawn as guide lines, not as a road) */
function insideJunction(run: LaneRun, graph: iD.Graph, piecesByWay: Map<string, RoadPiece[]>, inner: Set<RoadPiece>): boolean {
    const way = graph.hasEntity(run.wayID) as osmWay | undefined;
    if (!way) return false;
    const [lo, hi] = run.from < run.to ? [run.from, run.to] : [run.to, run.from];
    const within = (piecesByWay.get(run.wayID) ?? []).filter(piece => {
        const [start, end] = pieceSpan(piece, way);
        return start >= lo && end <= hi && start >= 0 && end >= 0;
    });
    return within.length > 0 && within.every(piece => inner.has(piece));
}

interface Heading {
    point: Vec2;
    tangent: Vec2;
}

/** Into a lane's line from where a route is (`from`): eased across where it carries straight on, else by a curve */
function joinLine(from: Heading, line: Vec2[], metre: number): Vec2[] {
    const eased = easeInto(from.point, from.tangent, line, metre);
    if (eased) return eased;
    const joined = joinInto(from.point, from.tangent, line);
    return [...junctionRules.curve(from, { point: joined[0], tangent: direction(joined, false) }).slice(0, -1), ...joined];
}

/**
 * A whole route on screen: its runs, joined through each junction by a curve from lane to lane. A run only along
 * a junction's inner links (between the two halves of a dual carriageway) is left out, so the curve goes straight
 * from the lane driven in by to the lane driven out by, as the turn is driven, not via the links' middle. Where the
 * route may also be driven in other lanes along a stretch (two turn lanes side by side), a branch runs into each of
 * them from where the route was, and on to where the route goes on from that stretch.
 */
function routeLine(route: Route, graph: iD.Graph, piecesByWay: Map<string, RoadPiece[]>, project: (loc: Vec2) => Vec2,
    inner: Set<RoadPiece>, visuals?: Map<string, WayVisual>, turns: Map<string, LaneTurn> = new Map()): { line: Vec2[]; branches: Vec2[][] } {
    let out: Vec2[] = [];
    let previous: LaneRun | null = null;
    // where the route was before each run, and where its line starts along it
    const before = new Map<number, Heading>();
    const starts = new Map<number, Heading>();
    let lastLength = 0;
    // pixels to a metre here
    const first = graph.hasEntity(route.runs[0]?.wayID) as osmWay | undefined;
    const at = first && (graph.entity(first.first()) as osmNode).loc;
    const metre = at ? Math.hypot(...sub(project([at[0], at[1] + 1e-5]), project(at))) / 1.1132 : 0;
    route.runs.forEach((run, i) => {
        // (unless the junction has a line for the turn into it: a link the junction's lanes are drawn into)
        const into = previous ? turns.has(turnKey(previous, run, graph)) : false;
        if (i > 0 && i < route.runs.length - 1 && !into && insideJunction(run, graph, piecesByWay, inner)) return;
        let line = runLine(run, graph, piecesByWay, project, visuals);
        if (line.length < 2) return;
        const length = polylineLength(line);
        if (out.length >= 2) before.set(i, { point: out[out.length - 1], tangent: direction(out, true) });
        // a junction's own line from the lane left to the lane entered (its guide lines' middle): the route leaves its
        // lane where that line starts and joins the next where it ends, so it turns across the junction as driven
        const turn = previous && out.length >= 2 ? turns.get(turnKey(previous, run, graph)) : undefined;
        previous = run;
        if (turn && out.length >= 2) {
            const across = turn.line.map(project);
            out = slicePolyline(out, 0, Math.max(0, nearestAlong(out, across[0])));
            const from = nearestAlong(line, across[across.length - 1]);
            line = from < length - 0.5 ? slicePolyline(line, from, length) : [];
            out.push(...across);
            if (line.length >= 2) {
                starts.set(i, { point: line[0], tangent: direction(line, false) });
                out.push(...line.slice(1));
            }
            lastLength = length;
            return;
        }
        if (out.length >= 2) {
            // lanes drawn right up to the node (the links of a junction with islands, a fork): a turn there rounds
            // the corner over the last few metres before it and the first after, as it is driven, rather than
            // running to the corner and turning on the spot
            const [end, tangent, start] = [out[out.length - 1], direction(out, true), direction(line, false)];
            // straight on into lanes beside or just behind the lane left (where a road gains a lane): eased across
            const eased = easeInto(end, tangent, line, metre);
            if (eased) {
                starts.set(i, { point: eased[0], tangent: direction(eased, false) });
                out.push(...eased.slice(1));
                lastLength = length;
                return;
            }
            const turn = Math.acos(Math.max(-1, Math.min(1, tangent[0] * start[0] + tangent[1] * start[1])));
            const gap = Math.hypot(line[0][0] - end[0], line[0][1] - end[1]);
            const cut = Math.min(lastLength / 2, length / 2, metre * 6 * Math.tan(Math.min(turn, 2) / 2));
            if (turn > Math.PI / 9 && turn < Math.PI * 0.8 && gap < cut && cut > 2) {
                out = slicePolyline(out, 0, polylineLength(out) - cut);
                line = slicePolyline(line, cut, length);
            }
            line = joinInto(out[out.length - 1], direction(out, true), line);
            const join = junctionRules.curve(
                { point: out[out.length - 1], tangent: direction(out, true) },
                { point: line[0], tangent: direction(line, false) });
            out.push(...join.slice(1, -1));
        }
        starts.set(i, { point: line[0], tangent: direction(line, false) });
        out.push(...line);
        lastLength = length;
    });

    const branches: Vec2[][] = [];
    route.runs.forEach((run, i) => {
        const from = before.get(i);
        if (!run.also?.length || !from || !starts.has(i)) return;
        // where the route goes on from: the next run drawn
        const next = [...starts.keys()].filter(k => k > i).sort((a, b) => a - b)[0];
        for (const lanes of run.also) {
            const line = runLine({ ...run, ...lanes, also: undefined }, graph, piecesByWay, project, visuals);
            if (line.length < 2) continue;
            const branch = joinLine(from, line, metre);
            const on = next !== undefined ? starts.get(next) : undefined;
            if (on) branch.push(...junctionRules.curve({ point: branch[branch.length - 1], tangent: direction(branch, true) }, on).slice(1));
            branches.push(branch);
        }
    });
    return { line: out, branches };
}

/** The key of a lane's turn into another's at the node between two runs of a route (see LaneTurn) */
function turnKey(from: LaneRun, to: LaneRun, graph: iD.Graph): string {
    const node = (graph.entity(to.wayID) as osmWay).nodes[to.from];
    return `${node}|${from.wayID}|${from.leave.direction}|${from.leave.index}|${to.wayID}|${to.enter.direction}|${to.enter.index}`;
}

const pathOf = (line: Vec2[]) => line.length < 2 ? '' : 'M' + line.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L');

/** An arrowhead at the end of a line, `size` pixels long */
function arrowhead(line: Vec2[], size: number): string {
    if (line.length < 2) return '';
    const tip = line[line.length - 1];
    const d = direction(line, true);
    const n: Vec2 = [-d[1], d[0]];
    const base: Vec2 = [tip[0] - d[0] * size, tip[1] - d[1] * size];
    const w = size * 0.55;
    return `M${tip[0].toFixed(1)},${tip[1].toFixed(1)}L${(base[0] + n[0] * w).toFixed(1)},${(base[1] + n[1] * w).toFixed(1)}` +
        `L${(base[0] - n[0] * w).toFixed(1)},${(base[1] - n[1] * w).toFixed(1)}Z`;
}

interface Shape {
    key: string;
    cls: string;
    d: string;
    colour?: string;
    title?: string;
}

/**
 * The Routing tool's drawing: the routes from the lane under the pointer (or pinned) in their colours, numbered
 * at their ends as in the panel, the lanes leading into it dashed, ways the vehicle may not take as red stubs;
 * or the paths someone walking can reach, dotted, with the crossings they use.
 */
export function drawRoutes(group: Group, context: iD.Context, pieces: RoadPiece[], project: (loc: Vec2) => Vec2,
    inner: Set<RoadPiece> = new Set(), visuals?: Map<string, WayVisual>, laneTurns: LaneTurn[] = []) {
    const routing = laneRouting(context);
    const graph = context.graph();
    const found = routing.active() ? routesFor(graph, routing.focus(), routing.profile()) : null;
    const shapes: Shape[] = [];
    const labels: { key: string; at: Vec2; text: string; colour: string }[] = [];

    if (found?.kind === 'lane') {
        const piecesByWay = new Map<string, RoadPiece[]>();
        for (const piece of pieces) piecesByWay.set(piece.wayID, [...(piecesByWay.get(piece.wayID) ?? []), piece]);
        for (const list of piecesByWay.values()) list.sort((a, b) => a.index - b.index);

        const { result } = found;
        const turns = new Map(laneTurns.map(t => [
            `${t.nodeID}|${t.from.wayID}|${t.from.direction}|${t.from.index}|${t.to.wayID}|${t.to.direction}|${t.to.index}`, t
        ]));
        const drawn = result.routes.map(route => routeLine(route, graph, piecesByWay, project, inner, visuals, turns));
        const lines = drawn.map(d => d.line);
        // the lanes leading in, dashed, ending where the lane starts
        result.incoming.forEach((route, i) => {
            const line = runLine(route.runs[0], graph, piecesByWay, project, visuals);
            const start = lines[0]?.[0];
            if (start && line.length >= 2) {
                const join = junctionRules.curve({ point: line[line.length - 1], tangent: direction(line, true) },
                    { point: start, tangent: lines[0].length > 1 ? direction(lines[0], false) : direction(line, true) });
                line.push(...join.slice(1));
            }
            shapes.push({ key: `in-${i}`, cls: 'route-incoming', d: pathOf(line) });
        });
        // each route under its colour, the last drawn first so route 1 is on top where they share a road
        for (let i = lines.length - 1; i >= 0; i--) {
            const colour = routeColours[i % routeColours.length];
            // the other lanes it may be driven in, under it
            drawn[i].branches.forEach((branch, b) => {
                shapes.push({ key: `casing-${i}-${b}`, cls: 'route-casing', d: pathOf(branch) });
                shapes.push({ key: `route-${i}-${b}`, cls: 'route-line', d: pathOf(branch), colour });
            });
            shapes.push({ key: `casing-${i}`, cls: 'route-casing', d: pathOf(lines[i]) });
            shapes.push({ key: `route-${i}`, cls: 'route-line', d: pathOf(lines[i]), colour });
            shapes.push({ key: `head-${i}`, cls: 'route-head', d: arrowhead(lines[i], 11), colour });
            const end = lines[i][lines[i].length - 1];
            if (end) labels.push({ key: `n-${i}`, at: end, text: String(i + 1), colour });
        }
        // the lane itself
        const start = result.routes[0] ? runLine(result.routes[0].runs[0], graph, piecesByWay, project, visuals) : [];
        shapes.push({ key: 'start', cls: 'route-start', d: pathOf(start) });
        result.blocked.forEach((b, i) => {
            const stub = [project(b.at), project(b.toward)];
            shapes.push({ key: `blocked-${i}`, cls: 'route-blocked', d: pathOf(stub), title: b.reason.replace(/_/g, ' ') });
            const end = stub[1];
            shapes.push({
                key: `blocked-end-${i}`, cls: 'route-blocked-end', title: b.reason.replace(/_/g, ' '),
                d: `M${(end[0] - 6).toFixed(1)},${end[1].toFixed(1)}a6,6 0 1,0 12,0a6,6 0 1,0 -12,0M${(end[0] - 3.5).toFixed(1)},${end[1].toFixed(1)}h7`
            });
        });
    } else if (found?.kind === 'walk') {
        const { result } = found;
        result.segments.forEach((segment, i) => {
            const line = segment.points.map(project);
            shapes.push({ key: `walk-casing-${i}`, cls: 'walk-casing', d: pathOf(line) });
            shapes.push({ key: `walk-${i}`, cls: i === 0 ? 'walk-start' : 'walk-line', d: pathOf(line) });
        });
        result.crossings.forEach((loc, i) => {
            const p = project(loc);
            shapes.push({ key: `crossing-${i}`, cls: 'walk-crossing', d: `M${(p[0] - 5).toFixed(1)},${p[1].toFixed(1)}a5,5 0 1,0 10,0a5,5 0 1,0 -10,0` });
        });
    }

    const paths = group.selectAll<SVGPathElement, Shape>('path').data(shapes, d => d.key);
    paths.exit().remove();
    const entered = paths.enter().append('path');
    entered.append('title');
    entered.merge(paths)
        .each(attrChanged('class', d => `route ${d.cls}`))
        .each(attrChanged('d', d => d.d))
        .style('stroke', d => (d.colour && d.cls === 'route-line' ? d.colour : null))
        .style('fill', d => (d.colour && d.cls === 'route-head' ? d.colour : null))
        .order()
        .select('title').text(d => d.title ?? '');

    const badges = group.selectAll<SVGGElement, typeof labels[number]>('g.route-number').data(labels, d => d.key);
    badges.exit().remove();
    const badge = badges.enter().append('g').each(attrChanged('class', 'route-number'));
    badge.append('circle').each(attrChanged('r', 9));
    badge.append('text').attr('dy', '0.35em').attr('text-anchor', 'middle');
    badge.merge(badges)
        .each(attrChanged('transform', d => `translate(${d.at[0].toFixed(1)},${(d.at[1] - 16).toFixed(1)})`))
        .call(g => g.select('circle').style('fill', d => d.colour))
        .call(g => g.select('text').text(d => d.text));
}
