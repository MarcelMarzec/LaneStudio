/*
 * The ten checks of plan v3 ("Proving it"), on a Drawing of one test junction. Each counts what it checked (lanes,
 * joins, approaches…) near the junction, within `radius` metres of its centre, and how many of those fail. Check 10
 * compares drawings of the same data (see sameDrawing and changedOutside); run.ts works those out.
 */
import { intersection } from 'polyclip-ts';
import type { Drawing, DrawnRoad, Vec } from './drawing';
import {
    angleBetween, boxesMeet, boxOf, depthInside, directionAt, dist, distOutside, distToLine, dot, inBox, len, lineLength,
    pointInPolygon, resample, ringArea, scale, selfCrossing, sub, turnFrom, unit, type Box
} from './drawing';

export interface CheckResult {
    check: number;
    /** how many things were checked */
    units: number;
    failed: number;
    /** the first few failures, to look at */
    examples: string[];
    /** where every failure is, in metres from the centre (for the pictures) */
    marks: { at: Vec; why: string }[];
}

export const checkNames: Record<number, string> = {
    1: 'Lane shapes are simple polygons, and lanes of one road never overlap',
    2: 'No gap over 0.1 m between pieces of a lane, or between a road and its junction',
    3: 'Lane edges run on smoothly across way joins: no kink over 2° beyond the ways\' own bend',
    4: 'Every lane arriving at a junction has a movement; every lane leaving is fed, or starts as an added lane',
    5: 'Movements from one approach never cross',
    6: 'Movements stay inside the surface, with turns a car can drive: none crosses itself, turns back or turns tighter than a 4 m radius',
    7: 'Stop and give-way lines are square to their approach within 5° and span only its lanes',
    8: 'No lane line or arrow inside a junction',
    9: 'Every arrow has a movement, and every movement follows a drawn connector or lane',
    10: 'The same data gives the same drawing, and an edit changes only what it touches',
    14: 'Every arrow has a successor in the lane graph',
    15: 'Every drawn lane can be driven: something leads into it and it leads on',
    16: 'Every arrow has a route: the router drives from the approach to the exit the arrow points to, through the junction',
    17: 'Every arrow\'s route can be driven lane by lane: the lane graph leads along it',
    18: 'Guidance picks the lanes whose arrows point to the turn, no more and no fewer'
};

const EXAMPLES = 5;
class Tally {
    units = 0;
    failed = 0;
    examples: string[] = [];
    marks: { at: Vec; why: string }[] = [];
    constructor(readonly check: number) {}
    pass() {
        this.units++;
    }
    fail(why: string, at: Vec = [0, 0]) {
        this.units++;
        this.failed++;
        if (this.examples.length < EXAMPLES) this.examples.push(why);
        this.marks.push({ at, why });
    }
    result(): CheckResult {
        return { check: this.check, units: this.units, failed: this.failed, examples: this.examples, marks: this.marks };
    }
}

const near = (p: Vec, radius: number) => len(p) <= radius;
const fixed = (v: number) => v.toFixed(2);

/** the roads ending at a node: which end, and the road */
function endsAt(drawing: Drawing) {
    const ends = new Map<string, { road: DrawnRoad; atEnd: boolean }[]>();
    for (const road of drawing.roads) {
        if (road.inJunction || road.from === road.to) continue;
        for (const [node, atEnd] of [[road.from, false], [road.to, true]] as const) {
            if (!ends.has(node)) ends.set(node, []);
            ends.get(node)!.push({ road, atEnd });
        }
    }
    return ends;
}
const endPoint = (line: Vec[], atEnd: boolean) => line[atEnd ? line.length - 1 : 0];
const centroid = (ring: Vec[]): Vec => scale(ring.reduce((s, p) => [s[0] + p[0], s[1] + p[1]] as Vec, [0, 0]), 1 / ring.length);
/** the middle of a lane's end, between the edges either side of it */
const laneEnd = (road: DrawnRoad, k: number, atEnd: boolean): Vec => {
    const a = road.edges[k] ?? road.edges[0];
    const b = road.edges[k + 1] ?? road.edges[road.edges.length - 1];
    return scale([endPoint(a, atEnd)[0] + endPoint(b, atEnd)[0], endPoint(a, atEnd)[1] + endPoint(b, atEnd)[1]], 0.5);
};

