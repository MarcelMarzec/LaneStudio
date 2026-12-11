import { difference, union } from 'polyclip-ts';

import type { coreGraph } from '../../core/graph';
import type { Vec2 } from '../../geo/vector';
import type { NodeId, WayId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { isLaneRoad } from '../core/roads';
import {
    metricFrame, sub, add, scale, rightNormal, len, unit,
    dot, pointAlong, slicePolyline, offsetPolyline, filletEnds, cumulativeLengths, polylineLength, pointInPolygon, type MetricFrame
} from './frame';
import {
    hasPlacement as hasPlacementTags, laneLayout, laneWidthScale, parseWidth, placementJoinsNeighbours, stripOnCarriageway, type LaneLayout,
    type ParkingLayout, type RoadsideKind, type CycleDetail
} from './layout';
import { isTrafficIsland, type SurfaceGroup } from '../model/street_features';
import { hull, turningHead } from './turning_head';
import { parseTurn, parseConnectivity, type LaneDirection } from '../model';

// Longest distance a road is pulled back from a junction, in metres
const maxClearance = 30;
// How long a lane takes to appear or disappear where roads join, in metres
const taperLength = 25;
// Ways shorter than this are hard to see and get highlighted, in metres
export const shortWayLength = 8;
// one-way direction arrows: spacing along a lane, and how far they keep from junctions, in metres
const travelSpacing = 45;
const travelClearance = 15;
// turn arrows line up behind a stop line, give-way line or signals this close to the junction, in metres
const stopReach = 60;


/** One drawable stretch of a road between junctions, everything in lon/lat */
export interface RoadPiece {
    wayID: WayId;
    /**
     * where a lane of the road joined ends (or starts) in a V on boundary `k` (see ForkRun.gaps): the V's far side,
     * and the V itself, lane surface
     */
    runLines?: { k: number; line: Vec2[]; area?: Vec2[] }[];
    /** index of this piece along the way */
    index: number;
    layout: LaneLayout;
    carriageway: Vec2[];
    /** one polygon per lane, left to right looking along the way */
    lanes: Vec2[][];
    /** lane boundaries left to right: 0 is the left kerb, the last is the right kerb */
    boundaries: Vec2[][];
    /** lane centre lines, in the way's direction */
    centres: Vec2[][];
    /** for each lane boundary, two lines 0.12 m either side of it, for double markings (empty at the kerbs) */
    dividerSides: [Vec2[], Vec2[]][];
    /** `boundaries` as painted: kerbs and lane lines stop where side roads join a road that runs on */
    lines: Vec2[][];
    /** `dividerSides` as painted */
    lineSides: [Vec2[], Vec2[]][];
    /** where turn arrows go: a point on a lane and a point 1 m further in its direction of travel */
    arrows: LaneMark[];
    /** small arrows showing the direction of travel on one-way roads, clear of turn arrows and junctions */
    travel: LaneMark[];
    /** where lane labels go, one per lane in the middle of the piece */
    labels: LaneMark[];
    roadside: { side: 'left' | 'right'; kind: RoadsideKind; assumed: boolean; polygon: Vec2[]; parking?: ParkingLayout;
        cycle?: CycleDetail; surface?: SurfaceGroup; kerb?: string;
        /** how many of `polygon`'s points are its edge nearer the lanes (in the way's direction); the rest are its outer edge, back */
        split?: number }[];
    /** metres */
    length: number;
    /** whether this piece starts at the way's first node / ends at its last node */
    atWayStart: boolean;
    atWayEnd: boolean;
    /** the nodes the piece runs between */
    fromNode: string;
    toNode: string;
    /** the whole way is shorter than `shortWayLength`: easy to miss, so it is highlighted */
    short: boolean;
    /**
     * a ghost island: where a two-way road widens towards a centre turn lane on the road it joins, the hatched
     * opening between its two directions (see WayVisual.gapStart)
     */
    ghost?: Vec2[];
    /** a rounded end where the road stops with nothing joining it (a half circle of road beyond the node) */
    caps?: Vec2[][];
    /** the middle of the piece, for the short-way marker */
    middle: Vec2;
}

export interface LaneMark {
    /** lane index, left to right looking along the way */
    lane: number;
    loc: Vec2;
    ahead: Vec2;
}

export interface JunctionArea {
    nodeID: string;
    /** `flare`: where no traffic crosses the main road, only the widening mouth of a road, drawn as road */
    kind: 'junction' | 'flare';
    /** the box's edges between neighbouring roads, which are kerbs (`assumed` when a road's width is not tagged) */
    kerbs: { line: Vec2[]; assumed: boolean }[];
    /**
     * The box as one or more polygons, all wound the same way, to be filled as one shape: a merged
     * junction is its nodes' boxes and the short roads between them, so it follows curving roads
     */
    polygons: Vec2[][];
}

/** A line through a junction from the end of one lane to the start of another */
/**
 * A lane's way through a junction into the lane it leads to on another road, along their centres (lane end to lane
 * end, as guide lines run along their edges): the line a route through the junction follows (see junctionConnections)
 */
export interface LaneTurn {
    nodeID: string;
    from: { wayID: string; direction: LaneDirection; index: number };
    to: { wayID: string; direction: LaneDirection; index: number };
    /** [lon, lat] */
    line: Vec2[];
}

export interface JunctionConnection {
    key: string;
    nodeID: string;
    /** `relation`: from a type=connectivity relation; `guide`: worked out from turn lanes */
    kind: 'relation' | 'guide';
    optional: boolean;
    /** a guide worked out with no turn arrows to go by: where lanes probably lead */
    inferred?: boolean;
    line: Vec2[];
    /** for a relation: the roads it connects, from and to */
    ways?: [string, string];
}


/* ---------- drawing-only adjustments at way ends ---------- */

/** A lane that narrows to nothing at one end of a way (a lane added or dropped where roads join) */
interface Taper {
    /** lane index, left to right along the way */
    lane: number;
    /** metres */
    length: number;
    /**
     * which side of the lane moves in as it narrows (lanes are left to right along the way): an outer lane's
     * kerb; an inner lane's side away from the lanes of the other direction, so the centre line stays where it is
     */
    shift: 'left' | 'right';
}

/**
 * How a way is drawn shifted sideways at each end so its lanes line up with the road it continues,
 * and which lanes taper. Drawing only: tags are never changed.
 */
export interface WayVisual {
    start: number;
    end: number;
    /** lanes narrowing to nothing at the way's start and end (lanes added or dropped where roads join) */
    taperStart: Taper[];
    taperEnd: Taper[];
    /**
     * Shifts that fit the road into a mapped carriageway area, as (distance along the way, shift)
     * points in order; between points the shift is interpolated, beyond them it fades out.
     */
    fit?: [number, number][];
    /**
     * Lane widths fitted between kerb lines mapped either side (see fitToKerbs), as (distance along the way, scale)
     * points in order: every lane is that much wider or narrower about the lanes' middle; between points the scale is
     * interpolated, beyond them it eases back to 1
     */
    widths?: [number, number][];
    /**
     * A road running on out of another's lanes (see ForkRun) kept to the kerb lines beside it, as (distance along the
     * way, sideways move) points in order, applied after its runs (see runsAlongKerbs)
     */
    alongKerbs?: [number, number][];
    /**
     * Where a road alongside (see fitToKerbs) leaves this one off at each side, as (distance along the way, left,
     * right) offsets from its line, null where none: moving off a kerb never takes it past them
     */
    alongside?: [number, number | null, number | null][];
    /**
     * A ghost island at the way's start or end: the width its two directions part by there (the width of the centre
     * turn lane on the road it joins), opening over `gapLength` metres. The lanes either side of the centre widen
     * into it, and it is drawn hatched, so the road widens smoothly on both sides rather than stepping.
     */
    gapStart?: number;
    gapEnd?: number;
    /** painted areas the lanes part round (hatching or chevrons between lanes, or between two roads) */
    parts?: LanePart[];
    /**
     * A slip road lined up with the lane it leaves or joins, as (distance along the way, shift) points: the shift its
     * lane needs at the junction, less as its way draws away from the main road, so it follows the main road's edge
     * until it has room of its own (nothing beyond the points)
     */
    bends?: [number, number][];
    /** stretches of road where a side's roadside strips give way (the main road's hard shoulder beside a slip lane) */
    squeeze?: { side: 'left' | 'right'; from: number; to: number }[];
    /**
     * at a fork, or where it meets a wider road end to end, the way's lanes running on out of the other road's (see
     * ForkRun): at most one at each end
     */
    runs?: ForkRun[];
}

/**
 * A way's lanes running on out of another road's lanes (or into them) at one of its ends: there its lane boundaries
 * are where the other road's are, and they run in straight lines to its own lanes `length` metres on, so the lanes
 * and kerbs flow on unbroken. A branch of a fork (see alignFork) starts on the end of the lanes it carries on from;
 * the narrower of two roads meeting end to end (see joinRun) takes the wider one's kerbs and lane lines.
 */
export interface ForkRun {
    atStart: boolean;
    length: number;
    /** the lane boundaries at the end, as offsets from the way's line (right positive, in way order); null: its own */
    edges: (number | null)[];
    /**
     * lanes of the other road with none here, ending (or starting) on a boundary: at the end its two sides are this far
     * apart, either side of its offset in `edges`, closing in a V to nothing `length` metres on
     */
    gaps?: { edge: number; width: number }[];
    /** at a fork, the direction the way's line carries on in beyond its end there, its end cut along the stem's end */
    cut?: Vec2;
    /**
     * metres the run holds whole before it eases out (over the rest of `length`): a fork's two-way branch only carrying
     * on the stem's lanes, set off its own line, stays where they are as a join's shift does
     */
    hold?: number;
    /**
     * the other road's lane lines that end (or begin) inside one of this road's lanes: each runs from where it is at
     * the end (`at`, an offset from the way's line) to the middle of that lane (two lanes merging into it, or one
     * splitting in two) or to one of its boundaries (a lane added beside it), `length` metres on
     */
    lines?: { at: number; lane?: number; edge?: number }[];
    /**
     * a run kept to the kerbs beside it (see keepRunsToKerbs) eases in its offsets, not as it is drawn (see curveRuns):
     * it leaves the other road's lanes at twice a straight run's slope and comes onto the way's own lanes with none,
     * (its weight the square of a straight run's), so the kerbs are kept to along the lanes as they are drawn
     */
    eased?: boolean;
}

/** How far a run still holds at distance `s` along a way: 1 at the end it is at, nothing `length` metres on */
const runWeight = (run: ForkRun, s: number, total: number) => {
    const d = run.atStart ? s : total - s;
    if (!run.hold) return Math.max(0, 1 - d / run.length) ** (run.eased ? 2 : 1);
    // (a held run stays whole, then eases out as a join's shift does)
    return d <= run.hold ? 1 : 1 - smooth((d - run.hold) / Math.max(1, run.length - run.hold));
};

/**
 * Whether a slip road's bends (see bendAlong) reach a way's end: a way merging at one end may still run on out of a
 * fork at its other (Carholme Road, Lincoln, w1262519355)
 */
const bentAt = (visual: WayVisual, atStart: boolean) => {
    const bends = visual.bends;
    if (!bends?.length) return false;
    return Math.abs((atStart ? bends[0] : bends[bends.length - 1])[1]) > 0.005;
};

/** The run at a way's end at a node, if any */
const runAt = (visual: WayVisual | undefined, atStart: boolean) => visual?.runs?.find(r => r.atStart === atStart);

/**
 * A painted area the lanes may not drive on, lying between lanes or beside the road (wiki: Key:road_marking,
 * `road_marking=restriction`; `area:highway=prohibited`). Lanes either side of it move apart, so none runs over it.
 */
export interface LanePart {
    /**
     * the lane boundary it lies on: one between lanes (the lanes part round it), 0 beyond the left kerb or the lane
     * count beyond the right (the road moves away from it, as where a slip road leaves past chevrons)
     */
    edge: number;
    /** (distance along the way, the area's left side, its right side), offsets from the way's line (right positive) */
    samples: [number, number, number][];
    /**
     * How the lanes move for it, as (distance along the way, a, b) points, smoothed so they never move sideways more
     * than 1 m in 12 (see `smoothMoves`): beside the road, `a` is how far the road moves away from the area (less than
     * 0: in towards it); between lanes, `a` and `b` are how far the lanes left and right of it move apart
     */
    moves: [number, number, number][];
}

/** Tags of an area the lanes part round (a closed way or a multipolygon): hatching or chevrons painted on the road */
export function isLanePartArea(tags: Record<string, string>): boolean {
    return tags.road_marking === 'restriction' || tags.road_marking === 'hatched' || tags.road_marking === 'gore_chevron' ||
        tags['area:highway'] === 'prohibited';
}

/**
 * What a feature the lanes keep to is: hatching painted on the road (see isLanePartArea), a traffic island, a kerb
 * (`barrier=kerb`), a barrier built along the road (a guard rail, a jersey barrier, railings…), a boundary beside it
 * (a wall, a fence or a hedge, usually along the property line behind the pavement) or a pedestrian area
 * (`highway=pedestrian` or `footway` with `area=yes`, `area:highway=pedestrian` or `footway`) or street parking mapped
 * as an area (`amenity=parking` with `parking=street_side`, a bay beside the road, or `parking=lane`, on its edge:
 * wiki Tag:parking=street_side, Key:parking). Null for none.
 */
export type LanePartKind = 'painted' | 'island' | 'kerb' | 'barrier' | 'boundary' | 'pedestrian' | 'parking';
const roadBarriers = new Set(['guard_rail', 'jersey_barrier', 'cable_barrier', 'railing', 'handrail', 'bollard_row']);
const boundaries = new Set(['wall', 'fence', 'retaining_wall', 'hedge', 'city_wall']);
export function lanePartKind(tags: Record<string, string>): LanePartKind | null {
    if (isLanePartArea(tags)) return 'painted';
    if (isTrafficIsland(tags)) return 'island';
    if (tags.barrier === 'kerb') return 'kerb';
    if (roadBarriers.has(tags.barrier)) return 'barrier';
    if (boundaries.has(tags.barrier)) return 'boundary';
    if (((tags.highway === 'pedestrian' || tags.highway === 'footway') && tags.area === 'yes') ||
        tags['area:highway'] === 'pedestrian' || tags['area:highway'] === 'footway') return 'pedestrian';
    if (tags.amenity === 'parking' && (tags.parking === 'street_side' || tags.parking === 'lane')) return 'parking';
    return null;
}

/** Whether a feature is one the lanes keep to (see lanePartKind): an area, or a kerb or barrier mapped as a line */
export function isLanePart(entity: { type: string; tags: Record<string, string> }): boolean {
    const kind = lanePartKind(entity.tags);
    if (!kind) return false;
    if (entity.type === 'relation') return entity.tags.type === 'multipolygon';
    if (entity.type !== 'way') return false;
    return (entity as unknown as osmWay).isClosed() || kind === 'kerb' || kind === 'barrier' || kind === 'boundary';
}

// a kerb or barrier mapped as a line is taken as a band this wide along it
const lineBand = 0.3;

// how far the lanes may run over a wall, a fence or a hedge before they move off it, in metres: one is mapped along the
// property line, often a metre or so out, and a road's width is often a guess from its lanes, so a boundary cutting
// into the lanes by less than this says the road is drawn a little wide, not that it bends round it (moving the
// road for each one would make it wobble along a street of them)
const boundarySlack = 1.5;

// how far past a painted area's end its lanes come back together, in metres
const partFade = 8;

// a road standing off from a painted area beside it is pulled in to meet it by up to this much, less as the gap
// grows to `partReach` (beyond that the area is not its own)
const partPull = 4;
const partReach = 6;
// past a painted area's ends, a road pulled in to meet it eases back over this many metres
const pullFade = 30;

/**
 * A painted area's sides at distance `s` along the way, and how much of it is there (1 along it, falling to 0 over
 * `partFade` past its ends), or null where it is not beside the lanes
 */
function partSidesAt(part: LanePart, s: number, fadeLength = partFade, shrink = true): [number, number, number] | null {
    const samples = part.samples;
    const first = samples[0];
    const last = samples[samples.length - 1];
    const fade = (sample: [number, number, number], d: number): [number, number, number] | null => {
        if (d >= fadeLength) return null;
        const middle = (sample[1] + sample[2]) / 2;
        const k = 1 - d / fadeLength;
        // (smoothly, so a road pulled in eases out rather than bending)
        if (!shrink) return [sample[1], sample[2], k * k * (3 - 2 * k)];
        return [middle + (sample[1] - middle) * k, middle + (sample[2] - middle) * k, k];
    };
    if (s <= first[0]) return fade(first, first[0] - s);
    if (s >= last[0]) return fade(last, s - last[0]);
    const i = samples.findIndex(p => p[0] >= s);
    const [s0, l0, r0] = samples[i - 1];
    const [s1, l1, r1] = samples[i];
    // the area is not there between samples far apart (it lies beside another part of the road)
    if (s1 - s0 > 6) return null;
    const t = s1 > s0 ? (s - s0) / (s1 - s0) : 0;
    return [l0 + (l1 - l0) * t, r0 + (r1 - r0) * t, 1];
}

// the steepest a road or its lanes move sideways for a painted area: 1 m in this many
const moveTaper = 12;

/**
 * A move wanted at points along a road, smoothed so it changes by at most 1 m in `moveTaper` and never by less than
 * wanted where the road must clear something: each point's move, falling away at that rate either side of it (the
 * greatest push, else the strongest pull, at each place), so beyond the points it falls to nothing. Given at the area's points, and every 2 m beyond them to where it has gone.
 */
function smoothMoves(wanted: [number, number][], total: number): [number, number][] {
    if (!wanted.length) return [];
    const first = wanted[0][0];
    const last = wanted[wanted.length - 1][0];
    const reach = Math.max(...wanted.map(w => Math.abs(w[1]))) * moveTaper + 2;
    const out: [number, number][] = [];
    // at the area's own points, and every 2 m beyond its ends
    const before = Array.from({ length: Math.ceil(reach / 2) }, (_, i) => first - reach + i * 2).filter(at => at >= 0 && at < first);
    const after = Array.from({ length: Math.ceil(reach / 2) }, (_, i) => last + (i + 1) * 2).filter(at => at <= total);
    // and at the way's ends where the move has not gone by then, so it holds to the end rather than stopping short
    // (Carholme Road, Lincoln, w779342245, ending at a crossing beside a traffic island)
    if (first > 0 && first - reach < 0 && before[0] !== 0) before.unshift(0);
    if (last < total && last + reach > total && after[after.length - 1] !== total) after.push(total);
    for (const s of [...before, ...wanted.map(w => w[0]), ...after]) {
        // a push (clearing the area) falls away from each point at the taper's rate, the greatest winning; so does
        // a pull (meeting it), the strongest winning; a push wins over a pull
        let push = 0;
        let pull = 0;
        for (const [at, value] of wanted) {
            const fall = Math.abs(s - at) / moveTaper;
            if (value > 0) push = Math.max(push, value - fall);
            else pull = Math.min(pull, value + fall);
        }
        out.push([s, push > 0 ? push : pull]);
    }
    return out.map(([s, v]) => [s, Math.abs(v) < 0.005 ? 0 : v]);
}

// how far a push off a kerb holds the lanes where the kerb then stands off (a layby, a bus bay, parking bays), and keeps
// them from being pulled in to it, in metres; pulls further off come back over as far again
const laybyReach = 40;

/**
 * A road's moves for the kerbs and areas on one side, as one: each part's are worked out on their own, and where one
 * pushes the lanes off a kerb cutting in and the next pulls them in to a kerb standing off just beyond (a layby, a bus
 * bay, parking bays: Apakov Passage, Moscow, w1169101425 beside its parking), the lanes would step from one to the
 * other. Instead the push holds across a kerb standing off within `laybyReach`, and pulls that near a push are left
 * out, so the lanes run straight past the bay; the side's moves are then smoothed as one and given to its first part. Pulls
 * further from a push come back over `laybyReach` again.
 */
function steadySides(parts: LanePart[], wanted: Map<LanePart, [number, number][]>, n: number, total: number, step: number) {
    for (const edge of new Set([0, n])) {
        const side = parts.filter(part => part.edge === edge && wanted.has(part));
        const raw = side.flatMap(part => wanted.get(part)!).sort((x, y) => x[0] - y[0]);
        const pushes = raw.filter(w => w[1] > 0.05);
        const pulls = raw.filter(w => w[1] < 0);
        if (!pushes.length || !pulls.length) continue;
        const out: [number, number][] = raw.filter(w => w[1] > 0);
        // a run of points from one move to another, every `step` metres
        const fill = (from: [number, number], to: [number, number]) => {
            const span = to[0] - from[0];
            for (let t = 0; t <= span; t += step) out.push([from[0] + t, from[1] + (to[1] - from[1]) * (span ? t / span : 0)]);
        };
        for (const [s, v] of pulls) {
            const before = pushes.filter(p => p[0] <= s && s - p[0] <= laybyReach).pop();
            const after = pushes.find(p => p[0] >= s && p[0] - s <= laybyReach);
            if (before || after) {
                // held where the kerb last cut in (between two, from one to the other), and across the stretch between
                const level = before && after ? before[1] + (after[1] - before[1]) * (s - before[0]) / Math.max(0.01, after[0] - before[0])
                    : (before ?? after)![1];
                if (before) fill(before, [s, level]);
                if (after) fill([s, level], after);
                out.push([s, level]);
                continue;
            }
            const far = Math.min(...pushes.map(p => Math.abs(p[0] - s)));
            out.push([s, v * smooth((far - laybyReach) / laybyReach)]);
        }
        // (one point at each place: the greatest push there, else the strongest pull)
        const at = new Map<number, number>();
        for (const [s, v] of out) {
            const key = Math.round(s * 100) / 100;
            const had = at.get(key);
            if (had === undefined || (v > 0 ? v > had : had <= 0 && v < had)) at.set(key, v);
        }
        const moves = smoothMoves([...at].filter(w => Math.abs(w[1]) > 0.005).sort((x, y) => x[0] - y[0]), total);
        side.forEach((part, k) => { part.moves = k === 0 ? moves.map(([at, a]): [number, number, number] => [at, a, 0]) : []; });
    }
}

/** A part's moves at distance `s` along the way (nothing outside them) */
function movesAt(part: LanePart, s: number): [number, number] {
    const moves = part.moves;
    // (a way's end, summed from its pieces, can land a hair past its last move)
    if (!moves.length || s < moves[0][0] - 1e-6 || s > moves[moves.length - 1][0] + 1e-6) return [0, 0];
    if (s >= moves[moves.length - 1][0]) return [moves[moves.length - 1][1], moves[moves.length - 1][2]];
    const i = moves.findIndex(m => m[0] >= s);
    if (i <= 0) return [moves[0][1], moves[0][2]];
    const [s0, a0, b0] = moves[i - 1];
    const [s1, a1, b1] = moves[i];
    const t = s1 > s0 ? (s - s0) / (s1 - s0) : 0;
    return [a0 + (a1 - a0) * t, b0 + (b1 - b0) * t];
}

/** How far a road is moved towards a painted area beside it that stands `gap` metres off its kerb */
function pullTowards(gap: number): number {
    if (gap <= 0) return 0;
    if (gap <= partPull) return gap;
    return Math.max(0, partPull * (partReach - gap) / (partReach - partPull));
}

// how far along a road a ghost island opens, in metres
const gapLength = 40;

/** The ghost island's width at distance `s` along a way: full at the end it is for, nothing `gapLength` before */
export function gapAt(visual: WayVisual, s: number, total: number): number {
    const length = Math.min(gapLength, total * 0.45);
    if (length <= 0) return 0;
    return (visual.gapStart ?? 0) * Math.max(0, 1 - s / length) + (visual.gapEnd ?? 0) * Math.max(0, 1 - (total - s) / length);
}

/** The edge between a two-way road's directions (an index into its edges), or -1 on a one-way road */
function centreEdge(layout: LaneLayout): number {
    for (let e = 1; e < layout.lanes.length; e++) {
        const before = layout.lanes[e - 1].ref.direction;
        const after = layout.lanes[e].ref.direction;
        if (before !== after && before !== 'both_ways' && after !== 'both_ways') return e;
    }
    return -1;
}

const noVisual: WayVisual = { start: 0, end: 0, taperStart: [], taperEnd: [] };

// the most a road is shifted to line its lanes up with the road it joins, in metres (one lane)
const maxJoinShift = 3.5;

// a shift needed at a join holds this far along the way, then fades out over `offsetFade`, in metres
const offsetHold = 30;
const offsetFade = 50;

const smooth = (x: number) => {
    const r = Math.max(0, Math.min(1, x));
    return r * r * (3 - 2 * r);
};

/** A value from (distance, value) points in order: interpolated between them, 0 beyond them */
function along(points: [number, number][] | undefined, s: number): number {
    if (!points?.length || s < points[0][0] || s > points[points.length - 1][0]) return 0;
    const i = points.findIndex(p => p[0] >= s);
    if (i <= 0) return points[0][1];
    const [s0, v0] = points[i - 1];
    const [s1, v1] = points[i];
    return v0 + (v1 - v0) * (s1 > s0 ? (s - s0) / (s1 - s0) : 0);
}

/** The drawing-only sideways shift of a way at distance `s` along it */
export function visualShift(visual: WayVisual, s: number, total: number): number {
    let shift = along(visual.bends, s);
    if (total >= 2 * (offsetHold + offsetFade)) {
        // long ways: each end's shift holds near its join, then fades, so the middle is not moved
        const weight = (d: number) => 1 - smooth((d - offsetHold) / offsetFade);
        shift += visual.start * weight(s) + visual.end * weight(total - s);
    } else {
        // short ways: change from one end's shift to the other's over the middle
        const ramp = Math.min(total, taperLength * 2);
        shift += visual.start + (visual.end - visual.start) * (ramp > 0 ? smooth((s - (total - ramp) / 2) / ramp) : 0);
    }

    const fit = visual.fit;
    if (fit?.length) {
        const first = fit[0];
        const last = fit[fit.length - 1];
        if (s <= first[0]) shift += first[1] * (1 - smooth((first[0] - s) / taperLength));
        else if (s >= last[0]) shift += last[1] * (1 - smooth((s - last[0]) / taperLength));
        else {
            const i = fit.findIndex(p => p[0] >= s);
            const [s0, v0] = fit[i - 1];
            const [s1, v1] = fit[i];
            shift += v0 + (v1 - v0) * (s1 > s0 ? (s - s0) / (s1 - s0) : 0);
        }
    }
    return shift;
}


/* Per-entity caches. iD entities are immutable, so an unchanged entity means unchanged input. */

const layoutCache = new WeakMap<osmWay, { layout: LaneLayout; scale: number }>();

export function cachedLayout(way: osmWay, graph: coreGraph): LaneLayout {
    const cached = layoutCache.get(way);
    const scale = laneWidthScale();
    // transitions depend on their neighbours, so they are not cached; the Lane width setting changes every layout
    if (cached && cached.scale === scale && !placementJoinsNeighbours(way.tags)) return cached.layout;
    const layout = laneLayout(way, graph);
    layoutCache.set(way, { layout, scale });
    return layout;
}


function lineLocs(way: osmWay, graph: coreGraph): Vec2[] {
    return way.nodes.map(id => (graph.entity(id) as osmNode).loc);
}

/**
 * Distances along a way to each of its nodes, in metres, measured as its drawing is (in the frame of its first node):
 * `edgesAt` and the shifts in a WayVisual take these, and a frame centred elsewhere measures the way a little longer
 * or shorter, which would put its end past the shifts that hold to it
 */
export function distancesAlong(way: osmWay, graph: coreGraph): number[] {
    const frame = metricFrame((graph.entity(way.first()) as osmNode).loc);
    return cumulativeLengths(lineLocs(way, graph).map(frame.toMetres));
}


/**
 * The middle of the roundabout a ring way is part of: the average of the nodes of all the ring's ways (a ring
 * is often split into many short ways where roads join it, so one way's own nodes may all lie to one side)
 */
function ringMiddle(way: osmWay, graph: coreGraph): Vec2 {
    const ways = new Set<osmWay>([way]);
    const queue = [way];
    while (queue.length && ways.size < 64) {
        const current = queue.shift()!;
        for (const id of [current.first(), current.last()]) {
            for (const next of graph.parentWays(graph.entity(id)) as osmWay[]) {
                if (ways.has(next) || !isRing(next)) continue;
                ways.add(next);
                queue.push(next);
            }
        }
    }
    const nodes = new Set([...ways].flatMap(w => w.nodes));
    const locs = [...nodes].map(id => (graph.entity(id) as osmNode).loc);
    return scale(locs.reduce((sum, p) => add(sum, p), [0, 0] as Vec2), 1 / locs.length);
}

/**
 * Lane boundary offsets from the way line at distance `s` along it (right positive): the layout's
 * edges, its placement shift, the drawing-only shift and any tapering outer lane.
 */
export function edgesAt(layout: LaneLayout, visual: WayVisual, s: number, total: number): number[] {
    return edgesAndGapsAt(layout, visual, s, total).edges;
}

/**
 * A lane's centre line between two of a way's nodes (`from` before or after `to`, in the order travelled), where it
 * is drawn (its shifts and runs), as [lon, lat]; for a route over a link whose lanes are not drawn (a short link
 * inside a junction), so the route keeps to its lane rather than to the road's middle. Null for no such lane.
 */
export function laneLine(way: osmWay, graph: coreGraph, visual: WayVisual | undefined, ref: { direction: LaneDirection; index: number },
    from: number, to: number): Vec2[] | null {
    const layout = cachedLayout(way, graph);
    const k = layout.lanes.findIndex(l => l.ref.direction === ref.direction && l.ref.index === ref.index);
    if (k < 0) return null;
    const frame = metricFrame((graph.entity(way.first()) as osmNode).loc);
    const points = lineLocs(way, graph).map(frame.toMetres);
    const cumulative = cumulativeLengths(points);
    const total = cumulative[cumulative.length - 1];
    const [lo, hi] = from < to ? [from, to] : [to, from];
    const [a, b] = [cumulative[Math.max(0, lo)] ?? 0, cumulative[Math.min(points.length - 1, hi)] ?? total];
    if (!(b > a)) return null;
    // every metre or so, and at the way's own bends
    const steps = Math.max(1, Math.ceil(b - a));
    const distances = [...Array.from({ length: steps + 1 }, (_, i) => a + (b - a) * i / steps), ...cumulative.filter(s => s > a && s < b)]
        .sort((x, y) => x - y);
    const line = distances.map(s => {
        const { point, direction } = pointAlong(points, s);
        const edges = edgesAt(layout, visual ?? noVisual, s, total);
        return add(point, scale(rightNormal(direction), (edges[k] + edges[k + 1]) / 2));
    });
    return toLocs(frame, from < to ? line : line.reverse());
}

/**
 * `edgesAt`, and the gaps the lanes leave round painted areas between them: the lane left of boundary `edge`
 * ends at `left`, the lane right of it starts at `right` (offsets from the way line)
 */
export function edgesAndGapsAt(layout: LaneLayout, visual: WayVisual, s: number, total: number):
    { edges: number[]; gaps: { edge: number; left: number; right: number; run?: boolean }[]; room: { left?: number; right?: number } } {
    const t = total > 0 ? s / total : 0;
    const shift = layout.shiftStart + (layout.shiftEnd - layout.shiftStart) * t + visualShift(visual, s, total);
    const edges = layout.edges.slice();
    const n = layout.lanes.length;

    // lanes widening or narrowing evenly from one end of the way to the other, about the carriageway's middle
    if (layout.widthsAlong) {
        const { start, end } = layout.widthsAlong;
        const deltas = layout.lanes.map((lane, i) => start[i] + (end[i] - start[i]) * t - lane.width);
        const grown = deltas.reduce((sum, d) => sum + d, 0);
        let before = 0;
        for (let e = 0; e <= n; e++) {
            edges[e] += before - grown / 2;
            if (e < n) before += deltas[e];
        }
    }

    // lanes narrowed or widened to fit between the kerbs, about their middle
    scaleAboutMiddle(edges, widthScale(visual.widths, s));

    // each tapering lane loses (1 - f) of its width, its moving side and every edge beyond it coming in
    const factors = new Map<number, { f: number; side: 'left' | 'right' }>();
    const taper = (spec: Taper, f: number) => {
        const k = Math.max(0, Math.min(1, f));
        if (k < (factors.get(spec.lane)?.f ?? 1)) factors.set(spec.lane, { f: k, side: spec.shift });
    };
    for (const spec of visual.taperStart) taper(spec, s / spec.length);
    for (const spec of visual.taperEnd) taper(spec, (total - s) / spec.length);
    for (const [k, { f, side }] of factors) {
        if (k >= n) continue;
        const lost = layout.lanes[k].width * (1 - f);
        if (side === 'left') for (let e = 0; e <= k; e++) edges[e] += lost;
        else for (let e = k + 1; e <= n; e++) edges[e] -= lost;
    }
    // a ghost island: the two directions part about the centre (the lanes beside it widen; the island covers that)
    const gap = gapAt(visual, s, total);
    const c = gap > 0 ? centreEdge(layout) : -1;
    if (c > 0) {
        for (let e = 0; e < c; e++) edges[e] -= gap / 2;
        for (let e = c + 1; e <= n; e++) edges[e] += gap / 2;
    }
    // painted areas: the lanes either side part round one between them; a road moves away from one beside it
    const gaps: { edge: number; left: number; right: number; run?: boolean }[] = [];
    // the room beside a kerb before a painted area there, which the roadside (a hard shoulder) squeezes into; and
    // beside a slip lane, none (the strips come back over 16 m either side)
    const room: { left?: number; right?: number } = {};
    for (const { side, from, to } of visual.squeeze ?? []) {
        const outside = s < from ? from - s : s > to ? s - to : 0;
        room[side] = Math.min(room[side] ?? Infinity, outside * 0.25);
    }
    // areas next to each other (or one drawn as several) overlap where each fades: the strongest move at each place
    // wins rather than their sum, so the lanes move once
    const side = { left: { push: 0, pull: 0 }, right: { push: 0, pull: 0 } };
    const between = new Map<number, [number, number]>();
    const areaEdges: { left: boolean; at: number; fade: number }[] = [];
    for (const part of visual.parts ?? []) {
        const k = part.edge;
        const [a, b] = movesAt(part, s);
        // the area's edge held past its ends, for the roadside giving way to it
        const sides = partSidesAt(part, s, pullFade, false);
        if (k <= 0 || k >= n) {
            // away from an area over the lanes, or in to meet one standing off (its edge is the road's edge)
            const moves = side[k <= 0 ? 'left' : 'right'];
            if (a > 0) moves.push = Math.max(moves.push, a);
            else moves.pull = Math.min(moves.pull, a);
            if (!sides) continue;
            // the area's near edge, for the room left beside the kerb once the road has moved
            areaEdges.push({ left: k <= 0, at: (k <= 0 ? sides[1] : sides[0]) - shift, fade: sides[2] });
        } else {
            const [pushLeft, pushRight] = between.get(k) ?? [0, 0];
            between.set(k, [Math.max(pushLeft, a), Math.max(pushRight, b)]);
        }
    }
    const moveLeft = side.left.push > 0 ? side.left.push : side.left.pull;
    const moveRight = side.right.push > 0 ? side.right.push : side.right.pull;
    for (let e = 0; e <= n; e++) edges[e] += moveLeft - moveRight;
    for (const [k, [pushLeft, pushRight]] of [...between].sort((x, y) => x[0] - y[0])) {
        if (pushLeft < 0.01 && pushRight < 0.01) continue;
        for (let e = 0; e < k; e++) edges[e] -= pushLeft;
        for (let e = k + 1; e <= n; e++) edges[e] += pushRight;
        gaps.push({ edge: k, left: edges[k] - pushLeft + shift, right: edges[k] + pushRight + shift });
    }
    // (past its ends the roadside comes back as the road eases out)
    for (const { left, at, fade } of areaEdges) {
        const free = left ? edges[0] - at : at - edges[n];
        const roomSide = left ? 'left' : 'right';
        room[roomSide] = Math.min(room[roomSide] ?? Infinity, Math.max(0, free) + (1 - fade) * 10);
    }
    const placed = edges.map(e => e + shift);
    // running on out of another road's lanes: straight from where its boundaries are, with the V of a lane ending
    for (const run of visual.runs ?? []) {
        const f = runWeight(run, s, total);
        if (f <= 0) continue;
        run.edges.forEach((at, k) => { if (at !== null && k <= n) placed[k] += (at - placed[k]) * f; });
        for (const g of run.gaps ?? []) {
            const half = g.width * f / 2;
            if (half > 0.005 && !gaps.some(x => x.edge === g.edge)) gaps.push({ edge: g.edge, left: placed[g.edge] - half, right: placed[g.edge] + half, run: true });
        }
    }
    // and kept to the kerbs beside it as it runs on
    moveRun(placed, gaps, along(visual.alongKerbs, s));
    return { edges: placed, gaps, room };
}


/* ---------- mini-roundabouts ---------- */

/**
 * The radius of the circular carriageway drawn round a mini-roundabout node, in metres:
 * from `diameter=*`, else from the widest road meeting there. Null for any other node.
 */
export function miniRoundaboutRadius(node: osmNode, graph: coreGraph): number | null {
    if (node.tags.highway !== 'mini_roundabout') return null;
    const tagged = parseWidth(node.tags.diameter);
    if (tagged) return tagged / 2;
    const widest = Math.max(0, ...graph.parentWays(node).filter(isLaneRoad).map(w => cachedLayout(w as osmWay, graph).total));
    return Math.max(5, Math.min(10, widest * 0.8));
}


/* ---------- junction arms ---------- */

export interface Arm {
    way: osmWay;
    layout: LaneLayout;
    /** the node's position in `way.nodes` */
    nodeIndex: number;
    /** true when the arm leaves the node in the way's drawing direction */
    alongWay: boolean;
    /** the arm is a way end (not a way passing through) */
    isEnd: boolean;
    /** the road's centre line leaving the node, in metres in the node's frame */
    line: Vec2[];
    direction: Vec2;
    angle: number;
    /** lane boundary offsets at the node in the way's frame (right of its drawing direction positive) */
    edges: number[];
    /** carriageway edges relative to the arm's direction (right positive) */
    left: number;
    right: number;
    /** the carriageway edges `t` metres out along the arm, as `left` and `right` (a shifted or tapering road changes along its length) */
    sidesAt: (t: number) => [number, number];
    /** the lane boundary offsets `t` metres out along the arm, as `edges` (in the way's frame) */
    edgesOut?: (t: number) => number[];
    /** the direction of the way's segment touching the node, which is what the road's own end uses */
    firstSegment: Vec2;
    /**
     * the turns of the lanes approaching the node, as followed through it (see laneTurnsAt): arrows that point
     * to no road here, or only to turns banned for general traffic, carry on ahead, and a short link with no
     * arrows of its own takes them from the road before
     */
    turns: string[][];
    /** `turns` without the bans, for routing to apply each vehicle's own */
    arrows: string[][];
}

const armKey = (wayID: string, nodeIndex: number, alongWay: boolean) => `${wayID}:${nodeIndex}:${alongWay}`;

/** The road arms meeting at a node: each way end there gives one arm, a way passing through gives two */
function armsAt(node: osmNode, graph: coreGraph, visuals: Map<string, WayVisual>, inherit = true): Arm[] {
    const frame = metricFrame(node.loc);
    const arms: Arm[] = [];
    const ways = graph.parentWays(node).filter(isLaneRoad) as osmWay[];

    for (const way of ways) {
        const layout = cachedLayout(way, graph);
        const points = lineLocs(way, graph).map(frame.toMetres);
        const cumulative = distancesAlong(way, graph);
        const total = cumulative[cumulative.length - 1];
        const visual = visuals.get(way.id) ?? noVisual;

        way.nodes.forEach((id, i) => {
            if (id !== node.id) return;
            const edges = edgesAt(layout, visual, cumulative[i], total);
            const wayLeft = edges[0];
            const wayRight = edges[edges.length - 1];
            const isEnd = i === 0 || i === way.nodes.length - 1;

            const push = (alongWay: boolean) => {
                const line = alongWay ? points.slice(i) : points.slice(0, i + 1).reverse();
                if (line.length < 2 || polylineLength(line) === 0) return;
                const direction = pointAlong(line, Math.min(5, polylineLength(line))).direction;
                const segment = sub(line[1], line[0]);
                const sidesAt = (t: number): [number, number] => {
                    const s = Math.max(0, Math.min(total, cumulative[i] + (alongWay ? t : -t)));
                    const e = edgesAt(layout, visual, s, total);
                    return alongWay ? [e[0], e[e.length - 1]] : [-e[e.length - 1], -e[0]];
                };
                const edgesOut = (t: number) => edgesAt(layout, visual, Math.max(0, Math.min(total, cumulative[i] + (alongWay ? t : -t))), total);
                arms.push({
                    way, layout, nodeIndex: i, alongWay, isEnd, line, direction, edges,
                    angle: Math.atan2(direction[1], direction[0]),
                    left: alongWay ? wayLeft : -wayRight,
                    right: alongWay ? wayRight : -wayLeft,
                    sidesAt,
                    edgesOut,
                    firstSegment: len(segment) > 0.01 ? unit(segment) : direction,
                    turns: [],
                    arrows: []
                });
            };
            if (i < way.nodes.length - 1) push(true);
            if (i > 0) push(false);
        });
    }
    arms.sort((a, b) => a.angle - b.angle);
    for (const arm of arms) {
        arm.arrows = laneTurnsAt(arms, arm, node.id, graph, inherit, false);
        arm.turns = laneTurnsAt(arms, arm, node.id, graph, inherit, true);
    }
    return arms;
}

/**
 * Whether a turn restriction (type=restriction, wiki: Relation:restriction) bans general traffic from one way into
 * another at a node: `no_*` into its to-way, `only_*` into any other (routing.ts checks each vehicle's own rules)
 */
function turnBanned(graph: coreGraph, fromWay: osmWay, nodeID: string, toWay: osmWay, angle?: number): boolean {
    for (const relation of graph.parentRelations(fromWay) as osmRelation[]) {
        if (relation.tags.type !== 'restriction') continue;
        const members = relation.members;
        if (!members.some(m => m.role === 'from' && m.id === fromWay.id) || !members.some(m => m.role === 'via' && m.id === nodeID)) continue;
        const value = relation.tags['restriction:motorcar'] ?? relation.tags.restriction;
        if (!value || (relation.tags.except ?? '').split(';').map(v => v.trim()).includes('motorcar')) continue;
        const to = members.find(m => m.role === 'to')?.id;
        // given the turn's angle (left positive), a to-way passing through the node is only the side the turn names
        const named = angle === undefined || turnMatches(value, angle);
        if ((value.startsWith('no_') && to === toWay.id && named) || (value.startsWith('only_') && (to !== toWay.id || !named))) return true;
    }
    return false;
}

/** Whether a turn of `angle` degrees (left positive) is the turn a restriction's value names */
function turnMatches(value: string, angle: number): boolean {
    if (/left_turn$/.test(value)) return angle > 20 && angle < 160;
    if (/right_turn$/.test(value)) return angle < -20 && angle > -160;
    if (/straight_on$/.test(value)) return Math.abs(angle) <= 45;
    if (/u_turn$/.test(value)) return Math.abs(angle) >= 150;
    return true;
}

/** The road an arrow `value` on arm `up` points to (by the turn angle), or -1 if it points to none of them */
function arrowExit(arms: Arm[], up: Arm, value: string): number {
    const exits = arms.flatMap((down, j) => (down === up || !down.layout.model.lanes[armLaneDirection(down, false)].length ? []
        : [{ j, angle: signedAngle(scale(up.direction, -1), down.direction) }]));
    return exitForArrow(exits, value);
}

/**
 * The road a turn arrow points to, among the roads leaving (`exits`, by their angle from straight on, left positive):
 * the nearest within 70° of the arrow's own angle; else, for a turn to one side, the road leaving furthest to that
 * side where another leaves straighter (a slip road parting at a shallow angle, as the A 661's right lane into the
 * `turn:lanes=right` slip at n1596102541, Frankfurt); else none (an arrow for a junction further on). -1 for none.
 */
function exitForArrow(exits: { j: number; angle: number }[], value: string): number {
    const ideal = idealAngle[value];
    if (ideal === undefined) return -1;
    const off = (x: { angle: number }) => Math.abs(((x.angle - ideal + 540) % 360) - 180);
    const near = exits.filter(x => off(x) < 70).sort((a, b) => off(a) - off(b));
    if (near.length) {
        // a turn sharper than 120° (almost back the way it came) only where no ordinary turn that way is near enough:
        // a `left` arrow leads into the road leaving 35° left rather than the hairpin 136° left (Frankfurt, w254636218)
        if (Math.abs(ideal) < 120 && Math.abs(near[0].angle) > 120) {
            const ordinary = near.find(x => Math.abs(x.angle) <= 120 && Math.sign(x.angle) === Math.sign(near[0].angle));
            if (ordinary) return ordinary.j;
        }
        return near[0].j;
    }
    const side = Math.sign(ideal);
    if (!side || Math.abs(ideal) >= 180) return -1;
    const onSide = exits.filter(x => x.angle * side > 10 && Math.abs(x.angle) < 150);
    if (!onSide.length) return -1;
    const furthest = onSide.reduce((a, x) => (x.angle * side > a.angle * side ? x : a));
    return exits.some(x => x.angle * side < furthest.angle * side - 5) ? furthest.j : -1;
}

// a link no longer than this, between two junctions, has no room for arrows or lane changes of its own
const shortLink = 40;
const inheritedTurns = new WeakMap<coreGraph, Map<string, string[][]>>();

/**
 * The turns of the lanes of `way` travelling `direction`: its own arrows, or, for a short link with none (the
 * stretch of a dual carriageway between the two halves of a crossroads), the arrows of the road leading into it
 * with as many lanes, less the turns taken where the link begins.
 */
function wayTurns(way: osmWay, direction: LaneDirection, graph: coreGraph): string[][] {
    const lanes = cachedLayout(way, graph).model.lanes[direction];
    const own = lanes.map(lane => parseTurn(lane.values['turn:lanes'] ?? ''));
    // a roundabout's lanes go round it, whatever the arrows of the roads joining it say
    if (!lanes.length || own.some(t => t.length) || direction === 'both_ways' || isRing(way)) return own;

    let cache = inheritedTurns.get(graph);
    if (!cache) inheritedTurns.set(graph, cache = new Map());
    const key = `${way.id}:${direction}`;
    const cached = cache.get(key);
    if (cached) return cached;
    cache.set(key, own);

    const start = direction === 'forward' ? 0 : way.nodes.length - 1;
    const entry = graph.entity(way.nodes[start]) as osmNode;
    const frame = metricFrame(entry.loc);
    if (polylineLength(lineLocs(way, graph).map(frame.toMetres)) > shortLink) return own;
    const arms = armsAt(entry, graph, new Map(), false);
    const link = arms.find(a => a.way.id === way.id && a.nodeIndex === start && a.alongWay === (direction === 'forward'));
    if (!link) return own;
    const linkIndex = arms.indexOf(link);
    // the road leading in: as many lanes, with arrows, and the straightest on into the link
    const feeders = arms.filter(a => a !== link && a.isEnd && a.way.id !== way.id && !isRing(a.way)).flatMap(a => {
        const upLanes = a.layout.model.lanes[armLaneDirection(a, true)];
        const turns = upLanes.map(lane => parseTurn(lane.values['turn:lanes'] ?? ''));
        if (upLanes.length !== lanes.length || !turns.some(t => t.length)) return [];
        return [{ arm: a, turns, bend: Math.abs(signedAngle(scale(a.direction, -1), link.direction)) }];
    }).filter(f => f.bend < 45).sort((x, y) => x.bend - y.bend);
    if (!feeders.length) return own;
    const { arm, turns } = feeders[0];
    // turns taken where the link begins are left behind; the rest (those for the junction ahead) carry on
    const inherited = turns.map(values => {
        const kept = values.filter(value => {
            const j = arrowExit(arms, arm, value);
            return j === -1 || j === linkIndex || turnBanned(graph, arm.way, entry.id, arms[j].way);
        });
        return kept.length ? kept : ['through'];
    });
    cache.set(key, inherited);
    return inherited;
}

/**
 * The turns of the lanes approaching a node on `arm`, as followed through it: the way's turns (see wayTurns), with
 * a lane whose arrows point to no road leaving here (a right-turn lane reaching the near half of a dual
 * carriageway crossroads), or only to roads a turn restriction bans from here, carrying on ahead, to the
 * junction its arrows are for.
 */
function laneTurnsAt(arms: Arm[], arm: Arm, nodeID: string, graph: coreGraph, inherit: boolean, banned: boolean): string[][] {
    const direction = armLaneDirection(arm, true);
    const turns = inherit ? wayTurns(arm.way, direction, graph)
        : arm.layout.model.lanes[direction].map(lane => parseTurn(lane.values['turn:lanes'] ?? ''));
    if (arms.length < 3 || arms.some(a => isRing(a.way)) || !turns.some(t => t.length)) return turns;
    if (arrowExit(arms, arm, 'through') === -1) return turns;
    const nowhere = (value: string) => {
        const j = arrowExit(arms, arm, value);
        return j === -1 || (banned && turnBanned(graph, arm.way, nodeID, arms[j].way));
    };
    return turns.map(values => (values.length && values.every(nowhere) ? ['through'] : values));
}

/** Lanes on an arm travelling towards the node (`approach`) or away from it */
function armLaneDirection(arm: Arm, approach: boolean): LaneDirection {
    // leaving the node along the way is travelling forward
    return (arm.alongWay !== approach) ? 'forward' : 'backward';
}

/** Lane centre offset of a lane on an arm, relative to its direction of travel (right positive) */
function travelOffset(arm: Arm, direction: LaneDirection, index: number): number | null {
    const k = arm.layout.lanes.findIndex(l => l.ref.direction === direction && l.ref.index === index);
    if (k === -1) return null;
    const offset = (arm.edges[k] + arm.edges[k + 1]) / 2;
    return direction === 'backward' ? -offset : offset;
}

// explicit placement tags say where a way is drawn: they are not second-guessed
const hasPlacement = (way: osmWay) => hasPlacementTags(way.tags);

const isRing = (way: osmWay) => way.tags.junction === 'roundabout' || way.tags.junction === 'circular';

/** How major a road is, to pick the main road at a junction */
export const highwayRank: Record<string, number> = {
    motorway: 9, trunk: 8, primary: 7, secondary: 6, tertiary: 5, unclassified: 4, residential: 3,
    motorway_link: 6, trunk_link: 5, primary_link: 5, secondary_link: 4, tertiary_link: 3,
    living_street: 2, service: 1, road: 1, busway: 2, track: 0
};

/** The angle between two directions, in degrees */
function angleBetween(a: Vec2, b: Vec2): number {
    return Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1]))) * 180 / Math.PI;
}