function regions(drawing: Drawing) {
    const regionOf = new Map<string, string>();
    for (const junction of drawing.junctions) junction.nodes.forEach(n => regionOf.set(n, junction.id));
    return regionOf;
}
const junctionNear = (drawing: Drawing, nodes: string[], radius: number) =>
    nodes.some(n => { const p = drawing.nodes.get(n); return p && near(p, radius); });

/** the joins: nodes outside junctions where exactly two roads meet end to end */
function joins(drawing: Drawing, radius: number) {
    const regionOf = regions(drawing);
    const out: { node: string; a: { road: DrawnRoad; atEnd: boolean }; b: { road: DrawnRoad; atEnd: boolean } }[] = [];
    for (const [node, ends] of endsAt(drawing)) {
        const p = drawing.nodes.get(node);
        if (ends.length !== 2 || regionOf.has(node) || !p || !near(p, radius)) continue;
        out.push({ node, a: ends[0], b: ends[1] });
    }
    return out;
}

/* ---------- 1. simple lanes that never overlap ---------- */

function overlapArea(a: Vec[], b: Vec[]) {
    const closed = (ring: Vec[]) => [[...ring, ring[0]].map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000] as [number, number])];
    try {
        return intersection(closed(a), closed(b)).reduce((sum, polygon) =>
            sum + ringArea(polygon[0] as Vec[]) - polygon.slice(1).reduce((s, hole) => s + ringArea(hole as Vec[]), 0), 0);
    } catch {
        return 0;
    }
}

export function simpleLanes(drawing: Drawing, radius: number): CheckResult {
    const tally = new Tally(1);
    const byWay = new Map<string, DrawnRoad[]>();
    for (const road of drawing.roads) byWay.set(road.way, [...(byWay.get(road.way) ?? []), road]);
    for (const road of drawing.roads) {
        if (road.inJunction || !near(road.middle, radius)) continue;
        const others = (byWay.get(road.way) ?? []).filter(r => !r.inJunction);
        road.lanes.forEach((lane, k) => {
            if (lane.polygon.length < 3) return;
            if (selfCrossing(lane.polygon)) return tally.fail(`${road.id} lane ${k}: its outline crosses itself`, centroid(lane.polygon));
            const box = boxOf(lane.polygon);
            for (const other of others) {
                for (let j = 0; j < other.lanes.length; j++) {
                    if (other === road && j === k) continue;
                    const polygon = other.lanes[j].polygon;
                    if (polygon.length < 3 || !boxesMeet(box, boxOf(polygon))) continue;
                    const area = overlapArea(lane.polygon, polygon);
                    if (area > 0.5) return tally.fail(`${road.id} lane ${k} overlaps ${other.id} lane ${j} by ${fixed(area)} m²`, centroid(lane.polygon));
                }
            }
            tally.pass();
        });
    }
    return tally.result();
}

/* ---------- 2. no gaps ---------- */

const lanesOf = (roads: DrawnRoad[]) => roads.flatMap(r => r.lanes.map(l => l.polygon)).filter(ring => ring.length > 2);

/** how far the worst of 9 points across a road's end (kerb to kerb) is from the nearest of some surfaces */
function endGap(road: DrawnRoad, atEnd: boolean, surface: Vec[][]): { gap: number; at: Vec } {
    const left = endPoint(road.edges[0], atEnd);
    const right = endPoint(road.edges[road.edges.length - 1], atEnd);
    const rings = surface.map(ring => ({ ring, box: boxOf(ring) }));
    let gap = 0;
    let at = left;
    for (let i = 0; i <= 8; i++) {
        const q: Vec = [left[0] + (right[0] - left[0]) * i / 8, left[1] + (right[1] - left[1]) * i / 8];
        let d = Infinity;
        for (const { ring, box } of rings) {
            // (a ring further off than the best so far can't be nearer)
            if (q[0] < box.minX - d || q[0] > box.maxX + d || q[1] < box.minY - d || q[1] > box.maxY + d) continue;
            d = Math.min(d, distOutside(q, ring));
            if (d === 0) break;
        }
        if (d > gap) [gap, at] = [d, q];
    }
    return { gap, at };
}

/** `junctions`: false to leave out the part between a road and its junction (the engine draws no junctions in phase 2) */
export function noGaps(drawing: Drawing, radius: number, junctions = true): CheckResult {
    const tally = new Tally(2);
    // between two roads meeting end to end: the narrower end lies wholly on the other road (a road widening or
    // narrowing at a join steps out, which is no gap)
    for (const { node, a, b } of joins(drawing, radius)) {
        const one = endGap(a.road, a.atEnd, lanesOf([b.road]));
        const other = endGap(b.road, b.atEnd, lanesOf([a.road]));
        const { gap, at } = one.gap <= other.gap ? one : other;
        if (gap > 0.1) tally.fail(`${a.road.id} and ${b.road.id} at ${node}: ${fixed(gap)} m apart`, at);
        else tally.pass();
    }
    // between a road and its junction: the road's end lies on the junction's surface (its polygons, or the roads
    // meeting there, where a road runs on through it)
    const regionOf = regions(drawing);
    for (const junction of junctions ? drawing.junctions : []) {
        if (!junctionNear(drawing, junction.nodes, radius)) continue;
        const here = drawing.roads.filter(r => r.inJunction || regionOf.get(r.from) === junction.id || regionOf.get(r.to) === junction.id);
        for (const road of here) {
            if (road.inJunction) continue;
            const surface = [...junction.polygons, ...lanesOf(here.filter(r => r !== road))];
            for (const atEnd of [false, true]) {
                if (regionOf.get(atEnd ? road.to : road.from) !== junction.id) continue;
                const { gap, at } = endGap(road, atEnd, surface);
                if (gap > 0.1) tally.fail(`${road.id} at ${junction.id}: ${fixed(gap)} m from the junction`, at);
                else tally.pass();
            }
        }
    }
    return tally.result();
}

/* ---------- 3. no kinks across joins ---------- */

/** check 3 measured at the join itself: the lines' first pieces either side, however short */
export const AT_THE_JOIN = 1e-6;

/**
 * `reach`: how far either side of the join the lines' directions are taken, 2 m for today's mitred corners. The
 * engine's lines curve round a bend at a join, and an inner edge turns faster than the middle, so over any reach its
 * direction drifts from the middle's on a perfectly smooth curve: it is measured `AT_THE_JOIN`.
 */
export function smoothJoins(drawing: Drawing, radius: number, reach = 2): CheckResult {
    const tally = new Tally(3);
    for (const { node, a, b } of joins(drawing, radius)) {
        // a's line carrying on out past the node, b's line leading away from it: the turn between them
        const bend = (la: Vec[], lb: Vec[]) => turnFrom(
            a.atEnd ? directionAt(la, true, reach) : scale(directionAt(la, false, reach), -1),
            b.atEnd ? scale(directionAt(lb, true, reach), -1) : directionAt(lb, false, reach));
        // the ways themselves may bend at the node: an edge is kinked by how much more (or less) it turns than they do
        const ways = bend(a.road.centre, b.road.centre);
        let worst = 0;
        for (const edge of a.road.edges) {
            const p = endPoint(edge, a.atEnd);
            const match = b.road.edges.map(e => ({ e, d: dist(p, endPoint(e, b.atEnd)) })).sort((x, y) => x.d - y.d)[0];
            if (!match || match.d > 0.5) continue;
            const turn = Math.abs(bend(edge, match.e) - ways);
            worst = Math.max(worst, Math.min(turn, 360 - turn));
        }
        if (worst > 2) tally.fail(`${a.road.id} into ${b.road.id} at ${node}: a ${worst.toFixed(1)}° kink`, drawing.nodes.get(node));
        else tally.pass();
    }
    return tally.result();
}

/* ---------- 4. every lane in and out of a junction is used ---------- */

/** the lanes arriving at and leaving each junction near the centre, from the roads ending there */
export function junctionEnds(drawing: Drawing, radius: number) {
    const regionOf = regions(drawing);
    const out: { junction: string; road: DrawnRoad; atEnd: boolean; arriving: number[]; leaving: number[] }[] = [];
    for (const junction of drawing.junctions) {
        if (!junctionNear(drawing, junction.nodes, radius)) continue;
        for (const road of drawing.roads) {
            if (road.inJunction) continue;
            const atStart = regionOf.get(road.from) === junction.id;
            const atEnd = regionOf.get(road.to) === junction.id;
            if (atStart === atEnd) continue;   // not here, or both ends here
            const arriving: number[] = [];
            const leaving: number[] = [];
            road.lanes.forEach((lane, k) => {
                if (lane.travel === 'both' || lane.kind === 'pedestrian') return;
                const towards = (lane.travel === 'forward') === atEnd;
                (towards ? arriving : leaving).push(k);
            });
            out.push({ junction: junction.id, road, atEnd, arriving, leaving });
        }
    }
    return out;
}