/**
 * The two arms that carry the main road straight through a junction: both on a roundabout ring,
 * or nearly straight on and sharing a ref, name or class. The main road is not pulled back there;
 * only the side roads stop at its kerb.
 */
function throughPair(arms: Arm[]): [number, number] | null {
    const pair = oneWayPair(arms);
    let best: { pair: [number, number]; score: number } | null = null;
    for (let i = 0; i < arms.length; i++) {
        for (let j = i + 1; j < arms.length; j++) {
            const a = arms[i];
            const b = arms[j];
            const cos = a.direction[0] * b.direction[0] + a.direction[1] * b.direction[1];
            const deviation = Math.PI - Math.acos(Math.max(-1, Math.min(1, cos)));   // 0 = straight on
            const ring = isRing(a.way) && isRing(b.way);
            const ta = a.way.tags;
            const tb = b.way.tags;
            // a two-way road splitting into a pair of one-way roads carries on along neither of them alone
            if (pair && (pair.includes(i) !== pair.includes(j))) continue;
            if (!ring && deviation > 35 * Math.PI / 180) continue;
            if (ring && deviation > 80 * Math.PI / 180) continue;
            // a fork (a dual carriageway splitting): nothing runs straight through, so every arm stops where it meets
            // its neighbours (a minor road joining at a shallow angle does not make a fork: it stops at the main road's
            // kerb; nor does a slip road, `*_link`, peeling off a road that carries on: the main road runs through, and
            // the slip road leaves its side)
            const rank = (w: osmWay) => highwayRank[w.tags.highway ?? ''] ?? 0;
            const isLink = (w: osmWay) => /_link$/.test(w.tags.highway ?? '');
            const peer = (c: Arm) => !(isLink(c.way) && !isLink(a.way) && !isLink(b.way)) && (
                (c.way.tags.name && (c.way.tags.name === ta.name || c.way.tags.name === tb.name)) ||
                (c.way.tags.ref && (c.way.tags.ref === ta.ref || c.way.tags.ref === tb.ref)) ||
                rank(c.way) >= Math.min(rank(a.way), rank(b.way)));
            if (!ring && arms.some((c, k) => k !== i && k !== j && !isRing(c.way) && peer(c) &&
                (angleBetween(c.direction, a.direction) < 40 || angleBetween(c.direction, b.direction) < 40))) continue;
            const score = (ring ? 100 : 0) +
                (a.way.id === b.way.id ? 30 : 0) +
                (ta.ref && ta.ref === tb.ref ? 20 : 0) +
                (ta.name && ta.name === tb.name ? 10 : 0) +
                (ta.highway === tb.highway ? 5 : 0) +
                (highwayRank[ta.highway ?? ''] ?? 0) + (highwayRank[tb.highway ?? ''] ?? 0) -
                deviation * 10;
            if (!best || score > best.score) best = { pair: [i, j], score };
        }
    }
    return best?.pair ?? null;
}


/**
 * Where a two-way road splits into a pair of one-way roads, one taking traffic away and the other bringing it back
 * (the two carriageways of a dual carriageway, or a road round an island, as at the turning circle of Carriden
 * Industrial Estate, Bo'ness, w1579904688 and w1579904690), the two one-way arms, or null. Each one-way road is drawn
 * where it is mapped: neither is shifted to line its lane up with a lane of the two-way road.
 */
function oneWayPair(arms: Arm[]): [number, number] | null {
    if (!arms.every(arm => arm.layout?.model)) return null;
    const travels = (arm: Arm, approach: boolean) => arm.layout.model.lanes[armLaneDirection(arm, approach)].length > 0;
    const inOnly = (arm: Arm) => travels(arm, true) && !travels(arm, false);
    const outOnly = (arm: Arm) => travels(arm, false) && !travels(arm, true);
    for (let i = 0; i < arms.length; i++) {
        for (let j = 0; j < arms.length; j++) {
            if (i === j || !inOnly(arms[i]) || !outOnly(arms[j]) || isRing(arms[i].way) || isRing(arms[j].way)) continue;
            if (angleBetween(arms[i].direction, arms[j].direction) > 80) continue;
            // the two-way road they split from, roughly opposite them
            const middle = unit(add(arms[i].direction, arms[j].direction));
            const stem = arms.some((arm, k) => k !== i && k !== j && !arm.layout.model.oneway &&
                angleBetween(scale(arm.direction, -1), middle) < 60);
            if (stem) return [i, j];
        }
    }
    return null;
}


/** How far along arm `a` its edge at offset `offA` meets the edge of arm `b` at offset `offB` */
function edgeMeeting(a: Arm, offA: number, b: Arm, offB: number): number | undefined {
    const pa = scale(rightNormal(a.direction), offA);
    const pb = scale(rightNormal(b.direction), offB);
    const cross = a.direction[0] * b.direction[1] - a.direction[1] * b.direction[0];
    if (Math.abs(cross) < 0.05) return undefined;   // close to parallel: a straight continuation
    const d = sub(pb, pa);
    const t = (d[0] * b.direction[1] - d[1] * b.direction[0]) / cross;
    const u = (d[0] * a.direction[1] - d[1] * a.direction[0]) / cross;
    return t > 0 && u > -1 ? t : undefined;
}


/* ---------- which lanes lead to which ---------- */

interface LanePair {
    from: number;
    to: number;
    optional: boolean;
    /** an extra approaching lane that merges into a lane another one already leads to */
    merges?: boolean;
}

/** The type=connectivity relation from one way to another via a node, if any */
function connectivityRelation(graph: coreGraph, fromID: string, nodeID: string, toID: string): osmRelation | undefined {
    const from = graph.hasEntity(fromID as WayId);
    if (!from) return undefined;
    return graph.parentRelations(from).find(r => {
        if (r.tags.type !== 'connectivity') return false;
        const members = (r as osmRelation).members;
        return members.some(m => m.role === 'from' && m.id === fromID) &&
            members.some(m => m.role === 'via' && m.id === nodeID) &&
            members.some(m => m.role === 'to' && m.id === toID);
    }) as osmRelation | undefined;
}

function relationPairs(relation: osmRelation): LanePair[] {
    return parseConnectivity(relation.tags.connectivity ?? '').flatMap(group => {
        const from = parseInt(group.from, 10) - 1;
        if (Number.isNaN(from)) return [];
        return group.to.flatMap(c => {
            const to = parseInt(c.to, 10) - 1;
            return Number.isNaN(to) ? [] : [{ from, to, optional: c.optional }];
        });
    });
}

/**
 * Pairs a group of approaching lanes with the lanes of the road they lead to, one to one in order,
 * lined up on the left or the right. Extra approaching lanes share the outermost lane.
 */
function zipLanes(fromLanes: number[], toCount: number, alignLeft: boolean): LanePair[] {
    const pairs: LanePair[] = [];
    const n = fromLanes.length;
    for (let k = 0; k < n; k++) {
        const from = alignLeft ? fromLanes[k] : fromLanes[n - 1 - k];
        const ideal = alignLeft ? k : toCount - 1 - k;
        const to = Math.max(0, Math.min(toCount - 1, ideal));
        pairs.push({ from, to, optional: false, merges: to !== ideal });
    }
    return pairs;
}

/** Turn values whose lanes carry on along the road (an unmarked lane on a marked road carries on too) */
const continues = (values: string[]) => !values.length || values.includes('through') ||
    values.includes('merge_to_left') || values.includes('merge_to_right');

/**
 * Which approaching lanes carry on into the continuing road, and how they line up:
 * from a connectivity relation if there is one, else from turn lanes. Where nothing turns off
 * (a lane added or dropped), lanes line up on the side away from the kerb.
 */
function continuationPairs(graph: coreGraph, up: Arm, down: Arm, nodeID: string, twoArms: boolean): LanePair[] {
    const upDirection = armLaneDirection(up, true);
    const downDirection = armLaneDirection(down, false);
    const upLanes = up.layout.model.lanes[upDirection];
    const downCount = down.layout.model.lanes[downDirection].length;
    if (!upLanes.length || !downCount) return [];

    if (up.isEnd && down.isEnd) {
        const relation = connectivityRelation(graph, up.way.id, nodeID, down.way.id);
        if (relation) return relationPairs(relation).filter(p => !p.optional);
    }

    const turns = up.turns;
    const anyTagged = turns.some(t => t.length);
    const going = upLanes.map((_, i) => i).filter(i => twoArms || !anyTagged || continues(turns[i]));
    if (!going.length) return [];
    if (going.length === downCount) return going.map((from, to) => ({ from, to, optional: false }));

    // fewer lanes ahead and some lanes marked to merge: the merging lanes are the ones that end,
    // and the through or unmarked lanes carry straight on
    if (downCount < going.length) {
        const isMerge = (i: number) => turns[i].includes('merge_to_left') || turns[i].includes('merge_to_right');
        const merging = going.filter(isMerge);
        const staying = going.filter(i => !isMerge(i));
        if (merging.length && staying.length) {
            // the staying lanes line up on the side away from the merging lanes
            const pairs = zipLanes(staying, downCount, merging.some(i => i > Math.max(...staying)));
            const targetOf = new Map(pairs.map(p => [p.from, p.to]));
            for (const i of merging) {
                // a lane merges into the nearest staying lane on the side its arrow points to
                const toLeft = turns[i].includes('merge_to_left');
                const candidates = staying.filter(j => (toLeft ? j < i : j > i));
                const into = toLeft ? Math.max(...candidates, -1) : Math.min(...candidates, Infinity);
                const fallback = toLeft ? Math.min(...staying) : Math.max(...staying);
                const target = targetOf.get(Number.isFinite(into) && into >= 0 ? into : fallback);
                if (target !== undefined) pairs.push({ from: i, to: target, optional: false, merges: true });
            }
            return pairs;
        }
    }

    let alignLeft: boolean;
    const turning = upLanes.map((_, i) => i).filter(i => !going.includes(i));
    if (turning.length) {
        // the turning lanes peel off on one side; the rest stay lined up on the other
        alignLeft = turning.some(i => i > Math.max(...going));
    } else {
        // a lane added or dropped happens at the kerb, so line up on the other side,
        // unless the road it leads to says the new lane is a turn lane on the other side
        alignLeft = up.layout.model.driveSide === 'right';
        const joining = downCount > going.length ? mergingSide(graph, nodeID, up, down, downCount - going.length) : null;
        if (joining) {
            // the lanes added are the lanes of a road merging in on that side: the road carrying on keeps to the other
            alignLeft = joining === 'right';
        } else if (downCount > going.length) {
            const downTurns = down.layout.model.lanes[downDirection].map(lane => parseTurn(lane.values['turn:lanes'] ?? ''));
            const leftish = (values: string[]) => values.some(v => /left/.test(v));
            const rightish = (values: string[]) => values.some(v => /right/.test(v));
            const first = downTurns[0];
            const last = downTurns[downTurns.length - 1];
            if (rightish(last) && !leftish(first)) alignLeft = true;
            else if (leftish(first) && !rightish(last)) alignLeft = false;
        }
    }
    return zipLanes(going, downCount, alignLeft);
}


/**
 * The side a one-way road (or several) merges in on at a node, when they bring exactly the `added` lanes the road
 * ahead has more than the one carrying on into it (Carholme Road, Lincoln: the one-lane link w1262519355 joining the
 * two lanes of w779435950 on the left, into the three of w241322972); null for none, or roads merging on both sides
 */
function mergingSide(graph: coreGraph, nodeID: string, up: Arm, down: Arm, added: number): 'left' | 'right' | null {
    const same = (a: Arm, b: Arm) => a.way.id === b.way.id && a.nodeIndex === b.nodeIndex && a.alongWay === b.alongWay;
    const arms = armsAt(graph.entity(nodeID as NodeId) as osmNode, graph, new Map(), false);
    const lanes = { left: 0, right: 0 };
    for (const side of arms) {
        if (same(side, up) || same(side, down)) continue;
        const arriving = side.layout.model.lanes[armLaneDirection(side, true)].length;
        if (!arriving) continue;
        // only one-way roads arriving at a shallow angle merge in: anything else is a side road
        if (side.layout.model.lanes[armLaneDirection(side, false)].length) return null;
        if (angleBetween(scale(side.direction, -1), down.direction) > 60) return null;
        const fromLeft = down.direction[0] * side.direction[1] - down.direction[1] * side.direction[0] > 0;
        lanes[fromLeft ? 'left' : 'right'] += arriving;
    }
    if (lanes.left && lanes.right) return null;
    if (lanes.left === added) return 'left';
    if (lanes.right === added) return 'right';
    return null;
}

/**
 * Where one road carries on into another with a different number of lanes and both have arrows on every lane, the
 * lanes each leads into by its arrows: every lane of the road with more goes to the one lane of the other whose arrows
 * hold its arrows (or the reverse), in order. Null where the arrows do not say.
 */
function arrowPairs(up: Arm, down: Arm): LanePair[] | null {
    const upArrows = armArrows(up, armLaneDirection(up, true));
    const downArrows = armArrows(down, armLaneDirection(down, false));
    if (upArrows.length === downArrows.length || !upArrows.length || !downArrows.length) return null;
    if (upArrows.some(a => !a.length) || downArrows.some(a => !a.length)) return null;
    const holds = (outer: string[], inner: string[]) => inner.every(v => outer.includes(v));
    // the side with more lanes: each of them to the one lane of the other side whose arrows hold its own
    const [many, few] = upArrows.length > downArrows.length ? [upArrows, downArrows] : [downArrows, upArrows];
    const partner = many.map(values => {
        const fits = few.flatMap((other, k) => (holds(other, values) ? [k] : []));
        return fits.length === 1 ? fits[0] : -1;
    });
    if (partner.some(k => k < 0) || partner.some((k, i) => i > 0 && k < partner[i - 1]) || new Set(partner).size !== few.length) return null;
    return partner.map((k, i) => (many === upArrows ? { from: i, to: k, optional: false } : { from: k, to: i, optional: false }));
}

/**
 * Where two roads meet end to end with lanes of different widths (a road widening or narrowing, perhaps with lanes
 * added, dropped or changing direction too, as Hitchin Road, Luton, w1379219396, 18 m wide with three lanes, between
 * a 24 m road with five and an 11 m road with three), the narrower one (with as wide, the
 * one with fewer lanes) runs on out of the wider one's lanes (see ForkRun): at the join its kerbs are the wider road's
 * and each of its lanes spans the lanes it carries on from or into (`continuationPairs`); a lane of the wider road
 * with none here closes in a V between the lanes either side, and a lane of its own with none there opens from
 * nothing. Its lines then run straight to its own. Returns whether it did (else the roads are lined up by shifting).
 */
function joinRun(node: osmNode, graph: coreGraph, visuals: Map<string, WayVisual>, arms: Arm[]): boolean {
    const [a, b] = arms;
    if (a.way.id === b.way.id || !a.isEnd || !b.isEnd || isRing(a.way) || isRing(b.way)) return false;
    if (visuals.get(a.way.id)?.fit || visuals.get(b.way.id)?.fit) return false;
    const width = (arm: Arm) => arm.right - arm.left;
    // only where the lanes change width: lanes added or dropped at the same width taper (alignAt), centre lanes open a
    // ghost island, and back-to-back turn lanes meet on a diagonal, as painted
    const laneWidth = (arm: Arm) => width(arm) / Math.max(1, arm.layout.lanes.length);
    if (Math.abs(laneWidth(a) - laneWidth(b)) < 0.4) return false;
    const [t, r] = width(a) < width(b) - 0.3 ? [a, b] : width(b) < width(a) - 0.3 ? [b, a]
        : a.layout.lanes.length <= b.layout.lanes.length ? [a, b] : [b, a];
    if (runAt(visuals.get(t.way.id), t.nodeIndex === 0) || fixedPlacement(t.way)) return false;
    // the two meet on the bisector of their bend: a point on it for the wider road's boundary at an offset from its line
    const nT = rightNormal(t.firstSegment);
    const nR = rightNormal(r.firstSegment);
    if (len(sub(nR, nT)) < 0.5) return false;
    const m = unit(sub(nR, nT));
    const tRight = wayRight(t);
    // (in the narrower road's terms: its offset from its own line, right positive)
    const onT = (wayOffset: number) => dot(scale(m, (r.alongWay ? wayOffset : -wayOffset) / dot(m, nR)), tRight);
    const rEdges = r.edges.map(onT);

    // which of the wider road's lanes each of the narrower road's lanes carries on from or into
    const tIn = armLaneDirection(t, true);
    const tOut = armLaneDirection(t, false);
    const rIn = armLaneDirection(r, true);
    const rOut = armLaneDirection(r, false);
    const indexOf = (arm: Arm, direction: LaneDirection, index: number) =>
        arm.layout.lanes.findIndex(l => l.ref.direction === direction && l.ref.index === index);
    // (by the lanes' arrows where they say: a `through|right` road widening into `through|through|right|right` splits
    // each lane in two; else as routes go)
    const pairsOf = (up: Arm, down: Arm) => arrowPairs(up, down) ?? continuationPairs(graph, up, down, node.id, true);
    const links = [
        ...pairsOf(t, r).map(p => ({ t: indexOf(t, tIn, p.from), r: indexOf(r, rOut, p.to) })),
        ...pairsOf(r, t).map(p => ({ t: indexOf(t, tOut, p.to), r: indexOf(r, rIn, p.from) }))
    ].filter(l => l.t >= 0 && l.r >= 0);
    if (!links.length) return false;
    // each wider-road lane is shared out, in order, among the lanes here it carries on from or into
    const n = t.layout.lanes.length;
    const spans: ([number, number] | null)[] = t.layout.lanes.map(() => null);
    for (const k of new Set(links.map(l => l.r))) {
        const lo = Math.min(rEdges[k], rEdges[k + 1]);
        const hi = Math.max(rEdges[k], rEdges[k + 1]);
        const lanes = [...new Set(links.filter(l => l.r === k).map(l => l.t))].sort((x, y) => x - y);
        lanes.forEach((lane, q) => {
            const from = lo + (hi - lo) * q / lanes.length;
            const to = lo + (hi - lo) * (q + 1) / lanes.length;
            const had = spans[lane];
            spans[lane] = had ? [Math.min(had[0], from), Math.max(had[1], to)] : [from, to];
        });
    }
    // a lane of its own with none there opens from nothing beside its neighbour
    for (let pass = 0; pass < n; pass++) {
        spans.forEach((span, k) => {
            if (span) return;
            const at = spans[k - 1]?.[1] ?? spans[k + 1]?.[0];
            if (at !== undefined) spans[k] = [at, at];
        });
    }
    if (spans.some(span => !span)) return false;
    // the boundaries: the kerbs on the wider road's, and between lanes, a V where a lane of the wider road ends
    const edges: number[] = [];
    const gaps: { edge: number; width: number }[] = [];
    edges[0] = Math.min(rEdges[0], rEdges[rEdges.length - 1], spans[0]![0]);
    edges[n] = Math.max(rEdges[0], rEdges[rEdges.length - 1], spans[n - 1]![1]);
    for (let k = 1; k < n; k++) {
        const left = spans[k - 1]![1];
        const right = spans[k]![0];
        edges[k] = Math.max(edges[k - 1], (left + right) / 2);
        if (right - left > 0.05) gaps.push({ edge: k, width: right - left });
    }
    // the wider road's lane lines ending inside one of these lanes: two of its lanes from one here (merging into it
    // or splitting from it) close to the lane's middle; a lane of its own beside them, to the lane's side
    const linked = new Set(links.map(l => l.r));
    const sides = new Set([...edges, ...gaps.flatMap(g => [edges[g.edge] - g.width / 2, edges[g.edge] + g.width / 2])]);
    const lines: { at: number; lane?: number; edge?: number }[] = [];
    for (let kr = 1; kr < rEdges.length - 1; kr++) {
        const at = rEdges[kr];
        if ([...sides].some(x => Math.abs(x - at) < 0.05)) continue;
        const lane = edges.findIndex((e, k) => k < n && e < at && at < edges[k + 1]);
        if (lane < 0) continue;
        const [before, after] = [kr - 1, kr];
        if (linked.has(before) && linked.has(after)) lines.push({ at, lane });
        else {
            // (towards the side the lane with no counterpart lies on)
            const loose = linked.has(before) ? after : before;
            const middle = (rEdges[loose] + rEdges[loose + 1]) / 2;
            lines.push({ at, edge: middle < at ? lane : lane + 1 });
        }
    }
    const moved = Math.max(...edges.map((e, k) => Math.abs(e - t.edges[k])), ...gaps.map(g => g.width));
    if (moved < 0.3) return false;
    // a transition's kerbs already meet the other road's, and run straight on from them: only its lane lines run
    const runEdges: (number | null)[] = joinedEnd(t) ? edges.map((e, k) => (k === 0 || k === n ? null : e)) : edges;
    // straight to its own lanes over 15 m, longer the further they move, on no more than half the road
    const total = polylineLength(lineLocs(t.way, graph).map(metricFrame((graph.entity(t.way.first()) as osmNode).loc).toMetres));
    const length = Math.max(Math.min(total * 0.5, Math.max(15, moved * 4)), Math.min(total * 0.5, 2));
    const visual = visuals.get(t.way.id) ?? noVisual;
    const run: ForkRun = { atStart: t.nodeIndex === 0, length, edges: runEdges, ...(gaps.length ? { gaps } : {}), ...(lines.length ? { lines } : {}) };
    visuals.set(t.way.id, { ...visual, runs: [...(visual.runs ?? []), run] });
    return true;
}

/**
 * `continuationPairs` for lining up roads that join: where two one-way roads simply meet end to end (no arrows or
 * connectivity relation saying which lanes carry on) and two or more lanes are added or dropped, the lanes that carry on
 * stay in the middle of the wider road, the odd lane added at the kerb, since both roads are mapped down their middle.
 * (Lined up on one side, they would be further off the narrower road than lining up can move it, and the road steps.)
 */
function joinPairs(graph: coreGraph, up: Arm, down: Arm, nodeID: string, twoArms: boolean): LanePair[] {
    const pairs = continuationPairs(graph, up, down, nodeID, twoArms);
    if (!twoArms || isTwoWay(up.layout) || isTwoWay(down.layout) || pairs.some(p => p.merges)) return pairs;
    const upDirection = armLaneDirection(up, true);
    const downDirection = armLaneDirection(down, false);
    const upCount = up.layout.model.lanes[upDirection].length;
    const downCount = down.layout.model.lanes[downDirection].length;
    const diff = Math.abs(upCount - downCount);
    if (diff < 2 || pairs.length !== Math.min(upCount, downCount)) return pairs;
    if (armArrows(up, upDirection).some(a => a.length) || armArrows(down, downDirection).some(a => a.length)) return pairs;
    if (connectivityRelation(graph, up.way.id, nodeID, down.way.id)) return pairs;
    // (the lanes carrying on start at 0 when lined up on the left, else at diff; centred, the odd lane at the kerb)
    const wideIsDown = downCount > upCount;
    const start = Math.min(...pairs.map(p => (wideIsDown ? p.to : p.from)));
    const centred = start === 0 ? Math.floor(diff / 2) : Math.ceil(diff / 2);
    const by = centred - start;
    return pairs.map(p => (wideIsDown ? { ...p, to: p.to + by } : { ...p, from: p.from + by }));
}

/**
 * Works out, for a node where one road continues another, how the second is shifted (drawing only)
 * so the lanes that carry on line up, and which lane tapers where lanes are added or dropped.
 */
function alignAt(node: osmNode, graph: coreGraph, visuals: Map<string, WayVisual>) {
    const arms = armsAt(node, graph, visuals);
    // two roads end to end: the narrower runs on out of the wider one's lanes
    if (arms.length === 2 && joinRun(node, graph, visuals, arms)) return;
    // a fork's branches run on out of the stem's lanes instead (see alignFork)
    if (arms.length >= 3 && !miniRoundaboutRadius(node, graph)) {
        const fork = splitAt(arms);
        if (fork && forkLinesUp(fork)) return;
    }
    const pair = arms.length === 2 ? [0, 1] : throughPair(arms);
    if (!pair) return;
    const a = arms[pair[0]];
    const b = arms[pair[1]];
    if (a.way.id === b.way.id || !a.isEnd || !b.isEnd) return;
    // a transition meets the road it joins kerb to kerb (wiki: Proposal:Placement): nothing to taper or shift
    if (joinedEnd(a) || joinedEnd(b)) return;
    const twoArms = arms.length === 2;

    // the road with more lanes is the reference; the other is shifted to meet it
    const count = (arm: Arm) => arm.layout.lanes.length;
    if (count(a) === count(b) && a.layout.total === b.layout.total) return;
    const reference = count(a) >= count(b) ? a : b;
    const moved = reference === a ? b : a;
    // a way fitted into its mapped area is where the area says
    if (hasPlacement(moved.way) || visuals.get(moved.way.id)?.fit) return;

    // where roads simply join, the lanes of the wider road that end taper away (first, so the lining up below
    // sees where the lanes left are at the join). At a junction, an outer lane gained or lost on a side no
    // other road joins (a turn lane starting just past a junction on the far side from the side road) tapers
    // from its kerb too; on a side a road joins, that road feeds or takes the lane, and on a roundabout the
    // ring's lanes come and go with its entries and exits.
    const sideRoads = arms.filter((_, i) => !pair.includes(i));
    const sideFree = (wide: Arm, k: number) => {
        const along = wide.alongWay ? wide.direction : scale(wide.direction, -1);
        // the side of the way the lane's kerb is on: the way's left for its first lane, its right for its last
        const kerb: Vec2 = k === 0 ? [-along[1], along[0]] : [along[1], -along[0]];
        return !sideRoads.some(side => dot(side.direction, kerb) > 0.02);
    };
    for (const [up, down] of [[a, b], [b, a]] as const) {
        const upDirection = armLaneDirection(up, true);
        const downDirection = armLaneDirection(down, false);
        const pairs = joinPairs(graph, up, down, node.id, twoArms);
        if (!pairs.length) continue;
        if (twoArms || !(isRing(up.way) || isRing(down.way))) {
            const wide = count(up) > count(down) ? up : count(down) > count(up) ? down : null;
            if (wide) {
                const direction = wide === up ? upDirection : downDirection;
                const used = new Set(pairs.filter(p => !p.merges).map(p => (wide === up ? p.from : p.to)));
                const n = wide.layout.lanes.length;
                const ending = wide.layout.model.lanes[direction].filter((_, index) => !used.has(index)).length;
                wide.layout.model.lanes[direction].forEach((_, index) => {
                    if (used.has(index)) return;
                    const k = wide.layout.lanes.findIndex(l => l.ref.direction === direction && l.ref.index === index);
                    if (k < 0) return;
                    // an outer lane narrows from its kerb; an inner lane where it merges into its neighbour, or where
                    // two roads simply join (one of several lanes added or dropped, as on the Spalding Bypass at
                    // n6760418256, one lane each way into three and two), from the side away from the other
                    // direction's lanes (so the centre line runs straight on)
                    if (!twoArms && ((k !== 0 && k !== n - 1) || !sideFree(wide, k))) return;
                    let shift: 'left' | 'right';
                    if (k === 0) shift = 'left';
                    else if (k === n - 1) shift = 'right';
                    else if (twoArms || pairs.some(p => p.merges && (wide === up ? p.from : p.to) === index)) {
                        const other = wide.layout.lanes.findIndex(l => l.ref.direction !== direction);
                        const kept = [...used].map(i => wide.layout.lanes.findIndex(l => l.ref.direction === direction && l.ref.index === i));
                        if (other >= 0) {
                            shift = other < k ? 'right' : 'left';
                        } else if (!pairs.some(p => p.merges && (wide === up ? p.from : p.to) === index) && kept.length) {
                            // a one-way road gaining or losing lanes either side of the lanes that carry on (see
                            // joinPairs): the side away from them
                            shift = k < Math.min(...kept) ? 'left' : 'right';
                        } else {
                            // a one-way road: the side away from the lane it merges into (the driver's left is the
                            // way's left going forward, its right going backward)
                            const turns = parseTurn(wide.layout.lanes[k].turn);
                            const toDriverLeft = turns.includes('merge_to_left');
                            shift = toDriverLeft === (direction !== 'backward') ? 'right' : 'left';
                        }
                    } else return;
                    const total = polylineLength(lineLocs(wide.way, graph).map(metricFrame(node.loc).toMetres));
                    const visual = { ...(visuals.get(wide.way.id) ?? noVisual) };
                    // (several lanes ending together taper over a longer stretch, a lane's width every taperLength)
                    const taper = { lane: k, length: Math.min(taperLength * Math.max(1, ending), total * 0.45), shift };
                    if (wide.nodeIndex === 0) visual.taperStart = [...visual.taperStart.filter(t => t.lane !== k), taper];
                    else visual.taperEnd = [...visual.taperEnd.filter(t => t.lane !== k), taper];
                    visuals.set(wide.way.id, visual);
                });
            }
        }
    }

    if (openGhostIsland(node, graph, visuals, a, b, reference, moved, twoArms)) return;

    // a lane's travel offset at the join, with the tapers
    const offsetNow = (arm: Arm, direction: LaneDirection, index: number) => {
        const visual = visuals.get(arm.way.id) ?? noVisual;
        if (!visual.taperStart.length && !visual.taperEnd.length) return travelOffset(arm, direction, index);
        const along = distancesAlong(arm.way, graph);
        const total = along[along.length - 1];
        const edges = edgesAt(arm.layout, visual, along[arm.nodeIndex], total);
        return travelOffset({ ...arm, edges }, direction, index);
    };
    // the shift that lines `arm` up with the other road, in `arm`'s own frame
    let shiftFor: ((arm: Arm) => number) | null = null;
    for (const [up, down] of [[a, b], [b, a]] as const) {
        const upDirection = armLaneDirection(up, true);
        const downDirection = armLaneDirection(down, false);
        const pairs = joinPairs(graph, up, down, node.id, twoArms);
        if (!pairs.length) continue;

        if (shiftFor === null) {
            const differences = pairs.filter(p => !p.merges).flatMap(p => {
                const u = offsetNow(up, upDirection, p.from);
                const d = offsetNow(down, downDirection, p.to);
                return u === null || d === null ? [] : [u - d];
            });
            if (differences.length) {
                const mean = differences.reduce((x, y) => x + y, 0) / differences.length;
                // so the travel offsets match: the road ahead moves by the difference, the road behind against it
                shiftFor = arm => (arm === down ? (downDirection === 'backward' ? -mean : mean) : (upDirection === 'backward' ? mean : -mean));
            }
        }
    }
    if (shiftFor === null) return;

    // lining up never moves a road by more than a lane: a bigger gap means the lanes do not match up,
    // and shifting the road that far would push it into the lanes and paths beside it
    const shiftWay = (arm: Arm, by: number) => {
        const visual = { ...(visuals.get(arm.way.id) ?? noVisual) };
        if (arm.nodeIndex === 0) visual.start = by;
        else visual.end = by;
        visuals.set(arm.way.id, visual);
    };
    const delta = shiftFor(moved);
    if (Math.abs(delta) <= 0.05) return;
    // (a lane as wide as the roads' own: Moscow's 3.65 m lanes, proezd Apakova w1169101422 meeting the two lanes on the
    // left of w1169101425 where the link from Mytnaya Street joins on the right)
    const oneLane = Math.max(maxJoinShift, ...[moved, reference].flatMap(arm => arm.layout.lanes.map(lane => lane.width))) + 0.01;
    if (Math.abs(delta) <= oneLane) {
        shiftWay(moved, delta);
        return;
    }
    // ... except where two roads simply join and the wider one's lanes taper away on one side only (a two-way road
    // gaining lanes one way, as the Spalding Bypass at n2032368083, one lane each way into one south and three north):
    // the lanes that carry on are then off its line by half the width that tapers, and the wider road, whose lanes
    // change, moves at the join to meet the narrower one, so neither steps
    const tapered = visuals.get(reference.way.id) ?? noVisual;
    const tapers = reference.nodeIndex === 0 ? tapered.taperStart : tapered.taperEnd;
    const taperedWidth = tapers.reduce((sum, t) => sum + (reference.layout.lanes[t.lane]?.width ?? 0), 0);
    if (twoArms && tapers.length && Math.abs(delta) <= taperedWidth / 2 + 0.5 && !hasPlacement(reference.way) && !tapered.fit &&
        (reference.nodeIndex === 0 ? tapered.start : tapered.end) === 0) {
        shiftWay(reference, shiftFor(reference));
    }
}


/**
 * A ghost island: a two-way road joining one with centre turn lanes it has none of (a right turn lane at a staggered
 * junction, as on Holbeach Road, Spalding) widens about its centre over its last stretch, both sides parting by half
 * the turn lane, rather than being shifted a lane sideways (which put its lanes against the wrong lanes and left a
 * step in the kerb). Sets the gap on the narrower road's end, and says whether it did.
 */
function openGhostIsland(node: osmNode, graph: coreGraph, visuals: Map<string, WayVisual>, a: Arm, b: Arm, reference: Arm,
    moved: Arm, twoArms: boolean): boolean {
    if (!isTwoWay(moved.layout) || !isTwoWay(reference.layout) || isRing(moved.way) || isRing(reference.way)) return false;
    const used = new Set<number>();
    for (const [up, down] of [[a, b], [b, a]] as const) {
        const direction = reference === up ? armLaneDirection(up, true) : armLaneDirection(down, false);
        for (const pair of continuationPairs(graph, up, down, node.id, twoArms)) {
            const index = reference === up ? pair.from : pair.to;
            const k = reference.layout.lanes.findIndex(l => l.ref.direction === direction && l.ref.index === index);
            if (k >= 0) used.add(k);
        }
    }
    const c = centreEdge(reference.layout);
    const unused = reference.layout.lanes.map((_, k) => k).filter(k => !used.has(k));
    const inner = (k: number) => k === c - 1 || k === c || reference.layout.lanes[k].ref.direction === 'both_ways';
    const gap = reference.layout.total - moved.layout.total;
    if (c <= 0 || !unused.length || !unused.every(inner) || gap <= 0.5 || gap > maxJoinShift * 1.5) return false;
    const visual = { ...(visuals.get(moved.way.id) ?? noVisual) };
    if (moved.nodeIndex === 0) visual.gapStart = gap;
    else visual.gapEnd = gap;
    visuals.set(moved.way.id, visual);
    return true;
}


/** How far along a line its nearest point to `p` is */
function projectOnto(line: Vec2[], p: Vec2): number {
    let best = 0;
    let nearest = Infinity;
    let walked = 0;
    for (let i = 1; i < line.length; i++) {
        const a = line[i - 1];
        const segment = sub(line[i], a);
        const length = len(segment);
        if (length > 0) {
            const t = Math.max(0, Math.min(length, dot(sub(p, a), segment) / length));
            const d = len(sub(p, add(a, scale(segment, t / length))));
            if (d < nearest) {
                nearest = d;
                best = walked + t;
            }
        }
        walked += length;
    }
    return best;
}


/* ---------- junctions ---------- */

/** How far from a node lane lines and each kerb stop, where they are drawn shorter than the road */
interface MarkTrim {
    /** the way's left and right kerbs (as seen along the way) */
    left: number;
    right: number;
    /** lines between lanes */
    lanes: number;
    /** the roadside strips (pavements, verges) stop with the kerbs, as at a turning head they carry on round it */
    roadside?: boolean;
}

interface Junction {
    /** pull-back distance per arm, keyed `${wayID}:${nodeIndex}:${alongWay}` */
    trims: Map<string, number>;
    /** where kerbs and lane lines stop on arms that run on through the junction, keyed like `trims` */
    marks: Map<string, MarkTrim>;
    /** for an arm that carries straight on into another (a join, or a road running through), the
     *  direction that other arm leaves the node in, keyed like `trims` */
    partners: Map<string, Vec2>;
    area?: JunctionArea;
    connections: JunctionConnection[];
    /** each lane's line through the junction into the lane it leads to, for routes (see LaneTurn) */
    turns: LaneTurn[];
}

const idealAngle: Record<string, number> = {
    through: 0, slight_left: 40, left: 90, sharp_left: 135, slight_right: -40, right: -90, sharp_right: -135,
    merge_to_left: 0, merge_to_right: 0, reverse: 180,
    // a lane shifting over, or turning at the junction after next, goes straight on here
    slide_left: 0, slide_right: 0, next_left: 0, next_right: 0
};

function signedAngle(from: Vec2, to: Vec2): number {
    const cross = from[0] * to[1] - from[1] * to[0];
    const dot = from[0] * to[0] + from[1] * to[1];
    return Math.atan2(cross, dot) * 180 / Math.PI;
}

/**
 * The point at a lane's end on an arm, at the arm's pull-back distance, and its travel direction:
 * the lane's centre, or (`edge`) its edge on the driver's left or right
 */
function laneEnd(arm: Arm, trim: number, direction: LaneDirection, index: number, approach: boolean, edge?: 'left' | 'right') {
    const k = arm.layout.lanes.findIndex(l => l.ref.direction === direction && l.ref.index === index);
    if (k === -1) return null;
    const reach = Math.min(trim, polylineLength(arm.line));
    // the lane where it is drawn that far out (a road lined up at the node eases back to its own line past it)
    const edges = reach > 0 && arm.edgesOut ? arm.edgesOut(reach) : arm.edges;
    let wayOffset = (edges[k] + edges[k + 1]) / 2;
    if (edge) {
        // offsets to the driver's right: along the arm when leaving the node, against it when approaching
        const driverRight = (w: number) => (arm.alongWay ? w : -w) * (approach ? -1 : 1);
        const [a, b] = [edges[k], edges[k + 1]];
        const leftFirst = driverRight(a) < driverRight(b);
        wayOffset = edge === 'left' ? (leftFirst ? a : b) : (leftFirst ? b : a);
    }
    const armOffset = arm.alongWay ? wayOffset : -wayOffset;
    const at = pointAlong(arm.line, reach);
    const point = add(at.point, scale(rightNormal(at.direction), armOffset));
    // an edge that is the road's outer edge, along the kerb
    const kerb = !!edge && (wayOffset === edges[0] || wayOffset === edges[edges.length - 1]);
    return { point, tangent: approach ? scale(at.direction, -1) : at.direction, kerb };
}

/**
 * A line through a junction from one lane end to another. A turn bends round the corner where
 * the two directions of travel meet (a quadratic curve), so tight inner corners do not loop;
 * a lane shifting sideways, where they do not meet ahead, takes a gentle S-curve, and a U-turn a half circle.
 */