export function lanesUsed(drawing: Drawing, radius: number): CheckResult {
    const tally = new Tally(4);
    const from = new Set(drawing.movements.map(m => `${m.junction}|${m.from.road}|${m.from.lane}`));
    const to = new Set(drawing.movements.map(m => `${m.junction}|${m.to.road}|${m.to.lane}`));
    for (const { junction, road, atEnd, arriving, leaving } of junctionEnds(drawing, radius)) {
        for (const k of arriving) {
            if (from.has(`${junction}|${road.id}|${k}`)) tally.pass();
            else tally.fail(`${road.id} lane ${k} into ${junction} leads nowhere`, laneEnd(road, k, atEnd));
        }
        const fed = leaving.filter(k => to.has(`${junction}|${road.id}|${k}`));
        const outer = [Math.min(...leaving), Math.max(...leaving)];
        for (const k of leaving) {
            // a lane no movement feeds is an added lane if it is on the outside and another lane beside it is fed
            if (fed.includes(k) || (fed.length && outer.includes(k))) tally.pass();
            else tally.fail(`${road.id} lane ${k} out of ${junction} is fed by nothing`, laneEnd(road, k, atEnd));
        }
    }
    return tally.result();
}

/* ---------- 5. movements from one approach never cross ---------- */

/** a line with `trim` metres cut off each end */
function trimmed(line: Vec[], trim: number): Vec[] {
    const total = lineLength(line);
    if (total <= trim * 2) return [];
    return resample(line, 0.5).filter((_, i, all) => i * 0.5 >= trim && (all.length - 1 - i) * 0.5 >= trim);
}
/** where two lines first cross, or null */
function linesCross(a: Vec[], b: Vec[]): Vec | null {
    if (a.length < 2 || b.length < 2 || !boxesMeet(boxOf(a), boxOf(b))) return null;
    for (let i = 1; i < a.length; i++) {
        for (let j = 1; j < b.length; j++) {
            const r = sub(a[i], a[i - 1]);
            const s = sub(b[j], b[j - 1]);
            const d = r[0] * s[1] - r[1] * s[0];
            if (Math.abs(d) < 1e-12) continue;
            const ca = sub(b[j - 1], a[i - 1]);
            const t = (ca[0] * s[1] - ca[1] * s[0]) / d;
            const u = (ca[0] * r[1] - ca[1] * r[0]) / d;
            if (t > 0 && t < 1 && u > 0 && u < 1) return [a[i - 1][0] + r[0] * t, a[i - 1][1] + r[1] * t];
        }
    }
    return null;
}

export function noCrossings(drawing: Drawing, radius: number): CheckResult {
    const tally = new Tally(5);
    const approaches = new Map<string, typeof drawing.movements>();
    for (const m of drawing.movements) {
        const junction = drawing.junctions.find(j => j.id === m.junction);
        if (!junction || !junctionNear(drawing, junction.nodes, radius)) continue;
        const key = `${m.junction}|${m.from.road}`;
        approaches.set(key, [...(approaches.get(key) ?? []), m]);
    }
    for (const [key, moves] of approaches) {
        if (new Set(moves.map(m => m.from.lane)).size < 2) continue;
        const lines = moves.map(m => trimmed(m.line, 1));
        let crossed = '';
        let at: Vec = [0, 0];
        for (let i = 0; i < moves.length && !crossed; i++) {
            for (let j = i + 1; j < moves.length && !crossed; j++) {
                const hit = moves[i].from.lane !== moves[j].from.lane && linesCross(lines[i], lines[j]);
                if (hit) {
                    crossed = `${key}: lane ${moves[i].from.lane} to ${moves[i].to.road} crosses lane ${moves[j].from.lane} to ${moves[j].to.road}`;
                    at = hit;
                }
            }
        }
        if (crossed) tally.fail(crossed, at);
        else tally.pass();
    }
    return tally.result();
}