function curve(a: { point: Vec2; tangent: Vec2 }, b: { point: Vec2; tangent: Vec2 }): Vec2[] {
    const cross = a.tangent[0] * b.tangent[1] - a.tangent[1] * b.tangent[0];
    if (Math.abs(cross) > 0.1) {
        const d = sub(b.point, a.point);
        const ahead = (d[0] * b.tangent[1] - d[1] * b.tangent[0]) / cross;    // along a's travel direction
        const behind = (a.tangent[0] * d[1] - a.tangent[1] * d[0]) / cross;   // back along b's direction
        if (ahead >= 0 && behind >= 0) {
            const corner = add(a.point, scale(a.tangent, ahead));
            return Array.from({ length: 17 }, (_, i) => {
                const t = i / 16;
                const u = 1 - t;
                return [
                    u * u * a.point[0] + 2 * u * t * corner[0] + t * t * b.point[0],
                    u * u * a.point[1] + 2 * u * t * corner[1] + t * t * b.point[1]
                ] as Vec2;
            });
        }
    }
    const chord = len(sub(b.point, a.point));
    // (a U-turn, the two directions opposite, bulges round as a half circle rather than flat across)
    const opposite = a.tangent[0] * b.tangent[0] + a.tangent[1] * b.tangent[1] < -0.7;
    const c = Math.max(1.5, chord * (opposite ? 0.67 : 0.4));
    const p1 = add(a.point, scale(a.tangent, c));
    const p2 = sub(b.point, scale(b.tangent, c));
    const points: Vec2[] = [];
    for (let i = 0; i <= 16; i++) {
        const t = i / 16;
        const u = 1 - t;
        points.push([
            u * u * u * a.point[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * b.point[0],
            u * u * u * a.point[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * b.point[1]
        ]);
    }
    return points;
}

interface LaneExits {
    upDirection: LaneDirection;
    /** the arms traffic from `up` can drive into, with the turn angle (left positive), in degrees */
    exits: { down: Arm; j: number; angle: number }[];
    /** for each approaching lane, the arms it leads to */
    targets: Set<number>[];
    /** no lane has turn arrows: the targets of a side road's lanes are a guess from the exits' order */
    inferred: boolean;
}

/**
 * Where each lane approaching a junction on arm `i` leads: by its turn arrows and the exit angles. With no arrows,
 * lanes on the main road carry on along it, and lanes of a side road (or at a junction with no main road) lead to
 * the exits not banned to them, shared out from left to right: one lane to every exit, the left lane of several to
 * the left turn and the right lane to the right turn (`banned` says which exits a restriction bans).
 */
function laneExits(arms: Arm[], i: number, through: [number, number] | null, banned?: (j: number) => boolean): LaneExits | null {
    const up = arms[i];
    const upDirection = armLaneDirection(up, true);
    const upLanes = up.layout.model.lanes[upDirection];
    if (!upLanes.length) return null;
    const exits = arms.map((down, j) => ({ down, j, angle: signedAngle(scale(up.direction, -1), down.direction) }))
        .filter(x => x.j !== i && x.down.layout.model.lanes[armLaneDirection(x.down, false)].length);
    if (!exits.length) return null;

    const isThrough = (j: number) => !!through && ((through[0] === i && through[1] === j) || (through[0] === j && through[1] === i));
    const turns = up.turns;
    const anyTagged = turns.some(t => t.length);
    if (!anyTagged && banned && !(through && through.includes(i))) {
        // no U-turns, and nothing a restriction bans; left turns first (lane 0 is the left lane)
        const open = exits.filter(x => Math.abs(x.angle) < 150 && !banned(x.j)).sort((a, b) => b.angle - a.angle);
        const n = turns.length;
        const m = open.length;
        const shared = turns.map(() => new Set<number>());
        open.forEach((x, r) => {
            const from = Math.floor(r * n / m);
            const to = Math.max(from + 1, Math.floor((r + 1) * n / m));
            for (let k = from; k < to; k++) shared[k].add(x.j);
        });
        return { upDirection, exits, targets: shared, inferred: true };
    }
    const targets = turns.map(values => {
        const result = new Set<number>();
        if (!anyTagged || (!values.length && through)) {
            // unmarked lanes carry on along the main road
            const partner = exits.find(x => isThrough(x.j));
            if (partner) result.add(partner.j);
            return result;
        }
        for (const value of (values.length ? values : ['through'])) {
            const j = exitForArrow(exits, value);
            if (j >= 0) result.add(j);
        }
        return result;
    });
    return { upDirection, exits, targets, inferred: false };
}

/** Lines up the roads leaving or joining at a junction: a fork's branches with the stem's lanes, else slip roads */
function alignJunction(node: osmNode, graph: coreGraph, visuals: Map<string, WayVisual>) {
    if (alignFork(node, graph, visuals)) return;
    alignBranches(node, graph, visuals);
    alignMerges(node, graph, visuals);
    alignContinuations(node, graph, visuals);
}

/** The sides of an arm's lane at the node, square across the arm, from its travelling left to its right */
function laneSidesAt(arm: Arm, direction: LaneDirection, index: number): [Vec2, Vec2] | null {
    const k = arm.layout.lanes.findIndex(l => l.ref.direction === direction && l.ref.index === index);
    if (k < 0) return null;
    const right = wayRight(arm);
    const [a, b] = [arm.edges[k], arm.edges[k + 1]].map(offset => scale(right, offset));
    // (lanes travel along the way forward, so the way's left is their left; backward, its right)
    return direction === 'backward' ? [b, a] : [a, b];
}

/**
 * Where lanes go straight on across a junction into a one-way road of as many lanes (the left;through lane of
 * Carholme Road, Lincoln, w779435949, carrying on into Brayford Way, w1262519356, beside the right turn lanes), that
 * road runs on out of them (see ForkRun): its lanes start where they end, off its own line, and run in straight lines
 * to its own lanes, so the lanes carry straight on instead of swinging to the middle of the junction and back.
 * Not a road carrying on along the main road (see joinRun), nor a slip road (see alignBranches).
 */
function alignContinuations(node: osmNode, graph: coreGraph, visuals: Map<string, WayVisual>) {
    if (miniRoundaboutRadius(node, graph)) return;
    const arms = armsAt(node, graph, visuals);
    if (arms.length < 3 || arms.some(arm => isRing(arm.way))) return;
    const through = throughPair(arms);
    arms.forEach((down, j) => {
        if (!down.isEnd || fixedPlacement(down.way) || through?.includes(j)) return;
        const downDirection = armLaneDirection(down, false);
        const count = down.layout.model.lanes[downDirection].length;
        // a one-way road leaving the junction
        if (!count || down.layout.model.lanes[armLaneDirection(down, true)].length) return;
        const visual = visuals.get(down.way.id) ?? noVisual;
        const atStart = down.nodeIndex === 0;
        if ((atStart ? visual.start : visual.end) !== 0 || bentAt(visual, atStart) || runAt(visual, atStart)) return;
        // the lanes leading into it, by their arrows, nearly straight on
        const feeds = arms.flatMap((up, i) => {
            if (i === j || up.way.id === down.way.id) return [];
            const lanes = laneExits(arms, i, through);
            const exit = lanes?.exits.find(x => x.j === j);
            if (!lanes || lanes.inferred || !exit || Math.abs(exit.angle) > 30) return [];
            const from = lanes.targets.flatMap((set, k) => (set.has(j) ? [k] : []));
            return from.length ? [{ up, direction: lanes.upDirection, from }] : [];
        });
        // from one road only, lane for lane, side by side
        if (feeds.length !== 1) return;
        const { up, direction, from } = feeds[0];
        if (from.length !== count || from[from.length - 1] - from[0] !== count - 1) return;
        const right = wayRight(down);
        const edges: (number | null)[] = down.edges.map(() => null);
        const votes: number[][] = down.edges.map(() => []);
        from.forEach((index, q) => {
            const sides = laneSidesAt(up, direction, index);
            const k = down.layout.lanes.findIndex(l => l.ref.direction === downDirection && l.ref.index === q);
            if (!sides || k < 0) return;
            const [wayLeft, wayRightSide] = downDirection === 'backward' ? [sides[1], sides[0]] : sides;
            votes[k].push(dot(wayLeft, right));
            votes[k + 1].push(dot(wayRightSide, right));
        });
        votes.forEach((v, k) => { if (v.length) edges[k] = v.reduce((a, b) => a + b, 0) / v.length; });
        // (a road's roadside strips stay where they are)
        const moved = Math.max(0, ...edges.map((e, k) => (e === null ? 0 : Math.abs(e - down.edges[k]))));
        if (moved < 0.3) return;
        const total = polylineLength(lineLocs(down.way, graph).map(metricFrame((graph.entity(down.way.first()) as osmNode).loc).toMetres));
        const run: ForkRun = { atStart, length: Math.min(total, Math.max(15, moved * 4)), edges };
        visuals.set(down.way.id, { ...visual, runs: [...(visual.runs ?? []), run] });
    });
}

/**
 * Where a road splits (a one-way slip road peeling off the main road), shifts the branch so its
 * lanes start where the lanes that lead into it end.
 */
function alignBranches(node: osmNode, graph: coreGraph, visuals: Map<string, WayVisual>) {
    const arms = armsAt(node, graph, visuals);
    if (arms.length < 3) return;
    const through = throughPair(arms);
    // a roundabout's exits flare off the ring (see junctionAt) rather than carrying on one of its lanes
    if (!through || through.some(k => isRing(arms[k].way))) return;
    for (const i of through) {
        const up = arms[i];
        const lanes = laneExits(arms, i, through);
        if (!lanes) continue;
        for (const exit of lanes.exits) {
            const side = exit.down;
            if (through.includes(exit.j) || !side.isEnd || hasPlacement(side.way) || side.way.id === up.way.id) continue;
            // only a branch peeling off (one way, leaving at a shallow angle), not a side road
            if (Math.abs(exit.angle) > 60 || side.layout.model.lanes[armLaneDirection(side, true)].length) continue;
            const visual = visuals.get(side.way.id) ?? noVisual;
            if ((side.nodeIndex === 0 ? visual.start : visual.end) !== 0 || visual.bends) continue;
            let fromLanes = lanes.targets.flatMap((set, index) => (set.has(exit.j) ? [index] : []));
            // beside a hard shoulder, the slip road's lane opens up over the shoulder, outside the outer lane
            let besideShoulder = 0;
            if (!fromLanes.length) {
                // no lane is marked for it: a one-lane slip road peels off the outer lane on its side
                // (a wider road leaving has no lane to line up with, and keeps to its way)
                const upCount = up.layout.model.lanes[lanes.upDirection].length;
                if (!upCount || side.layout.model.lanes[armLaneDirection(side, false)].length !== 1) continue;
                fromLanes = [exit.angle > 0 ? 0 : upCount - 1];
                besideShoulder = shoulderOutside(up, lanes.upDirection, exit.angle > 0, fromLanes[0], side, armLaneDirection(side, false));
            }
            const sideDirection = armLaneDirection(side, false);
            const pairs = zipLanes(fromLanes, side.layout.model.lanes[sideDirection].length, exit.angle > 0)
                .filter(p => !p.merges);
            const differences = pairs.flatMap(p => {
                const u = travelOffset(up, lanes.upDirection, p.from);
                const d = travelOffset(side, sideDirection, p.to);
                return u === null || d === null ? [] : [u - d];
            });
            if (!differences.length) continue;
            const mean = differences.reduce((x, y) => x + y, 0) / differences.length + besideShoulder;
            const delta = sideDirection === 'backward' ? -mean : mean;
            // a slip road leaves from the outer lane, which on a wide road is more than a lane from its centre
            if (Math.abs(delta) < 0.05 || Math.abs(delta) > branchShiftLimit(up) + Math.abs(besideShoulder)) continue;
            // the slip road leaves beside the main road carrying on
            const beside = arms[through.find(k => k !== i)!];
            const { bends, apart } = bendAlong(side, beside, delta, graph);
            visuals.set(side.way.id, { ...visual, bends });
            if (besideShoulder) squeezeBeside(beside, exit.angle > 0 === beside.alongWay ? 'left' : 'right', apart, graph, visuals);
        }
    }
}

/**
 * A slip road's shift as it draws away from the main road beside it: `delta` at the junction, less by how far its way
 * has moved from the main road's line, smoothly to nothing once it is clear, so the slip lane runs on along the main
 * road's edge and then follows its own way without bowing out. `apart` is how far from the junction that is.
 */
function bendAlong(side: Arm, beside: Arm, delta: number, graph: coreGraph): { bends: [number, number][]; apart: number } {
    const total = polylineLength(lineLocs(side.way, graph).map(metricFrame((graph.entity(side.way.first()) as osmNode).loc).toMetres));
    const length = Math.min(polylineLength(side.line), 300);
    const need = Math.abs(delta);
    const ease = 1.5;
    const soft = (f: number) => (f >= ease ? f : f <= -ease ? 0 : (f + ease) * (f + ease) / (4 * ease));
    const points: [number, number][] = [];
    let apart = length;
    for (let t = 0; t <= length; t += 2) {
        const p = pointAlong(side.line, t).point;
        const away = len(sub(p, pointAlong(beside.line, projectOnto(beside.line, p)).point));
        const shift = Math.sign(delta) * soft(need - away);
        points.push([side.nodeIndex === 0 ? t : total - t, shift]);
        if (shift === 0 && t > 0) {
            apart = t;
            break;
        }
    }
    return { bends: points.sort((a, b) => a[0] - b[0]), apart };
}

/** The main road's strips on `side` give way for `apart` metres from the junction along an arm (a slip lane is there) */
function squeezeBeside(arm: Arm, side: 'left' | 'right', apart: number, graph: coreGraph, visuals: Map<string, WayVisual>) {
    const frame = metricFrame((graph.entity(arm.way.first()) as osmNode).loc);
    const at = cumulativeLengths(lineLocs(arm.way, graph).map(frame.toMetres))[arm.nodeIndex];
    const range = arm.alongWay ? { from: at, to: at + apart } : { from: at - apart, to: at };
    const visual = visuals.get(arm.way.id) ?? noVisual;
    visuals.set(arm.way.id, { ...visual, squeeze: [...(visual.squeeze ?? []), { side, ...range }] });
}

/**
 * Whether traffic is stopped or gives way where a road ends at a junction: a give way, stop or traffic signals on
 * it within 30 m of its end. Such a road meets the road it joins at a junction rather than merging into its lanes.
 */
function controlledEnd(arm: Arm, graph: coreGraph, signals = true): boolean {
    const ids = arm.nodeIndex === 0 ? arm.way.nodes : [...arm.way.nodes].reverse();
    const end = graph.entity(ids[0]) as osmNode;
    const frame = metricFrame(end.loc as Vec2);
    for (const id of ids) {
        const node = graph.entity(id) as osmNode;
        if (len(frame.toMetres(node.loc as Vec2)) > 30) break;
        if (['give_way', 'stop', ...(signals ? ['traffic_signals'] : [])].includes(node.tags.highway ?? '')) return true;
    }
    return false;
}

/** Whether a road has lanes both ways (not a one-way road, nor only centre lanes) */
const isTwoWay = (layout: LaneLayout) =>
    layout.lanes.some(l => l.ref.direction === 'forward') && layout.lanes.some(l => l.ref.direction === 'backward');

/**
 * How far outside a main road's outer lane a one-lane slip road's centre sits, as a travel offset to add (negative to
 * the left): where the main road has a hard shoulder on that side, the slip lane opens up over the shoulder, beside
 * the outer lane (half each lane's width out); 0 where it has none, and the slip road peels off the outer lane
 */
function shoulderOutside(main: Arm, mainDirection: LaneDirection, onLeft: boolean, outerLane: number, slip: Arm, slipDirection: LaneDirection): number {
    // the main road's side the slip road is on, in its way's terms (travel left is the way's left going forward)
    const waySide = onLeft === (mainDirection === 'forward') ? 'left' : 'right';
    if (!main.layout.roadside[waySide].some(strip => strip.kind === 'shoulder')) return 0;
    const outer = main.layout.lanes.find(l => l.ref.direction === mainDirection && l.ref.index === outerLane);
    const slipLane = slip.layout.lanes.find(l => l.ref.direction === slipDirection);
    if (!outer || !slipLane) return 0;
    const out = outer.width / 2 + slipLane.width / 2;
    return onLeft ? -out : out;
}

/** The most a slip road is shifted to meet a road: as far as that road's outer edge */
const branchShiftLimit = (arm: Arm) => Math.max(maxJoinShift, (arm.right - arm.left) / 2 + 0.5);

/**
 * Where a one-way road joins a road that carries on (a slip road onto a motorway), shifts its end so
 * its lanes meet the lanes they become: the lanes gained on its side, or the outer lane it merges into.
 */
function alignMerges(node: osmNode, graph: coreGraph, visuals: Map<string, WayVisual>) {
    const arms = armsAt(node, graph, visuals);
    if (arms.length < 3) return;
    const through = throughPair(arms);
    // a roundabout's entries flare into the ring (see junctionAt) rather than becoming one of its lanes
    if (!through || through.some(k => isRing(arms[k].way))) return;
    for (const [i, j] of [[through[0], through[1]], [through[1], through[0]]]) {
        const up = arms[i];
        const down = arms[j];
        const upDirection = armLaneDirection(up, true);
        const downDirection = armLaneDirection(down, false);
        const downCount = down.layout.model.lanes[downDirection].length;
        if (!up.layout.model.lanes[upDirection].length || !downCount) continue;

        // the lanes ahead that the through road does not feed
        const fed = new Set(continuationPairs(graph, up, down, node.id, false).map(p => p.to));
        const free = Array.from({ length: downCount }, (_, k) => k).filter(k => !fed.has(k));

        arms.forEach((side, k) => {
            if (through.includes(k) || !side.isEnd || hasPlacement(side.way) || side.way.id === down.way.id) return;
            const sideDirection = armLaneDirection(side, true);
            const sideLanes = side.layout.model.lanes[sideDirection];
            // only a one-way road arriving at a shallow angle, not a side road (nor one that gives way, stops or has
            // signals at its end, as Lister Way does at Sleaford Road, Boston: it meets the road, it doesn't merge)
            if (!sideLanes.length || side.layout.model.lanes[armLaneDirection(side, false)].length) return;
            if (controlledEnd(side, graph, false)) return;
            const arriving = scale(side.direction, -1);
            const angle = Math.acos(Math.max(-1, Math.min(1, dot(unit(arriving), unit(down.direction))))) * 180 / Math.PI;
            if (angle > 60) return;
            const visual = visuals.get(side.way.id) ?? noVisual;
            if ((side.nodeIndex === 0 ? visual.start : visual.end) !== 0 || visual.bends) return;

            // joining on the left meets the leftmost lanes ahead (lane 0 is the left one), on the right the rightmost
            const fromLeft = down.direction[0] * side.direction[1] - down.direction[1] * side.direction[0] > 0;
            const onSide = fromLeft ? free.filter(f => f < downCount / 2) : free.filter(f => f >= downCount / 2);
            // (a road with lanes of its own ahead carries on into them, signals before its end or not, as Carholme
            // Road's link w1262519355 into the left lane of w241322972, Lincoln)
            if (onSide.length < sideLanes.length && controlledEnd(side, graph)) return;
            // with no lane gained on its side, only a one-lane slip road lines up with the outer lane it merges
            // into; a wider road joining has no lanes to meet, and keeps to its way
            if (!onSide.length && sideLanes.length !== 1) return;
            const targets = onSide.length ? onSide : [fromLeft ? 0 : downCount - 1];
            // merging beside a hard shoulder, a one-lane slip road runs in over the shoulder, outside the outer lane
            const besideShoulder = onSide.length ? 0 : shoulderOutside(down, downDirection, fromLeft, targets[0], side, sideDirection);
            const n = sideLanes.length;
            const pairs = sideLanes.map((_, from) => ({
                from,
                to: fromLeft ? targets[Math.min(from, targets.length - 1)] : targets[Math.max(0, targets.length - n + from)]
            }));
            const differences = pairs.flatMap(p => {
                const d = travelOffset(down, downDirection, p.to);
                const u = travelOffset(side, sideDirection, p.from);
                return u === null || d === null ? [] : [d - u];
            });
            if (!differences.length) return;
            const mean = differences.reduce((x, y) => x + y, 0) / differences.length + besideShoulder;
            const delta = sideDirection === 'backward' ? -mean : mean;
            if (Math.abs(delta) < 0.05 || Math.abs(delta) > branchShiftLimit(down) + Math.abs(besideShoulder)) return;
            // the slip road arrives beside the main road coming up to the junction
            const { bends, apart } = bendAlong(side, up, delta, graph);
            visuals.set(side.way.id, { ...visual, bends });
            // (travelling towards the junction, the main road's left is its way's left where its arm runs against it)
            if (besideShoulder) squeezeBeside(up, fromLeft !== up.alongWay ? 'left' : 'right', apart, graph, visuals);
        });
    }
}


/** Where roads join or leave a roundabout (see junctionAt) */
interface RingFlare {
    /** roads leaving the ring at a shallow angle, whose lanes peel off the ring's outer lanes */
    exits: Set<number>;
    /** how far along each half of the ring (keyed `ring arm:side arm`) the mouth of a joining road reaches */
    mouths: Map<string, number>;
}

/**
 * Lines through a junction from each approaching lane to the lanes it leads to: from connectivity
 * relations where they exist, else guide lines worked out from turn lanes and the exit angles.
 * Guide lines follow the lane edges; a relation's own line (lane centre to lane centre) is drawn for editing.
 */
function junctionConnections(node: osmNode, graph: coreGraph, arms: Arm[], trims: Map<string, number>, through: [number, number] | null,
    ring?: RingFlare, surfaces: Vec2[][] = [], turns: LaneTurn[] = []): JunctionConnection[] {
    const frame = metricFrame(node.loc);
    const result: JunctionConnection[] = [];
    const seen = new Set<string>();
    const trimOf = (arm: Arm) => trims.get(armKey(arm.way.id, arm.nodeIndex, arm.alongWay)) ?? 0;
    const isThrough = (i: number, j: number) => !!through && ((through[0] === i && through[1] === j) || (through[0] === j && through[1] === i));
    const onRing = (i: number) => !!ring && !!through && through.includes(i);

    arms.forEach((up, i) => {
        const banned = (j: number) => turnBanned(graph, up.way, node.id, arms[j].way,
            signedAngle(scale(up.direction, -1), arms[j].direction));
        // (a roundabout's lanes go by the ring, and traffic goes round a mini-roundabout's circle, not a guess)
        const lanes = laneExits(arms, i, through, ring || miniRoundaboutRadius(node, graph) ? undefined : banned);
        if (!lanes) return;
        const { upDirection, exits } = lanes;
        // a guide with no arrows or connection to go by is a guess
        const guessed = (j: number) => (lanes.inferred && !related.has(j)) || undefined;
        const upCount = up.layout.model.lanes[upDirection].length;

        // connectivity relations say exactly which lanes lead where
        const byExit = new Map<number, LanePair[]>();
        const related = new Set<number>();
        for (const exit of exits) {
            const relation = up.isEnd && exit.down.isEnd ? connectivityRelation(graph, up.way.id, node.id, exit.down.way.id) : undefined;
            if (!relation) continue;
            const downDirection = armLaneDirection(exit.down, false);
            const pairs = relationPairs(relation);
            byExit.set(exit.j, pairs);
            related.add(exit.j);
            for (const p of pairs) {
                const a = laneEnd(up, trimOf(up), upDirection, p.from, true);
                const b = laneEnd(exit.down, trimOf(exit.down), downDirection, p.to, false);
                if (!a || !b) continue;
                turns.push(laneTurn(node.id, frame, [up, a, upDirection, p.from], [exit.down, b, downDirection, p.to]));
                result.push({
                    key: `${node.id}-r-${up.way.id}-${exit.down.way.id}-${p.from}-${p.to}`, nodeID: node.id,
                    kind: 'relation', optional: p.optional, line: curve(a, b).map(frame.toLoc), ways: [up.way.id, exit.down.way.id]
                });
            }
        }
        if (arms.length < 3) return;   // where two roads just join, lanes carry straight on

        // otherwise worked out: lanes to the roads their arrows point to, lined up in order
        const auto = new Map<number, number[]>();
        lanes.targets.forEach((targets, laneIndex) => {
            for (const j of targets) auto.set(j, [...(auto.get(j) ?? []), laneIndex]);
        });
        const lanesOf = (count: number) => Array.from({ length: count }, (_, k) => k);
        if (ring && !onRing(i)) {
            // every lane entering a roundabout joins the ring
            const onto = exits.find(x => onRing(x.j));
            auto.clear();
            if (onto) auto.set(onto.j, lanesOf(upCount));
        } else if (ring) {
            // the ring's outer lanes peel off into a road leaving at a shallow angle
            for (const exit of exits.filter(x => ring.exits.has(x.j))) {
                const count = Math.min(upCount, exit.down.layout.model.lanes[armLaneDirection(exit.down, false)].length);
                const outer = exit.angle > 0 ? lanesOf(count) : lanesOf(count).map(k => upCount - count + k);
                auto.set(exit.j, outer);
            }
        }
        for (const [j, fromLanes] of auto) {
            if (byExit.has(j)) continue;
            const exit = exits.find(x => x.j === j)!;
            const downCount = exit.down.layout.model.lanes[armLaneDirection(exit.down, false)].length;
            const pairs = isThrough(i, j) && !ring
                ? continuationPairs(graph, up, exit.down, node.id, false)
                : zipLanes(fromLanes, downCount, exit.angle > 0);   // turning left lines up on the left
            byExit.set(j, pairs.filter(p => fromLanes.includes(p.from)));
        }

        for (const [j, pairs] of byExit) {
            const down = arms[j];
            const downDirection = armLaneDirection(down, false);
            let upTrim: number;
            let downTrim: number;
            const ringJoin = !!ring && onRing(i) !== onRing(j);
            // a ring without painted lanes (lane_markings=no): lanes joining it stop at its edge, with no lines on into it
            if (ringJoin && !(onRing(i) ? up : down).layout.markings) continue;
            if (ringJoin) {
                // onto or off a roundabout: the lines run between the ends of the lanes they join, as a relation's
                // own line does, and meet the ring's lane lines where they start or stop; a road meeting the ring
                // square on sweeps round into it, to where its mouth meets the ring
                upTrim = trimOf(up);
                downTrim = trimOf(down);
                const steep = angleBetween(scale(up.firstSegment, -1), down.firstSegment) > 45;
                if (steep && onRing(j)) downTrim = Math.max(downTrim, ring!.mouths.get(`${j}:${i}`) ?? 0);
            } else {
                // a turn off or onto the main road (which runs through untrimmed) starts or ends
                // past the other road's kerb, so the curve has room to turn
                const turning = !isThrough(i, j);
                // a road running straight through with no gap needs no guide: its lanes join up by themselves
                if (!turning && trimOf(up) === 0 && trimOf(down) === 0) continue;
                upTrim = turning ? Math.max(trimOf(up), (down.right - down.left) / 2) : trimOf(up);
                downTrim = turning ? Math.max(trimOf(down), (up.right - up.left) / 2) : trimOf(down);
            }
            // guide lines follow the lane edges through the junction (each lane's left edge to the left
            // edge of the lane it leads to, and right to right); lanes turning side by side share a line
            const nearside = up.layout.model.driveSide === 'left' ? 'left' : 'right';
            for (const p of pairs) {
                // (and down the lanes' middles, for a route through the junction)
                turns.push(...laneTurnAt(node.id, frame, [up, upTrim, upDirection, p.from], [down, downTrim, downDirection, p.to]));
                const edges = (['left', 'right'] as const).map(edge => {
                    const a = laneEnd(up, upTrim, upDirection, p.from, true, edge);
                    const b = laneEnd(down, downTrim, downDirection, p.to, false, edge);
                    return a && b ? { edge, a, b, line: curve(a, b) } : null;
                });
                // the lanes are road all the way, wherever they run outside the junction's surface
                if ((ringJoin || related.has(j)) && edges[0] && edges[1]) {
                    surfaces.push([...edges[0].line, ...edges[1].line.slice().reverse()]);
                }
                for (const e of edges) {
                    if (!e) continue;
                    const { edge, a, b } = e;
                    // fragments shorter than 2 m only add clutter
                    if (len(sub(b.point, a.point)) < 2) continue;
                    // onto or off a roundabout, the kerb is the line along the outside (the nearside, away from the
                    // ring's middle); an offside edge running kerb to kerb crosses the ring, and is drawn
                    if (ringJoin && a.kerb && b.kerb && edge === nearside) continue;
                    const key = `${node.id}-g-${up.way.id}:${up.alongWay}-${down.way.id}:${down.alongWay}-` +
                        `${a.point[0].toFixed(1)},${a.point[1].toFixed(1)}-${b.point[0].toFixed(1)},${b.point[1].toFixed(1)}`;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    result.push({
                        key, nodeID: node.id,
                        kind: 'guide', optional: false, inferred: guessed(j), line: e.line.map(frame.toLoc)
                    });
                }
            }
        }
    });
    return result;
}


/** A lane's line through a junction, from its end on one arm to the end of the lane it leads to on another */
function laneTurn(nodeID: string, frame: MetricFrame, [up, a, upDirection, from]: [Arm, { point: Vec2; tangent: Vec2 }, LaneDirection, number],
    [down, b, downDirection, to]: [Arm, { point: Vec2; tangent: Vec2 }, LaneDirection, number]): LaneTurn {
    return {
        nodeID, from: { wayID: up.way.id, direction: upDirection, index: from }, to: { wayID: down.way.id, direction: downDirection, index: to },
        line: curve(a, b).map(frame.toLoc)
    };
}

/** `laneTurn` between two lanes' ends, `trim` metres out along their arms: none where either lane is missing */
function laneTurnAt(nodeID: string, frame: MetricFrame, [up, upTrim, upDirection, from]: [Arm, number, LaneDirection, number],
    [down, downTrim, downDirection, to]: [Arm, number, LaneDirection, number]): LaneTurn[] {
    const a = laneEnd(up, upTrim, upDirection, from, true);
    const b = laneEnd(down, downTrim, downDirection, to, false);
    return a && b ? [laneTurn(nodeID, frame, [up, a, upDirection, from], [down, b, downDirection, to])] : [];
}

/**
 * The kerb where a roundabout's outer lanes run on into an exit: from the end of the ring's road (`from`, its
 * direction pointing back along the ring) sweeping on in the direction of travel into the exit's kerb (`to`)
 */
function peelCorner(from: Vec2, fromDirection: Vec2, to: Vec2, toDirection: Vec2): Vec2[] {
    return curve({ point: from, tangent: scale(fromDirection, -1) }, { point: to, tangent: toDirection });
}

/**
 * The parts of `shapes` that none of `covered` covers (all in metres), as rings to fill with the nonzero rule
 * (holes wound the other way), leaving out slivers less than 0.3 m wide on average
 */
function uncovered(shapes: Vec2[][], covered: Vec2[][]): Vec2[][] {
    // (to the millimetre, which keeps the clipping clear of near-coincident points)
    const closed = (ring: Vec2[]): [number, number][] => [...ring, ring[0]].map(p => [Math.round(p[0] * 1000) / 1000, Math.round(p[1] * 1000) / 1000]);
    let rest: [number, number][][][];
    try {
        const whole = union([closed(shapes[0])], ...shapes.slice(1).map(shape => [closed(shape)]));
        rest = difference(whole, ...covered.filter(c => c.length > 2).map(c => [closed(c)]));
    } catch {
        return [];   // the clipping can fail on degenerate shapes: leave the surface as it is
    }
    return rest.flatMap(polygon => {
        const outer = polygon[0].slice(0, -1) as Vec2[];
        let area = 0;
        let perimeter = 0;
        outer.forEach((p, i) => {
            const q = outer[(i + 1) % outer.length];
            area += p[0] * q[1] - q[0] * p[1];
            perimeter += len(sub(q, p));
        });
        // (twice the area over the perimeter is a thin shape's width)
        return Math.abs(area) / Math.max(perimeter, 1e-6) < 0.3 ? [] : polygon.map(ring => ring.slice(0, -1) as Vec2[]);
    });
}

/** A curve from `from` to `to` drawn towards `control` */
function quadraticCurve(from: Vec2, control: Vec2, to: Vec2): Vec2[] {
    return Array.from({ length: 9 }, (_, i) => {
        const a = i / 8;
        const b = 1 - a;
        return [
            b * b * from[0] + 2 * a * b * control[0] + a * a * to[0],
            b * b * from[1] + 2 * a * b * control[1] + a * a * to[1]
        ] as Vec2;
    });
}
/**
 * The edge of a junction box between the left kerb of one road (ending at `from`, running
 * `fromDirection` away from the node) and the right kerb of the next (ending at `to`): a curve bending
 * round the point where the two kerbs would meet, as a kerb rounds a corner; a straight line when they
 * do not meet on the junction's side, or only far away or past the node (very sharp angles).
 */
function cornerCurve(from: Vec2, fromDirection: Vec2, to: Vec2, toDirection: Vec2): Vec2[] {
    // the kerbs run back towards the node: from - t × fromDirection and to - u × toDirection
    const cross = fromDirection[0] * toDirection[1] - fromDirection[1] * toDirection[0];
    if (Math.abs(cross) > 0.05) {
        const d = sub(to, from);
        const t = -(d[0] * toDirection[1] - d[1] * toDirection[0]) / cross;
        const u = -(d[0] * fromDirection[1] - d[1] * fromDirection[0]) / cross;
        const meet = sub(from, scale(fromDirection, t));
        // (two roads parting at a sharp angle, an island's nose between them, have kerbs that would only meet past the
        // node, inside the road opposite: a curve round that point would cut a wedge out of the box, so the kerb runs
        // straight across between them)
        const beyondNode = meet[0] * (from[0] + to[0]) + meet[1] * (from[1] + to[1]) < 0;
        if (t >= 0 && u >= 0 && t < 20 && u < 20 && !beyondNode) {
            return Array.from({ length: 9 }, (_, i) => {
                const a = i / 8;
                const b = 1 - a;
                return [
                    b * b * from[0] + 2 * a * b * meet[0] + a * a * to[0],
                    b * b * from[1] + 2 * a * b * meet[1] + a * a * to[1]
                ] as Vec2;
            });
        }
    }
    return [from, to];
}


// a junction depends on its roads, every node of them, their relations, and their drawing shifts
const junctionCache = new WeakMap<osmNode, { deps: unknown[]; signature: string; result: Junction }>();

function visualSignature(ways: osmWay[], visuals: Map<string, WayVisual>): string {
    return ways.map(w => {
        const v = visuals.get(w.id);
        return v ? `${w.id}:${v.start.toFixed(2)}:${v.end.toFixed(2)}:${v.taperStart.map(t => t.lane)}:${v.taperEnd.map(t => t.lane)}` +
            `:${v.fit ? v.fit.map(p => `${p[0].toFixed(0)}/${p[1].toFixed(2)}`).join(',') : ''}:${v.gapStart ?? ''}:${v.gapEnd ?? ''}` +
            `:${v.parts ? v.parts.map(p => `${p.edge}/${p.samples.map(q => q.map(x => x.toFixed(1)).join('/')).join(',')}`).join(';') : ''}` +
            `:${v.bends ? v.bends.map(p => p.map(x => x.toFixed(1)).join('/')).join(',') : ''}` +
            `:${v.squeeze ? v.squeeze.map(q => `${q.side}${q.from.toFixed(0)}-${q.to.toFixed(0)}`).join(',') : ''}` +
            `:${(v.runs ?? []).map(r => `${r.atStart}/${r.length.toFixed(1)}/${r.edges.map(e => (e === null ? '-' : e.toFixed(2))).join('/')}` +
                `/${(r.gaps ?? []).map(g => `${g.edge}:${g.width.toFixed(2)}`).join(',')}` +
                `/${(r.lines ?? []).map(l => `${l.at.toFixed(2)}>${l.lane ?? 'e' + l.edge}`).join(',')}`).join(';')}` : '';
    }).join('|');
}

/**
 * Where a two-way road divides into roads carrying on from it at shallow angles (a fork): the two-way road (the stem)
 * and the roads beyond it, or none. With three roads, at least one branch is one way (where a dual carriageway or a
 * road round an island starts, as Oak Spinney Park at Ratby Lane, Leicester); with more, every branch is one way,
 * some leaving and some joining (as Hitchin Road, Luton, w1379219397, divides into a road carrying on and one for
 * the right turn ahead, w1255054313 and w1255054311, where its other carriageway joins). No traffic crosses there, so
 * it is no junction: the roads meet at the node.
 */
export function splitAt(arms: Arm[]): { stem: Arm; branches: Arm[] } | null {
    if (arms.length < 3 || new Set(arms.map(arm => arm.way.id)).size !== arms.length) return null;
    for (const stem of arms) {
        const branches = arms.filter(arm => arm !== stem);
        const ahead = scale(stem.direction, -1);
        // two branches that meet again at their other ends go round a small island, however sharply they part: no
        // side road leaves there (as the service road round the island at Southmead, Bristol, w656697004 and w656697006)
        const ends = (arm: Arm) => [arm.way.first(), arm.way.last()].sort().join();
        const loop = branches.length === 2 && ends(branches[0]) === ends(branches[1]);
        const oneWay = (arm: Arm) => !!arm.layout.model.oneway;
        if (branches.some(arm => angleBetween(arm.direction, ahead) > (loop ? 80 : 50)) && !joinsLaneForLane(stem, branches)) continue;
        if (stem.layout.model.oneway) {
            // a one-way road dividing lane by lane into one-way roads (or several joining into it lane for lane), its
            // lanes shared out among them, as Carholme Road, Lincoln, w1262525505 into w1262519355 and w1262519357
            if (branches.length < 2 || !branches.every(oneWay) || isRing(stem.way) || branches.some(arm => isRing(arm.way))) return null;
            const leaving = (arm: Arm) => arm.layout.model.lanes[armLaneDirection(arm, false)].length;
            const arriving = (arm: Arm) => arm.layout.model.lanes[armLaneDirection(arm, true)].length;
            const stemIn = arriving(stem);
            const stemOut = leaving(stem);
            const divides = stemIn > 0 && branches.every(arm => leaving(arm) > 0) && branches.reduce((n, arm) => n + leaving(arm), 0) === stemIn;
            const joins = stemOut > 0 && branches.every(arm => arriving(arm) > 0) && branches.reduce((n, arm) => n + arriving(arm), 0) === stemOut;
            // (a road carrying straight on, with a slip road leaving or joining it, is no fork: see alignBranches and
            // alignMerges; but one joining it lane for lane is, see joinsLaneForLane)
            if (branches.some(arm => angleBetween(arm.direction, ahead) < 10) && !joinsLaneForLane(stem, branches)) return null;
            return divides || joins ? { stem, branches } : null;
        }
        if (branches.length === 2 ? !branches.some(oneWay) : !branches.every(oneWay)) return null;
        return { stem, branches };
    }
    return null;
}

/**
 * Whether one-way roads join a one-way road (the stem, starting at the node) lane for lane, one carrying straight on
 * into it and the others, of two lanes or more each, coming in beside it as merging roads do (within 60 degrees): their
 * lanes run on into the lanes they give the road, as a fork's do, rather than stopping short of them at a box (the
 * link from Mytnaya Street, Moscow, w1169101421, turning round the corner into the two lanes it gives Apakov Passage
 * w1169101425 beside w1169101422's). A one-lane slip road joining is a merge (see alignMerges).
 */
function joinsLaneForLane(stem: Arm, branches: Arm[]): boolean {
    if (!stem.layout.model.oneway || branches.length < 2 || !branches.every(arm => !!arm.layout.model.oneway)) return false;
    const leaving = (arm: Arm) => arm.layout.model.lanes[armLaneDirection(arm, false)].length;
    const arriving = (arm: Arm) => arm.layout.model.lanes[armLaneDirection(arm, true)].length;
    if (!leaving(stem) || branches.some(arm => leaving(arm) || !arriving(arm))) return false;
    if (branches.reduce((n, arm) => n + arriving(arm), 0) !== leaving(stem)) return false;
    const ahead = scale(stem.direction, -1);
    const angle = (arm: Arm) => angleBetween(arm.direction, ahead);
    const joining = branches.filter(arm => angle(arm) >= 10);
    return joining.length > 0 && joining.length < branches.length && joining.every(arm => angle(arm) <= 60 && arriving(arm) >= 2);
}

/**
 * Shares `n` lanes (left to right) out among roads of `counts` lanes each (left to right), in proportion: each road
 * takes the lanes nearest its side, at least one; a lane between two shares may go either way
 */
function shareOut(n: number, counts: number[]): number[][] {
    const total = counts.reduce((a, b) => a + b, 0);
    let start = 0;
    return counts.map(count => {
        const from = Math.min(n - 1, Math.floor(start * n / total));
        start += count;
        const to = Math.min(n, Math.max(from + 1, Math.ceil(start * n / total)));
        return Array.from({ length: to - from }, (_, k) => from + k);
    });
}

/** The arrows of the lanes travelling a direction on an arm, by lane index (blank slots take the road's `turn`) */
function armArrows(arm: Arm, direction: LaneDirection): string[][] {
    const result: string[][] = arm.layout.model.lanes[direction].map(() => []);
    for (const lane of arm.layout.lanes) {
        if (lane.ref.direction === direction) result[lane.ref.index] = parseTurn(lane.values['turn:lanes'] ?? '');
    }
    return result;
}

/**
 * Which lanes lead where at a fork (see splitAt), for arm `i`: its lane pairs by the arm they lead into, or null when
 * the node is no fork. The stem's lanes go into the branch whose own arrows (`turn`, `turn:lanes`) hold theirs (their
 * arrows are for the junction the branch leads to, as `through|through|right|right` into a `turn=through` road and a
 * `turn=right` one), else they are shared out in order, the left lanes into the left branch; roads joining at the fork
 * merge into the stem's lanes on their side.
 */
function forkPairs(arms: Arm[], i: number): Map<number, LanePair[]> | null {
    const fork = splitAt(arms);
    if (!fork) return null;
    const s = arms.indexOf(fork.stem);
    const stem = fork.stem;
    const leaving = (arm: Arm) => arm.layout.model.lanes[armLaneDirection(arm, false)].length;
    const arriving = (arm: Arm) => arm.layout.model.lanes[armLaneDirection(arm, true)].length;
    // the roads beyond, by their angle from straight on (left positive)
    const ahead = scale(stem.direction, -1);
    const angleOf = (j: number) => signedAngle(ahead, arms[j].direction);
    const others = arms.map((_, j) => j).filter(j => j !== s);
    const result = new Map<number, LanePair[]>();
    const zipInto = (fromLanes: number[], toLanes: number[], alignLeft: boolean) =>
        zipLanes(fromLanes, toLanes.length, alignLeft).map(p => ({ ...p, to: toLanes[p.to] }));
    const keepLeft = stem.layout.model.driveSide === 'right';

    if (i === s) {
        const n = arriving(stem);
        // left to right, as seen driving on from the stem
        const outs = others.filter(j => leaving(arms[j])).sort((a, b) => angleOf(b) - angleOf(a));
        if (!n || !outs.length) return result;
        const counts = outs.map(j => leaving(arms[j]));
        // the lanes whose arrows a branch's own arrows hold
        const arrows = armArrows(stem, armLaneDirection(stem, true));
        const branchArrows = outs.map(j => new Set(armArrows(arms[j], armLaneDirection(arms[j], false)).flat()));
        const matched = arrows.map(values => outs.flatMap((j, k) => values.length && branchArrows[k].size &&
            values.every(v => branchArrows[k].has(v)) ? [k] : []));
        const byArrows = matched.every(m => m.length) && outs.every((_, k) => matched.some(m => m.includes(k)));
        const shares = byArrows ? outs.map((_, k) => matched.flatMap((m, lane) => (m.includes(k) ? [lane] : [])))
            : shareOut(n, counts);
        outs.forEach((j, k) => {
            const to = Array.from({ length: counts[k] }, (_, x) => x);
            const alignLeft = outs.length > 1 ? k < outs.length / 2 : keepLeft;
            result.set(j, zipInto(shares[k], to, alignLeft));
        });
        return result;
    }

    // a road joining at the fork: its lanes merge into the stem's lanes on its side
    const m = leaving(stem);
    if (!arriving(arms[i]) || !m) return result;
    // left to right, as seen driving on along the stem
    const ins = others.filter(j => arriving(arms[j])).sort((a, b) => angleOf(a) - angleOf(b));
    const shares = shareOut(m, ins.map(j => arriving(arms[j])));
    const k = ins.indexOf(i);
    const alignLeft = ins.length > 1 ? k < ins.length / 2 : keepLeft;
    result.set(s, zipInto(Array.from({ length: arriving(arms[i]) }, (_, x) => x), shares[k], alignLeft));
    return result;
}

/**
 * Whether a fork's branches are lined up with the stem's lanes: where the road divides into several one-way roads, or
 * several join it; not where it simply parts into its two carriageways, each drawn where it is mapped
 */
function forkLinesUp(fork: { stem: Arm; branches: Arm[] }): boolean {
    const leaving = (arm: Arm) => arm.layout.model.lanes[armLaneDirection(arm, false)].length > 0;
    const arriving = (arm: Arm) => arm.layout.model.lanes[armLaneDirection(arm, true)].length > 0;
    // (one-way branches: a two-way road round an island is a road of its own, not lanes of the stem)
    const out = fork.branches.filter(arm => leaving(arm) && !arriving(arm));
    const back = fork.branches.filter(arm => arriving(arm) && !leaving(arm));
    if (out.length >= 2 || back.length >= 2) return true;
    // a two-way road parting into its two carriageways: each carriageway's lanes run on out of the stem's lanes it carries
    // on (or into), so neither starts off the lanes it continues (Brayford Way, Lincoln, w836171439 into w779435952 and
    // w1459384668); not round an island the branches meet again beyond (a road round a turning loop)
    const ends = (arm: Arm) => [arm.way.first(), arm.way.last()].sort().join();
    const loop = fork.branches.length === 2 && ends(fork.branches[0]) === ends(fork.branches[1]);
    if (loop || !isTwoWay(fork.stem.layout)) return false;
    if (out.length === 1 && back.length === 1 && fork.branches.length === 2) return true;
    // a two-way road dividing lane for lane into a two-way road and a one-way one (its turn lanes leaving as a link, or
    // a link's lanes joining it): every lane of the stem carries on into a branch, so the branches run on out of its
    // lanes rather than leaving a box the length of the fork (Mytnaya Street, Moscow, w1169101418 into w761482981 and
    // the link w1169101421)
    const lanesOf = (arm: Arm, approach: boolean) => arm.layout.model.lanes[armLaneDirection(arm, approach)].length;
    const sum = (approach: boolean) => fork.branches.reduce((n, arm) => n + lanesOf(arm, approach), 0);
    return out.length + back.length >= 1 && sum(false) === lanesOf(fork.stem, true) && sum(true) === lanesOf(fork.stem, false);
}

// a `placement` that pins a way where it is drawn (a transition only joins the roads either side)
const fixedPlacement = (way: osmWay) => hasPlacement(way) && !placementJoinsNeighbours(way.tags);

// an arm whose kerbs at the node are the road's it joins (a `placement=transition` way's end): already lined up
const joinedEnd = (arm: Arm) => arm.isEnd && !!(arm.nodeIndex === 0 ? arm.layout.joined?.start : arm.layout.joined?.end);

/** The way's right, at an arm's end at the node (the arm's right where it runs along the way) */
const wayRight = (arm: Arm): Vec2 => scale(rightNormal(arm.firstSegment), arm.alongWay ? 1 : -1);

/**
 * Where a road divides into several one-way roads, or several join it (see splitAt; not a road simply parting into
 * its two carriageways, each drawn where it is mapped), each branch runs on out of the stem's lanes it carries on from
 * (see ForkRun): its lanes start (or end) exactly where those lanes end (or start), at the stem's square end, and run
 * in straight lines to its own lanes, so the lanes flow on unbroken, as painted. Returns whether the node is a fork.
 */
function alignFork(node: osmNode, graph: coreGraph, visuals: Map<string, WayVisual>): boolean {
    if (miniRoundaboutRadius(node, graph)) return false;
    const arms = armsAt(node, graph, visuals);
    const fork = splitAt(arms);
    if (!fork) return false;
    if (!forkLinesUp(fork)) return true;
    const stem = fork.stem;
    const s = arms.indexOf(stem);
    // the stem ends square across itself at the node: a point on its end, by its offset from its line
    const stemRight = wayRight(stem);
    const stemPoint = (offset: number) => scale(stemRight, offset);
    // the sides of each of the stem's lanes at the node, from its travelling left to its right
    const stemSides = (direction: LaneDirection, index: number): [Vec2, Vec2] | null => {
        const k = stem.layout.lanes.findIndex(l => l.ref.direction === direction && l.ref.index === index);
        if (k < 0) return null;
        const [a, b] = [stem.edges[k], stem.edges[k + 1]].map(stemPoint);
        // (lanes travel along the way forward, so the way's left is their left; backward, its right)
        return direction === 'backward' ? [b, a] : [a, b];
    };
    const fromStem = forkPairs(arms, s) ?? new Map<number, LanePair[]>();

    arms.forEach((branch, j) => {
        if (j === s || !branch.isEnd || fixedPlacement(branch.way)) return;
        const visual = visuals.get(branch.way.id) ?? noVisual;
        if ((branch.nodeIndex === 0 ? visual.start : visual.end) !== 0 || bentAt(visual, branch.nodeIndex === 0) || runAt(visual, branch.nodeIndex === 0)) return;
        // which of the stem's lanes each of the branch's lanes carries on from (or into)
        const links: { stem: [LaneDirection, number]; lane: [LaneDirection, number] }[] = [
            ...(fromStem.get(j) ?? []).map(p => ({ stem: [armLaneDirection(stem, true), p.from] as [LaneDirection, number],
                lane: [armLaneDirection(branch, false), p.to] as [LaneDirection, number] })),
            ...(forkPairs(arms, j)?.get(s) ?? []).map(p => ({ stem: [armLaneDirection(stem, false), p.to] as [LaneDirection, number],
                lane: [armLaneDirection(branch, true), p.from] as [LaneDirection, number] }))
        ];
        if (!links.length) return;
        // each stem lane is shared out, left to right, among the branch's lanes it carries on into (or from)
        const spans = new Map<string, [Vec2, Vec2]>();
        const byStem = new Map<string, typeof links>();
        for (const link of links) byStem.set(link.stem.join(':'), [...(byStem.get(link.stem.join(':')) ?? []), link]);
        for (const group of byStem.values()) {
            const sides = stemSides(...group[0].stem);
            if (!sides) continue;
            const lanes = [...group].sort((a, b) => a.lane[1] - b.lane[1]);
            lanes.forEach((link, q) => {
                const from = add(sides[0], scale(sub(sides[1], sides[0]), q / lanes.length));
                const to = add(sides[0], scale(sub(sides[1], sides[0]), (q + 1) / lanes.length));
                const key = link.lane.join(':');
                const had = spans.get(key);
                spans.set(key, had ? [had[0], to] : [from, to]);
            });
        }
        // the branch's lane boundaries there, as offsets from its line (its way's right positive)
        const right = wayRight(branch);
        const edges: (number | null)[] = branch.edges.map(() => null);
        const votes: number[][] = branch.edges.map(() => []);
        branch.layout.lanes.forEach((lane, k) => {
            const span = spans.get(`${lane.ref.direction}:${lane.ref.index}`);
            if (!span) return;
            const [travelLeft, travelRight] = span;
            const [wayLeft, wayRightSide] = lane.ref.direction === 'backward' ? [travelRight, travelLeft] : [travelLeft, travelRight];
            votes[k].push(dot(wayLeft, right));
            votes[k + 1].push(dot(wayRightSide, right));
        });
        votes.forEach((v, k) => { if (v.length) edges[k] = v.reduce((a, b) => a + b, 0) / v.length; });
        if (edges.every(e => e === null)) return;
        // the lanes run straight to the branch's own: over at least 15 m, longer the further they move, and no further
        // than its other end
        const moved = Math.max(...edges.map((e, k) => (e === null ? 0 : Math.abs(e - branch.edges[k]))));
        const total = polylineLength(lineLocs(branch.way, graph).map(metricFrame((graph.entity(branch.way.first()) as osmNode).loc).toMetres));
        // a two-way branch whose lanes are the stem's own, only set off its line (the stem's road carrying on, its turn
        // lanes leaving as a link), stays where they are, holding and then easing out as a join's shift does, rather
        // than bending back to its line just past the fork (Mytnaya Street, Moscow, w761482981)
        // (the stem's lanes may be fitted narrower or wider between its kerbs, see fitToKerbs: as much wider or narrower
        // all across)
        const known = edges.flatMap((e, k) => (e === null ? [] : [[e, branch.edges[k]] as [number, number]]));
        const last = known.length - 1;
        const across = last > 0 && known[last][1] !== known[0][1] ? (known[last][0] - known[0][0]) / (known[last][1] - known[0][1]) : 1;
        const sameWidths = across >= 1 - kerbFitNarrowing - 0.01 && across <= 1 + kerbFitRange + 0.01 ? across : 1;
        const offsets = known.map(([e, b]) => e - b * sameWidths);
        const carriesOn = isTwoWay(branch.layout) && known.length === edges.length && moved > 0.3 &&
            Math.max(...offsets) - Math.min(...offsets) < 0.3;
        const length = carriesOn ? offsetHold + offsetFade : Math.min(total, Math.max(15, moved * 4));
        // its end is cut along the stem's end: the way's line carries on beyond it so that the cut lies along it
        const along = scale(branch.firstSegment, branch.alongWay ? 1 : -1);    // the way's direction at the node
        const reflect = (n: Vec2) => sub(scale(stemRight, 2 * dot(n, stemRight)), n);
        const beyond = reflect(rightNormal(along));
        // (a direction whose right is `beyond`: into the start, or out of the end, of the way)
        const cutDirection: Vec2 = [-beyond[1], beyond[0]];
        const run: ForkRun = { atStart: branch.nodeIndex === 0, length, edges, cut: cutDirection, ...(carriesOn ? { hold: offsetHold } : {}) };
        visuals.set(branch.way.id, { ...visual, runs: [...(visual.runs ?? []), run] });
    });
    return true;
}

/**
 * A fork (see splitAt) is no junction: the roads meet at the node. Where its branches run on out of the stem's lanes
 * (see alignFork), they start at the node, cut along the stem's end, with nothing between to fill. Otherwise the stem
 * runs up to the node, each branch starts where it clears its neighbours (the nose of the island between them), and
 * the wedges between are road surface, not a junction box.
 */
function splitJunction(node: osmNode, arms: Arm[], split: { stem: Arm; branches: Arm[] }, visuals: Map<string, WayVisual>, result: Junction) {
    const { trims, partners } = result;
    // the roads run up to the node; the wedges between their square ends are road surface, not a junction box
    // the stem runs up to the node; each branch starts where it clears the other (the nose of the island
    // between them), and the road between is filled
    const frame = metricFrame(node.loc);
    const s = arms.indexOf(split.stem);
    // the branches in order round the node, each starting where it clears its neighbours
    const ordered = arms.map((_, k) => arms[(s + 1 + k) % arms.length]).slice(0, arms.length - 1);
    const apart = new Map<Arm, number>();
    for (let k = 0; k + 1 < ordered.length; k++) {
        const [a, b] = [ordered[k], ordered[k + 1]];
        let meet = Math.min(maxClearance, Math.max(edgeMeeting(a, a.left, b, b.right) ?? 0, edgeMeeting(b, b.right, a, a.left) ?? 0));
        // round an island too small for the branches to clear each other (a pair of bollards), they would be trimmed
        // away: they start nearly at the node instead, side by side
        const ends = (arm: Arm) => [arm.way.first(), arm.way.last()].sort().join();
        if (ordered.length === 2 && ends(a) === ends(b)) meet = Math.min(meet, Math.min(polylineLength(a.line), polylineLength(b.line)) * 0.2);
        for (const arm of [a, b]) apart.set(arm, Math.max(apart.get(arm) ?? 0, meet));
    }
    if (forkLinesUp(split)) {
        // its branches run on out of the stem's lanes (see alignFork): they start at the node, cut along the stem's
        // end, with nothing between them and the stem to fill
        for (const arm of split.branches) {
            const run = runAt(visuals.get(arm.way.id), arm.nodeIndex === 0);
            if (!run?.cut || !arm.isEnd) continue;
            trims.set(armKey(arm.way.id, arm.nodeIndex, arm.alongWay), 0);
            // (a partner is the direction the way carries on in leaving the node: into its start is the reverse)
            partners.set(armKey(arm.way.id, arm.nodeIndex, arm.alongWay), arm.nodeIndex === 0 ? scale(run.cut, -1) : run.cut);
        }
        for (const arm of arms) if (!trims.has(armKey(arm.way.id, arm.nodeIndex, arm.alongWay))) trims.set(armKey(arm.way.id, arm.nodeIndex, arm.alongWay), 0);
        return;
    }
    const [a, b] = [ordered[0], ordered[ordered.length - 1]];
    const corners = arms.flatMap(arm => {
        const t = Math.min(arm === split.stem ? 0 : apart.get(arm) ?? 0, polylineLength(arm.line));
        trims.set(armKey(arm.way.id, arm.nodeIndex, arm.alongWay), t);
        const at = pointAlong(arm.line, t);
        const normal = rightNormal(at.direction);
        const [left, right] = arm.sidesAt(t);
        return [add(at.point, scale(normal, left)), add(at.point, scale(normal, right))];
    });
    // the kerbs run on from the stem's edges to the branches' outer edges
    const corner = (arm: Arm, side: 0 | 1) => corners[arms.indexOf(arm) * 2 + side];
    const assumed = split.stem.layout.assumed || a.layout.assumed || b.layout.assumed;
    const kerbs = [[corner(split.stem, 0), corner(a, 1)], [corner(b, 0), corner(split.stem, 1)]]
        .filter(([p, q]) => len(sub(p, q)) > 0.3)
        .map(line => ({ line: line.map(frame.toLoc), assumed }));
    result.area = { nodeID: node.id, polygons: [wound(hull(corners).map(frame.toLoc))], kerbs, kind: 'flare' };
}

/** How far each road is pulled back at a node, the junction area that fills the gap, and the lane connections */
function junctionAt(node: osmNode, graph: coreGraph, visuals: Map<string, WayVisual>, areaRoads: Set<string> = new Set()): Junction {
    const parents = graph.parentWays(node).filter(isLaneRoad) as osmWay[];
    const deps = parents.flatMap(way => [way, ...way.nodes.map(id => graph.entity(id)), ...graph.parentRelations(way)]);
    const signature = visualSignature(parents, visuals) + '|' + parents.filter(way => areaRoads.has(way.id)).map(way => way.id).join(',');
    const cached = junctionCache.get(node);
    if (cached && cached.signature === signature && cached.deps.length === deps.length && cached.deps.every((d, i) => d === deps[i])) {
        return cached.result;
    }

    const arms = armsAt(node, graph, visuals);
    const trims = new Map<string, number>();
    const marks = new Map<string, MarkTrim>();
    const partners = new Map<string, Vec2>();
    const result: Junction = { trims, marks, partners, connections: [], turns: [] };

    const split = miniRoundaboutRadius(node, graph) ? null : splitAt(arms);
    if (split) {
        splitJunction(node, arms, split, visuals, result);
        junctionCache.set(node, { deps, signature, result });
        return result;
    }

    if (arms.length >= 2) {
        // round a mini-roundabout nothing runs straight through: every arm stops at its circle
        const mini = miniRoundaboutRadius(node, graph);
        const through = arms.length >= 3 && !mini ? throughPair(arms) : null;
        arms.forEach((arm, i) => {
            let trim = mini ?? 0;
            const onMainRoad = through && (through[0] === i || through[1] === i);
            if (arms.length >= 3 && !onMainRoad) {
                const leftNeighbour = arms[(i + 1) % arms.length];                 // counter-clockwise
                const rightNeighbour = arms[(i - 1 + arms.length) % arms.length];  // clockwise
                const l = edgeMeeting(arm, arm.left, leftNeighbour, leftNeighbour.right);
                const r = edgeMeeting(arm, arm.right, rightNeighbour, rightNeighbour.left);
                trim = Math.min(maxClearance, Math.max(trim, l ?? 0, r ?? 0));
            }
            trims.set(armKey(arm.way.id, arm.nodeIndex, arm.alongWay), trim);
        });

        // side roads drawn by their own carriageway area: the area is their surface right up to the
        // main road, so the main road is left as it is (no box, its kerbs and lines unbroken)
        const onlyAreaSides = !!through && arms.every((arm, i) => through.includes(i) || areaRoads.has(arm.way.id));

        // the main road runs on through: its kerbs stop where side roads join, and its lane lines
        // stop at the junction box (except round a roundabout, whose lanes carry on)
        if (through && !onlyAreaSides) {
            for (const i of through) {
                const arm = arms[i];
                let left = 0;
                let right = 0;
                arms.forEach((side, j) => {
                    if (through.includes(j)) return;
                    const cross = arm.direction[0] * side.direction[1] - arm.direction[1] * side.direction[0];
                    const sin = Math.max(0.3, Math.abs(cross));
                    const reach = Math.min(maxClearance, (side.right - side.left) / 2 / sin + 0.5);
                    // counter-clockwise from the arm is its left
                    if (cross > 0) left = Math.max(left, reach);
                    else right = Math.max(right, reach);
                });
                // a roundabout's lane lines and kerbs carry on all the way round, across the mouths of its roads
                if (isRing(arm.way)) {
                    left = 0;
                    right = 0;
                }
                const lanes = isRing(arm.way) ? 0 : Math.max(left, right);
                // in the way's frame, an arm against the way has its sides swapped
                marks.set(armKey(arm.way.id, arm.nodeIndex, arm.alongWay), arm.alongWay
                    ? { left, right, lanes }
                    : { left: right, right: left, lanes });
            }
        }

        // arms that carry straight on into each other meet on the bisector of their bend
        const pair = arms.length === 2 && !mini ? [0, 1] : through;
        if (pair) {
            const [p, q] = pair.map(i => arms[i]);
            partners.set(armKey(p.way.id, p.nodeIndex, p.alongWay), q.firstSegment);
            partners.set(armKey(q.way.id, q.nodeIndex, q.alongWay), p.firstSegment);
        }

        // the junction area joins the pulled-back ends of all arms
        // (the main road runs through untrimmed, so the box reaches along it as far as the side roads are wide)
        const frame = metricFrame(node.loc);
        const onMain = (i: number) => !!through && (through[0] === i || through[1] === i);
        const reach = Math.max(0, ...arms.filter((_, i) => !onMain(i)).map(arm => (arm.right - arm.left) / 2));
        // the side of a main road arm its side roads are on (1: its left, counter-clockwise; -1: its right),
        // or 0 when they are on both: round a roundabout, the outside of the ring
        const ringCentre = (arm: Arm): Vec2 => frame.toMetres(ringMiddle(arm.way, graph));
        const sideOf = (arm: Arm): number => {
            if (isRing(arm.way)) {
                const centre = ringCentre(arm);
                return Math.sign(-arm.direction[1] * -centre[0] + arm.direction[0] * -centre[1]) || 1;
            }
            const sides = arms.filter((_, j) => !onMain(j))
                .map(side => Math.sign(arm.direction[0] * side.direction[1] - arm.direction[1] * side.direction[0]));
            return sides.length && sides.every(side => side === sides[0]) ? sides[0] : 0;
        };
        // where no traffic crosses the main road (round a roundabout, or a one-way road that roads only join
        // or leave on one side, like a slip road) the box is only the mouth outside the main road's edge: the
        // entry or exit widening out, drawn as road
        const mouthOnly = !!through && through.every(k => isRing(arms[k].way)) ||
            !!through && through.every(k => !!arms[k].layout.model.oneway && sideOf(arms[k]) !== 0);
        const edgeAt = (arm: Arm, t: number, side: 'left' | 'right'): Vec2 => {
            const at = pointAlong(arm.line, Math.min(t, polylineLength(arm.line)));
            const [left, right] = arm.sidesAt(t);
            return add(at.point, scale(rightNormal(at.direction), side === 'left' ? left : right));
        };
        const directionAt = (arm: Arm, t: number) => pointAlong(arm.line, Math.min(t, polylineLength(arm.line))).direction;

        // a road joining a roundabout stops where both its edges are clear of the ring's curved outer edge,
        // plus room for its kerbs to flare into the ring (straight lines from the node, as used for other
        // junctions, miss the ring's curve: wide or slanting roads then overlapped it or left a gap)
        const ringJoin = mouthOnly && !!through && through.every(k => isRing(arms[k].way));
        const crossings = new Map<number, { left: Vec2; right: Vec2; flare: number }>();
        const ring: RingFlare | undefined = ringJoin ? { exits: new Set(), mouths: new Map() } : undefined;
        if (ringJoin) {
            const outerHalf = (arm: Arm) => {
                const side = sideOf(arm) > 0 ? 'left' : 'right';
                const length = Math.min(80, polylineLength(arm.line));
                const points: Vec2[] = [];
                for (let t = 0; t < length; t += 1) points.push(edgeAt(arm, t, side));
                points.push(edgeAt(arm, length, side));
                return points;
            };
            const [a, b] = through!.map(k => arms[k]);
            const outer = [...outerHalf(a).reverse(), ...outerHalf(b).slice(1)];
            const centre = ringCentre(a);
            const outside = (p: Vec2) => {
                const q = pointAlong(outer, projectOnto(outer, p)).point;
                return len(sub(p, centre)) > len(sub(q, centre)) + 0.05;
            };
            arms.forEach((arm, i) => {
                if (onMain(i)) return;
                const length = polylineLength(arm.line);
                const clear = (side: 'left' | 'right') => {
                    for (let t = 0; t <= Math.min(maxClearance, length); t += 0.25) {
                        const p = edgeAt(arm, t, side);
                        if (outside(p)) return { t, p };
                    }
                    return null;
                };
                const left = clear('left');
                const right = clear('right');
                if (!left || !right) return;
                const flare = Math.min(8, Math.max(2.5, (arm.right - arm.left) * 0.4));
                const trim = Math.min(Math.max(left.t, right.t) + flare, maxClearance, length * 0.45);
                trims.set(armKey(arm.way.id, arm.nodeIndex, arm.alongWay), trim);
                crossings.set(i, { left: left.p, right: right.p, flare });
            });
        }

        type End = { right: Vec2; left: Vec2; rightAt: number; leftAt: number; rightDirection: Vec2; leftDirection: Vec2 };
        const ends: End[] = arms.map((arm, i) => {
            const trim = trims.get(armKey(arm.way.id, arm.nodeIndex, arm.alongWay)) ?? 0;
            // the road's edges where it ends: a road shifted or tapering along its length is not where it is at the node
            const t = Math.min(onMain(i) && !mouthOnly ? Math.max(trim, reach) : trim, polylineLength(arm.line));
            const direction = directionAt(arm, t);
            return { right: edgeAt(arm, t, 'right'), left: edgeAt(arm, t, 'left'), rightAt: t, leftAt: t, rightDirection: direction, leftDirection: direction };
        });
        // where the ring's lanes run on into an exit (ring arm:exit arm), and the corner of the ring's road on
        // that side: where its edge meets the bisector its end is cut on (see buildPieces)
        const peeled = new Set<string>();
        const cutCorner = (i: number, side: 'left' | 'right'): Vec2 => {
            const p = edgeAt(arms[i], 0, side);
            const u = arms[i].firstSegment;
            const other = through!.find(k => k !== i);
            const d = other === undefined ? [0, 0] as Vec2 : sub(u, arms[other].firstSegment);
            if (len(d) < 1e-6) return p;
            const c = rightNormal(unit(d));
            const denominator = u[0] * c[1] - u[1] * c[0];
            if (Math.abs(denominator) < 0.1) return p;
            const t = -(p[0] * c[1] - p[1] * c[0]) / denominator;
            return Math.abs(t) < 10 ? add(p, scale(u, t)) : p;
        };
        // on the side a road joins, the main road's end of the box runs back to that road's corner, so a road
        // joining at a shallow angle meets a smooth wedge rather than a step
        const throughEnd = (i: number, through: [number, number]) => {
            const arm = arms[i];
            const length = polylineLength(arm.line);
            const extended = { left: 0, right: 0 };
            const extend = (side: 'left' | 'right', corner: Vec2, neighbour: number) => {
                // round a roundabout the ring's edge runs on past where the joining road's edge leaves it,
                // so the kerb curves smoothly from one to the other
                const crossing = crossings.get(neighbour);
                const leaving = crossing?.[side === 'left' ? 'right' : 'left'];
                const s = Math.min(maxClearance, leaving ? projectOnto(arm.line, leaving) + crossing!.flare : projectOnto(arm.line, corner));
                const key = side === 'left' ? 'leftAt' : 'rightAt';
                if (s <= ends[i][key] || s >= length) return;
                extended[side] = s;
                ends[i][key] = s;
                ends[i][side] = edgeAt(arm, s, side);
                ends[i][side === 'left' ? 'leftDirection' : 'rightDirection'] = directionAt(arm, s);
            };
            const next = (i + 1) % arms.length;
            const previous = (i - 1 + arms.length) % arms.length;
            const leaving = through.map(k => arms[k]).find(a => a.layout.model.lanes[armLaneDirection(a, false)].length > 0);
            const isExit = (k: number) => !onMain(k) && !!leaving &&
                !arms[k].layout.model.lanes[armLaneDirection(arms[k], true)].length &&
                arms[k].layout.model.lanes[armLaneDirection(arms[k], false)].length > 0 &&
                angleBetween(arms[k].firstSegment, leaving.firstSegment) < 40;
            // the ring's outer lanes run on into an exit leaving at a shallow angle: the ring's kerb carries on to
            // the end of its road and sweeps from there into the exit's kerb (see peelCorner)
            const peels = (k: number) => ringJoin && isRing(arm.way) && isExit(k) &&
                arm.layout.model.lanes[armLaneDirection(arm, true)].length > 0;
            if (!onMain(next) && !peels(next)) extend('left', ends[next].right, next);
            if (!onMain(previous) && !peels(previous)) extend('right', ends[previous].left, previous);
            for (const [k, side] of [[next, 'left'], [previous, 'right']] as const) {
                if (!peels(k)) continue;
                peeled.add(`${i}:${k}`);
                ends[i][side] = cutCorner(i, side);
                ends[i][side === 'left' ? 'leftAt' : 'rightAt'] = 0;
                ends[i][side === 'left' ? 'leftDirection' : 'rightDirection'] = directionAt(arm, 0);
            }
            // the main road's kerb stops where the box's edge starts; round a roundabout its edge line carries on
            // across the mouths of its roads (the give-way line at entries), except across an exit leaving at a
            // shallow angle, where it would run diagonally over the exit's lanes like a lane line
            const key = armKey(arm.way.id, arm.nodeIndex, arm.alongWay);
            const mark = marks.get(key);
            // the line stops over the whole mouth: up to where the exit's own lanes begin
            const mouth = (corner: Vec2) => Math.min(maxClearance, Math.max(0, projectOnto(arm.line, corner)));
            const cut = isRing(arm.way)
                ? {
                    left: isExit(next) ? Math.max(extended.left, mouth(ends[next].right)) : 0,
                    right: isExit(previous) ? Math.max(extended.right, mouth(ends[previous].left)) : 0
                }
                : extended;
            // round a roundabout: the exits the ring's outer lanes are guided off into, and how far along the ring
            // each road's mouth reaches
            if (ring) {
                for (const k of [next, previous]) if (isExit(k)) ring.exits.add(k);
                ring.mouths.set(`${i}:${next}`, Math.max(extended.left, mouth(ends[next].right)));
                ring.mouths.set(`${i}:${previous}`, Math.max(extended.right, mouth(ends[previous].left)));
            }
            if (mark && (cut.left || cut.right)) {
                const [wayLeft, wayRight] = arm.alongWay ? [cut.left, cut.right] : [cut.right, cut.left];
                // where a slip road leaves or joins (a mouth-only box beside a road that isn't a ring), the main road's
                // hard shoulder and other strips stop with its kerb at the mouth, and start again past it: the slip
                // road's lane takes their place there
                marks.set(key, { ...mark, left: Math.max(mark.left, wayLeft), right: Math.max(mark.right, wayRight),
                    roadside: mark.roadside || (mouthOnly && !isRing(arm.way)) });
            }
            // a mouth-only box keeps to the main road's edge on its side roads' side
            if (mouthOnly) {
                const facing = sideOf(arm) > 0 ? 'left' : 'right';
                const other = facing === 'left' ? 'right' : 'left';
                ends[i][other] = ends[i][facing];
                ends[i][other === 'left' ? 'leftAt' : 'rightAt'] = ends[i][facing === 'left' ? 'leftAt' : 'rightAt'];
                ends[i][other === 'left' ? 'leftDirection' : 'rightDirection'] = ends[i][facing === 'left' ? 'leftDirection' : 'rightDirection'];
            }
        };
        if (through) for (const i of through) throughEnd(i, through);
        // the edge of a mouth-only box between the two halves of the main road follows its kerb, which curves
        // round a roundabout, from one half's end back past the node and out to the other's
        // (at the node it takes in the corners where the two halves' roads are cut, on the bisector of their bend,
        // so where one half is wider than the other the step between them is filled)
        const alongKerb = (i: number, fromAt: number, j: number, toAt: number): Vec2[] => {
            const [from, to] = [arms[i], arms[j]];
            const fromSide = sideOf(from) > 0 ? 'left' : 'right';
            const toSide = sideOf(to) > 0 ? 'left' : 'right';
            const points: Vec2[] = [];
            for (let s = fromAt; s > 0; s -= 2) points.push(edgeAt(from, s, fromSide));
            points.push(edgeAt(from, 0, fromSide), cutCorner(i, fromSide), cutCorner(j, toSide), edgeAt(to, 0, toSide));
            for (let s = 2; s < toAt; s += 2) points.push(edgeAt(to, s, toSide));
            points.push(edgeAt(to, toAt, toSide));
            return points;
        };

        // the kerb from one road's end to the next's: sweeping on into an exit the ring's lanes run into, through
        // where a road's edge crosses the ring's, or round the corner where the two edges would meet
        const sideCorner = (i: number, j: number, end: End, next: End, crossing: Vec2 | undefined): Vec2[] => {
            if (peeled.has(`${i}:${j}`)) return peelCorner(end.left, end.leftDirection, next.right, next.rightDirection);
            if (peeled.has(`${j}:${i}`)) return peelCorner(next.right, next.rightDirection, end.left, end.leftDirection).reverse();
            return crossing ? quadraticCurve(end.left, crossing, next.right)
                : cornerCurve(end.left, end.leftDirection, next.right, next.rightDirection);
        };

        // arms are in counter-clockwise order, and each arm's right edge comes before its left, so the
        // outline never crosses itself; between two neighbouring arms it follows a kerb curve
        const points: Vec2[] = [];
        const kerbs: JunctionArea['kerbs'] = [];
        ends.forEach((end, i) => {
            const j = (i + 1) % ends.length;
            const next = ends[j];
            const throughCorner = onMain(i) && onMain(j);
            // round a roundabout a joining road's kerb curves through where its edge crosses the ring's edge
            // (the ring curves away from its tangent, so the two edges' straight lines may never meet)
            const crossing = !throughCorner && ringJoin ? (onMain(i) ? crossings.get(j)?.right : crossings.get(i)?.left) : undefined;
            const corner = throughCorner && mouthOnly
                ? alongKerb(i, end.leftAt, j, next.rightAt)
                : sideCorner(i, j, end, next, crossing);
            points.push(end.right, end.left, ...corner.slice(1, -1));
            // the corner is a kerb, except between the two halves of a road running straight through
            // (its own kerb is drawn) and round a mini-roundabout (its circle is the edge)
            if (arms.length >= 3 && !throughCorner && !mini && len(sub(next.right, end.left)) > 0.5) {
                kerbs.push({ line: corner.map(frame.toLoc), assumed: arms[i].layout.assumed || arms[j].layout.assumed });
            }
        });
        // (where two roads just join, they meet on the bisector and need no box)
        if ((arms.length >= 3 || mini) && !onlyAreaSides) {
            result.area = { nodeID: node.id, polygons: [wound(points.map(frame.toLoc))], kerbs, kind: mouthOnly ? 'flare' : 'junction' };
        }
        const surfaces: Vec2[][] = [];
        result.connections = junctionConnections(node, graph, arms, trims, through, ring, surfaces, result.turns);
        if (result.area && surfaces.length) {
            // the road surface under connected lanes, where neither the junction's box nor a road already is
            const roads = arms.map(arm => {
                const from = Math.min(trims.get(armKey(arm.way.id, arm.nodeIndex, arm.alongWay)) ?? 0, polylineLength(arm.line));
                const to = Math.min(from + 80, polylineLength(arm.line));
                const stations = Array.from({ length: Math.ceil((to - from) / 2) + 1 }, (_, k) => Math.min(to, from + k * 2));
                return [...stations.map(t => edgeAt(arm, t, 'left')), ...stations.reverse().map(t => edgeAt(arm, t, 'right'))];
            });
            // where the two halves of the main road meet, on the bisector of their bend
            const meeting = through ? (() => {
                const corners = through.flatMap(k => [edgeAt(arms[k], 0, 'left'), edgeAt(arms[k], 0, 'right')]);
                return corners.map((_, k) => corners.filter((__, m) => m !== k));
            })() : [];
            result.area.polygons.push(...uncovered(surfaces, [points, ...roads, ...meeting]).map(ring => ring.map(frame.toLoc)));
        }
    }

    junctionCache.set(node, { deps, signature, result });
    return result;
}


/* ---------- turning heads ---------- */

/** A turning circle, loop or hammerhead at the end of a road, drawn as part of it */
export interface TurningHead {
    nodeID: string;
    /** the head's surface beyond the road, as rings to fill even-odd */
    polygons: Vec2[][];
    kerbs: { line: Vec2[]; assumed: boolean }[];
    /** the island in the middle of a turning loop */
    island?: Vec2[];
    /** the road's pavement carried round the head */
    pavements: Vec2[][];
    assumed: boolean;
}

interface HeadAt {
    head: TurningHead;
    /** where the roads' kerbs and lane lines stop, keyed like a junction's `trims` */
    marks: Map<string, MarkTrim>;
    /** how far each road is pulled back */
    trims: Map<string, number>;
    partners: Map<string, Vec2>;
    /** the node is in the middle of a way, which is split there so its kerb can stop */
    cut: boolean;
}

const headCache = new WeakMap<osmNode, { deps: unknown[]; signature: string; result: HeadAt | null }>();

/** The turning head at a `highway=turning_circle|turning_loop` node with one or two roads */
function turningHeadAt(node: osmNode, graph: coreGraph, visuals: Map<string, WayVisual>): HeadAt | null {
    const highway = node.tags.highway;
    if (highway !== 'turning_circle' && highway !== 'turning_loop') return null;
    const parents = graph.parentWays(node).filter(isLaneRoad) as osmWay[];
    const deps = [node, ...parents.flatMap(way => [way, ...way.nodes.map(id => graph.entity(id))])];
    const signature = visualSignature(parents, visuals);
    const cached = headCache.get(node);
    if (cached && cached.signature === signature && cached.deps.length === deps.length && cached.deps.every((d, i) => d === deps[i])) {
        return cached.result;
    }

    const arms = armsAt(node, graph, visuals);
    // a pavement on either side of the road is carried round the head
    const pavementOf = (arm: Arm) => Math.max(0, ...(['left', 'right'] as const).map(side => {
        const strips = arm.layout.roadside[side];
        return strips.some(strip => strip.kind === 'sidewalk') ? strips.reduce((sum, strip) => sum + strip.width, 0) : 0;
    }));
    const shape = turningHead(node.tags, arms.map(arm => ({ direction: arm.firstSegment, left: arm.left, right: arm.right, pavement: pavementOf(arm) })));
    let result: HeadAt | null = null;
    if (shape) {
        const frame = metricFrame(node.loc);
        const marks = new Map<string, MarkTrim>();
        const trims = new Map<string, number>();
        const partners = new Map<string, Vec2>();
        arms.forEach((arm, i) => {
            const trim = shape.trims[i];
            if (trim.road > 0) trims.set(armKey(arm.way.id, arm.nodeIndex, arm.alongWay), trim.road);
            // in the way's frame, an arm against the way has its sides swapped
            marks.set(armKey(arm.way.id, arm.nodeIndex, arm.alongWay), arm.alongWay
                ? { left: trim.left, right: trim.right, lanes: trim.lanes, roadside: true }
                : { left: trim.right, right: trim.left, lanes: trim.lanes, roadside: true });
        });
        if (arms.length === 2) {
            partners.set(armKey(arms[0].way.id, arms[0].nodeIndex, arms[0].alongWay), arms[1].firstSegment);
            partners.set(armKey(arms[1].way.id, arms[1].nodeIndex, arms[1].alongWay), arms[0].firstSegment);
        }
        const assumed = arms.some(arm => arm.layout.assumed);
        result = {
            head: {
                nodeID: node.id,
                polygons: shape.polygons.map(ring => wound(ring.map(frame.toLoc))),
                kerbs: shape.kerbs.map(line => ({ line: line.map(frame.toLoc), assumed })),
                island: shape.island?.map(frame.toLoc),
                pavements: shape.pavements.map(ring => ring.map(frame.toLoc)),
                assumed
            },
            marks, trims, partners,
            cut: arms.length === 2 && !arms[0].isEnd
        };
    }
    headCache.set(node, { deps, signature, result });
    return result;
}


/* ---------- lanes parting round painted areas ---------- */

const partCache = new WeakMap<osmWay, { deps: unknown[]; parts: LanePart[] | undefined }>();

/** A painted area the lanes part round: a closed way, or a multipolygon relation (wiki: Key:road_marking) */
export type PartArea = osmWay | osmRelation;

/** A painted area's outlines: a closed way's nodes, or each outer ring of a multipolygon (its holes are islands) */
function partRings(area: PartArea, graph: coreGraph): Vec2[][] {
    if (area.type === 'way' && !area.isClosed()) {
        // a kerb or barrier mapped as a line: a thin band along it
        if (area.nodes.length < 2) return [];
        const frame = metricFrame((graph.entity(area.first()) as osmNode).loc);
        const line = lineLocs(area, graph).map(frame.toMetres);
        const half = lineBand / 2;
        const band = ring(offsetPolyline(line, line.map(() => -half)), offsetPolyline(line, line.map(() => half)));
        return [toLocs(frame, [...band, band[0]])];
    }
    if (area.type === 'way') return area.isClosed() && area.nodes.length >= 4 ? [lineLocs(area, graph)] : [];
    const polygons = (area as unknown as { multipolygon(g: coreGraph): Vec2[][][] }).multipolygon(graph);
    return polygons.map(p => p[0]).filter(ring => ring?.length > 3);
}

/** How many lane road arms meet at a node (a way through it counts twice) */
function junctionArms(nodeID: string, graph: coreGraph): number {
    let count = 0;
    for (const parent of graph.parentWays(graph.entity(nodeID as NodeId))) {
        if (!isLaneRoad(parent)) continue;
        const nodes = (parent as osmWay).nodes;
        for (let i = 0; i < nodes.length; i++) {
            if (nodes[i] === nodeID) count += (i > 0 ? 1 : 0) + (i < nodes.length - 1 ? 1 : 0);
        }
    }
    return count;
}

/** Whether the segment from `a` to `b` crosses the line `line` */
function crossesLine(a: Vec2, b: Vec2, line: Vec2[]): boolean {
    const d = sub(b, a);
    for (let i = 0; i < line.length - 1; i++) {
        const e = sub(line[i + 1], line[i]);
        const denom = d[0] * e[1] - d[1] * e[0];
        if (Math.abs(denom) < 1e-9) continue;
        const f = sub(line[i], a);
        const t = (f[0] * e[1] - f[1] * e[0]) / denom;
        const u = (f[0] * d[1] - f[1] * d[0]) / denom;
        if (t > 0 && t < 1 && u >= 0 && u <= 1) return true;
    }
    return false;
}

/** Each feature's outlines in metres, with its kind and whether it is mapped as a line (a band along it) */
function partPolygons(areas: PartArea[], graph: coreGraph, frame: MetricFrame): { polygon: Vec2[]; kind: LanePartKind; line: boolean }[] {
    return areas.flatMap(area => {
        const kind = lanePartKind(area.tags) ?? 'painted';
        const line = area.type === 'way' && !(area as osmWay).isClosed();
        return partRings(area, graph).map(ring => ({ polygon: ring.map(frame.toMetres), kind, line }));
    });
}

// the least a road moves sideways for a feature beside it: less reads as a wobble in its kerb, not as the road bending
// round anything (Brayford Way, Lincoln, w779435952, nudged 0.17 m where it leaves the bridge)
const leastSideMove = 0.25;
const movesSomething = (moves: [number, number, number][], beside = false) =>
    moves.some(([, a, b]) => Math.abs(a) >= (beside ? leastSideMove : 0.005) || Math.abs(b) >= 0.005);

/**
 * How far a road wants to move at each sample for a feature beside it (on its left, or its right): away by as much as
 * it runs over it, else in to meet hatching or a kerb line standing off (not an island, a wall or a pedestrian area,
 * which may stand well back), where nothing else lies between (an island behind the chevrons beside it is theirs to meet)
 */
function besideMoves(samples: [number, number, number][], onLeft: boolean, kind: LanePartKind, kerbsAt: (s: number) => number[],
    points: Vec2[], others: Vec2[][]): [number, number][] {
    // (an island's outline is rarely where the kerb is: drawing away towards its nose, it would pull the road over)
    const pulls = kind === 'painted' || kind === 'kerb';
    const clear = (at: number, from: number, to: number) => {
        const { point, direction } = pointAlong(points, at);
        const [a, b] = [add(point, scale(rightNormal(direction), from)), add(point, scale(rightNormal(direction), to))];
        return !others.some(other => pointInPolygon(a, other) || crossesLine(a, b, other));
    };
    return samples.map(([at, l, r]): [number, number] => {
        const [kl, kr] = kerbsAt(at);
        const over = onLeft ? r - kl : kr - l;
        if (kind === 'boundary') return [at, Math.max(0, over - boundarySlack)];
        if (over > 0) return [at, over];
        return [at, pulls && clear(at, onLeft ? kl : kr, onLeft ? r : l) ? -pullTowards(-over) : 0];
    });
}

/**
 * Which lane boundary a feature beside or among a road's lanes lies on, where it is widest (0 beyond the left kerb, the
 * lane count beyond the right), or null where the lanes do not part round it or move for it: painted across the
 * whole road (a box junction) or on one lane (a keep-clear marking), hatching lying along the kerb rather than
 * reaching well past it (between two roads), a kerb or barrier well inside the road, anything beside a roundabout's
 * ring (moving one of its ways would break the ring)
 */
function partEdge(samples: [number, number, number][], layout: LaneLayout, kind: LanePartKind, isLine: boolean, ring: boolean,
    placed: (s: number) => number[], kerbsAt: (s: number) => number[]): number | null {
    const n = layout.lanes.length;
    const widest = samples.reduce((best, p) => (p[2] - p[1] > best[2] - best[1] ? p : best));
    const [kerbLeft, kerbRight] = kerbsAt(widest[0]);
    const middle = (widest[1] + widest[2]) / 2;
    if (widest[1] <= kerbLeft + 0.5 && widest[2] >= kerbRight - 0.5) return null;
    let edge: number;
    if (isLine) {
        const side = lineSide(samples, kerbsAt, kind);
        if (side === null) return null;
        edge = side === 'left' ? 0 : n;
    } else if (kind === 'parking') {
        // (street parking is always beside the lanes, however far they run over it: proezd Apakova, Moscow, w1169101425
        // over the bay w776849968)
        edge = middle < (kerbLeft + kerbRight) / 2 ? 0 : n;
    } else if (middle <= kerbLeft) edge = 0;
    else if (middle >= kerbRight) edge = n;
    else {
        const shift = placed(widest[0])[0] - layout.edges[0];
        edge = 1;
        for (let e = 1; e < n; e++) if (Math.abs(layout.edges[e] + shift - middle) < Math.abs(layout.edges[edge] + shift - middle)) edge = e;
        const line = layout.edges[edge] + shift;
        if (n < 2 || widest[1] > line + 0.5 || widest[2] < line - 0.5) return null;
    }
    if (kind === 'painted' && edge === 0 && widest[1] > kerbLeft - 1.5) return null;
    if (kind === 'painted' && edge === n && widest[2] < kerbRight + 1.5) return null;
    if (ring && (edge === 0 || edge === n)) return null;
    return edge;
}

/**
 * The side of the road a kerb or a barrier mapped as a line lies on (its band's samples along the way, see
 * partsFromAreas), or null where it lies well inside the road (a kerb round an island the road passes) or on neither
 */
function lineSide(samples: [number, number, number][], kerbsAt: (s: number) => number[], kind: LanePartKind): 'left' | 'right' | null {
    let side = 0;
    let inside = 0;
    // (the lanes may run over a boundary by its slack before it counts)
    const margin = 1.5 + (kind === 'boundary' ? boundarySlack : 0);
    for (const [at, l, r] of samples) {
        const [kl, kr] = kerbsAt(at);
        const middle = (l + r) / 2;
        side += Math.sign(middle - (kl + kr) / 2);
        if (middle > kl + margin && middle < kr - margin) inside++;
    }
    if (!side || inside > samples.length / 4) return null;
    return side < 0 ? 'left' : 'right';
}

/**
 * The painted areas (`isLanePartArea`) a road's lanes part round, sampled along the way: an area between its lanes
 * (a hatched box), or one beside it reaching well past its kerb (chevrons between a motorway and a slip road leaving
 * it). Not an area painted across the whole road (a box junction) or sitting at the kerb (a keep-clear marking), nor
 * one with another road between it and this one (the hatching round a roundabout's middle, seen from a road joining
 * it). A roundabout's ring keeps to its line beside painted areas (moving one of its ways would break the ring): only
 * areas between its lanes part them.
 */
function partsFromAreas(way: osmWay, graph: coreGraph, areas: PartArea[], roads: osmWay[] = [], fitted?: WayVisual): LanePart[] | undefined {
    if (!areas.length || hasPlacement(way)) return undefined;
    const extent = way.extent(graph).padByMeters(15);
    const near = areas.filter(area => area.extent(graph).intersects(extent));
    if (!near.length) return undefined;
    const others = roads.filter(road => road !== way && road.extent(graph).intersects(extent));

    const deps: unknown[] = [laneWidthScale(), ...way.nodes.map(id => graph.entity(id)), ...near.flatMap(area => areaDeps(area, graph)),
        ...others.flatMap(road => [road, ...road.nodes.map(id => graph.entity(id))]), fitted?.fit, fitted?.widths];
    const cached = partCache.get(way);
    if (cached && cached.deps.length === deps.length && cached.deps.every((d, i) => d === deps[i])) return cached.parts;

    const layout = cachedLayout(way, graph);
    const n = layout.lanes.length;
    const ring = isRing(way);
    const frame = metricFrame((graph.entity(way.first()) as osmNode).loc);
    const points = lineLocs(way, graph).map(frame.toMetres);
    const otherLines = others.map(road => lineLocs(road, graph).map(frame.toMetres));
    const total = polylineLength(points);
    // (where the road is fitted into its area or between its kerbs, as fitted)
    const fit: WayVisual | undefined = fitted?.fit || fitted?.widths ? { ...noVisual, fit: fitted.fit, widths: fitted.widths } : undefined;
    const placed = (s: number) => {
        if (fit) {
            const edges = edgesAt(layout, fit, s, total);
            return [edges[0], edges[n]];
        }
        const shift = layout.shiftStart + (layout.shiftEnd - layout.shiftStart) * (total > 0 ? s / total : 0);
        return [layout.edges[0] + shift, layout.edges[n] + shift];
    };
    // the kerbs, past the strips on the carriageway (a cycle lane, parking on the road): where an island, a kerb, a
    // barrier or a pedestrian area meets the road
    const onRoad = (strips: LaneLayout['roadside']['left']) => strips.reduce((sum, strip) => sum + (stripOnCarriageway(strip) ? strip.width : 0), 0);
    const [onLeft, onRight] = [onRoad(layout.roadside.left), onRoad(layout.roadside.right)];
    const carriageway = (s: number) => {
        const [l, r] = placed(s);
        return [l - onLeft, r + onRight];
    };
    const parts: LanePart[] = [];
    // the moves wanted beside the road, before smoothing, to steady each side's as one (see steadySides)
    const rawMoves = new Map<LanePart, [number, number][]>();
    const step = Math.max(1, Math.min(2, total / 200));
    const pinStart = junctionArms(way.first(), graph) >= 3;
    const pinEnd = junctionArms(way.last(), graph) >= 3;
    const polygons = partPolygons(near, graph, frame);
    for (const { polygon, kind, line: isLine } of polygons) {
        const painted = kind === 'painted';
        const kerbsAt = painted ? placed : carriageway;
        const samples: [number, number, number][] = [];
        for (let s = 0; s <= total; s += step) {
            const at = pointAlong(points, s);
            const normal = rightNormal(at.direction);
            // where the line straight across the road here crosses the area's outline
            let left = Infinity;
            let right = -Infinity;
            for (let i = 0; i < polygon.length - 1; i++) {
                const a = polygon[i];
                const e = sub(polygon[i + 1], a);
                const denom = normal[0] * e[1] - normal[1] * e[0];
                if (Math.abs(denom) < 1e-9) continue;
                const d = sub(a, at.point);
                const t = (d[0] * e[1] - d[1] * e[0]) / denom;
                const u = (d[0] * normal[1] - d[1] * normal[0]) / denom;
                if (u < 0 || u > 1) continue;
                left = Math.min(left, t);
                right = Math.max(right, t);
            }
            if (right - left < 0.05) continue;
            const [kerbLeft, kerbRight] = kerbsAt(s);
            // only where it is beside the lanes: overlapping them, or within a few metres of a kerb
            if (right < kerbLeft - partReach || left > kerbRight + partReach) continue;
            // not where another road runs between this one and the area (the area is that road's)
            const nearSide = left > 0 ? left : right < 0 ? right : 0;
            if (nearSide && otherLines.some(line => crossesLine(at.point, add(at.point, scale(normal, nearSide)), line))) continue;
            samples.push([s, left, right]);
        }
        if (samples.length < 2 || samples[samples.length - 1][0] - samples[0][0] < 3) continue;

        // which boundary it lies on
        const edge = partEdge(samples, layout, kind, isLine, ring, placed, kerbsAt);
        if (edge === null) continue;
        // how the lanes move for it, smoothed along the road (beside it, see besideMoves)
        let moves: [number, number, number][];
        let wanted: [number, number][] | undefined;
        if (edge === 0 || edge === n) {
            const others = polygons.filter(other => other.polygon !== polygon).map(other => other.polygon);
            wanted = besideMoves(samples, edge === 0, kind, kerbsAt, points, others);
            moves = smoothMoves(wanted, total).map(([at, v]) => [at, v, 0]);
        } else {
            const line = (at: number) => placed(at)[0] - layout.edges[0] + layout.edges[edge];
            const lefts = smoothMoves(samples.map(([at, l]): [number, number] => [at, Math.max(0, line(at) - l)]), total);
            const rights = smoothMoves(samples.map(([at, , r]): [number, number] => [at, Math.max(0, r - line(at))]), total);
            moves = lefts.map(([at, v], i) => [at, Math.max(0, v), Math.max(0, rights[i]?.[1] ?? 0)]);
        }
        // (one beside the road, too far off to meet and clear of it, moves nothing)
        if (movesSomething(moves, edge === 0 || edge === n)) {
            parts.push({ edge, samples, moves });
            if (wanted) rawMoves.set(parts[parts.length - 1], wanted);
        }
    }
    steadySides(parts, rawMoves, n, total, step);
    pushesWithinRoom(parts, n, fitted?.alongside, placed, step);
    // at a junction end (three arms or more) the lanes must meet the roads there: the move eases to nothing at
    // the junction, at the taper's rate, rather than leaving its lanes off the others'
    if (pinStart || pinEnd) {
        for (const part of parts) {
            if (!part.moves.length) continue;
            part.moves = part.moves.map(([at, a, b]): [number, number, number] => {
                const cap = Math.min(pinStart ? at / moveTaper : Infinity, pinEnd ? (total - at) / moveTaper : Infinity);
                return [at, Math.max(-cap, Math.min(cap, a)), Math.min(cap, b)];
            });
            if (pinStart && part.moves[0][0] > 0) part.moves.unshift([0, 0, 0]);
            if (pinEnd && part.moves[part.moves.length - 1][0] < total) part.moves.push([total, 0, 0]);
        }
    }
    const result = parts.length ? parts : undefined;
    partCache.set(way, { deps, parts: result });
    return result;
}


/**
 * Moving off a kerb never takes the lanes over a road alongside (see fitToKerbs; proezd Apakova, Moscow, w1169101425:
 * held off a kerb jutting out ahead, it lay over the other carriageway's lanes): each push at most the room there
 */
function pushesWithinRoom(parts: LanePart[], n: number, bounds: WayVisual['alongside'], placed: (s: number) => number[], step: number) {
    if (!bounds?.length) return;
    const boundAt = (at: number) => bounds.reduce<[number, number | null, number | null] | null>((best, b) =>
        (Math.abs(b[0] - at) <= step + 1 && (!best || Math.abs(b[0] - at) < Math.abs(best[0] - at)) ? b : best), null);
    for (const part of parts) {
        if (part.edge !== 0 && part.edge !== n) continue;
        part.moves = part.moves.map(([at, a, b]): [number, number, number] => {
            const bound = boundAt(at);
            if (!bound || a <= 0) return [at, a, b];
            const [l, r] = placed(at);
            // (a push on the left moves the road right, on the right left)
            const room = part.edge === 0 ? (bound[2] === null ? Infinity : bound[2] - r) : (bound[1] === null ? Infinity : l - bound[1]);
            return [at, Math.min(a, Math.max(0, room)), b];
        });
    }
}

/** Each road's painted areas to part round, added to its drawing shifts */
function addLaneParts(ways: osmWay[], graph: coreGraph, partAreas: PartArea[], visuals: Map<string, WayVisual>) {
    if (!partAreas.length) return;
    for (const way of ways) {
        const parts = partsFromAreas(way, graph, partAreas, ways, visuals.get(way.id));
        if (parts) visuals.set(way.id, { ...(visuals.get(way.id) ?? noVisual), parts });
    }
}


/* ---------- fitting roads into mapped carriageway areas ---------- */

/** A carriageway area: a closed way, or a multipolygon relation (its largest outer ring) */
export type CarriagewayArea = osmWay | osmRelation;

/** An area's outline in lon/lat: a way's nodes, or a multipolygon's largest outer ring */
function areaOutline(area: CarriagewayArea, graph: coreGraph): Vec2[] {
    if (area.type === 'way') return lineLocs(area, graph);
    const polygons = (area as unknown as { multipolygon(g: coreGraph): Vec2[][][] }).multipolygon(graph);
    const outers = polygons.map(p => p[0]).filter(ring => ring?.length > 3);
    const extentOf = (ring: Vec2[]) => {
        const xs = ring.map(p => p[0]);
        const ys = ring.map(p => p[1]);
        return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
    };
    return outers.sort((a, b) => extentOf(b) - extentOf(a))[0] ?? [];
}

/** What an area's outline depends on, for caches: the area, and its member ways and nodes */
function areaDeps(area: CarriagewayArea, graph: coreGraph): unknown[] {
    if (area.type === 'way') return [area, ...area.nodes.map(id => graph.entity(id))];
    return [area, ...area.members.flatMap(m => {
        const member = m.type === 'way' ? graph.hasEntity(m.id as WayId) as osmWay | undefined : undefined;
        return member ? [member, ...member.nodes.map(id => graph.entity(id))] : [];
    })];
}

const fitCache = new WeakMap<osmWay, { deps: unknown[]; fit: [number, number][] | undefined }>();

/**
 * Where a mapped carriageway area (`area:highway=primary` etc.) covers a road, the sideways shift
 * that centres the road's lanes in it, sampled along the way. Undefined when no area covers the
 * road, or it already sits in the middle.
 */
function fitToAreas(way: osmWay, graph: coreGraph, areas: CarriagewayArea[]): [number, number][] | undefined {
    if (!areas.length || hasPlacement(way)) return undefined;
    const extent = way.extent(graph);
    const near = areas.filter(area => area.extent(graph).intersects(extent));
    if (!near.length) return undefined;

    const deps: unknown[] = [laneWidthScale(), ...way.nodes.map(id => graph.entity(id)), ...near.flatMap(area => areaDeps(area, graph))];
    const cached = fitCache.get(way);
    if (cached && cached.deps.length === deps.length && cached.deps.every((d, i) => d === deps[i])) return cached.fit;

    const layout = cachedLayout(way, graph);
    const frame = metricFrame((graph.entity(way.first()) as osmNode).loc);
    const points = lineLocs(way, graph).map(frame.toMetres);
    const total = polylineLength(points);
    const polygons = near.map(area => areaOutline(area, graph).map(frame.toMetres)).filter(ring => ring.length > 3);
    const bandWidth = layout.total;

    const samples: [number, number][] = [];
    const step = Math.max(4, total / 150);
    for (let s = Math.min(2, total / 2); s < total; s += step) {
        const at = pointAlong(points, s);
        const normal = rightNormal(at.direction);
        const polygon = polygons.find(poly => pointInPolygon(at.point, poly));
        if (!polygon) continue;
        // the area's edges straight across the road from this point
        let left = -Infinity;
        let right = Infinity;
        for (let i = 0; i < polygon.length - 1; i++) {
            const a = polygon[i];
            const e = sub(polygon[i + 1], a);
            const denom = normal[0] * e[1] - normal[1] * e[0];
            if (Math.abs(denom) < 1e-9) continue;
            const d = sub(a, at.point);
            const t = (d[0] * e[1] - d[1] * e[0]) / denom;          // along the normal
            const u = (d[0] * normal[1] - d[1] * normal[0]) / denom; // along the edge
            if (u < 0 || u > 1) continue;
            if (t >= 0) right = Math.min(right, t);
            else left = Math.max(left, t);
        }
        if (!Number.isFinite(left) || !Number.isFinite(right)) continue;
        const width = right - left;
        // an area much narrower or wider than the road is not its carriageway (a plaza, a car park)
        if (width < bandWidth * 0.6 || width > bandWidth * 2.5) continue;
        const t = total > 0 ? s / total : 0;
        const shift = layout.shiftStart + (layout.shiftEnd - layout.shiftStart) * t;
        const bandCentre = (layout.edges[0] + layout.edges[layout.edges.length - 1]) / 2 + shift;
        const offset = (left + right) / 2 - bandCentre;
        // moving the road by more than half its width would take it out of its own line: the area is not where it runs
        if (Math.abs(offset) > Math.max(1.5, bandWidth / 2)) continue;
        samples.push([s, offset]);
    }

    // a running median irons out kinks where the area's outline has corners
    const smoothed: [number, number][] = samples.map(([sAt], i) => {
        const window = samples.slice(Math.max(0, i - 2), i + 3).map(p => p[1]).sort((a, b) => a - b);
        return [sAt, window[Math.floor(window.length / 2)]];
    });
    const fit = smoothed.length && smoothed.some(p => Math.abs(p[1]) > 0.3) ? smoothed : undefined;
    fitCache.set(way, { deps, fit });
    return fit;
}


/** Each road not placed by an area fitted between the kerb lines and roads either side of it (see fitToKerbs) */
function fitBetweenKerbs(ways: osmWay[], graph: coreGraph, kerbLines: osmWay[], visuals: Map<string, WayVisual>) {
    for (const way of ways) {
        if (visuals.get(way.id)?.fit) continue;
        const kerbFit = fitToKerbs(way, graph, kerbLines, ways);
        if (kerbFit) visuals.set(way.id, { ...noVisual, ...kerbFit });
    }
}

/** Each road running on out of another's lanes kept to the kerb lines beside it (see runsAlongKerbs) */
function keepRunsToKerbs(graph: coreGraph, kerbLines: osmWay[], visuals: Map<string, WayVisual>) {
    for (const [id, visual] of visuals) {
        if (!visual.runs?.length) continue;
        const way = graph.entity(id as WayId) as osmWay;
        // (its runs eased in its offsets, so the kerbs are kept to along the lanes as they are drawn)
        const eased: WayVisual = { ...visual, runs: visual.runs.map(run => (run.hold ? run : { ...run, eased: true })) };
        const alongKerbs = runsAlongKerbs(way, graph, kerbLines, eased);
        if (alongKerbs) visuals.set(id, { ...eased, alongKerbs });
    }
}

/** Lane boundaries (from the left kerb to the right) each `scale` times as far from their middle */
function scaleAboutMiddle(edges: number[], scale: number) {
    if (scale === 1) return;
    const middle = (edges[0] + edges[edges.length - 1]) / 2;
    for (let e = 0; e < edges.length; e++) edges[e] = middle + (edges[e] - middle) * scale;
}

/** A road running on out of another's lanes, its lanes and the gaps its run leaves between them moved sideways */
function moveRun(edges: number[], gaps: { left: number; right: number; run?: boolean }[], by: number) {
    if (!by) return;
    for (let e = 0; e < edges.length; e++) edges[e] += by;
    for (const g of gaps) {
        if (!g.run) continue;
        g.left += by;
        g.right += by;
    }
}

/** The lane width scale at distance `s` from (distance, scale) points: interpolated, easing back to 1 past their ends */
function widthScale(widths: [number, number][] | undefined, s: number): number {
    if (!widths?.length) return 1;
    const first = widths[0];
    const last = widths[widths.length - 1];
    if (s <= first[0]) return 1 + (first[1] - 1) * (1 - smooth((first[0] - s) / taperLength));
    if (s >= last[0]) return 1 + (last[1] - 1) * (1 - smooth((s - last[0]) / taperLength));
    const i = widths.findIndex(p => p[0] >= s);
    const [s0, v0] = widths[i - 1];
    const [s1, v1] = widths[i];
    return v0 + (v1 - v0) * (s1 > s0 ? (s - s0) / (s1 - s0) : 0);
}

// a road running on out of another's lanes is drawn in to meet a kerb beside it standing off by up to this much
// (further off, the kerb is the corner opening out)
const runKerbReach = 1.5;
// its path along the kerbs is smoothed over about this many metres either side (a Gaussian's sigma), so it bends round
// a kerb's corners and the way's own nodes as a curve, not a step
const runKerbSmooth = 3;
// and eases from the lanes it runs out of, and into the road it meets, over this many metres at each end
const runKerbEase = 6;
// its lanes turn from its end's cut onto its own line over this many metres (see offsetPolyline)
const runCutBlend = 6;

/** `values` (every `step` metres) smoothed with a Gaussian of `sigma` metres, carried on straight past their ends */
function gaussianSmooth(values: number[], step: number, sigma: number): number[] {
    const n = values.length;
    const reach = Math.ceil((3 * sigma) / step);
    const weights = Array.from({ length: reach * 2 + 1 }, (_, i) => Math.exp(-(((i - reach) * step) ** 2) / (2 * sigma * sigma)));
    // (past an end the values run on as they arrive there: mirrored about the end value, so a slope carries on)
    const at = (i: number) => (i < 0 ? 2 * values[0] - values[Math.min(n - 1, -i)]
        : i >= n ? 2 * values[n - 1] - values[Math.max(0, 2 * (n - 1) - i)] : values[i]);
    return values.map((_, i) => {
        let sum = 0;
        let weight = 0;
        for (let j = -reach; j <= reach; j++) {
            sum += at(i + j) * weights[j + reach];
            weight += weights[j + reach];
        }
        return sum / weight;
    });
}

/**
 * A road running on out of another road's lanes (a ForkRun) runs straight from where those lanes are to its own line,
 * which can cut a corner over the kerb mapped beside it, or leave the kerb standing off: kept to the kerb lines either
 * side as it goes, moving in off one it would run over and in to meet one standing off a little, easing to nothing at
 * its ends (Mytnaya Street, Moscow: the link w1169101421 to Apakov Passage turning round the kerb w313684112).
 *
 * The moves are worked out along the whole way and smoothed as one, never taken one place at a time: a kerb's offset
 * jumps wherever the way's line turns at a node, and the old moves switched between a push off one stretch of kerb and
 * a pull in to the next, so the lanes were pushed and pulled into steps (1.1 m in a metre on the link above). Instead
 * the moves are smoothed (a Gaussian over `runKerbSmooth`), then smoothed again held off any kerb they still run over,
 * until they clear it: one curve round the corner, inside its kerb.
 */
function runsAlongKerbs(way: osmWay, graph: coreGraph, kerbs: osmWay[], visual: WayVisual): [number, number][] | undefined {
    if (!visual.runs?.length || !kerbs.length) return undefined;
    const extent = way.extent(graph).padByMeters(15);
    const near = kerbs.filter(kerb => kerb.extent(graph).intersects(extent));
    if (!near.length) return undefined;
    const layout = cachedLayout(way, graph);
    const n = layout.lanes.length;
    const frame = metricFrame((graph.entity(way.first()) as osmNode).loc);
    const points = lineLocs(way, graph).map(frame.toMetres);
    const lines = near.map(kerb => lineLocs(kerb, graph).map(frame.toMetres));
    const total = polylineLength(points);
    if (total < 4) return undefined;
    const [onLeft, onRight] = [onCarriageway(layout.roadside.left), onCarriageway(layout.roadside.right)];
    const step = 0.5;
    const count = Math.max(2, Math.round(total / step) + 1);
    const at = Array.from({ length: count }, (_, i) => (i === count - 1 ? total : i * (total / (count - 1))));
    // the move each place wants, and the least and most it may be
    const wish: number[] = [];
    const least: number[] = [];
    const most: number[] = [];
    let any = false;
    for (const s of at) {
        const point = pointAlong(points, Math.min(Math.max(s, 0.01), total - 0.01));
        const normal = rightNormal(point.direction);
        const edges = edgesAt(layout, visual, s, total);
        const [l, r] = [edges[0] - onLeft, edges[n] + onRight];
        const mid = (l + r) / 2;
        // the kerbs straight across the road here nearest its edges, on the side of the middle each edge is
        let kl: number | undefined;
        let kr: number | undefined;
        for (const line of lines) {
            for (let i = 0; i + 1 < line.length; i++) {
                const t = crossingAt(line[i], line[i + 1], point.point, normal);
                if (t === null) continue;
                if (t < mid && t > l - runKerbReach * 2 && (kl === undefined || t > kl)) kl = t;
                if (t > mid && t < r + runKerbReach * 2 && (kr === undefined || t < kr)) kr = t;
            }
        }
        // in to meet a kerb standing off, the less the further off it is (moving right is positive); never over one
        const meet = (gap: number) => (gap <= 0 ? 0 : gap * Math.max(0, Math.min(1, (runKerbReach * 2 - gap) / runKerbReach)));
        const wants: number[] = [];
        let lo = -Infinity;
        let hi = Infinity;
        // (a few centimetres over is the kerb line's own drawing, not worth a move)
        if (kl !== undefined) {
            wants.push(-meet(l - kl));
            if (l - kl < -leastSideMove) lo = kl - l;
        }
        if (kr !== undefined) {
            wants.push(meet(kr - r));
            if (kr - r < -leastSideMove) hi = kr - r;
        }
        // (kerbs closer than the lanes are wide: halfway between)
        if (lo > hi) {
            lo = (lo + hi) / 2;
            hi = lo;
        }
        const w = wants.length ? wants.reduce((a, b) => a + b, 0) / wants.length : 0;
        any ||= wants.length > 0;
        wish.push(Math.max(lo, Math.min(hi, w)));
        least.push(lo);
        most.push(hi);
    }
    // (a kerb beside the lanes for less than a metre is a kerb's corner, or one measured across a corner of the way's
    // line, not the road's edge: left out)
    const active = wish.map((w, i) => w !== 0 || least[i] > -Infinity || most[i] < Infinity);
    for (let i = 0; i < count;) {
        let j = i;
        while (j < count && active[j] === active[i]) j++;
        if (active[i] && (j - i) * step < 1) {
            for (let k = i; k < j; k++) [wish[k], least[k], most[k]] = [0, -Infinity, Infinity];
        }
        i = j;
    }
    if (!any || !wish.some(w => w !== 0) && least.every(v => v === -Infinity) && most.every(v => v === Infinity)) return undefined;
    // the moves smoothed as one, then held off the kerbs where the smoothing took them over one, and smoothed again
    const target = wish.slice();
    let path = gaussianSmooth(target, step, runKerbSmooth);
    for (let round = 0; round < 12; round++) {
        let over = 0;
        path.forEach((move, i) => {
            const by = move > most[i] ? most[i] - move : move < least[i] ? least[i] - move : 0;
            target[i] += by;
            over = Math.max(over, Math.abs(by));
        });
        if (over < 0.02) break;
        path = gaussianSmooth(target, step, runKerbSmooth);
    }
    // nothing at the ends: where it runs out of the other road's lanes, and where it meets the next road
    const ease = Math.min(runKerbEase, total / 3);
    const result = at.map((s, i): [number, number] => {
        // (still never over a kerb: the stem's lanes there are inside it)
        const move = Math.max(least[i], Math.min(most[i], path[i] * smooth(Math.min(s, total - s) / ease)));
        return [s, Math.abs(move) < 0.005 ? 0 : move];
    });
    // (only drawn in to a kerb standing off by half a metre or more: less is not worth bending the lanes for)
    const clears = least.some(v => v > -Infinity) || most.some(v => v < Infinity);
    return result.some(p => Math.abs(p[1]) >= (clears ? leastSideMove : 2 * leastSideMove)) ? result : undefined;
}

// lanes fitted between kerbs grow by at most this much, and shrink by at most kerbFitNarrowing (a 3.65 m lane: 2.9 to
// 4.2 m; proezd Apakova, Moscow, w1169101425: four lanes in 11.7 m between the other carriageway and a parking bay)
const kerbFitRange = 0.15;
const kerbFitNarrowing = 0.2;
// a kerb counts as the road's edge within this many metres of where the road's edge is drawn
const kerbFitReach = 2.5;

/** Whether a road's widths are tagged (`width`, `width:carriageway`, `est_width`, `width:lanes*`): those are kept */
const widthTagged = (tags: Record<string, string>) =>
    Object.keys(tags).some(key => key === 'width' || key === 'width:carriageway' || key === 'est_width' || key.startsWith('width:lanes'));

const kerbFitCache = new WeakMap<osmWay, { deps: unknown[]; result: KerbFit | undefined }>();

/**
 * Where kerb lines (`barrier=kerb`) are mapped either side of a road whose widths are not tagged, its lanes narrowed or
 * widened (by up to `kerbFitNarrowing` or `kerbFitRange`) and moved to fill the road between them, sampled along the way: the lane widths
 * Lane Studio assumes are a guess, the kerbs are where the road is (Mytnaya Street, Moscow, w1169101418: seven 3.65 m
 * lanes between kerbs 23.9 m apart). Undefined where there are no kerbs both sides, or the road already fits.
 */
type KerbFit = { widths?: [number, number][]; fit?: [number, number][]; alongside?: [number, number | null, number | null][] };

/** Where a line from `point` along `normal` crosses the segment a to b: how far along the normal, or null */
function crossingAt(a: Vec2, b: Vec2, point: Vec2, normal: Vec2): number | null {
    const e = sub(b, a);
    const denom = normal[0] * e[1] - normal[1] * e[0];
    if (Math.abs(denom) < 1e-9) return null;
    const d = sub(a, point);
    const u = (d[0] * normal[1] - d[1] * normal[0]) / denom;
    return u < 0 || u > 1 ? null : (d[0] * e[1] - d[1] * e[0]) / denom;
}

/** The kerb lines straight across a road at a point, nearest where its edges are drawn (within kerbFitReach) */
function kerbsBeside(lines: Vec2[][], point: Vec2, normal: Vec2, leftEdge: number, rightEdge: number): [number | undefined, number | undefined] {
    let left: number | undefined;
    let right: number | undefined;
    for (const line of lines) {
        for (let i = 0; i + 1 < line.length; i++) {
            const t = crossingAt(line[i], line[i + 1], point, normal);
            if (t === null) continue;
            if (Math.abs(t - leftEdge) <= kerbFitReach && (left === undefined || Math.abs(t - leftEdge) < Math.abs(left - leftEdge))) left = t;
            if (Math.abs(t - rightEdge) <= kerbFitReach && (right === undefined || Math.abs(t - rightEdge) < Math.abs(right - rightEdge))) right = t;
        }
    }
    return [left, right];
}

/**
 * The near sides of street parking areas straight across a road at a point (`amenity=parking` with
 * `parking=street_side|lane`, mapped beside the carriageway): the edge the road keeps to on that side, however far its
 * lanes, as Lane Studio guesses their widths, run over the bay (proezd Apakova, Moscow, w1169101425 over w776849968)
 */
function baysBeside(bays: Vec2[][], point: Vec2, normal: Vec2, leftEdge: number, rightEdge: number): [number | undefined, number | undefined] {
    const middle = (leftEdge + rightEdge) / 2;
    let left: number | undefined;
    let right: number | undefined;
    for (const bay of bays) {
        const crossings: number[] = [];
        for (let i = 0; i + 1 < bay.length; i++) {
            const t = crossingAt(bay[i], bay[i + 1], point, normal);
            if (t !== null) crossings.push(t);
        }
        if (crossings.length < 2) continue;
        const [near, far] = [Math.min(...crossings), Math.max(...crossings)];
        if (near > middle && near < rightEdge + kerbFitReach) right = Math.min(right ?? Infinity, near);
        else if (far < middle && far > leftEdge - kerbFitReach) left = Math.max(left ?? -Infinity, far);
    }
    return [left, right];
}

/** A road alongside: its line, and the band its carriageway takes about it */
interface RoadBeside {
    line: Vec2[];
    left: number;
    right: number;
}

/**
 * Where roads alongside a road at a point, running the same way or the other, overlap its carriageway (from `leftEdge`
 * to `rightEdge`): the middle of the overlap each side, so they share it half each (proezd Apakova, Moscow: its two
 * one-way carriageways, w1169101415 and w1169101425, mapped 10 m apart with four lanes each)
 */
function roadsBeside(others: RoadBeside[], point: Vec2, direction: Vec2, leftEdge: number, rightEdge: number): [number | undefined, number | undefined] {
    const normal = rightNormal(direction);
    const middle = (leftEdge + rightEdge) / 2;
    let left: number | undefined;
    let right: number | undefined;
    for (const other of others) {
        for (let i = 0; i + 1 < other.line.length; i++) {
            const e = sub(other.line[i + 1], other.line[i]);
            const length = Math.hypot(e[0], e[1]);
            // (running alongside, not across)
            const along = length > 1e-6 ? (e[0] * direction[0] + e[1] * direction[1]) / length : 0;
            if (Math.abs(along) < Math.cos(Math.PI / 7)) continue;
            const t = crossingAt(other.line[i], other.line[i + 1], point, normal);
            if (t === null || Math.abs(t - middle) > rightEdge - leftEdge + 25) continue;
            // its band across this road (its right is this road's left where it runs the other way)
            const [from, to] = along > 0 ? [t + other.left, t + other.right] : [t - other.right, t - other.left];
            if ((from + to) / 2 < middle) {
                if (to > leftEdge && from < leftEdge) left = Math.max(left ?? -Infinity, (leftEdge + to) / 2);
            } else if (from < rightEdge && to > rightEdge) right = Math.min(right ?? Infinity, (rightEdge + from) / 2);
        }
    }
    return [left, right];
}

/** The carriageway a road's roadside strips on it take up, one side */
const onCarriageway = (strips: LaneLayout['roadside']['left']) => strips.reduce((sum, strip) => sum + (stripOnCarriageway(strip) ? strip.width : 0), 0);

/**
 * The fit from samples (distance along, width scale, offset) and where roads alongside leave the road: none unless the
 * kerbs or roads are there for a stretch, not one place, and the road then moves or its lanes change
 */
function kerbFitOf(samples: [number, number, number][], alongside: [number, number | null, number | null][]): KerbFit | undefined {
    if (samples.length < 3 || samples[samples.length - 1][0] - samples[0][0] < 8) return undefined;
    // a running median irons out kinks where the kerbs have corners
    const median = (k: 1 | 2) => samples.map(([at], i): [number, number] => {
        const window = samples.slice(Math.max(0, i - 2), i + 3).map(p => p[k]).sort((a, b) => a - b);
        return [at, window[Math.floor(window.length / 2)]];
    });
    const widths = median(1);
    const fit = median(2);
    const moves = widths.some(p => Math.abs(p[1] - 1) > 0.02);
    const shifts = fit.some(p => Math.abs(p[1]) > 0.3);
    if (!moves && !shifts) return undefined;
    // (in the road's own frame: the fit moves the road, not where the road alongside leaves it)
    return { ...(moves ? { widths } : {}), ...(shifts ? { fit } : {}), ...(alongside.length ? { alongside } : {}) };
}

function fitToKerbs(way: osmWay, graph: coreGraph, kerbs: osmWay[], roads: osmWay[] = []): KerbFit | undefined {
    if (hasPlacement(way) || widthTagged(way.tags) || isRing(way)) return undefined;
    const extent = way.extent(graph).padByMeters(15);
    const near = kerbs.filter(kerb => kerb.extent(graph).intersects(extent));
    // (the other roads alongside: not one it joins, nor a ring)
    const own = new Set(way.nodes);
    const beside = roads.filter(road => road !== way && !isRing(road) && !road.nodes.some(id => own.has(id)) &&
        road.extent(graph).intersects(extent));
    if (near.length + beside.length < 1) return undefined;
    const deps: unknown[] = [laneWidthScale(), ...way.nodes.map(id => graph.entity(id)), ...near.flatMap(kerb => [kerb, ...kerb.nodes.map(id => graph.entity(id))]),
        ...beside.flatMap(road => [road, ...road.nodes.map(id => graph.entity(id))])];
    const cached = kerbFitCache.get(way);
    if (cached && cached.deps.length === deps.length && cached.deps.every((d, i) => d === deps[i])) return cached.result;

    const layout = cachedLayout(way, graph);
    const n = layout.lanes.length;
    const frame = metricFrame((graph.entity(way.first()) as osmNode).loc);
    const points = lineLocs(way, graph).map(frame.toMetres);
    const lines = near.filter(kerb => !kerb.isClosed()).map(kerb => lineLocs(kerb, graph).map(frame.toMetres));
    const bays = near.filter(kerb => kerb.isClosed()).map(kerb => lineLocs(kerb, graph).map(frame.toMetres));
    const total = polylineLength(points);
    const [onLeft, onRight] = [onCarriageway(layout.roadside.left), onCarriageway(layout.roadside.right)];
    const band = layout.edges[n] - layout.edges[0];
    const others: RoadBeside[] = beside.map(road => {
        const other = cachedLayout(road, graph);
        return { line: lineLocs(road, graph).map(frame.toMetres), left: other.edges[0] - onCarriageway(other.roadside.left),
            right: other.edges[other.lanes.length] + onCarriageway(other.roadside.right) };
    });
    const samples: [number, number, number][] = [];
    const alongside: [number, number | null, number | null][] = [];
    const end = band > 0 ? total : 0;
    for (let s = Math.min(1, total / 2); s < end; s += Math.max(2, total / 100)) {
        const at = pointAlong(points, s);
        const shift = layout.shiftStart + (layout.shiftEnd - layout.shiftStart) * (total > 0 ? s / total : 0);
        const [leftEdge, rightEdge] = [layout.edges[0] + shift - onLeft, layout.edges[n] + shift + onRight];
        let [left, right] = kerbsBeside(lines, at.point, rightNormal(at.direction), leftEdge, rightEdge);
        const [leftBay, rightBay] = baysBeside(bays, at.point, rightNormal(at.direction), leftEdge, rightEdge);
        if (leftBay !== undefined && (left === undefined || leftBay > left)) left = leftBay;
        if (rightBay !== undefined && (right === undefined || rightBay < right)) right = rightBay;
        const [leftRoad, rightRoad] = roadsBeside(others, at.point, at.direction, leftEdge, rightEdge);
        if (leftRoad !== undefined || rightRoad !== undefined) alongside.push([s, leftRoad ?? null, rightRoad ?? null]);
        if (leftRoad !== undefined && (left === undefined || leftRoad > left)) left = leftRoad;
        if (rightRoad !== undefined && (right === undefined || rightRoad < right)) right = rightRoad;
        // with only a road alongside to go by, moved off it as far as they overlap, its lanes as they are
        if (left === undefined || right === undefined) {
            if (leftRoad !== undefined && left === leftRoad) samples.push([s, 1, leftRoad - leftEdge]);
            else if (rightRoad !== undefined && right === rightRoad) samples.push([s, 1, rightRoad - rightEdge]);
            continue;
        }
        const scale = ((right - onRight) - (left + onLeft)) / band;
        if (right - left < 2 || scale < 1 - 2 * kerbFitRange || scale > 1 + 2 * kerbFitRange) continue;
        const middle = (layout.edges[0] + layout.edges[n]) / 2 + shift;
        samples.push([s, Math.max(1 - kerbFitNarrowing, Math.min(1 + kerbFitRange, scale)), (left + onLeft + right - onRight) / 2 - middle]);
    }
    const result = kerbFitOf(samples, alongside);
    kerbFitCache.set(way, { deps, result });
    return result;
}

/**
 * Which road each mapped carriageway area is the surface of: the road lying most inside it (by
 * length inside, weighted by how much of the road that is). Roads only passing by or across an
 * area's edge, like the main road a side road's area joins, are not its road.
 */
function areaOwners(ways: osmWay[], graph: coreGraph, areas: CarriagewayArea[]): Map<string, osmWay> {
    const owners = new Map<string, osmWay>();
    for (const area of areas) {
        const extent = area.extent(graph);
        const outline = areaOutline(area, graph);
        if (outline.length < 4) continue;
        const frame = metricFrame(outline[0]);
        const polygon = outline.map(frame.toMetres);
        let best: { way: osmWay; score: number } | null = null;
        for (const way of ways) {
            if (!extent.intersects(way.extent(graph))) continue;
            const points = lineLocs(way, graph).map(frame.toMetres);
            const total = polylineLength(points);
            if (total <= 0) continue;
            const step = Math.max(1, total / 200);
            let inside = 0;
            for (let d = step / 2; d < total; d += step) {
                if (pointInPolygon(pointAlong(points, d).point, polygon)) inside += step;
            }
            if (inside < Math.min(10, total * 0.5)) continue;
            const score = inside * (inside / total);
            if (!best || score > best.score) best = { way, score };
        }
        if (best) owners.set(area.id, best.way);
    }
    return owners;
}


/* ---------- pieces ---------- */

function toLocs(frame: MetricFrame, points: Vec2[]): Vec2[] {
    return points.map(frame.toLoc);
}

function ring(left: Vec2[], right: Vec2[]): Vec2[] {
    return [...left, ...right.slice().reverse()];
}

/** Adds vertices at the given distances along a polyline, so a taper has corners where it starts and ends */
function withVerticesAt(points: Vec2[], distances: number[]): Vec2[] {
    const total = polylineLength(points);
    // (breaks closer than a centimetre are one: a zero-length segment has no direction to offset along)
    const wanted = distances.filter(d => d > 0.01 && d < total - 0.01).sort((a, b) => a - b)
        .filter((d, i, all) => i === 0 || d - all[i - 1] > 0.01);
    if (!wanted.length) return points;
    const cumulative = cumulativeLengths(points);
    const result: Vec2[] = [points[0]];
    let w = 0;
    for (let i = 1; i < points.length; i++) {
        while (w < wanted.length && wanted[w] < cumulative[i]) {
            if (wanted[w] > cumulative[i - 1] + 0.01 && wanted[w] < cumulative[i] - 0.01) result.push(pointAlong(points, wanted[w]).point);
            w++;
        }
        result.push(points[i]);
    }
    return result;
}


/** Builds the pieces of one road, between the nodes where it meets two or more other roads */
/**
 * Where traffic travelling `direction` along a way stops at a stop line, give-way line or traffic
 * signals on the way's node `index`: how far before the node the line is (as drawn by street.ts: at a
 * junction it stands back by half the widest other road), or null if the node has none for that direction
 */
function stopLineBack(way: osmWay, index: number, direction: 'forward' | 'backward', graph: coreGraph): number | null {
    const node = graph.entity(way.nodes[index]) as osmNode;
    const highway = node.tags.highway;
    if (highway !== 'stop' && highway !== 'give_way' && highway !== 'traffic_signals') return null;
    const roads = graph.parentWays(node).filter(isLaneRoad) as osmWay[];
    const armCount = roads.reduce((n, w) => {
        const i = w.nodes.indexOf(node.id);
        return n + (i > 0 ? 1 : 0) + (i < w.nodes.length - 1 ? 1 : 0);
    }, 0);
    const atJunction = armCount >= 3;
    if (!(highway === 'traffic_signals' && atJunction)) {
        // which way the line faces: the direction tag, the road's one-way direction, or towards the nearer end
        const tagged = node.tags.direction ?? node.tags['traffic_signals:direction'] ?? node.tags['highway:direction'];
        const oneway = cachedLayout(way, graph).model.oneway;
        const last = way.nodes.length - 1;
        const signalCrossing = highway === 'traffic_signals' && !!node.tags.crossing && node.tags.crossing !== 'no';
        const facing = tagged === 'forward' || tagged === 'backward' ? [tagged]
            : tagged === 'both' || tagged === 'all' ? ['forward', 'backward']
                : oneway ? [oneway]
                    : signalCrossing ? ['forward', 'backward']
                    : [index === last || (index !== 0 && index >= last / 2) ? 'forward' : 'backward'];
        if (!facing.includes(direction)) return null;
    }
    if (!atJunction) return 0;
    const widest = Math.max(0, ...roads.filter(w => w.id !== way.id).map(w => cachedLayout(w, graph).total));
    return widest / 2 + 1;
}

/**
 * Where traffic travelling `direction` on the piece of a way from node `a` to node `b` stops before the end
 * it approaches: the stop line, give-way line or signals' line nearest that end, as a distance along the
 * piece (`along` gives each node's), moved back behind a pedestrian crossing just before it; null if none
 */
function stopBefore(way: osmWay, graph: coreGraph, a: number, b: number, along: (n: number) => number, pieceLength: number,
    [trimStart, trimEnd]: [number, number], direction: 'forward' | 'backward'): number | null {
    const sign = direction === 'forward' ? 1 : -1;
    let best: number | null = null;
    for (let n = a; n <= b; n++) {
        const back = stopLineBack(way, n, direction, graph);
        if (back === null) continue;
        const s = along(n) - sign * back;
        const fromEnd = direction === 'forward' ? pieceLength - s : s;
        // (a line in the junction, where the road is pulled back, still counts)
        if (fromEnd > stopReach || fromEnd < -(direction === 'forward' ? trimEnd : trimStart) - 0.01) continue;
        if (best === null || sign * s > sign * best) best = s;
    }
    if (best === null) return null;
    const crossings = Array.from({ length: b - a + 1 }, (_, k) => a + k).filter(n => {
        const node = graph.entity(way.nodes[n]) as osmNode;
        return node.tags.highway === 'crossing' || (!!node.tags.crossing && node.tags.crossing !== 'no') || graph.parentWays(node).some(w =>
            w.tags.footway === 'crossing' || w.tags.cycleway === 'crossing' || w.tags.path === 'crossing');
    }).map(along).sort((p, q) => sign * (q - p));
    for (const c of crossings) {
        // a crossing up to 10 m before the line (or on it): the line counts as just before the crossing
        const before = sign * (best - c);
        if (before > -0.5 && before < 10) best = c - sign * 2.5;
    }
    return best;
}

/**
 * Whether a road stops at a node with nothing joining it there (no other road or path), and no turning circle, loop or
 * mini-roundabout drawn: its end is drawn rounded
 */
function isDeadEnd(way: osmWay, nodeID: string, graph: coreGraph): boolean {
    if (way.isClosed()) return false;
    const node = graph.entity(nodeID as NodeId) as osmNode;
    if (['turning_circle', 'turning_loop', 'mini_roundabout'].includes(node.tags.highway ?? '')) return false;
    return (graph.parentWays(node) as osmWay[]).filter(w => !!w.tags.highway).length === 1;
}

/** A half circle of road beyond an end, from its left kerb (`left`) round to its right, bulging `outward` */
function roundCap(left: Vec2, right: Vec2, outward: Vec2): Vec2[] {
    const centre = scale(add(left, right), 0.5);
    const r = len(sub(left, centre));
    if (r < 0.1) return [];
    const u = unit(sub(left, centre));
    return Array.from({ length: 13 }, (_, k) => {
        const a = (k / 12) * Math.PI;
        return add(centre, add(scale(u, r * Math.cos(a)), scale(outward, r * Math.sin(a))));
    });
}

/** How far point p is from the segment a to b */
function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
    const ab = sub(b, a);
    const l2 = dot(ab, ab);
    const t = l2 > 1e-12 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2)) : 0;
    return len(sub(p, add(a, scale(ab, t))));
}

/** Where the line through a and b meets the line through c and d: the point, or null where they run side by side */
function linesMeet(a: Vec2, b: Vec2, c: Vec2, d: Vec2): Vec2 | null {
    const r = sub(b, a);
    const q = sub(d, c);
    const denom = r[0] * q[1] - r[1] * q[0];
    if (Math.abs(denom) < 1e-9 * len(r) * len(q)) return null;
    const ac = sub(c, a);
    return add(a, scale(r, (ac[0] * q[1] - ac[1] * q[0]) / denom));
}

// a fold on the inside of a bend is looked for this many points either side of where the line turns back
const foldReach = 8;

/**
 * A line offset from a road's own (`centre`, point for point) that never runs backwards along it. On the inside of a
 * bend, the offsets of points close to the bend's node lie past the corner (the further out the line and the sharper
 * the bend, the further: a lane 6 m off a link turning 13 degrees, 0.7 m), so the line folds back on itself, a notch in
 * a kerb or a lane line. Those points are the ones nearer another part of the road's line than their own; they are
 * cut out, and the line runs on from the points before them to where the lines of the points either side meet: the
 * corner the offset line has (Mytnaya Street, Moscow: the link w1169101421 to Apakov Passage). Where no corner is
 * near (the offset changes quickly between two points close together), the point falling behind is held where the
 * line already is. Points stay point for point with the centre (those cut out sit on the corner).
 */