/* ---------- 6. movements inside the surface, drivable ---------- */

/** the radius of the circle through three points (Infinity for a straight line) */
function circleRadius(a: Vec, b: Vec, c: Vec) {
    const area2 = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    return area2 < 1e-9 ? Infinity : (dist(a, b) * dist(b, c) * dist(a, c)) / (2 * area2);
}

/** the tightest radius a car's path can turn on, at the lane's middle, in metres */
export const TURNING_RADIUS = 4;

/** where an open line first crosses itself (segments not next to each other), or null */
export function lineCrossesItself(line: Vec[]): Vec | null {
    for (let i = 1; i < line.length; i++) {
        for (let j = i + 2; j < line.length; j++) {
            const hit = linesCross([line[i - 1], line[i]], [line[j - 1], line[j]]);
            if (hit) return hit;
        }
    }
    return null;
}

/** how far along a line `turnsBack` looks for a hook, in metres */
const HOOK_M = 15;

/**
 * Where a line turns back on its heading, or null: over any stretch of it up to 15 m long, heading more than 100° away
 * from both the stretch's start and its end. A turn that bends one way, even a U-turn, never heads more than 90° from
 * both; a hook or a loop does. (Over a longer stretch a movement may rightly head every way, round a roundabout.)
 */
export function turnsBack(line: Vec[]): Vec | null {
    const even = resample(line, 0.5);
    const headings = even.slice(1).map((p, i) => sub(p, even[i])).filter(h => len(h) > 1e-6);
    const span = HOOK_M / 0.5;
    for (let i = 0; i < headings.length - 1; i++) {
        const last = Math.min(headings.length - 1, i + span);
        const [start, end] = [headings[i], headings[last]];
        for (let k = i + 1; k < last; k++) {
            if (Math.min(angleBetween(headings[k], start), angleBetween(headings[k], end)) > 100) return even[k + 1];
        }
        if (last === headings.length - 1) break;
    }
    return null;
}

export function drivableMovements(drawing: Drawing, radius: number): CheckResult {
    const tally = new Tally(6);
    const surfaces: { ring: Vec[]; box: Box }[] = [
        ...drawing.junctions.flatMap(j => j.polygons),
        ...drawing.roads.flatMap(r => r.lanes.map(l => l.polygon))
    ].filter(ring => ring.length > 2).map(ring => ({ ring, box: boxOf(ring, 0.25) }));
    const onSurface = (p: Vec) => surfaces.some(s => p[0] >= s.box.minX && p[0] <= s.box.maxX && p[1] >= s.box.minY && p[1] <= s.box.maxY &&
        distOutside(p, s.ring) <= 0.25);
    for (const m of drawing.movements) {
        const junction = drawing.junctions.find(j => j.id === m.junction);
        if (!junction || !junctionNear(drawing, junction.nodes, radius)) continue;
        const points = trimmed(m.line, 0.5);
        const off = points.filter(p => !onSurface(p));
        const outside = off.length * 0.5;
        const even = resample(m.line, 1);
        let tightest = Infinity;
        let bend = even[0];
        for (let i = 2; i < even.length - 2; i++) {
            const r = circleRadius(even[i - 2], even[i], even[i + 2]);
            if (r < tightest) [tightest, bend] = [r, even[i]];
        }
        const name = `${m.from.road} lane ${m.from.lane} to ${m.to.road} lane ${m.to.lane}`;
        const loop = lineCrossesItself(even);
        const back = turnsBack(m.line);
        if (outside > 1) tally.fail(`${name}: ${fixed(outside)} m off the road`, off[Math.floor(off.length / 2)]);
        else if (loop) tally.fail(`${name}: crosses itself`, loop);
        else if (back) tally.fail(`${name}: turns back on its heading`, back);
        else if (tightest < TURNING_RADIUS) tally.fail(`${name}: turns on a ${fixed(tightest)} m radius`, bend);
        else tally.pass();
    }
    return tally.result();
}