function unfold(line: Vec2[], centre: Vec2[]): Vec2[] {
    const result = line.slice();
    const n = result.length;
    // nearer a part of the road's line from `from` to `to` (segment starts) than to its own
    const ownDistance = (m: number) => Math.min(m > 0 ? distanceToSegment(result[m], centre[m - 1], centre[m]) : Infinity,
        m + 1 < n ? distanceToSegment(result[m], centre[m], centre[m + 1]) : Infinity);
    const nearerTo = (m: number, from: number, to: number) => {
        const own = ownDistance(m);
        for (let k = Math.max(0, from); k < Math.min(n - 1, to); k++) {
            if (k === m - 1 || k === m) continue;
            if (distanceToSegment(result[m], centre[k], centre[k + 1]) < own - 0.01) return true;
        }
        return false;
    };
    // a point at least 10 cm before (or after) point m, for the line's direction there
    const apart = (m: number, by: -1 | 1) => {
        for (let k = m + by; k >= 0 && k < n; k += by) if (len(sub(result[k], result[m])) > 0.1) return k;
        return -1;
    };
    let along: Vec2 | null = null;
    for (let i = 1; i < n; i++) {
        const step = sub(centre[i], centre[i - 1]);
        if (len(step) > 1e-6) along = unit(step);
        if (!along || dot(sub(result[i], result[i - 1]), along) >= 0) continue;
        // the line turns back at i: the fold is the points about it nearer the road's line beyond them than their own
        let first = i;
        let last = i;
        while (first - 1 > 0 && i - first < foldReach && nearerTo(first - 1, first, i + foldReach)) first--;
        while (last + 1 < n - 1 && last - i < foldReach && nearerTo(last + 1, i - foldReach, last + 1)) last++;
        // the corner where the lines either side meet: past the point before the fold, and short of the one after it,
        // else that point is part of the fold too
        let [before, after] = [first - 1, last + 1];
        let corner: Vec2 | null = null;
        let fits = false;
        for (let round = 0; round < foldReach * 2; round++) {
            const [back, on] = [apart(before, -1), apart(after, 1)];
            corner = back >= 0 && on >= 0 ? linesMeet(result[back], result[before], result[after], result[on]) : null;
            if (!corner) break;
            const pastBefore = dot(sub(corner, result[before]), sub(result[before], result[back])) >= -1e-6;
            const shortOfAfter = dot(sub(result[after], corner), sub(result[on], result[after])) >= -1e-6;
            if (!pastBefore && before > 1 && i - before < foldReach) before--;
            else if (!shortOfAfter && after < n - 2 && after - i < foldReach) after++;
            else {
                fits = pastBefore && shortOfAfter &&
                    len(sub(corner, result[before])) + len(sub(corner, result[after])) <= len(sub(result[after], result[before])) + 2;
                break;
            }
        }
        if (fits) {
            for (let m = before + 1; m < after; m++) result[m] = corner!;
            i = after - 1;
        } else result[i] = result[i - 1];
    }
    return result;
}

/**
 * A line of a road running on out of another's lanes (see ForkRun), curved where it does: it leaves the other road's
 * lane in that road's direction and comes round onto its own, rather than running straight from one to the other with
 * a corner at each end (Brayford Way, Lincoln, w779435952, leaving the bridge's lanes). `local` gives each point's
 * distance along the piece, which starts `startAt` along the way; `ends` the directions the roads beyond its ends go in.
 */
function curveRuns(line: Vec2[], centre: Vec2[], local: number[], startAt: number, total: number, runs: ForkRun[] | undefined,
    ends: { into?: Vec2; outOf?: Vec2 }): Vec2[] {
    if (!runs?.length || line.length < 3) return line;
    const result = line.slice();
    const bend = (from: number, to: number, before: Vec2) => {
        // a cubic from point `from` to point `to`, leaving along `before` and arriving along the line beyond `to`
        const step = to > from ? 1 : -1;
        const beyond = result[to + step];
        if (!beyond || Math.abs(to - from) < 2) return;
        const [p0, p3] = [result[from], result[to]];
        const reach = len(sub(p3, p0)) / 3;
        const p1 = add(p0, scale(unit(before), reach));
        const p2 = sub(p3, scale(unit(sub(beyond, p3)), reach));
        const span = Math.abs(local[to] - local[from]);
        for (let i = from + step; i !== to; i += step) {
            const t = Math.abs(local[i] - local[from]) / span;
            const u = 1 - t;
            result[i] = add(add(scale(p0, u * u * u), scale(p1, 3 * u * u * t)), add(scale(p2, 3 * u * t * t), scale(p3, t * t * t)));
        }
    };
    // the other road's direction: a fork's branch is cut along the stem's end, its partner the direction that cuts it
    // there, so the stem runs halfway between that and the branch's own line
    const other = (beyond: Vec2, own: Vec2, run: ForkRun) => (run.cut ? unit(add(unit(beyond), unit(own))) : beyond);
    const last = local.length - 1;
    for (const run of runs) {
        // (a fork's cut is the direction its end is cut by, which is its partner's: pieces built whole have none)
        const beyond = run.cut ?? (run.atStart ? ends.into : ends.outOf);
        // (a run eased in its offsets is drawn as they are: see ForkRun.eased)
        if (!beyond || run.eased) continue;
        // (a held run curves round onto the way's direction as a short one does: it is the shift that holds)
        const reach = run.hold ? Math.min(run.length, 15) : run.length;
        if (run.atStart && startAt < 0.01) {
            let to = 0;
            while (to + 1 < local.length && startAt + local[to + 1] <= reach + 1e-6) to++;
            bend(0, to, other(beyond, sub(centre[1], centre[0]), run));
        } else if (!run.atStart && Math.abs(startAt + local[last] - total) <= 0.01) {
            let to = last;
            while (to - 1 >= 0 && total - (startAt + local[to - 1]) <= reach + 1e-6) to--;
            bend(last, to, scale(other(beyond, sub(centre[last], centre[last - 1]), run), -1));
        }
    }
    return result;
}

function buildPieces(way: osmWay, graph: coreGraph, junctionNodes: Set<string>, visual: WayVisual,
    trimAt: (index: number, alongWay: boolean) => number,
    markAt: (index: number, alongWay: boolean) => MarkTrim | undefined,
    partnerAt: (index: number, alongWay: boolean) => Vec2 | undefined = () => undefined,
    deadEnds: [boolean, boolean] = [false, false]): RoadPiece[] {

    const layout = cachedLayout(way, graph);
    const frame = metricFrame((graph.entity(way.first()) as osmNode).loc);
    const points = lineLocs(way, graph).map(frame.toMetres);
    const cumulative = cumulativeLengths(points);
    const total = cumulative[cumulative.length - 1];

    // split at interior junctions
    const cuts = [0];
    for (let i = 1; i < way.nodes.length - 1; i++) {
        if (junctionNodes.has(way.nodes[i])) cuts.push(i);
    }
    cuts.push(way.nodes.length - 1);

    const pieces: RoadPiece[] = [];
    for (let p = 0; p < cuts.length - 1; p++) {
        const a = cuts[p];
        const b = cuts[p + 1];
        const line = points.slice(a, b + 1);
        const length = cumulative[b] - cumulative[a];
        if (length <= 0) continue;

        let trimStart = trimAt(a, true);
        let trimEnd = trimAt(b, false);
        if (trimStart + trimEnd > length * 0.9) {
            const k = (length * 0.9) / (trimStart + trimEnd);
            trimStart *= k;
            trimEnd *= k;
        }
        const startAt = cumulative[a] + trimStart;
        // vertices where tapers end, so the taper is drawn as a straight slope
        const breaks = [
            ...(visual.bends ?? []).map(p => p[0] - startAt),
            ...(visual.squeeze ?? []).flatMap(q => [q.from - 16, q.from, q.to, q.to + 16].map(at => at - startAt)),
            ...(visual.parts ?? []).flatMap(part => {
                // vertices along the area, and every 3 m where the lanes ease back past its ends
                return part.moves.map(m => m[0] - startAt);
            }),
            ...visual.taperStart.map(t => t.length - startAt),
            // (and every metre along a run, which curves)
            ...(visual.runs ?? []).flatMap(run => Array.from({ length: Math.floor(run.length) + 1 }, (_, i) => Math.min(i, run.length))
                .concat(run.length).map(at => (run.atStart ? at : total - at) - startAt)),
            ...visual.taperEnd.map(t => total - t.length - startAt),
            // (and every metre where it is kept to the kerbs beside it, which curves too)
            ...(visual.alongKerbs ?? []).filter((_, i) => i % 2 === 0).map(p => p[0] - startAt),
            ...(visual.gapStart || visual.gapEnd ? [Math.min(gapLength, total * 0.45) - startAt, total - Math.min(gapLength, total * 0.45) - startAt] : [])
        ];
        const sliced = withVerticesAt(slicePolyline(line, trimStart, length - trimEnd), breaks);
        const local = cumulativeLengths(sliced);
        const placed = local.map(s => edgesAndGapsAt(layout, visual, Math.min(total, startAt + s), total));
        // a boundary's line runs along the left of a gap round a painted area (the area's outline is painted too)
        const rows = placed.map(({ edges, gaps }) => edges.map((e, k) => gaps.find(g => g.edge === k)?.left ?? e));
        const anyGap = placed.some(row => row.gaps.length);
        const laneSide = (i: number, side: 'left' | 'right') => placed.map(({ edges, gaps }) => side === 'left'
            ? gaps.find(g => g.edge === i)?.right ?? edges[i]
            : gaps.find(g => g.edge === i + 1)?.left ?? edges[i + 1]);
        // an untrimmed end that carries straight on into another road is cut on the bisector of the bend
        const partnerIn = trimStart < 0.01 ? partnerAt(a, true) : undefined;
        const partnerOut = trimEnd < 0.01 ? partnerAt(b, false) : undefined;
        // (a run eased in its offsets comes round onto its end's cut over the last metres: see ForkRun.eased)
        const blendAt = (atStart: boolean) => (visual.runs ?? []).find(run => run.eased && run.atStart === atStart && run.cut) ? runCutBlend : undefined;
        const ends = { into: partnerIn ? scale(partnerIn, -1) : undefined, outOf: partnerOut, blendInto: blendAt(true), blendOutOf: blendAt(false) };
        const offset = (distances: number[]) => filletEnds(unfold(curveRuns(offsetPolyline(sliced, distances, ends), sliced, local, startAt, total, visual.runs, ends), sliced), sliced, ends);
        const column = (k: number, plus = 0) => rows.map(r => r[k] + plus);

        const boundaries = layout.edges.map((_, k) => offset(column(k)));
        // the far side of each V where a lane of the road joined ends (or starts) on a boundary
        const runEdges = [...new Set(placed.flatMap(({ gaps }) => gaps.filter(g => g.run).map(g => g.edge)))];
        const runLines: { k: number; line: Vec2[]; area?: Vec2[] }[] = runEdges.map(k => {
            const left = offset(placed.map(({ edges, gaps }) => gaps.find(g => g.edge === k)?.left ?? edges[k]));
            const right = offset(placed.map(({ edges, gaps }) => gaps.find(g => g.edge === k)?.right ?? edges[k]));
            return { k, line: right, area: ring(left, right) };
        });
        // the other road's lane lines closing into a lane (or opening out of one), as far as they reach
        for (const run of visual.runs ?? []) {
            for (const l of run.lines ?? []) {
                const weights = local.map(x => runWeight(run, startAt + x, total));
                const reach = weights.findIndex(w => w <= 0);
                const upTo = reach < 0 ? weights.length : reach + 1;
                const from = run.atStart ? 0 : Math.max(0, weights.findIndex(w => w > 0) - 1);
                const to = run.atStart ? upTo : weights.length;
                if (to - from < 2) continue;
                const offsets = placed.map(({ edges }, i) => {
                    const target = l.lane !== undefined ? (edges[l.lane] + edges[l.lane + 1]) / 2 : edges[l.edge!];
                    return target + (l.at - target) * weights[i];
                });
                runLines.push({ k: l.lane ?? l.edge!, line: offset(offsets).slice(from, to) });
            }
        }
        // the ghost island, either side of the centre edge, as wide as the gap there
        const centre = centreEdge(layout);
        const gaps = local.map(s => gapAt(visual, startAt + s, total));
        const ghost = centre > 0 && gaps.some(g => g > 0.05)
            ? ring(offset(rows.map((r, i) => r[centre] - gaps[i] / 2)), offset(rows.map((r, i) => r[centre] + gaps[i] / 2)))
            : undefined;
        const lanes = layout.lanes.map((_, i) => anyGap ? ring(offset(laneSide(i, 'left')), offset(laneSide(i, 'right')))
            : ring(boundaries[i], boundaries[i + 1]));
        const centres = layout.lanes.map((_, i) => {
            if (!anyGap) return offset(rows.map(r => (r[i] + r[i + 1]) / 2));
            const left = laneSide(i, 'left');
            const right = laneSide(i, 'right');
            return offset(left.map((l, j) => (l + right[j]) / 2));
        });
        const dividerSides = layout.edges.map((_, k): [Vec2[], Vec2[]] =>
            k === 0 || k === layout.edges.length - 1 ? [[], []] : [offset(column(k, -0.12)), offset(column(k, 0.12))]);

        const pieceLength = polylineLength(sliced);

        // painted lines stop short of where side roads join
        const markStart = markAt(a, true);
        const markEnd = markAt(b, false);
        const clip = (points: Vec2[], fromStart: number, fromEnd: number) => {
            if (!fromStart && !fromEnd) return points;
            const total = polylineLength(points);
            const k = pieceLength > 0 ? total / pieceLength : 1;
            const from = Math.max(0, fromStart - trimStart) * k;
            const to = total - Math.max(0, fromEnd - trimEnd) * k;
            return to - from > 0.5 ? slicePolyline(points, from, to) : [];
        };
        const lastEdge = layout.edges.length - 1;
        const markFor = (k: number, m: MarkTrim | undefined) => !m ? 0 : k === 0 ? m.left : k === lastEdge ? m.right : m.lanes;
        const lines = boundaries.map((line, k) => clip(line, markFor(k, markStart), markFor(k, markEnd)));
        const lineSides = dividerSides.map(([l, r], k): [Vec2[], Vec2[]] =>
            [clip(l, markFor(k, markStart), markFor(k, markEnd)), clip(r, markFor(k, markStart), markFor(k, markEnd))]);
        const arrows: LaneMark[] = [];
        const labels: LaneMark[] = [];
        layout.lanes.forEach((lane, i) => {
            const mark = (s: number, against: boolean): LaneMark => {
                const at = pointAlong(centres[i], s);
                const direction = against ? scale(at.direction, -1) : at.direction;
                return { lane: i, loc: frame.toLoc(at.point), ahead: frame.toLoc(add(at.point, direction)) };
            };
            const against = lane.ref.direction === 'backward';
            labels.push(mark(pieceLength / 2, against));
            if (!parseTurn(lane.turn).length) return;

            if (lane.ref.direction === 'both_ways') {
                // centre lanes are used from both sides
                if (pieceLength > 12) arrows.push(mark(pieceLength * 0.3, true), mark(pieceLength * 0.7, false));
                else if (pieceLength > 3) arrows.push(mark(pieceLength * 0.5, false));
                return;
            }
            // turn arrows sit on the approach to the junction the lane leads to, repeated every 60 m;
            // short pieces (on roundabouts, between close junctions) get one arrow in the middle
            const approach = against ? a === 0 : b === way.nodes.length - 1;
            if (!approach) return;
            if (pieceLength < 12) {
                // (a short link inside a junction cluster is drawn as guide lines, its arrows over the junction box)
                if (pieceLength > 2.5) arrows.push(mark(pieceLength / 2, against));
                return;
            }
            // a lane that merges away into its neighbour has its arrow just before the taper starts
            let first = Math.min(8, pieceLength * 0.3);
            const taper = (against ? visual.taperStart : visual.taperEnd).find(t => t.lane === i);
            const merges = parseTurn(lane.turn).some(turn => turn === 'merge_to_left' || turn === 'merge_to_right');
            if (merges && taper) {
                const beforeTaper = taper.length - (against ? trimStart : trimEnd) + 3;
                if (beforeTaper < pieceLength - 4) first = Math.max(first, beforeTaper);
            }
            // at a stop line, give-way line or traffic signals near the end, the arrows of all lanes stand
            // level just behind the line (straight across the road from the same point on it)
            const stop = stopBefore(way, graph, a, b, n => cumulative[n] - cumulative[a] - trimStart, pieceLength, [trimStart, trimEnd],
                against ? 'backward' : 'forward');
            if (stop !== null) {
                const gap = 2 + Math.min(lane.width * 1.4, 5) / 2;
                const at = pointAlong(sliced, against ? stop + gap : stop - gap).point;
                const s = projectOnto(centres[i], at);
                const dist = against ? s : pieceLength - s;
                if (dist > 0 && dist < pieceLength - 4) first = dist;
            }
            for (let dist = first; dist < pieceLength - 4; dist += 60) {
                arrows.push(mark(against ? dist : pieceLength - dist, against));
            }
        });

        // one-way roads: small direction arrows spread along each lane, clear of the piece ends
        // (junctions) and of the lane's turn arrows
        const travel: LaneMark[] = [];
        if (layout.model.oneway && pieceLength > 2 * travelClearance) {
            layout.lanes.forEach((lane, i) => {
                const against = lane.ref.direction === 'backward';
                // how far along the lane its turn arrows are
                const cumulative = cumulativeLengths(centres[i]);
                const busy = arrows.filter(m => m.lane === i).map(m => {
                    const p = frame.toMetres(m.loc);
                    let best = 0;
                    let nearest = Infinity;
                    centres[i].forEach((c, k) => {
                        const d = Math.hypot(c[0] - p[0], c[1] - p[1]);
                        if (d < nearest) {
                            nearest = d;
                            best = cumulative[k];
                        }
                    });
                    return best;
                });
                const count = Math.max(1, Math.floor((pieceLength - 2 * travelClearance) / travelSpacing) + 1);
                const span = pieceLength - 2 * travelClearance;
                for (let k = 0; k < count; k++) {
                    const dist = travelClearance + (count === 1 ? span / 2 : span * k / (count - 1));
                    if (busy.some(b => Math.abs(b - dist) < 12)) continue;
                    const at = pointAlong(centres[i], dist);
                    const direction = against ? scale(at.direction, -1) : at.direction;
                    travel.push({ lane: i, loc: frame.toLoc(at.point), ahead: frame.toLoc(add(at.point, direction)) });
                }
            });
        }

        const roadside: RoadPiece['roadside'] = [];
        for (const side of ['left', 'right'] as const) {
            const sign = side === 'left' ? -1 : 1;
            const k = side === 'left' ? 0 : lastEdge;
            // strips stop with the kerb where it runs on round a turning head
            const fromStart = markStart?.roadside ? markFor(k, markStart) : 0;
            const fromEnd = markEnd?.roadside ? markFor(k, markEnd) : 0;
            let cursor = column(k);
            // strips squeeze into the room left before a painted area beside the kerb
            const stripsWidth = layout.roadside[side].reduce((sum, strip) => sum + strip.width, 0);
            const squeeze = placed.map(row => {
                const room = row.room[side];
                return room === undefined || stripsWidth <= 0 ? 1 : Math.max(0, Math.min(1, room / stripsWidth));
            });
            for (const strip of layout.roadside[side]) {
                const outer = cursor.map((c, j) => c + sign * strip.width * squeeze[j]);
                const inner = clip(offset(cursor), fromStart, fromEnd);
                const outside = clip(offset(outer), fromStart, fromEnd);
                if (inner.length > 1 && outside.length > 1) {
                    roadside.push({ side, kind: strip.kind, assumed: strip.assumed, polygon: toLocs(frame, ring(inner, outside)), parking: strip.parking,
                        cycle: strip.cycle, surface: strip.surface, kerb: strip.kerb, split: inner.length });
                }
                cursor = outer;
            }
        }

        pieces.push({
            wayID: way.id,
            index: p,
            layout,
            carriageway: toLocs(frame, ring(boundaries[0], boundaries[boundaries.length - 1])),
            lanes: lanes.map(l => toLocs(frame, l)),
            boundaries: boundaries.map(l => toLocs(frame, l)),
            centres: centres.map(l => toLocs(frame, l)),
            dividerSides: dividerSides.map(([l, r]) => [toLocs(frame, l), toLocs(frame, r)]),
            lines: lines.map(l => toLocs(frame, l)),
            lineSides: lineSides.map(([l, r]) => [toLocs(frame, l), toLocs(frame, r)]),
            ...(runLines.length ? { runLines: runLines.map(({ k, line, area }) => ({ k, line: toLocs(frame, line), ...(area ? { area: toLocs(frame, area) } : {}) })) } : {}),
            arrows,
            travel,
            labels,
            roadside,
            length: pieceLength,
            atWayStart: a === 0,
            atWayEnd: b === way.nodes.length - 1,
            fromNode: way.nodes[a],
            toNode: way.nodes[b],
            short: total < shortWayLength,
            ghost: ghost ? toLocs(frame, ghost) : undefined,
            caps: [
                ...(a === 0 && deadEnds[0] && sliced.length > 1
                    ? [roundCap(boundaries[boundaries.length - 1][0], boundaries[0][0], unit(sub(sliced[0], sliced[1])))] : []),
                ...(b === way.nodes.length - 1 && deadEnds[1] && sliced.length > 1
                    ? [roundCap(boundaries[0][boundaries[0].length - 1], boundaries[boundaries.length - 1][boundaries[0].length - 1],
                        unit(sub(sliced[sliced.length - 1], sliced[sliced.length - 2])))] : [])
            ].filter(cap => cap.length).map(cap => toLocs(frame, cap)),
            middle: frame.toLoc(pointAlong(sliced, pieceLength / 2).point)
        });
    }
    return pieces;
}