/** movements whose lines fold: cross themselves or turn back on their heading (plan step 3c: no hooks or loops) */
export function foldedMovements(drawing: Drawing, radius: number): CheckResult {
    const tally = new Tally(12);
    for (const m of drawing.movements) {
        const junction = drawing.junctions.find(j => j.id === m.junction);
        if (!junction || !junctionNear(drawing, junction.nodes, radius)) continue;
        const fold = lineCrossesItself(resample(m.line, 1)) ?? turnsBack(m.line);
        if (fold) tally.fail(`${m.from.road} lane ${m.from.lane} to ${m.to.road} lane ${m.to.lane} folds`, fold);
        else tally.pass();
    }
    return tally.result();
}

/* ---------- 7. square stop lines across their own lanes ---------- */

export function squareStopLines(drawing: Drawing, radius: number): CheckResult {
    const tally = new Tally(7);
    for (const stop of drawing.stopLines) {
        const [a, b] = [stop.line[0], stop.line[stop.line.length - 1]];
        const mid: Vec = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        if (!near(mid, radius) || dist(a, b) < 0.5) continue;
        // its road runs through its node (a stop line may be on a link between traffic islands, drawn over the junction),
        // and is measured where the line crosses it (a stop line may stand back from its node, where the road bends)
        const road = drawing.roads.filter(r => r.nodes.includes(stop.node) && r.centre.length > 1)
            .map(r => ({ r, skew: Math.abs(90 - angleBetween(sub(b, a), directionNear(r.centre, nearestOn(r.centre, mid), 3))) }))
            .sort((x, y) => x.skew - y.skew)[0];
        if (!road) {
            tally.fail(`${stop.id}: not on a road`, mid);
            continue;
        }
        // the road's lanes across it, as offsets to the left of its line where the stop line crosses it (or at its end
        // nearest the stop line, where a road is pulled back from its junction)
        const node = nearestOn(road.r.centre, mid);
        const along = unit(directionNear(road.r.centre, node, 3));
        const left: Vec = [-along[1], along[0]];
        const offset = (p: Vec) => dot(sub(p, node), left);
        const sides = road.r.edges.map(edge => offset(nearestOn(edge, node)));
        const lanes = road.r.lanes.map((lane, k) => ({ travel: lane.travel, from: Math.min(sides[k], sides[k + 1]), to: Math.max(sides[k], sides[k + 1]) }));
        const [lo, hi] = [Math.min(offset(a), offset(b)), Math.max(offset(a), offset(b))];
        const crossed = lanes.map(l => Math.max(0, Math.min(hi, l.to) - Math.max(lo, l.from)));
        const travels = new Map<string, number>();
        lanes.forEach((l, k) => travels.set(l.travel, (travels.get(l.travel) ?? 0) + crossed[k]));
        const approach = [...travels].filter(([t]) => t !== 'both').sort((x, y) => y[1] - x[1])[0]?.[0];
        const own = lanes.map((l, k) => k).filter(k => lanes[k].travel === approach);
        const others = lanes.map((l, k) => k).filter(k => lanes[k].travel !== approach && lanes[k].travel !== 'both' && crossed[k] > 0.3);
        const covered = lanes.reduce((sum, l, k) => sum + (l.travel === approach || l.travel === 'both' ? crossed[k] : 0), 0);
        const name = `${stop.id} on ${road.r.id}`;
        if (road.skew > 5) tally.fail(`${name}: ${road.skew.toFixed(1)}° off square`, mid);
        else if (others.length) tally.fail(`${name}: crosses lanes the other way`, mid);
        else if (covered < 0.9 * (hi - lo)) tally.fail(`${name}: ${fixed(hi - lo - covered)} m beyond its lanes`, mid);
        else if (own.some(k => crossed[k] < Math.min(0.5, lanes[k].to - lanes[k].from))) tally.fail(`${name}: misses a lane`, mid);
        else tally.pass();
    }
    return tally.result();
}

/** the point on a line nearest `p` */
function nearestOn(line: Vec[], p: Vec): Vec {
    let best: Vec = line[0];
    let bestD = Infinity;
    for (let i = 1; i < line.length; i++) {
        const [u, v] = [line[i - 1], line[i]];
        const uv = sub(v, u);
        const l2 = dot(uv, uv);
        const t = l2 ? Math.max(0, Math.min(1, dot(sub(p, u), uv) / l2)) : 0;
        const q: Vec = [u[0] + uv[0] * t, u[1] + uv[1] * t];
        if (dist(p, q) < bestD) [best, bestD] = [q, dist(p, q)];
    }
    return best;
}