const pieceCache = new WeakMap<osmWay, { nodes: osmNode[]; signature: string; pieces: RoadPiece[] }>();

/* ---------- junction clusters ---------- */

/** The distance in metres from a point to a polygon's outline (0 inside it) */
function distanceToPolygon(p: Vec2, polygon: Vec2[]): number {
    if (pointInPolygon(p, polygon)) return 0;
    let best = Infinity;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const a = polygon[j];
        const segment = sub(polygon[i], a);
        const l2 = dot(segment, segment);
        const t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), segment) / l2)) : 0;
        best = Math.min(best, len(sub(p, add(a, scale(segment, t)))));
    }
    return best;
}

// junction nodes joined by a road shorter than this form one junction, in metres
export const clusterLink = 25;

/** A polygon wound counter-clockwise (in lon/lat), so overlapping parts fill as one shape */
function wound(polygon: Vec2[]): Vec2[] {
    let area = 0;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        area += (polygon[j][0] - polygon[i][0]) * (polygon[j][1] + polygon[i][1]);
    }
    return area > 0 ? polygon.slice().reverse() : polygon;
}

/** Groups of junction nodes joined by short roads, as node id → group id */
function junctionClusters(ways: osmWay[], graph: coreGraph, junctionNodes: Set<string>): Map<string, string> {
    const parent = new Map<string, string>();
    const find = (id: string): string => {
        let root = id;
        while (parent.get(root) && parent.get(root) !== root) root = parent.get(root)!;
        parent.set(id, root);
        return root;
    };
    for (const way of ways) {
        // a roundabout's ring carries on between its junctions: they are never merged along it
        if (isRing(way)) {
            for (const id of way.nodes) if (junctionNodes.has(id) && !parent.has(id)) parent.set(id, id);
            continue;
        }
        const frame = metricFrame((graph.entity(way.first()) as osmNode).loc);
        const cumulative = cumulativeLengths(lineLocs(way, graph).map(frame.toMetres));
        let last = -1;
        way.nodes.forEach((id, i) => {
            if (!junctionNodes.has(id)) return;
            if (!parent.has(id)) parent.set(id, id);
            if (last >= 0 && cumulative[i] - cumulative[last] < clusterLink) {
                const a = find(way.nodes[last]);
                const b = find(id);
                if (a !== b) parent.set(a, b);
            }
            last = i;
        });
    }
    const result = new Map<string, string>();
    for (const id of parent.keys()) result.set(id, find(id));
    return result;
}


/** A cycle lane carried across a junction, from the road it runs along to the road parting off that carries it on */
export interface CycleLink {
    key: string;
    wayID: string;
    polygon: Vec2[];
    cycle?: CycleDetail;
}

/** A cycle lane's end at a junction node, in metres from the node */
interface CycleEnd {
    piece: RoadPiece;
    strip: number;
    inner: Vec2;
    outer: Vec2;
    /** pointing away from the node along the lane */
    away: Vec2;
    /** cycles ride towards the node (arriving) or away from it (leaving) */
    arriving: boolean;
    /** the lane is on the right of its cycles' direction of travel */
    rightOfTravel: boolean;
}

/**
 * Cycle lanes carried across junctions where a road parts off at a slight angle (a slip road splitting from the
 * outer lanes) and carries on the cycle lane or track that ran along the outside of the lanes: the cycle lane follows the kerb
 * round from the one road into the other, rather than stopping at the junction. A road leaving at a wider angle (an
 * ordinary turn), or the same road (by name or ref) carrying on, gets none: cycle lanes are not marked through a
 * crossroads.
 */
function cycleLinks(pieces: RoadPiece[], graph: coreGraph): CycleLink[] {
    const ends = new Map<string, CycleEnd[]>();
    for (const piece of pieces) {
        piece.roadside.forEach((strip, k) => {
            if ((strip.kind !== 'cycle_lane' && strip.kind !== 'cycle_track') || !strip.split || !strip.cycle || strip.cycle.travel === 'both') return;
            for (const atStart of [true, false]) {
                const nodeID = atStart ? piece.fromNode : piece.toNode;
                const node = graph.hasEntity(nodeID as NodeId) as osmNode | undefined;
                if (!node) continue;
                const frame = metricFrame(node.loc);
                const innerLine = strip.polygon.slice(0, strip.split).map(frame.toMetres);
                const outerLine = strip.polygon.slice(strip.split).reverse().map(frame.toMetres);
                if (innerLine.length < 2 || outerLine.length < 2) continue;
                const pick = (line: Vec2[]) => (atStart ? [line[0], line[1]] : [line[line.length - 1], line[line.length - 2]]);
                const [inner, innerNext] = pick(innerLine);
                const [outer, outerNext] = pick(outerLine);
                const away = unit(add(sub(innerNext, inner), sub(outerNext, outer)));
                const forward = strip.cycle.travel === 'forward';
                // (the way runs away from the node at its start: cycles riding with it leave there)
                const arriving = atStart ? !forward : forward;
                ends.set(nodeID, [...(ends.get(nodeID) ?? []), {
                    piece, strip: k, inner, outer, away, arriving, rightOfTravel: (strip.side === 'right') === forward
                }]);
            }
        });
    }
    const roadName = (id: string) => {
        const tags = (graph.hasEntity(id as WayId) as osmWay | undefined)?.tags ?? {};
        return tags.name ?? tags.ref ?? '';
    };
    const sameRoad = (a: string, b: string) => !!roadName(a) && roadName(a) === roadName(b);
    const links: CycleLink[] = [];
    for (const [nodeID, list] of ends) {
        const node = graph.entity(nodeID as NodeId) as osmNode;
        const frame = metricFrame(node.loc);
        const taken = new Set<CycleEnd>();
        for (const from of list.filter(e => e.arriving)) {
            const travel = scale(from.away, -1);
            // the outward side of the lane: right of travel for a lane on the right
            const outward: Vec2 = from.rightOfTravel ? [travel[1], -travel[0]] : [-travel[1], travel[0]];
            let best: { end: CycleEnd; lateral: number } | null = null;
            for (const to of list) {
                if (to.arriving || to.piece.wayID === from.piece.wayID || to.rightOfTravel !== from.rightOfTravel || taken.has(to)) continue;
                // (the same road carrying on across the junction: cycle lanes are not marked through a crossroads)
                if (sameRoad(from.piece.wayID, to.piece.wayID)) continue;
                const cross = travel[0] * to.away[1] - travel[1] * to.away[0];
                const angle = Math.abs(Math.atan2(cross, travel[0] * to.away[0] + travel[1] * to.away[1])) * 180 / Math.PI;
                // parting off at a slight angle towards the lane's own side, its cycle lane carrying on along the same kerb
                if (angle > 60 || (angle > 8 && cross * (from.rightOfTravel ? -1 : 1) < 0)) continue;
                const gap = sub(to.outer, from.outer);
                const lateral = gap[0] * outward[0] + gap[1] * outward[1];
                if (lateral < -2 || len(gap) > 40) continue;
                if (!best || lateral > best.lateral) best = { end: to, lateral };
            }
            if (!best) continue;
            const to = best.end;
            taken.add(to);
            const outerLine = curve({ point: from.outer, tangent: travel }, { point: to.outer, tangent: to.away });
            const innerLine = curve({ point: from.inner, tangent: travel }, { point: to.inner, tangent: to.away });
            links.push({
                key: `${nodeID}-${from.piece.wayID}-${from.strip}-${to.piece.wayID}-${to.strip}`, wayID: from.piece.wayID,
                polygon: [...outerLine, ...innerLine.reverse()].map(frame.toLoc), cycle: from.piece.roadside[from.strip].cycle
            });
        }
    }
    return links;
}

export interface RoadGeometry {
    /** drawing-only shifts and tapers per way id, for markings that should move with their road */
    visuals: Map<string, WayVisual>;
    pieces: RoadPiece[];
    /** short pieces inside a junction cluster: drawn only as lane guide lines */
    innerPieces: Set<RoadPiece>;
    /**
     * the links inside a junction holding traffic islands (a channelised junction), whole and untrimmed: their
     * lanes are drawn over the junction, running between the islands, in place of guide lines
     */
    channelled: RoadPiece[];
    junctions: JunctionArea[];
    connections: JunctionConnection[];
    /** each lane's line through a junction into the lane it leads to, for routes (see LaneTurn) */
    turns: LaneTurn[];
    /** turning circles, loops and hammerheads at road ends */
    heads: TurningHead[];
    /** cycle lanes carried across a junction where a road parts off and carries the cycle lane on (see cycleLinks) */
    cycleLinks: CycleLink[];
    /** the road each mapped carriageway area is the surface of, by area id */
    areaRoads: Map<string, string>;
    /**
     * Where two roads meet end to end and a lane's traffic changes direction there (back-to-back right turn lanes
     * in the middle of a staggered junction): a diagonal white line across the lane, from its edge before the node
     * to its other edge after it
     */
    swaps: LaneSwap[];
}

/** A lane line cut short or carried on to meet a swap's diagonal: `by` metres at the end at the node (+ shorter, − longer) */
export interface LineTrim {
    wayID: string;
    pieceIndex: number;
    /** the boundary (an index into the piece's lines) */
    k: number;
    /** the line's end at the node is its start */
    atStart: boolean;
    by: number;
}

export interface LaneSwap {
    key: string;
    line: Vec2[];
    /** the lane lines either side, ending where the diagonal meets them */
    trims: LineTrim[];
}

/**
 * The diagonal lines where a lane's traffic changes direction between two roads meeting end to end (see swaps): from
 * the centre line on one side, 3 m before the node, to the centre line on the other, 3 m after it, with the lines along
 * those edges trimmed or carried on so each meets the diagonal's end
 */
function laneSwaps(pieces: RoadPiece[], graph: coreGraph, visuals: Map<string, WayVisual>): RoadGeometry['swaps'] {
    const out: RoadGeometry['swaps'] = [];
    const ends = new Map<string, { piece: RoadPiece; atStart: boolean }[]>();
    for (const piece of pieces) {
        if (piece.atWayStart) ends.set(piece.fromNode, [...(ends.get(piece.fromNode) ?? []), { piece, atStart: true }]);
        if (piece.atWayEnd) ends.set(piece.toNode, [...(ends.get(piece.toNode) ?? []), { piece, atStart: false }]);
    }
    for (const [nodeID, list] of ends) {
        if (list.length !== 2) continue;
        const node = graph.hasEntity(nodeID as NodeId) as osmNode | undefined;
        if (!node || (graph.parentWays(node) as osmWay[]).filter(isLaneRoad).length !== 2) continue;
        // (a lane running on out of the other road's, or ending in a V between them, changes no direction on a diagonal)
        if (list.some(end => runAt(visuals.get(end.piece.wayID), end.atStart))) continue;
        const frame = metricFrame(node.loc as Vec2);
        // each lane's middle at the node, and whether its traffic heads into the node
        const at = ({ piece, atStart }: { piece: RoadPiece; atStart: boolean }) => piece.layout.lanes.map((lane, i) => {
            const centre = piece.centres[i].map(frame.toMetres);
            const point = atStart ? centre[0] : centre[centre.length - 1];
            const into = lane.ref.direction === 'both_ways' ? null : (lane.ref.direction === 'forward') !== atStart;
            const edges = [piece.boundaries[i], piece.boundaries[i + 1]].map(b => frame.toMetres(atStart ? b[0] : b[b.length - 1]));
            return { point, into, edges, width: lane.width };
        });
        const [a, b] = list;
        const lanesA = at(a);
        const lanesB = at(b);
        // which of B's boundaries lies at a point at the node
        const boundaryNear = (point: Vec2) => {
            let best = -1;
            let dist = Infinity;
            b.piece.boundaries.forEach((line, k) => {
                const d = len(sub(frame.toMetres(b.atStart ? line[0] : line[line.length - 1]), point));
                if (d < dist) {
                    dist = d;
                    best = k;
                }
            });
            return dist < 0.5 ? best : -1;
        };
        const along = (() => {
            const c = a.piece.centres[0].map(frame.toMetres);
            const d = a.atStart ? sub(c[0], c[1]) : sub(c[c.length - 1], c[c.length - 2]);
            return len(d) > 1e-6 ? unit(d) : null;
        })();
        if (!along) continue;
        lanesA.forEach((la, i) => {
            const lb = lanesB.find(l => len(sub(l.point, la.point)) < Math.min(l.width, la.width) / 2);
            // both heading away from the node (back to back) or both into it: the lane changes direction here
            if (!lb || la.into === null || lb.into === null || la.into !== lb.into) return;
            // the lane's edge against the other direction's traffic (its solid centre line) on A's side, and the other edge,
            // which is the centre line on B's side once the lane has changed direction
            const lanes = a.piece.layout.lanes;
            const opposite = (k: number) => k >= 0 && k < lanes.length && lanes[k].ref.direction !== lanes[i].ref.direction &&
                lanes[k].ref.direction !== 'both_ways';
            const centreA = opposite(i - 1) ? i : opposite(i + 1) ? i + 1 : i;
            const otherA = centreA === i ? i + 1 : i;
            const [onCentre, onOther] = centreA === i ? la.edges : [la.edges[1], la.edges[0]];
            const d = 3;
            const trims: LineTrim[] = [];
            const trim = (end: { piece: RoadPiece; atStart: boolean }, k: number, by: number) => {
                if (k >= 0) trims.push({ wayID: end.piece.wayID, pieceIndex: end.piece.index, k, atStart: end.atStart, by });
            };
            // from A's centre line 3 m before the node to B's 3 m after it: each centre line stops where the diagonal
            // meets it, and the line beyond it along the same edge carries on to meet it
            trim(a, centreA, d);
            trim(b, boundaryNear(onCentre), -d);
            trim(a, otherA, -d);
            trim(b, boundaryNear(onOther), d);
            out.push({ key: `${nodeID}-swap-${i}`, line: [add(onCentre, scale(along, -d)), add(onOther, scale(along, d))].map(frame.toLoc), trims });
        });
    }
    return out;
}

/** Whether a traffic island lies inside a junction's polygons or within 3 m of them (beside one of its links) */
function holdsIsland(islandRings: Vec2[][], polygons: Vec2[][]): boolean {
    return islandRings.some(ring => {
        const frame = metricFrame(ring[0]);
        const shapes = polygons.map(polygon => polygon.map(frame.toMetres));
        return ring.some(loc => shapes.some(shape => distanceToPolygon(frame.toMetres(loc), shape) < 3));
    });
}

/** Cuts the traffic islands out of the junctions' surfaces */
function cutIslands(junctions: Map<string, JunctionArea>, islandRings: Vec2[][]) {
    if (!islandRings.length) return;
    const holes = islandRings.map(ring => [ring.map(p => [p[0], p[1]] as [number, number])]);
    for (const [key, area] of junctions) {
        try {
            const left = difference(area.polygons.map(polygon => [polygon.map(p => [p[0], p[1]] as [number, number])]), ...holes);
            junctions.set(key, { ...area, polygons: left.flatMap(shape => shape.map(ring => ring as Vec2[])) });
        } catch {
            // a box that can't be cut is drawn whole
        }
    }
}

/**
 * One road's pieces (step 3 of roadGeometry): cached while the road, its drawing-only shifts and what the junctions and
 * turning heads at its nodes say about it are unchanged
 */
function wayPieces(way: osmWay, graph: coreGraph, visuals: Map<string, WayVisual>, heads: Map<string, HeadAt>,
    byNode: Map<string, Junction>, cutNodes: Set<string>): RoadPiece[] {
    const nodes = way.nodes.map(id => graph.entity(id) as osmNode);
    const visual = visuals.get(way.id) ?? noVisual;
    const sig: string[] = [visualSignature([way], visuals)];
    way.nodes.forEach((id, i) => {
        const head = heads.get(id);
        if (head) {
            sig.push(`${i}:head:` + [...head.marks.entries()].filter(([k]) => k.startsWith(way.id + ':'))
                .map(([k, v]) => `${k}=${v.left.toFixed(2)},${v.right.toFixed(2)},${v.lanes.toFixed(2)},${(head.trims.get(k) ?? 0).toFixed(2)}`)
                .join(',') + (head.cut ? ':cut' : ''));
        }
        const junction = byNode.get(id);
        if (!junction) return;
        const own = (k: string) => k.startsWith(way.id + ':');
        sig.push(`${i}:${[...junction.trims.entries()].filter(([k]) => own(k)).map(([k, v]) => k + '=' + v.toFixed(3)).join(',')}`);
        sig.push([...junction.partners.entries()].filter(([k]) => own(k))
            .map(([k, v]) => `${k}~${v[0].toFixed(3)},${v[1].toFixed(3)}`).join(','));
        sig.push([...junction.marks.entries()].filter(([k]) => own(k))
            .map(([k, v]) => `${k}=${v.left.toFixed(2)},${v.right.toFixed(2)},${v.lanes.toFixed(2)}`).join(','));
    });
    // a dead end (nothing joining) is drawn rounded, so the ends' connections are part of the signature
    const deadEnds: [boolean, boolean] = [
        isDeadEnd(way, way.first(), graph) && !heads.has(way.first()),
        isDeadEnd(way, way.last(), graph) && !heads.has(way.last())
    ];
    sig.push(`caps:${deadEnds.join(',')}`);
    const signature = sig.join('|');

    const cached = pieceCache.get(way);
    if (cached && cached.signature === signature && cached.nodes.length === nodes.length &&
        cached.nodes.every((n, i) => n === nodes[i]) && cached.pieces[0]?.layout === cachedLayout(way, graph)) {
        return cached.pieces;
    }

    const trimAt = (index: number, alongWay: boolean) => {
        const key = armKey(way.id, index, alongWay);
        return heads.get(way.nodes[index])?.trims.get(key) ?? byNode.get(way.nodes[index])?.trims.get(key) ?? 0;
    };
    const markAt = (index: number, alongWay: boolean) => {
        const key = armKey(way.id, index, alongWay);
        return heads.get(way.nodes[index])?.marks.get(key) ?? byNode.get(way.nodes[index])?.marks.get(key);
    };
    const partnerAt = (index: number, alongWay: boolean) => {
        const key = armKey(way.id, index, alongWay);
        return heads.get(way.nodes[index])?.partners.get(key) ?? byNode.get(way.nodes[index])?.partners.get(key);
    };
    const built = buildPieces(way, graph, cutNodes, visual, trimAt, markAt, partnerAt, deadEnds);
    pieceCache.set(way, { nodes, signature, pieces: built });
    return built;
}

/** Lane geometry for a set of roads, reusing everything whose inputs have not changed */
export function roadGeometry(ways: osmWay[], graph: coreGraph, carriagewayAreas: CarriagewayArea[] = [], islands: osmWay[] = [],
    partAreas: PartArea[] = []): RoadGeometry {
    const pieces: RoadPiece[] = [];
    const junctions = new Map<string, JunctionArea>();
    const connections = new Map<string, JunctionConnection[]>();
    const turns: LaneTurn[] = [];
    const junctionNodes = new Set<string>();
    const byNode = new Map<string, Junction>();

    const armCount = (nodeID: NodeId) => {
        const node = graph.entity(nodeID) as osmNode;
        let count = 0;
        for (const parent of graph.parentWays(node)) {
            if (!isLaneRoad(parent)) continue;
            const nodes = (parent as osmWay).nodes;
            for (let i = 0; i < nodes.length; i++) {
                if (nodes[i] === nodeID) count += (i > 0 ? 1 : 0) + (i < nodes.length - 1 ? 1 : 0);
            }
        }
        return count;
    };

    // 0. roads fitted into the mapped carriageway areas that are their surface (other roads are left alone)
    const visuals = new Map<string, WayVisual>();
    const owners = carriagewayAreas.length ? areaOwners(ways, graph, carriagewayAreas) : new Map<string, osmWay>();
    for (const way of ways) {
        const own = carriagewayAreas.filter(area => owners.get(area.id) === way);
        const fit = own.length ? fitToAreas(way, graph, own) : undefined;
        if (fit) visuals.set(way.id, { ...noVisual, fit });
    }
    // and roads between kerb lines mapped either side fitted between them (not those an area places)
    const kerbLines = partAreas.filter((area): area is osmWay => area.type === 'way' && !(area as osmWay).isClosed() &&
        lanePartKind(area.tags) === 'kerb');
    // (and street parking mapped as areas beside them, kept to as kerbs)
    const bays = partAreas.filter((area): area is osmWay => area.type === 'way' && (area as osmWay).isClosed() &&
        lanePartKind(area.tags) === 'parking');
    fitBetweenKerbs(ways, graph, [...kerbLines, ...bays], visuals);
    // lanes parting round painted areas between them
    addLaneParts(ways, graph, partAreas, visuals);
    const areaRoadIDs = new Set([...owners.values()].map(way => way.id));

    // 1. which nodes join roads, and the drawing-only shifts and tapers that line their lanes up
    const joinNodes = new Map<string, number>();
    for (const way of ways) {
        way.nodes.forEach((id, i) => {
            if (joinNodes.has(id)) return;
            const arms = armCount(id);
            const isEnd = i === 0 || i === way.nodes.length - 1;
            const mini = arms >= 2 && (graph.entity(id) as osmNode).tags.highway === 'mini_roundabout';
            if (arms >= 3 || (isEnd && arms === 2) || mini) joinNodes.set(id, arms);
            if (arms >= 3 || mini) junctionNodes.add(id);
        });
    }
    for (const [id] of joinNodes) alignAt(graph.entity(id as NodeId) as osmNode, graph, visuals);
    for (const [id, arms] of joinNodes) {
        if (arms >= 3) alignJunction(graph.entity(id as NodeId) as osmNode, graph, visuals);
    }
    // a road running on out of another's lanes (a ForkRun) is where those lanes put it: it still moves off anything it
    // would run over, but is not pulled in to meet hatching or an island standing off, which would bend it off them
    // (Brayford Way, Lincoln, w1262519356 and w1459384668, beside the chevrons by the bridge)
    for (const [id, visual] of visuals) {
        if (!visual.runs?.length || !visual.parts) continue;
        const n = cachedLayout(graph.entity(id as WayId) as osmWay, graph).lanes.length;
        const parts = visual.parts
            .map(part => (part.edge === 0 || part.edge === n
                ? { ...part, moves: part.moves.map(([at, a, b]): [number, number, number] => [at, Math.max(0, a), b]) } : part))
            .filter(part => movesSomething(part.moves, part.edge === 0 || part.edge === n));
        visuals.set(id, { ...visual, parts: parts.length ? parts : undefined });
    }
    // and kept to the kerb lines beside it
    keepRunsToKerbs(graph, kerbLines, visuals);

    // 2. junctions: pull-backs, areas and lane connections
    for (const [id] of joinNodes) {
        const junction = junctionAt(graph.entity(id as NodeId) as osmNode, graph, visuals, areaRoadIDs);
        byNode.set(id, junction);
        if (junction.area) junctions.set(id, junction.area);
        if (junction.connections.length) connections.set(id, junction.connections);
        turns.push(...junction.turns);
    }

    // turning heads at nodes no other road joins: the roads' kerbs run into them
    const heads = new Map<string, HeadAt>();
    const cutNodes = new Set(junctionNodes);
    for (const way of ways) {
        for (const id of way.nodes) {
            if (heads.has(id) || junctionNodes.has(id)) continue;
            const head = turningHeadAt(graph.entity(id as NodeId) as osmNode, graph, visuals);
            if (!head) continue;
            heads.set(id, head);
            if (head.cut) cutNodes.add(id);
        }
    }

    // 3. the roads themselves
    for (const way of ways) pieces.push(...wayPieces(way, graph, visuals, heads, byNode, cutNodes));

    // 4. junction clusters: the short links inside are not drawn as roads, and one box covers it all
    const clusters = junctionClusters(ways, graph, junctionNodes);
    const members = new Map<string, string[]>();
    for (const [id, root] of clusters) members.set(root, [...(members.get(root) ?? []), id]);
    const innerPieces = new Set<RoadPiece>();
    for (const piece of pieces) {
        const a = clusters.get(piece.fromNode);
        if (a && a === clusters.get(piece.toNode) && piece.fromNode !== piece.toNode && piece.length < clusterLink) innerPieces.add(piece);
    }
    // the traffic islands' outlines, to find the junctions holding one: an island inside the junction or within
    // 3 m of it (beside one of its links)
    const islandRings = islands.map(island => lineLocs(island, graph));
    const channelledRoots = new Set<string>();
    for (const [root, ids] of members) {
        if (ids.length < 2) continue;
        // the nodes' boxes and the short roads joining them, filled as one shape
        const polygons: Vec2[][] = [];
        const kerbs: JunctionArea['kerbs'] = [];
        let kind: JunctionArea['kind'] = 'flare';
        for (const id of ids) {
            const area = junctions.get(id);
            if (area) {
                polygons.push(...area.polygons);
                kerbs.push(...area.kerbs);
                if (area.kind === 'junction') kind = 'junction';
            }
            junctions.delete(id);
        }
        for (const piece of innerPieces) {
            if (clusters.get(piece.fromNode) === root) polygons.push(wound(piece.carriageway));
        }
        if (polygons.length) {
            const key = `cluster-${ids.slice().sort().join('-')}`;
            junctions.set(key, { nodeID: key, polygons, kerbs, kind });
            if (holdsIsland(islandRings, polygons)) channelledRoots.add(root);
        }
    }

    // 5. channelised junctions (traffic islands inside): the links between the islands are drawn whole, so their
    // lanes run round the islands, and the islands are cut out of the junction boxes
    const channelled: RoadPiece[] = [];
    const links = new Map<string, RoadPiece[]>();
    for (const piece of innerPieces) {
        if (channelledRoots.has(clusters.get(piece.fromNode) ?? '')) links.set(piece.wayID, [...(links.get(piece.wayID) ?? []), piece]);
    }
    for (const [wayID, inner] of links) {
        const way = graph.entity(wayID as WayId) as osmWay;
        const whole = buildPieces(way, graph, cutNodes, visuals.get(wayID) ?? noVisual, () => 0, () => undefined);
        channelled.push(...whole.filter(piece => inner.some(p => p.fromNode === piece.fromNode && p.toNode === piece.toNode)));
    }
    cutIslands(junctions, islandRings);

    return {
        visuals, pieces, innerPieces, channelled,
        junctions: [...junctions.values()], connections: [...connections.values()].flat(), turns,
        heads: [...heads.values()].map(h => h.head),
        cycleLinks: cycleLinks(pieces.filter(piece => !innerPieces.has(piece)), graph),
        areaRoads: new Map([...owners].map(([areaID, way]) => [areaID, way.id])),
        swaps: laneSwaps(pieces, graph, visuals)
    };
}

// exported for tests
export const _test = { throughPair, zipLanes, unit, uncovered };

/** How lanes meet at junctions, for working out the routes through them (see routing.ts) */
export const junctionRules = {
    armsAt: (node: osmNode, graph: coreGraph) => armsAt(node, graph, new Map()),
    throughPair, armLaneDirection, signedAngle, idealAngle, connectivityRelation, relationPairs, zipLanes, continuationPairs, isRing, curve,
    arrowExit, exitForArrow, ringMiddle, forkPairs
};