/** a line's direction round the point on it nearest `p`: from `reach` metres before it to `reach` metres after */
export function directionNear(line: Vec[], p: Vec, reach: number): Vec {
    const lengths = [0];
    for (let i = 1; i < line.length; i++) lengths.push(lengths[i - 1] + dist(line[i - 1], line[i]));
    let best = { d: Infinity, s: 0 };
    for (let i = 1; i < line.length; i++) {
        const [u, v] = [line[i - 1], line[i]];
        const l = lengths[i] - lengths[i - 1];
        const t = l ? Math.max(0, Math.min(1, ((p[0] - u[0]) * (v[0] - u[0]) + (p[1] - u[1]) * (v[1] - u[1])) / (l * l))) : 0;
        const d = dist(p, [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t]);
        if (d < best.d) best = { d, s: lengths[i - 1] + t * l };
    }
    const pointAt = (s: number): Vec => {
        const clamped = Math.max(0, Math.min(lengths[lengths.length - 1], s));
        let i = 1;
        while (i < line.length - 1 && lengths[i] < clamped) i++;
        const l = lengths[i] - lengths[i - 1];
        const t = l ? (clamped - lengths[i - 1]) / l : 0;
        return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t];
    };
    return sub(pointAt(best.s + reach), pointAt(best.s - reach));
}

/* ---------- 8. no paint inside junctions ---------- */

export function clearJunctions(drawing: Drawing, radius: number): CheckResult {
    const tally = new Tally(8);
    const rings = drawing.junctions.flatMap(j => j.polygons).filter(r => r.length > 2).map(ring => ({ ring, box: boxOf(ring) }));
    const inside = (p: Vec) => rings.some(({ ring, box }) => p[0] >= box.minX && p[0] <= box.maxX && p[1] >= box.minY && p[1] <= box.maxY &&
        depthInside(p, ring) > 0.5);
    for (const road of drawing.roads) {
        if (road.inJunction || !near(road.middle, radius)) continue;
        const line = road.paint.map(l => resample(l, 1).find(inside)).find(Boolean);
        const arrow = road.arrows.find(a => inside(a.at));
        if (line) tally.fail(`${road.id}: a lane line runs into a junction`, line);
        else if (arrow) tally.fail(`${road.id}: an arrow in lane ${arrow.lane} is inside a junction`, arrow.at);
        else tally.pass();
    }
    return tally.result();
}

/* ---------- 9. arrows have movements, movements are drawn ---------- */

/** whether a turn of `angle` degrees (left positive) is what a `turn:lanes` value means; undefined for values not turns */
export function turnMatches(value: string, angle: number): boolean | undefined {
    const a = Math.abs(angle);
    const side = value.includes('left') ? angle > 0 : value.includes('right') ? angle < 0 : true;
    switch (value) {
        case 'through': return a <= 45;
        case 'slight_left': case 'slight_right': return side && a >= 5 && a <= 70;
        case 'left': case 'right': return side && a >= 20 && a <= 160;
        case 'sharp_left': case 'sharp_right': return side && a >= 90;
        case 'reverse': return a >= 120;
        default: return undefined;
    }
}

export function arrowsHaveMovements(drawing: Drawing, radius: number): CheckResult {
    const tally = new Tally(9);
    const byLane = new Map<string, typeof drawing.movements>();
    for (const m of drawing.movements) {
        const key = `${m.junction}|${m.from.road}|${m.from.lane}`;
        byLane.set(key, [...(byLane.get(key) ?? []), m]);
    }
    const byId = new Map(drawing.roads.map(r => [r.id, r]));
    for (const { junction, road, atEnd, arriving } of junctionEnds(drawing, radius)) {
        for (const k of arriving) {
            const moves = byLane.get(`${junction}|${road.id}|${k}`) ?? [];
            const angles = moves.map(m => turnFrom(directionAt(m.line, false, 5), directionAt(m.line, true, 5)));
            // on a roundabout's ring an arrow shows the way round as well as off: staying on the ring answers it
            const staysOnRing = road.onRing && moves.some(m => byId.get(m.to.road)?.onRing);
            for (const value of road.lanes[k].turns) {
                if (turnMatches(value, 0) === undefined) continue;   // not a turn (merge_to_left…)
                if (staysOnRing || angles.some(angle => turnMatches(value, angle))) tally.pass();
                else tally.fail(`${road.id} lane ${k} at ${junction}: no movement ${value.replace(/_/g, ' ')}`, laneEnd(road, k, atEnd));
            }
        }
    }
    const connectors = drawing.connectors.filter(c => c.length > 1).map(line => ({ line, box: boxOf(line, 2.5) }));
    // (along a lane, such as a link between traffic islands, the lane itself shows where it goes)
    const lanes = lanesOf(drawing.roads).map(ring => ({ ring, box: boxOf(ring) }));
    const shown = (p: Vec) => connectors.some(({ line, box }) => inBox(p, box) && distToLine(p, line) <= 2.5) ||
        lanes.some(({ ring, box }) => inBox(p, box) && pointInPolygon(p, ring));
    for (const m of drawing.movements) {
        const junction = drawing.junctions.find(j => j.id === m.junction);
        if (!junction || !junctionNear(drawing, junction.nodes, radius)) continue;
        const astray = trimmed(m.line, 1).find(p => !shown(p));
        if (!astray) tally.pass();
        else tally.fail(`${m.from.road} lane ${m.from.lane} to ${m.to.road} lane ${m.to.lane}: no line drawn where it goes`, astray);
    }
    return tally.result();
}

/* ---------- 10. the same drawing every time, edits kept to what they touch ---------- */

const rounded = (value: unknown): unknown => (typeof value === 'number' ? Math.round(value * 100) / 100
    : Array.isArray(value) ? value.map(rounded)
        : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rounded(v)])) : value);
const sign = (value: unknown) => JSON.stringify(rounded(value));

/** each road, junction and movement's shape to the centimetre, by id */
export function shapes(drawing: Drawing) {
    const out = new Map<string, string>();
    for (const road of drawing.roads) out.set(`road ${road.id}`, sign({ lanes: road.lanes.map(l => l.polygon), paint: road.paint }));
    for (const junction of drawing.junctions) out.set(`junction ${junction.id}`, sign(junction.polygons));
    drawing.movements.forEach(m => out.set(`movement ${m.junction} ${m.from.road}:${m.from.lane} ${m.to.road}:${m.to.lane}`, sign(m.line)));
    return out;
}

/** what differs between two drawings' shapes, by id */
export function differences(a: Map<string, string>, b: Map<string, string>) {
    return [...new Set([...a.keys(), ...b.keys()])].filter(key => a.get(key) !== b.get(key));
}

/**
 * Check 10: `again` is the same data drawn a second time, `edited` the drawing after an edit to `way` (whose nodes are
 * `nodes`); the edit may change that way's roads, the junctions on it and the roads ending at them, and nothing else
 */
export function steadyDrawing(first: Drawing, again: Drawing, edited: Drawing, way: string, nodes: string[]): CheckResult {
    const tally = new Tally(10);
    const before = shapes(first);
    const same = differences(before, shapes(again));
    if (same.length) tally.fail(`drawn twice, ${same.length} shapes differ: ${same[0]}`);
    else tally.pass();

    const regionOf = regions(first);
    const touched = new Set(nodes.map(n => regionOf.get(n) ?? n));
    const allowed = (key: string) => {
        const [kind, id, ...rest] = key.split(' ');
        if (kind === 'junction' || kind === 'movement') return touched.has(id) || (kind === 'movement' && rest.some(r => r.startsWith(`${way}:`)));
        const road = first.roads.find(r => r.id === id) ?? edited.roads.find(r => r.id === id);
        if (!road) return true;
        return road.way === way || touched.has(regionOf.get(road.from) ?? road.from) || touched.has(regionOf.get(road.to) ?? road.to);
    };
    const moved = differences(before, shapes(edited)).filter(key => !allowed(key));
    if (moved.length) tally.fail(`an edit to ${way} moved ${moved.length} shapes elsewhere: ${moved.slice(0, 3).join(', ')}`);
    else tally.pass();
    return tally.result();
}

/** checks 1 to 9 on one drawing */
export function runChecks(drawing: Drawing, radius: number): CheckResult[] {
    return [simpleLanes, noGaps, smoothJoins, lanesUsed, noCrossings, drivableMovements, squareStopLines, clearJunctions, arrowsHaveMovements]
        .map(check => check(drawing, radius));
}

