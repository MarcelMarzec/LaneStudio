import type { coreGraph } from '../../core/graph';
import type { Vec2 } from '../../geo/vector';
import type { NodeId, OsmEntity } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import { asBuilt, builtHighway, isLaneRoad, isUnderConstruction, laneRoadHighways } from '../core/roads';
import {
    metricFrame, sub, add, scale, unit, dot, len, rightNormal, pointAlong,
    offsetPolyline, cumulativeLengths, pointInPolygon, polylineLength, type MetricFrame
} from './frame';
import { parseWidth, type LaneLayout } from './layout';
import { roadMaxspeed, speedTypeOf } from '../model/speed_limits';
import { cachedLayout, distancesAlong, edgesAt, miniRoundaboutRadius, type WayVisual } from './road_geometry';

const noShift: WayVisual = { start: 0, end: 0, taperStart: [], taperEnd: [] };
import { isFord } from './structures';
import { isTrafficIsland, islandSurface, kerbKind, markingColour, surfaceGroup, type MarkingColour, type SurfaceGroup } from '../model/street_features';
import { ukMarkings } from '../core/drive_side';

/*
 * Everything on and beside the road that is not a lane: footways and paths at their real width,
 * mapped areas (pavements, traffic islands, `area:highway=*`), mapped kerbs, and markings on road
 * nodes (crossings, stop and give-way lines, traffic signals, traffic calming, mini-roundabouts).
 * All output is in lon/lat, ready to project.
 */

/** Paths drawn at true width, with their default width in metres (the wiki gives none) */
export const pathWidths: Record<string, number> = {
    footway: 2, path: 1.5, cycleway: 2, steps: 2, pedestrian: 4, bridleway: 2.5, corridor: 2
};
/** The default width of a path people walk and cycle on together (`foot` and `bicycle=designated`, not segregated) */
const sharedPathWidth = 2.5;

export type PathKind = 'sidewalk' | 'crossing' | 'footway' | 'path' | 'cycleway' | 'steps' | 'pedestrian' | 'bridleway';
/** How a crossing is painted (wiki: Key:crossing:markings) */
export type CrossingMarkings = 'zebra' | 'zebra_double' | 'zebra_paired' | 'zebra_bicolour' | 'lines' | 'lines_paired' | 'ladder'
    | 'ladder_skewed' | 'ladder_paired' | 'dashes' | 'dots' | 'surface' | 'pictograms' | 'tiger' | 'none';

/** One painted mark of a crossing: a bar or patch (closed), or a line, and how it is drawn */
export interface CrossingMark {
    points: Vec2[];
    closed: boolean;
    /** the CSS class: `marking-zebra_bar`, `marking-crossing_line`… with its variant */
    cls: string;
}

/**
 * The marks of a crossing, laid out in its own terms: `t` along the way people walk (0 to `length`), `u` across it
 * (±`width`/2). Bars of a zebra run with the traffic, half a metre wide every metre; lines run along the edges.
 */
export function crossingMarks(markings: CrossingMarkings, length: number, width: number, colour?: MarkingColour): { points: [number, number][]; closed: boolean; cls: string }[] {
    const out: { points: [number, number][]; closed: boolean; cls: string }[] = [];
    const painted = colour ? ` colour-${colour}` : '';
    const h = width / 2;
    const bar = (t: number, w: number, u0 = -h, u1 = h, cls = 'marking marking-zebra_bar') =>
        out.push({ points: [[t, u0], [t + w, u0], [t + w, u1], [t, u1]], closed: true, cls });
    const line = (u: number, cls = 'marking marking-crossing_line') => out.push({ points: [[0, u], [length, u]], closed: false, cls });
    const bars = (u0 = -h, u1 = h, step = 1, w = 0.5) => {
        let k = 0;
        for (let t = 0.25; t + w <= length; t += step, k++) {
            // a bicolour zebra's other colour is `crossing:markings:colour` (red where it is not tagged)
            const cls = markings === 'zebra_bicolour' ? (k % 2 ? ' alt' + painted : '') : painted;
            bar(t, w, u0, u1, 'marking marking-zebra_bar' + cls);
        }
    };
    switch (markings) {
        case 'zebra':
        case 'zebra_bicolour':
            bars();
            break;
        case 'zebra_double':
            // two zebras side by side, a gap down the middle
            bars(-h, -0.15);
            bars(0.15, h);
            break;
        case 'zebra_paired':
            for (let t = 0.25; t + 0.6 <= length; t += 1.4) {
                bar(t, 0.25);
                bar(t + 0.4, 0.25);
            }
            break;
        case 'lines':
            line(-h);
            line(h);
            break;
        case 'lines_paired':
            for (const u of [-h, -h + 0.3, h - 0.3, h]) line(u);
            break;
        case 'ladder':
            line(-h);
            line(h);
            bars(-h, h, 1, 0.4);
            break;
        case 'ladder_paired':
            for (const u of [-h, -h + 0.3, h - 0.3, h]) line(u);
            bars(-h + 0.3, h - 0.3, 1, 0.4);
            break;
        case 'ladder_skewed':
            line(-h);
            line(h);
            for (let t = 0.25; t + 0.9 <= length; t += 1) {
                out.push({ points: [[t, -h], [t + 0.4, -h], [t + 0.9, h], [t + 0.5, h]], closed: true, cls: 'marking marking-zebra_bar' });
            }
            break;
        case 'dashes':
            line(-h, 'marking marking-crossing_line dashes');
            line(h, 'marking marking-crossing_line dashes');
            break;
        case 'dots':
            line(-h, 'marking marking-crossing_line dots');
            line(h, 'marking marking-crossing_line dots');
            break;
        case 'tiger':
            // a zebra for people walking, and beside it a cycle crossing edged with large squares (the UK's
            // "elephant's footprints")
            bars(-h, h * 0.15);
            line(h, 'marking marking-crossing_line elephant');
            line(h * 0.15 + 0.1, 'marking marking-crossing_line elephant');
            break;
        case 'surface':
            out.push({ points: [[0, -h], [length, -h], [length, h], [0, h]], closed: true, cls: 'marking marking-crossing_surface' });
            break;
        case 'pictograms':
            // a symbol painted every few metres down the middle
            for (let t = 1; t + 0.8 <= length; t += 3) {
                out.push({ points: [[t, 0], [t + 0.4, -0.4], [t + 0.8, 0], [t + 0.4, 0.4]], closed: true, cls: 'marking marking-crossing_pictogram' });
            }
            break;
    }
    return out;
}

export interface PathShape {
    id: string;
    kind: PathKind;
    polygon: Vec2[];
    assumed: boolean;
    /** what the path is surfaced with, when tagged */
    surface?: SurfaceGroup;
    /** foot and cycle traffic: `segregated` paths are split down the middle, `shared` ones are mixed */
    use?: 'segregated' | 'shared';
    /** the line between the foot and cycle halves of a segregated path */
    divider?: Vec2[];
    /** the foot half of a segregated path (the rest is the cycle half) */
    footHalf?: Vec2[];
    /** a segregated path's foot and cycle parts' surfaces (`footway:surface`, `cycleway:surface`), where tagged */
    footSurface?: SurfaceGroup;
    cycleSurface?: SurfaceGroup;
    /** the cycle part's colour (`cycleway:surface:colour`, or `surface:colour` on a cycleway) */
    cycleColour?: MarkingColour;
    /** crossing paths only */
    markings?: CrossingMarkings;
    /** a crossing's painted marks (see crossingMarks) */
    marks: CrossingMark[];
    /** being built (`highway=construction`) */
    construction?: boolean;
    /** in a tunnel or below ground (`layer` < 0) */
    below?: boolean;
    /** on a bridge or above ground (`layer` > 0): drawn over the roads, where other paths are drawn under them */
    above?: boolean;
    /** a ramp up one side of steps (wiki: Key:ramp): for cycles, prams or wheelchairs */
    ramp?: Vec2[];
}

/** Whether steps have a ramp up them (`ramp=yes`, `ramp:bicycle`, `ramp:stroller`, `ramp:wheelchair`) */
export function hasStepRamp(tags: Tags): boolean {
    return ['ramp', 'ramp:bicycle', 'ramp:stroller', 'ramp:wheelchair', 'ramp:luggage'].some(key => tags[key] === 'yes');
}

/**
 * What a mapped area is drawn as (wiki: Key:area:highway, Proposal:Street area): a traffic island, a pavement or other
 * footway area, a cycleway, a road's carriageway (a stretch of road, a junction, a turning circle or loop, a passing
 * place, an escape lane), something else beside the road (a verge), or, painted over the road inside its area, white
 * hatching (`emergency`, `prohibited`), a bus or taxi area (`bus`, `bus_stop`, `taxi_stop`), a hard shoulder
 * (`shoulder`), or a crossing (a zebra, or a cycle crossing)
 */
export type AreaKind = 'island' | 'pavement' | 'cycleway' | 'carriageway' | 'other' | 'hatched' | 'bus' | 'shoulder' | 'crossing' | 'cycle_crossing'
    | 'solar' | 'solar_thermal';

/** The kinds of area painted over the road, above its lanes, rather than lying under them (and solar panels, on top) */
export const paintedAreaKinds = new Set<AreaKind>(['hatched', 'bus', 'shoulder', 'crossing', 'cycle_crossing', 'solar', 'solar_thermal']);

export interface AreaShape {
    id: string;
    kind: AreaKind;
    polygon: Vec2[];
    /** what the area is covered with (always set for traffic islands, which default to concrete) */
    surface?: SurfaceGroup;
    /** a zebra crossing's white bars, across the way people walk, or hatching's (clipped to the area when drawn) */
    stripes?: Vec2[][];
    /** a multipolygon's other rings, drawn in the same shape (inner rings leave holes) */
    rings?: Vec2[][];
    /** solar panels: the direction their rows run, in radians anticlockwise from east (the grid of modules follows it) */
    rows?: number;
}

/**
 * A multipolygon relation's rings (`type=multipolygon`): its first outer ring, and the rest (other outers and every
 * inner), as iD joins its member ways
 */
export function multipolygonRings(relation: OsmEntity, graph: coreGraph): { outer: Vec2[]; rings: Vec2[][] } | undefined {
    const rel = relation as unknown as { isMultipolygon(): boolean; multipolygon(graph: coreGraph): Vec2[][][] };
    if (relation.type !== 'relation' || !rel.isMultipolygon()) return undefined;
    const polygons = rel.multipolygon(graph).filter(p => p[0]?.length > 3);
    if (!polygons.length) return undefined;
    const [first, ...others] = polygons;
    return { outer: first[0], rings: [...first.slice(1), ...others.flat()] };
}

export interface KerbLine {
    id: string;
    /** `kerb=*`: raised, lowered, flush, rolled… */
    kerb: string;
    line: Vec2[];
}

export type MarkingKind =
    | 'crossing' | 'zebra_bar' | 'crossing_line' | 'crossing_surface' | 'crossing_pictogram' | 'island'
    | 'stop_line' | 'give_way_line' | 'signal_line'
    | 'calming' | 'mini_roundabout' | 'kerb_node' | 'ford'
    | 'mini_roundabout_surface' | 'passing_place_surface' | 'emergency_bay_surface' | 'turning_loop_island'
    | 'barrier_line' | 'barrier_post' | 'barrier_node' | 'cattle_grid'
    | 'zigzag' | 'tactile' | 'asl_box' | 'calming_way';

export interface MarkingShape {
    key: string;
    kind: MarkingKind;
    /** a closed polygon, or an open line for `*_line` kinds */
    points: Vec2[];
    closed: boolean;
    nodeID: string;
    variant?: string;
}

export type SymbolKind = 'stop_text' | 'give_way_triangle' | 'signals' | 'signals_blinker' | 'signals_lane_control' | 'signals_emergency'
    | 'speed_limit' | 'min_speed' | 'national_limit' | 'motorway_start' | 'belisha' | 'cycle'
    | 'street_lamp' | 'bus_stop' | 'bus_shelter' | 'traffic_mirror' | 'milestone';

export interface SymbolShape {
    key: string;
    kind: SymbolKind;
    loc: Vec2;
    /** a point 1 m further along the direction the symbol faces (travel direction) */
    ahead: Vec2;
    /** metres the symbol should span */
    size: number;
    /** painted text, for speed limits */
    text?: string;
    /** the node it draws on its own (street furniture), so iD's marker for it can be left out */
    nodeID?: string;
}

/** A barrier mapped as a line (fence, wall, guard rail, hedge…), drawn at its width */
export interface BarrierLine {
    id: string;
    kind: string;
    line: Vec2[];
    /** metres */
    width: number;
}

export interface StreetGeometry {
    paths: PathShape[];
    areas: AreaShape[];
    kerbs: KerbLine[];
    /** road surfaces round mini-roundabout nodes (turning heads are drawn with their roads) */
    surfaces: MarkingShape[];
    markings: MarkingShape[];
    symbols: SymbolShape[];
    barriers: BarrierLine[];
}

/** Default widths of barriers mapped as lines, in metres */
export const barrierWidths: Record<string, number> = {
    wall: 0.3, retaining_wall: 0.4, city_wall: 1.5, fence: 0.1, guard_rail: 0.3, jersey_barrier: 0.6,
    hedge: 1, handrail: 0.08, cable_barrier: 0.1, railing: 0.1, wire_fence: 0.1, chain: 0.05, ditch: 1,
    delineators: 0.2, delineator_kerb: 0.3, armadillo: 0.3, planter: 1, barrier_board: 0.1, tyres: 0.6, 'dug-in_tyres': 0.5,
    berm: 2, haha: 1.5, hedge_bank: 2, wicket_gate: 0.1, step: 0.3, parking_bumper: 0.15, collision_protection: 0.5,
    tank_trap: 1, coupure: 0.5, wedge: 0.5, lych_gate: 0.5, bollard: 0.3, block: 0.8
};

// barriers on a road node drawn as a line across it, or as a row of posts
export const lineBarriers = new Set(['gate', 'swing_gate', 'sliding_gate', 'lift_gate', 'chain', 'rope', 'bar', 'hampshire_gate',
    'border_control', 'toll_booth', 'height_restrictor', 'spikes', 'debris', 'log', 'kissing_gate', 'cycle_barrier',
    'turnstile', 'full-height_turnstile', 'stile', 'motorcycle_barrier', 'entrance', 'barrier_board', 'bump_gate', 'sliding_beam',
    'wicket_gate', 'lych_gate', 'horse_stile', 'sally_port', 'coupure', 'barricade', 'wedge', 'step', 'delineator_kerb',
    'parking_bumper', 'collision_protection']);
export const postBarriers: Record<string, { spacing: number; size: number }> = {
    bollard: { spacing: 1.5, size: 0.35 }, block: { spacing: 2, size: 0.8 }, planter: { spacing: 2.2, size: 1 },
    jersey_barrier: { spacing: 1.3, size: 0.6 }, sump_buster: { spacing: 2.5, size: 0.4 }, bus_trap: { spacing: 2.5, size: 0.5 },
    delineators: { spacing: 1, size: 0.2 }, armadillo: { spacing: 1.2, size: 0.3 }, parking_lock: { spacing: 2.5, size: 0.4 },
    tyres: { spacing: 1.2, size: 0.7 }, tank_trap: { spacing: 2, size: 1 }, czech_hedgehog: { spacing: 2, size: 1 }
};

const circle = (centre: Vec2, r: number, steps = 32): Vec2[] => Array.from({ length: steps }, (_, a) =>
    [centre[0] + r * Math.cos(a * 2 * Math.PI / steps), centre[1] + r * Math.sin(a * 2 * Math.PI / steps)] as Vec2);


/* ---------- crossings ---------- */

// the names of signal-controlled crossings in the UK (wiki: Key:crossing_ref): marked with two rows of studs
const ukSignalCrossings = new Set(['pelican', 'puffin', 'toucan', 'pegasus', 'equestrian']);

const knownMarkings: Record<string, CrossingMarkings> = {
    no: 'none', zebra: 'zebra', 'zebra:double': 'zebra_double', 'zebra:paired': 'zebra_paired', 'zebra:bicolour': 'zebra_bicolour',
    lines: 'lines', 'lines:paired': 'lines_paired', ladder: 'ladder', 'ladder:skewed': 'ladder_skewed',
    'ladder:paired': 'ladder_paired', dashes: 'dashes', dots: 'dots', surface: 'surface', pictograms: 'pictograms'
};

/** Whether a crossing has traffic signals, by its tags (`crossing=traffic_signals`, `crossing:signals`, or a UK name) */
export function isSignalCrossing(tags: Tags): boolean {
    return tags.crossing === 'traffic_signals' || tags['crossing:signals'] === 'yes' || ukSignalCrossings.has(tags.crossing_ref ?? '');
}

/**
 * How a crossing is painted, from `crossing:markings` (several marks at once with `;`, as `zebra;dots`, wiki:
 * Key:crossing:markings) or the older `crossing=*` values. With nothing tagged, a crossing with signals is painted
 * with lines, or in the UK (`uk`) with two rows of studs, as pelican, puffin, toucan and pegasus crossings are; a tiger
 * crossing (`crossing_ref=tiger`) is a zebra with a cycle crossing beside it.
 */
export function crossingMarkingList(tags: Tags, uk = false): CrossingMarkings[] {
    const markings = tags['crossing:markings'];
    if (markings) {
        const list = markings.split(';').map(v => v.trim()).filter(Boolean)
            .map(v => knownMarkings[v] ?? 'zebra');   // yes, and anything else painted
        if (tags.crossing_ref === 'tiger' && list[0] === 'zebra') list[0] = 'tiger';
        return list.includes('none') ? ['none'] : [...new Set(list)];
    }
    const crossing = tags.crossing;
    if (tags.crossing_ref === 'tiger') return ['tiger'];
    if (crossing === 'zebra' || crossing === 'marked' || tags.crossing_ref === 'zebra') return ['zebra'];
    if (crossing === 'unmarked' || crossing === 'no' || crossing === 'informal') return ['none'];
    if (isSignalCrossing(tags)) return [uk ? 'dots' : 'lines'];
    if (crossing === 'uncontrolled') return ['zebra'];
    return ['none'];
}

/** The main way a crossing is painted (the first of `crossingMarkingList`) */
export function crossingMarkings(tags: Tags, uk = false): CrossingMarkings {
    return crossingMarkingList(tags, uk)[0];
}

/** The colour of a crossing's marks, from `crossing:markings:colour` (the second colour of a bicolour zebra), if not white */
export function crossingMarkingColour(tags: Tags): MarkingColour | undefined {
    const colour = markingColour({ colour: tags['crossing:markings:colour'] });
    return tags['crossing:markings:colour'] && colour !== 'white' ? colour : undefined;
}

const isCrossingPath = (tags: Tags) =>
    tags.footway === 'crossing' || tags.cycleway === 'crossing' || tags.path === 'crossing';

/** The tags of a crossing that belong to the crossing, not the path: its markings, signals and parts */
const isCrossingKey = (key: string) => /^(crossing|crossing_ref|segregated|(footway|cycleway):crossing)(:|$)/.test(key);

/**
 * A crossing way's crossing tags: its own, over those of the crossing node where it meets the road, which is where the
 * wiki puts them (Key:crossing; Świętego Filipa, Kraków: `crossing:markings=zebra` on node 2330688598 of w755634525)
 */
function crossingWayTags(way: osmWay, tags: Tags, graph: coreGraph): Tags {
    const node = way.nodes.map(id => graph.entity(id) as osmNode)
        .find(n => (n.tags.highway === 'crossing' || !!n.tags.crossing) && graph.parentWays(n).some(isLaneRoad));
    if (!node) return tags;
    const inherited = Object.fromEntries(Object.entries(node.tags).filter(([key]) => isCrossingKey(key)));
    return { ...inherited, ...tags };
}

/** A colour tag's colour, where it names one of the painted colours (red, green…) other than white */
function partColour(value: string | undefined): MarkingColour | undefined {
    if (!value) return undefined;
    const colour = markingColour({ colour: value });
    return colour === 'white' && value.toLowerCase() !== 'white' ? undefined : colour;
}

/**
 * How a segregated crossing's foot and cycle parts are painted (wiki: Key:crossing:markings): `footway:crossing:markings`
 * and `cycleway:crossing:markings`, else `crossing:markings` for the foot part, and where it lists two (`zebra;dots`)
 * the second for the cycle part. A part with nothing of its own is not painted.
 */
function crossingPartMarkings(tags: Tags, uk: boolean): { foot: CrossingMarkings[]; cycle: CrossingMarkings[] } {
    const own = (key: string) => (tags[key] ? crossingMarkingList({ 'crossing:markings': tags[key] }, uk) : undefined);
    const whole = crossingMarkingList(tags, uk);
    const foot = own('footway:crossing:markings');
    const cycle = own('cycleway:crossing:markings');
    if (foot || cycle) return { foot: foot ?? (cycle ? whole.filter(m => !cycle.includes(m)).slice(0, 1) : whole), cycle: cycle ?? [] };
    return whole.length > 1 ? { foot: [whole[0]], cycle: [whole[1]] } : { foot: whole, cycle: [] };
}


function pathKind(tags: Tags): PathKind {
    if (isCrossingPath(tags)) return 'crossing';
    if (tags.footway === 'sidewalk' || tags.path === 'sidewalk') return 'sidewalk';
    if (tags.highway === 'cycleway') return 'cycleway';
    if (tags.highway === 'path' && tags.bicycle === 'designated' && tags.foot !== 'designated') return 'cycleway';
    return (['steps', 'pedestrian', 'bridleway', 'path'].includes(tags.highway ?? '') ? tags.highway : 'footway') as PathKind;
}


function locs(way: osmWay, graph: coreGraph): Vec2[] {
    return way.nodes.map(id => (graph.entity(id) as osmNode).loc);
}


/* ---------- footways and paths ---------- */

const pathCache = new WeakMap<osmWay, { nodes: OsmEntity[]; stretch: [number, number]; ends: string; shape: PathShape }>();

/** Whether a path stops at a node with no other road or path joining it there: its end is drawn rounded */
function freeEnd(way: osmWay, nodeID: string, graph: coreGraph): boolean {
    if (way.isClosed()) return false;
    return (graph.parentWays(graph.entity(nodeID as NodeId)) as osmWay[]).filter(w => !!w.tags.highway).length === 1;
}

/** A half circle round `end` of radius `r`, from the path's left edge round its end to its right (`outward` the way on) */
function endArc(end: Vec2, outward: Vec2, r: number): Vec2[] {
    const n = rightNormal(outward);
    return Array.from({ length: 9 }, (_, k) => {
        const a = (k / 8) * Math.PI;
        return add(end, add(scale(n, -r * Math.cos(a)), scale(outward, r * Math.sin(a))));
    }).slice(1, -1);
}

export function isTrueWidthPath(entity: OsmEntity): boolean {
    if (entity.type !== 'way') return false;
    const way = entity as osmWay;
    return (builtHighway(way.tags) ?? '') in pathWidths && !way.isArea() && way.nodes.length > 1;
}

/**
 * How far a crossing path must reach past its own ends to still cover the road it crosses where
 * that road is drawn shifted sideways: [extra at the start, extra at the end], in metres.
 */
function crossingStretch(way: osmWay, graph: coreGraph, points: Vec2[], frame: MetricFrame, visuals?: Map<string, WayVisual>): [number, number] {
    if (!visuals?.size || points.length < 2) return [0, 0];
    const dir = unit(sub(points[points.length - 1], points[0]));
    let atStart = 0;
    let atEnd = 0;
    for (const id of way.nodes) {
        const node = graph.entity(id) as osmNode;
        for (const road of graph.parentWays(node)) {
            const visual = visuals.get(road.id);
            if (!visual || !isLaneRoad(road)) continue;
            const roadWay = road as osmWay;
            const i = roadWay.nodes.indexOf(id);
            const roadPoints = locs(roadWay, graph).map(frame.toMetres);
            const cumulative = distancesAlong(roadWay, graph);
            const total = cumulative[cumulative.length - 1];
            const layout = cachedLayout(roadWay, graph);
            // how far each kerb is drawn from where the road's own tags put it (its shifts, the areas it keeps off,
            // the lanes it runs on out of), along the crossing
            const drawn = edgesAt(layout, visual, cumulative[i], total);
            const own = edgesAt(layout, noShift, cumulative[i], total);
            const ahead = roadPoints[Math.min(roadPoints.length - 1, i + 1)];
            const behind = roadPoints[Math.max(0, i - 1)];
            const across = dot(rightNormal(unit(sub(ahead, behind))), dir);
            for (const k of [0, drawn.length - 1]) {
                const along = (drawn[k] - own[k]) * across;
                // only a kerb moved outwards needs the crossing longer
                const outwards = (k === 0 ? -1 : 1) * across * along > 0 ? along : 0;
                if (outwards > 0) atEnd = Math.max(atEnd, outwards);
                else atStart = Math.max(atStart, -outwards);
            }
        }
    }
    return [atStart, atEnd];
}

/**
 * Which side of a segregated crossing its foot part is on, as the paths at its ends show it (OSM has no tag for it):
 * the side footways join it from, or away from the side cycleways join it from (Świętego Filipa, Kraków, w755634525:
 * the pavement joins from the west, where the zebra is). 1 for its right, -1 for its left, the default.
 */
function crossingFootSide(way: osmWay, graph: coreGraph, points: Vec2[], frame: MetricFrame): 1 | -1 {
    let score = 0;
    for (const [nodeID, next] of [[way.first(), points[1]], [way.last(), points[points.length - 2]]] as const) {
        const node = graph.entity(nodeID) as osmNode;
        const at = frame.toMetres(node.loc);
        // along the crossing, the way it is drawn
        const along = unit(nodeID === way.first() ? sub(next, at) : sub(at, next));
        for (const other of graph.parentWays(node) as osmWay[]) {
            if (other.id === way.id || isCrossingPath(other.tags)) continue;
            const highway = other.tags.highway;
            const footOnly = highway === 'footway' || (highway === 'path' && other.tags.foot === 'designated' && other.tags.bicycle !== 'designated');
            const cycleOnly = highway === 'cycleway' && other.tags.foot !== 'designated';
            if (!footOnly && !cycleOnly) continue;
            const i = other.nodes.indexOf(nodeID);
            const neighbours = [other.nodes[i - 1], other.nodes[i + 1]].filter(Boolean);
            for (const id of neighbours) {
                const away = unit(sub(frame.toMetres((graph.entity(id) as osmNode).loc), at));
                const side = dot(away, rightNormal(along));
                if (Math.abs(side) < 0.3) continue;
                score += (footOnly ? 1 : -1) * Math.sign(side);
            }
        }
    }
    return score > 0 ? 1 : -1;
}

/**
 * A path's width, and how foot and cycle traffic share it (wiki: Key:segregated): side by side, each part
 * `footway:width` and `cycleway:width` wide (2 m each until tagged, or what `width` leaves), or sharing the path
 */
function pathWidth(tags: Tags) {
    const foot = tags.foot === 'designated' || tags.highway === 'footway';
    const bike = tags.bicycle === 'designated' || tags.highway === 'cycleway';
    const segregated = foot && bike && tags.segregated === 'yes';
    const tagged = parseWidth(tags.width) ?? parseWidth(tags.est_width);
    const taggedCycle = parseWidth(tags['cycleway:width']);
    const taggedFoot = parseWidth(tags['footway:width']);
    let footWidth = 0;
    if (segregated) {
        const cycle = taggedCycle ?? (tagged !== undefined && taggedFoot !== undefined ? tagged - taggedFoot : pathWidths.cycleway);
        footWidth = taggedFoot ?? (tagged !== undefined ? tagged - cycle : pathWidths.footway);
        // (parts that do not fit the width tagged share it)
        if (tagged !== undefined && (footWidth < 0.5 || tagged - footWidth < 0.5)) footWidth = tagged / 2;
        if (tagged === undefined) footWidth = Math.max(footWidth, 0.5);
    }
    const width = tagged ?? (segregated ? footWidth + (taggedCycle ?? pathWidths.cycleway) : foot && bike ? sharedPathWidth : pathWidths[tags.highway!]);
    const assumed = tagged === undefined && !(segregated && taggedCycle !== undefined && taggedFoot !== undefined);
    return { foot, bike, segregated, width, footWidth, assumed };
}

/**
 * A crossing way's painted marks, along it (t) and across it (u). A segregated crossing (`parts`: where its parts
 * meet, the foot part's side and the cycle part's colour) is painted part by part.
 */
function crossingWayMarks(tags: Tags, points: Vec2[], frame: MetricFrame, width: number,
    parts: { split: number; footSide: number; cycleColour?: MarkingColour } | null): { markings: CrossingMarkings; marks: CrossingMark[] } {
    const marks: CrossingMark[] = [];
    const uk = ukMarkings(frame.toLoc(points[0]));
    const length = polylineLength(points);
    const place = ([t, u]: [number, number]) => {
        const at = pointAlong(points, Math.max(0, Math.min(length, t)));
        return frame.toLoc(add(at.point, scale(rightNormal(at.direction), u)));
    };
    // marks across a part [from, to] of the crossing
    const paint = (list: CrossingMarkings[], [from, to]: [number, number]) => {
        const centre = (from + to) / 2;
        for (const mark of list.flatMap(m => crossingMarks(m, length, to - from, crossingMarkingColour(tags)))) {
            const shifted = mark.points.map(([t, u]) => [t, u + centre] as [number, number]);
            // a line along the path follows its bends
            const steps = Math.max(2, Math.ceil(length));
            const points2 = !mark.closed && shifted.length === 2
                ? Array.from({ length: steps + 1 }, (_, k) => place([length * k / steps, shifted[0][1]]))
                : shifted.map(place);
            marks.push({ points: points2, closed: mark.closed, cls: mark.cls });
        }
    };
    if (!parts) {
        const list = crossingMarkingList(tags, uk);
        paint(list, [-width / 2, width / 2]);
        return { markings: list[0], marks };
    }
    // a zebra for people walking, and beside it the cycle crossing, each painted as its part is tagged
    const { split, footSide, cycleColour } = parts;
    const footPart: [number, number] = footSide < 0 ? [-width / 2, split] : [split, width / 2];
    const cyclePart: [number, number] = footSide < 0 ? [split, width / 2] : [-width / 2, split];
    const lists = crossingPartMarkings(tags, uk);
    if (cycleColour) {
        marks.push({ points: [[0, cyclePart[0]], [length, cyclePart[0]], [length, cyclePart[1]], [0, cyclePart[1]]].map(p => place(p as [number, number])),
            closed: true, cls: `marking marking-crossing_surface colour-${cycleColour}` });
    }
    const foot = lists.foot.filter(m => m !== 'none');
    const cycle = lists.cycle.filter(m => m !== 'none' && !(m === 'surface' && cycleColour));
    paint(foot, footPart);
    paint(cycle, cyclePart);
    return { markings: foot[0] ?? lists.cycle.find(m => m !== 'none') ?? 'none', marks };
}

function pathShape(way: osmWay, graph: coreGraph, visuals?: Map<string, WayVisual>): PathShape {
    const nodes = way.nodes.map(id => graph.entity(id));
    // a path under construction is drawn as the path it will be; a crossing takes its crossing node's tags
    const built = asBuilt(way.tags);
    const tags = isCrossingPath(built) ? crossingWayTags(way, built, graph) : built;
    const frame = metricFrame((nodes[0] as osmNode).loc);
    let points = locs(way, graph).map(frame.toMetres);
    const stretch: [number, number] = isCrossingPath(tags) ? crossingStretch(way, graph, points, frame, visuals) : [0, 0];
    // a free end (nothing joining) is drawn rounded, a crossing's never (it meets the road)
    const ends = isCrossingPath(tags) ? '' : `${freeEnd(way, way.first(), graph)},${freeEnd(way, way.last(), graph)}`;
    const cached = pathCache.get(way);
    if (cached && cached.nodes.every((n, i) => n === nodes[i]) && cached.nodes.length === nodes.length &&
        cached.stretch[0] === stretch[0] && cached.stretch[1] === stretch[1] && cached.ends === ends) return cached.shape;

    if (stretch[0] || stretch[1]) {
        const first = unit(sub(points[1], points[0]));
        const last = unit(sub(points[points.length - 1], points[points.length - 2]));
        points = [sub(points[0], scale(first, stretch[0])), ...points.slice(1, -1), add(points[points.length - 1], scale(last, stretch[1]))];
    }
    const { foot, bike, segregated, width, footWidth, assumed } = pathWidth(tags);
    const left = offsetPolyline(points, points.map(() => -width / 2));
    const right = offsetPolyline(points, points.map(() => width / 2));
    const kind = pathKind(tags);
    // OSM does not say which part is which; the foot part is drawn on the left, or on a crossing the side its footways
    // join it from
    const footSide = segregated && isCrossingPath(tags) && points.length > 1 ? crossingFootSide(way, graph, points, frame) : -1;
    const split = footSide < 0 ? -width / 2 + footWidth : width / 2 - footWidth;
    const cycleColour = partColour(tags['cycleway:surface:colour'] ?? (kind === 'cycleway' ? tags['surface:colour'] : undefined));
    const { markings, marks } = kind === 'crossing'
        ? crossingWayMarks(tags, points, frame, width, segregated ? { split, footSide, cycleColour } : null)
        : { markings: undefined, marks: [] as CrossingMark[] };

    let use: PathShape['use'];
    let divider: Vec2[] | undefined;
    let footHalf: Vec2[] | undefined;
    if (foot && bike && kind !== 'crossing') {
        use = segregated ? 'segregated' : 'shared';
        if (segregated) {
            const line = offsetPolyline(points, points.map(() => split));
            divider = line.map(frame.toLoc);
            footHalf = [...left, ...line.slice().reverse()].map(frame.toLoc);
        }
    }

    // a ramp up steps: a strip along their right-hand side, wider for wheelchairs
    const rampWidth = tags['ramp:wheelchair'] === 'yes' ? Math.min(1, width * 0.4) : Math.min(0.45, width * 0.3);
    const ramp = kind === 'steps' && hasStepRamp(tags)
        ? [...offsetPolyline(points, points.map(() => width / 2 - rampWidth)), ...offsetPolyline(points, points.map(() => width / 2)).reverse()].map(frame.toLoc)
        : undefined;

    const shape: PathShape = {
        id: way.id, kind, assumed, markings, marks, construction: isUnderConstruction(way.tags), ramp,
        surface: surfaceGroup((segregated ? tags['cycleway:surface'] : undefined) ?? tags.surface), use, divider, footHalf,
        ...(segregated ? { footSurface: surfaceGroup(tags['footway:surface'] ?? tags.surface), cycleSurface: surfaceGroup(tags['cycleway:surface'] ?? tags.surface) } : {}),
        ...(cycleColour && kind !== 'crossing' ? { cycleColour } : {}),
        below: (!!tags.tunnel && tags.tunnel !== 'no') || Number(tags.layer) < 0,
        above: (!!tags.bridge && tags.bridge !== 'no') || Number(tags.layer) > 0,
        polygon: [
            ...left,
            ...(ends.endsWith('true') && points.length > 1 ? endArc(points[points.length - 1], unit(sub(points[points.length - 1], points[points.length - 2])), width / 2) : []),
            ...right.reverse(),
            ...(ends.startsWith('true') && points.length > 1 ? endArc(points[0], unit(sub(points[0], points[1])), width / 2) : [])
        ].map(frame.toLoc)
    };
    pathCache.set(way, { nodes, stretch, ends, shape });
    return shape;
}


/* ---------- areas and kerbs ---------- */

function areaKind(tags: Tags): AreaKind | null {
    const value = tags['area:highway'];
    if (isTrafficIsland(tags)) return 'island';
    if (isSolarPanel(tags)) return tags['generator:method'] === 'thermal' ? 'solar_thermal' : 'solar';
    if (value) {
        if (value === 'footway' && tags.footway === 'crossing') return 'crossing';
        if (value === 'cycleway' && tags.cycleway === 'crossing') return 'cycle_crossing';
        if (['footway', 'pedestrian', 'path', 'steps', 'bridleway', 'corridor'].includes(value)) return 'pavement';
        if (value === 'cycleway') return 'cycleway';
        if (value === 'emergency' || value === 'prohibited') return 'hatched';
        if (value === 'bus' || value === 'bus_stop' || value === 'taxi_stop') return 'bus';
        if (value === 'shoulder') return 'shoulder';
        if (value === 'verge' || value === 'grass') return 'other';
        // a road's carriageway: a stretch of road, a junction (junction=yes), a turning circle, a bus bay…
        return 'carriageway';
    }
    // a road mapped as an area (area=yes + highway=service etc.) is the road's surface
    if (tags.area === 'yes' && laneRoadHighways.has(tags.highway ?? '')) return 'carriageway';
    if (tags.highway === 'pedestrian' && (tags.area === 'yes')) return 'pavement';
    if ((tags.highway === 'footway' || tags.highway === 'path') && tags.area === 'yes') return 'pavement';
    return null;
}


/**
 * An area's long axis: the direction its corners spread furthest along (their principal axis), and their middle
 * (the line between the two corners furthest apart would be a rectangle's diagonal)
 */
function longAxis(points: Vec2[]): { centre: Vec2; axis: Vec2; reach: number } {
    const ring = points.length > 1 && len(sub(points[0], points[points.length - 1])) < 1e-6 ? points.slice(0, -1) : points;
    const centre = scale(ring.reduce((sum, p) => add(sum, p), [0, 0] as Vec2), 1 / ring.length);
    let xx = 0, yy = 0, xy = 0;
    for (const p of ring) {
        const [x, y] = sub(p, centre);
        xx += x * x;
        yy += y * y;
        xy += x * y;
    }
    const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
    const axis: Vec2 = [Math.cos(angle), Math.sin(angle)];
    const reach = Math.max(...ring.map(p => len(sub(p, centre))));
    return { centre, axis, reach };
}

/**
 * A zebra crossing's bars across a crossing mapped as an area: half a metre wide and half a metre apart, along its
 * long axis (the way people walk over the road), as long as the area is wide (clipped to it when drawn)
 */
function zebraStripes(polygon: Vec2[]): Vec2[][] {
    const frame = metricFrame(polygon[0]);
    const points = polygon.map(frame.toMetres);
    const { centre, axis: walk, reach } = longAxis(points);
    const longest = reach * 2;
    const across = rightNormal(walk);
    const stripes: Vec2[][] = [];
    for (let t = -longest / 2; t < longest / 2; t += 1) {
        const a = add(centre, scale(walk, t));
        const b = add(a, scale(walk, 0.5));
        stripes.push([add(a, scale(across, longest)), add(b, scale(across, longest)), sub(b, scale(across, longest)), sub(a, scale(across, longest))]
            .map(frame.toLoc));
    }
    return stripes;
}

const cardinals: Record<string, number> = {
    N: 0, NNE: 22.5, NE: 45, ENE: 67.5, E: 90, ESE: 112.5, SE: 135, SSE: 157.5,
    S: 180, SSW: 202.5, SW: 225, WSW: 247.5, W: 270, WNW: 292.5, NW: 315, NNW: 337.5
};

/**
 * Hatching's white bars across an area (`area:highway=emergency`): 0.3 m wide every 1.5 m, running the way
 * `direction=*` gives (degrees or a compass point), else at 45° to the area's length (clipped to the area when drawn)
 */
export function hatchStripes(polygon: Vec2[], direction: string | undefined): Vec2[][] {
    const frame = metricFrame(polygon[0]);
    const points = polygon.map(frame.toMetres);
    const shape = longAxis(points);
    const centre = shape.centre;
    const reach = shape.reach + 1;
    const tagged = direction === undefined ? NaN : cardinals[direction.toUpperCase()] ?? parseFloat(direction);
    let along: Vec2;
    if (Number.isFinite(tagged)) {
        const a = tagged * Math.PI / 180;
        along = [Math.sin(a), Math.cos(a)];
    } else {
        // the area's long axis, turned 45°
        along = unit(add(shape.axis, rightNormal(shape.axis)));
    }
    const across = rightNormal(along);
    const bars: Vec2[][] = [];
    for (let t = -reach; t < reach; t += 1.5) {
        const a = add(centre, scale(across, t));
        const b = add(a, scale(across, 0.3));
        bars.push([add(a, scale(along, reach)), add(b, scale(along, reach)), sub(b, scale(along, reach)), sub(a, scale(along, reach))].map(frame.toLoc));
    }
    return bars;
}

/** A bar `width` metres wide from `a` to `b`, in metres */
function bar(a: Vec2, b: Vec2, width: number): Vec2[] {
    const side = scale(rightNormal(unit(sub(b, a))), width / 2);
    return [add(a, side), add(b, side), sub(b, side), sub(a, side)];
}

/** The area's extent along its long axis and across it, about its middle, in metres */
function axisBox(points: Vec2[]) {
    const { centre, axis } = longAxis(points);
    const across = rightNormal(axis);
    const along = points.map(p => dot(sub(p, centre), axis));
    const side = points.map(p => dot(sub(p, centre), across));
    const at = (u: number, v: number) => add(add(centre, scale(axis, u)), scale(across, v));
    return { at, u0: Math.min(...along), u1: Math.max(...along), v0: Math.min(...side), v1: Math.max(...side) };
}

/**
 * `pattern=x` (wiki: Key:pattern, as a Swiss no-parking field): a cross from corner to corner of the area, its bars
 * 0.3 m wide (clipped to the area when drawn)
 */
export function crossStripes(polygon: Vec2[]): Vec2[][] {
    const frame = metricFrame(polygon[0]);
    const { at, u0, u1, v0, v1 } = axisBox(polygon.map(frame.toMetres));
    return [bar(at(u0, v0), at(u1, v1), 0.3), bar(at(u0, v1), at(u1, v0), 0.3)].map(b => b.map(frame.toLoc));
}

/**
 * `pattern=zigzag` (wiki: Key:pattern, as a Polish bus stop marking): a zigzag line along the area from end to end,
 * swinging from side to side, its strokes 0.2 m wide (clipped to the area when drawn)
 */
export function zigzagStripes(polygon: Vec2[]): Vec2[][] {
    const frame = metricFrame(polygon[0]);
    const { at, u0, u1, v0, v1 } = axisBox(polygon.map(frame.toMetres));
    const half = Math.max(0.2, (v1 - v0) / 2 - 0.2);
    const middle = (v0 + v1) / 2;
    // each stroke runs about as far along as the zigzag is wide, so it leans at about 45°
    const count = Math.max(1, Math.round((u1 - u0) / Math.max(1, half * 2)));
    const points = Array.from({ length: count + 1 }, (_, i) => at(u0 + (u1 - u0) * i / count, middle + (i % 2 ? half : -half)));
    return points.slice(1).map((p, i) => bar(points[i], p, 0.2).map(frame.toLoc));
}

/** A mapped area that is a road's carriageway, which roads inside it are fitted to */
export function isCarriagewayArea(entity: OsmEntity): boolean {
    if (entity.type === 'relation') return entity.tags.type === 'multipolygon' && areaKind(entity.tags) === 'carriageway';
    return entity.type === 'way' && (entity as osmWay).isClosed() && areaKind(entity.tags) === 'carriageway';
}


/** Whether two line segments cross or touch */
function segmentsMeet(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
    const side = (p: Vec2, q: Vec2, r: Vec2) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    return side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0;
}


/**
 * The road edges of a carriageway area: its outline, without the stretches traffic drives across. A stretch is open
 * where a road's line crosses or reaches it, where it lies on a road drawn up to the area (`surfaces`), and where it
 * is shared with another carriageway area (`neighbours`)
 */
export function carriagewayAreaEdges(polygon: Vec2[], roads: Vec2[][], surfaces: Vec2[][], neighbours: Vec2[][]): Vec2[][] {
    const first = polygon[0];
    const last = polygon[polygon.length - 1];
    const ring = first[0] === last[0] && first[1] === last[1] ? polygon.slice(0, -1) : polygon;
    const lons = ring.map(p => p[0]);
    const lats = ring.map(p => p[1]);
    const box = [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];

    // only the road segments near the area, as an area's outline is checked against each of them
    const near = roads.flatMap(road => road.slice(1).map((p, i): [Vec2, Vec2] => [road[i], p]))
        .filter(([a, b]) => Math.max(a[0], b[0]) >= box[0] && Math.min(a[0], b[0]) <= box[2] &&
            Math.max(a[1], b[1]) >= box[1] && Math.min(a[1], b[1]) <= box[3]);
    const shared = new Set(neighbours.flatMap(other => other.slice(1).flatMap((p, i) => [`${other[i]}|${p}`, `${p}|${other[i]}`])));

    const open = ring.map((a, i) => {
        const b = ring[(i + 1) % ring.length];
        const middle: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        return shared.has(`${a}|${b}`) || near.some(([c, d]) => segmentsMeet(a, b, c, d)) ||
            surfaces.some(surface => pointInPolygon(middle, surface));
    });

    const start = open.indexOf(true);
    if (start < 0) return [[...ring, ring[0]]];
    const lines: Vec2[][] = [];
    let line: Vec2[] = [];
    // starting after an open stretch, so a line never runs across where the ring was closed
    for (let i = 1; i <= ring.length; i++) {
        const k = (start + i) % ring.length;
        if (open[k]) {
            if (line.length) lines.push([...line, ring[k]]);
            line = [];
        } else if (!line.length) {
            line = [ring[k]];
        } else {
            line.push(ring[k]);
        }
    }
    return lines;
}


/* ---------- markings on road nodes ---------- */

interface CrossSection {
    frame: MetricFrame;
    /** travel direction of the way at the node, in metres around the node */
    direction: Vec2;
    normal: Vec2;
    /** carriageway lane boundaries at the node (right of the way positive), placement included */
    edges: number[];
    layout: LaneLayout;
    way: osmWay;
    nodeIndex: number;
}

/** The road's lanes across the road at one of its nodes */
function crossSection(way: osmWay, nodeIndex: number, graph: coreGraph, visuals?: Map<string, WayVisual>): CrossSection {
    const node = graph.entity(way.nodes[nodeIndex]) as osmNode;
    const frame = metricFrame(node.loc);
    const points = locs(way, graph).map(frame.toMetres);
    const before = points[Math.max(0, nodeIndex - 1)];
    const after = points[Math.min(points.length - 1, nodeIndex + 1)];
    const direction = unit(sub(after, before));
    const layout = cachedLayout(way, graph);
    const cumulative = distancesAlong(way, graph);
    const total = cumulative[cumulative.length - 1];
    // the road as drawn: placement, and any drawing-only shift that lines it up or fits it to its area
    const visual = visuals?.get(way.id);
    const edges = visual
        ? edgesAt(layout, visual, cumulative[nodeIndex], total)
        : layout.edges.map(e => e + layout.shiftStart + (layout.shiftEnd - layout.shiftStart) * (total ? cumulative[nodeIndex] / total : 0));
    return { frame, direction, normal: rightNormal(direction), layout, way, nodeIndex, edges };
}

/** A rectangle along the road from `a` to `b` metres (travel direction) and across from `left` to `right` */
function band(cs: CrossSection, a: number, b: number, left: number, right: number): Vec2[] {
    const p = (along: number, across: number) => add(scale(cs.direction, along), scale(cs.normal, across));
    return [p(a, left), p(b, left), p(b, right), p(a, right)].map(cs.frame.toLoc);
}

/**
 * Traffic calming on a road node, as built and marked on British roads (wiki: Key:traffic_calming), each value of a
 * `;` list, across the lanes `direction=forward|backward` says or all of them:
 * - a hump (and a dynamic bump): a band 3.7 m long with a white triangle on each lane's approach ramp
 * - a table: a flat top 6 m long in paving colour, triangles on both ramps; a painted table: paint alone
 * - a bump: a short band 0.9 m long; mini bumps: a row of small domes; a rumble strip: thin bars across the lanes
 * - cushions: a pad 1.8 m wide in the middle of each lane, with its triangle
 * - a dip (or a double dip): a dashed outline across the road
 * - a choker: the kerb built out into the road on both sides; a chicane: on alternate sides, one after the other
 * - an island: a small island in the middle of the road; a painted island: its outline in white paint
 * - choked_table, choked_island, choked_cushion: a choker with a table, an island or cushions
 * - a ramp (up to a table, wiki: Tag:traffic_calming=ramp): a band 2 m long with its triangles
 * - markings: three white bars painted across the lanes; a flexible delineator: a post on the middle of the road
 * - anything else (`yes`): a hatched band
 */
function calmingShapes(node: osmNode, cs: CrossSection, out: StreetGeometry, left: number, right: number) {
    const tags = node.tags;
    const direction = tags.direction === 'forward' || tags.direction === 'backward' ? tags.direction : null;
    const range = direction ? approachRange(cs, direction) : null;
    const [from, to] = range ?? [left, right];
    const p = (along: number, across: number) => cs.frame.toLoc(add(scale(cs.direction, along), scale(cs.normal, across)));
    const push = (key: string, variant: string, points: Vec2[], closed = true) =>
        out.markings.push({ key: `${node.id}-calming-${key}`, kind: 'calming', nodeID: node.id, closed, variant, points });
    // a white triangle on each lane's approach ramp, pointing the way its traffic goes
    const teeth = (key: string, a: number, b: number, lanes = cs.layout.lanes.map((_, i) => i)) => lanes.forEach(i => {
        const lane = cs.layout.lanes[i];
        const [l, r] = [cs.edges[i], cs.edges[i + 1]];
        if (r <= from || l >= to || lane.ref.direction === 'both_ways') return;
        const forward = lane.ref.direction === 'forward';
        const edge = forward ? a : b;
        const tip = edge + (forward ? 1 : -1) * Math.min(0.9, (b - a) / 2);
        const mid = (l + r) / 2;
        push(`${key}-tooth-${i}`, 'tooth', [p(edge, mid - 0.5), p(tip, mid), p(edge, mid + 0.5)]);
    });
    const values = tags.traffic_calming.split(';').map(v => v.trim());
    const buildOut = (key: string, along: number, side: 'left' | 'right') => {
        const edge = side === 'left' ? left : right;
        const inward = side === 'left' ? 1 : -1;
        push(key, 'buildout', [p(along - 3, edge), p(along - 1.5, edge + inward * 1.5), p(along + 1.5, edge + inward * 1.5), p(along + 3, edge)]);
    };
    for (const value of values) {
        if (value === 'hump' || value === 'dynamic_bump' || value === 'speed_hump') {
            push(value, 'hump', band(cs, -1.85, 1.85, from, to));
            teeth(value, -1.85, 1.85);
        } else if (value === 'table' || value === 'choked_table') {
            push(value, 'table', band(cs, -3, 3, from, to));
            teeth(value, -3, 3);
        } else if (value === 'painted_table') {
            push(value, 'painted', band(cs, -3, 3, from, to));
        } else if (value === 'bump' || value === 'speed_bump') {
            push(value, 'bump', band(cs, -0.45, 0.45, from, to));
        } else if (value === 'mini_bumps') {
            for (let across = from + 0.6, k = 0; across < to - 0.3; across += 1.2, k++) {
                const c: Vec2 = add(scale(cs.normal, across), [0, 0]);
                push(`${value}-${k}`, 'dome', Array.from({ length: 10 }, (_, j) => cs.frame.toLoc(add(c, scale([Math.cos(j * Math.PI / 5), Math.sin(j * Math.PI / 5)], 0.35)))));
            }
        } else if (value === 'rumble_strip') {
            for (let k = 0; k < 6; k++) push(`${value}-${k}`, 'rumble', band(cs, -2 + k * 0.8, -1.85 + k * 0.8, from, to));
        } else if (value === 'cushion' || value === 'choked_cushion') {
            cs.layout.lanes.forEach((lane, i) => {
                const mid = (cs.edges[i] + cs.edges[i + 1]) / 2;
                if (mid <= from || mid >= to || lane.ref.direction === 'both_ways') return;
                push(`${value}-${i}`, 'cushion', band(cs, -1.5, 1.5, mid - 0.9, mid + 0.9));
            });
            teeth(value, -1.5, 1.5);
        } else if (value === 'dip' || value === 'double_dip') {
            push(value, 'dip', band(cs, -2, 2, from, to));
            if (value === 'double_dip') push(`${value}-2`, 'dip', band(cs, 3, 7, from, to));
        } else if (value === 'island') {
            const centre = (from + to) / 2;
            push(value, 'island', [p(-4, centre), p(-1.5, centre - 0.8), p(1.5, centre - 0.8), p(4, centre), p(1.5, centre + 0.8), p(-1.5, centre + 0.8)]);
        } else if (value === 'choker') {
            // (built out on the side the direction tag gives, or both)
            if (!direction || from <= left + 0.01) buildOut(`${value}-l`, 0, 'left');
            if (!direction || to >= right - 0.01) buildOut(`${value}-r`, 0, 'right');
        } else if (value === 'chicane') {
            buildOut(`${value}-l`, -5, 'left');
            buildOut(`${value}-r`, 5, 'right');
        } else if (value === 'choked_island') {
            const centre = (left + right) / 2;
            push(value, 'island', [p(-4, centre), p(-1.5, centre - 0.8), p(1.5, centre - 0.8), p(4, centre), p(1.5, centre + 0.8), p(-1.5, centre + 0.8)]);
        } else if (value === 'painted_island') {
            const centre = (from + to) / 2;
            push(value, 'painted_island', [p(-5, centre), p(-2, centre - 0.9), p(2, centre - 0.9), p(5, centre), p(2, centre + 0.9), p(-2, centre + 0.9)]);
        } else if (value === 'ramp') {
            push(value, 'table', band(cs, -1, 1, from, to));
            teeth(value, -1, 1);
        } else if (value === 'markings') {
            for (let k = 0; k < 3; k++) push(`${value}-${k}`, 'paint', band(cs, -2.2 + k * 2, -1.8 + k * 2, from, to));
        } else if (value === 'flexible_delineator') {
            const centre: Vec2 = scale(cs.normal, (left + right) / 2);
            push(value, 'delineator', circle(centre, 0.2, 10).map(cs.frame.toLoc));
        } else {
            push(value, 'band', band(cs, -1.5, 1.5, from, to));
        }
        if (value === 'choked_table' || value === 'choked_island' || value === 'choked_cushion') {
            buildOut(`${value}-l`, 0, 'left');
            buildOut(`${value}-r`, 0, 'right');
        }
    }
}

/** Lane boundary range of the lanes travelling in `direction`, or null if there are none */
function approachRange(cs: CrossSection, direction: 'forward' | 'backward'): [number, number] | null {
    const indexes = cs.layout.lanes.map((lane, i) => (lane.ref.direction === direction ? i : -1)).filter(i => i >= 0);
    if (!indexes.length) return null;
    return [cs.edges[Math.min(...indexes)], cs.edges[Math.max(...indexes) + 1]];
}

/**
 * Which way traffic approaches a stop line or sign at a node: the `direction` tag, the road's oneway direction, or
 * (with neither) towards the nearest junction along the road, as data users assume (wiki: Tag:highway=stop,
 * Tag:highway=give_way); a road with no junction on it faces towards its nearer end.
 */
function approachDirections(tags: Tags, cs: CrossSection, graph: coreGraph): ('forward' | 'backward')[] {
    const tagged = tags.direction ?? tags['traffic_signals:direction'] ?? tags['highway:direction'];
    if (tagged === 'forward' || tagged === 'backward') return [tagged];
    if (tagged === 'both' || tagged === 'all') return ['forward', 'backward'];
    const oneway = cs.layout.model.oneway;
    if (oneway) return [oneway];
    // signals for a crossing stop the traffic both ways
    if (tags.highway === 'traffic_signals' && tags.crossing && tags.crossing !== 'no') return ['forward', 'backward'];
    const nearest = nearestJunction(cs.way, cs.nodeIndex, graph);
    if (nearest) return [nearest];
    const n = cs.way.nodes.length;
    if (cs.nodeIndex === n - 1) return ['forward'];
    if (cs.nodeIndex === 0) return ['backward'];
    return cs.nodeIndex >= (n - 1) / 2 ? ['forward'] : ['backward'];
}

/**
 * Which way along a road its nearest junction is from node `index` (`forward` towards the way's end), measured along
 * the road: a node another road or path with lanes shares (not the node itself). `undefined` when there is none.
 */
export function nearestJunction(way: osmWay, index: number, graph: coreGraph): 'forward' | 'backward' | undefined {
    const nodes = way.nodes.map(id => graph.entity(id) as osmNode);
    const frame = metricFrame(nodes[index].loc);
    const points = nodes.map(n => frame.toMetres(n.loc));
    const isJunction = (k: number) => graph.parentWays(nodes[k]).some(w => w.id !== way.id && isLaneRoad(w));
    let ahead = 0;
    let aheadAt = Infinity;
    for (let k = index + 1; k < nodes.length; k++) {
        ahead += Math.hypot(points[k][0] - points[k - 1][0], points[k][1] - points[k - 1][1]);
        if (isJunction(k)) { aheadAt = ahead; break; }
    }
    let behind = 0;
    let behindAt = Infinity;
    for (let k = index - 1; k >= 0; k--) {
        behind += Math.hypot(points[k][0] - points[k + 1][0], points[k][1] - points[k + 1][1]);
        if (isJunction(k)) { behindAt = behind; break; }
    }
    if (aheadAt === Infinity && behindAt === Infinity) return undefined;
    return aheadAt <= behindAt ? 'forward' : 'backward';
}


/** A node where people cross a road: tagged as a crossing, or where a crossing path meets it */
const isCrossingNode = (node: osmNode, graph: coreGraph) => node.tags.highway === 'crossing' ||
    (!!node.tags.crossing && node.tags.crossing !== 'no') || graph.parentWays(node).some(w => isCrossingPath(w.tags));

/**
 * Where a stop, give-way or signals' line for traffic travelling `direction` towards node `index` of a road stands,
 * in metres along the direction of travel from the node (negative: before it), given where it would be (`at`): a
 * line on a pedestrian crossing, or up to 10 m past one, stands just before the crossing instead, where traffic
 * waits (road_geometry's stopBefore puts the lane arrows to match)
 */
function lineBeforeCrossing(road: osmWay, index: number, graph: coreGraph, direction: 'forward' | 'backward', at: number): number {
    const frame = metricFrame((graph.entity(road.nodes[index]) as osmNode).loc);
    const cumulative = cumulativeLengths(road.nodes.map(id => frame.toMetres((graph.entity(id) as osmNode).loc)));
    const sign = direction === 'forward' ? 1 : -1;
    const crossings = road.nodes.flatMap((id, n) => (isCrossingNode(graph.entity(id) as osmNode, graph) ? [sign * (cumulative[n] - cumulative[index])] : []))
        .sort((p, q) => q - p);
    let line = at;
    for (const c of crossings) {
        const past = line - c;
        if (past > -0.5 && past < 10) line = c - crossingClear;
    }
    return line;
}

// how far before the middle of a pedestrian crossing a line stands: half the crossing (1.5 m) and a metre clear
const crossingClear = 2.5;

/** A crossing mapped as a node on a road: its band, stripes or lines, island and signals */
function crossingNodeMarkings(node: osmNode, cs: CrossSection, out: StreetGeometry, signalCrossing: boolean) {
    const tags = node.tags;
    const left = cs.edges[0];
    const right = cs.edges[cs.edges.length - 1];
    const list = crossingMarkingList(tags, ukMarkings(node.loc));
    const markings = list[0];
    // (a tiger crossing has room for cycles beside the people walking)
    const half = markings === 'tiger' ? 2.5 : 1.5;
    out.markings.push({ key: `${node.id}-crossing`, kind: 'crossing', nodeID: node.id, closed: true, variant: markings, points: band(cs, -half, half, left, right) });
    // walking across the road (t, from one kerb) within the crossing's width along the road (u)
    list.flatMap(m => crossingMarks(m, right - left, half * 2, crossingMarkingColour(tags))).forEach((mark, k) => {
        const kind = (/marking-(\w+)/.exec(mark.cls)?.[1] ?? 'zebra_bar') as MarkingKind;
        const variant = mark.cls.split(' ').slice(2).join(' ') || undefined;
        out.markings.push({
            key: `${node.id}-mark-${k}`, kind, nodeID: node.id, closed: mark.closed, variant,
            points: mark.points.map(([t, u]) => cs.frame.toLoc(add(scale(cs.normal, left + t), scale(cs.direction, u))))
        });
    });
    if (tags['crossing:island'] === 'yes') {
        // the island sits between the two directions, or in the middle
        const forward = approachRange(cs, 'forward');
        const backward = approachRange(cs, 'backward');
        const middle = forward && backward
            ? (cs.layout.model.driveSide === 'left' ? (forward[1] + backward[0]) / 2 : (backward[1] + forward[0]) / 2)
            : (left + right) / 2;
        out.markings.push({ key: `${node.id}-island`, kind: 'island', nodeID: node.id, closed: true, points: band(cs, -2.5, 2.5, middle - 0.75, middle + 0.75) });
    }
    if ((tags.crossing === 'traffic_signals' || tags['crossing:signals'] === 'yes') && !signalCrossing) {
        // a signal head for each direction the crossing stops (direction=forward|backward, or both), on that traffic's
        // nearside kerb before the crossing, facing it
        const tagged = tags.direction ?? tags['traffic_signals:direction'];
        const directions: ('forward' | 'backward')[] = tagged === 'forward' || tagged === 'backward' ? [tagged] : ['forward', 'backward'];
        const nearside = (direction: 'forward' | 'backward') => (cs.layout.model.driveSide === 'left') === (direction === 'forward') ? left - 0.6 : right + 0.6;
        for (const direction of directions) {
            const sign = direction === 'forward' ? 1 : -1;
            const x = nearside(direction);
            const loc = cs.frame.toLoc(add(scale(cs.direction, sign * (-half - 0.5)), scale(cs.normal, x)));
            const ahead = cs.frame.toLoc(add(scale(cs.direction, sign * (0.5 - half)), scale(cs.normal, x)));
            out.symbols.push({ key: `${node.id}-signal-${direction}`, kind: 'signals', loc, ahead, size: 1.5 });
        }
    }
}


/**
 * A passing place (wiki: Tag:highway=passing_place): the road widening into a bay where oncoming traffic can pass, on
 * the side `direction=forward|backward|both` gives (forward: beside traffic going along the way, which is its left
 * where traffic drives on the left), else `passing_place=left|right|both`, else both, as a turning circle is drawn all
 * round: 20 m long, tapering out from the carriageway's edge to 3 m beyond it and back
 */
function passingPlace(node: osmNode, cs: CrossSection, out: StreetGeometry, left: number, right: number) {
    const tags = node.tags;
    const forwardSide = cs.layout.model.driveSide === 'left' ? -1 : 1;
    const sides = tags.direction === 'forward' ? [forwardSide] : tags.direction === 'backward' ? [-forwardSide]
        : tags.passing_place === 'left' ? [-1] : tags.passing_place === 'right' ? [1] : [-1, 1];
    for (const s of sides) {
        const edge = s > 0 ? right : left;
        // (overlapping the carriageway a little, so no seam shows along its edge)
        const at = (along: number, offset: number) => cs.frame.toLoc(add(scale(cs.direction, along), scale(cs.normal, offset)));
        const points = [at(-10, edge - s * 0.3), at(-10, edge), at(-4, edge + s * 3), at(4, edge + s * 3), at(10, edge), at(10, edge - s * 0.3)];
        out.surfaces.push({ key: `${node.id}-passing-${s}`, kind: 'passing_place_surface', nodeID: node.id, closed: true, points });
    }
}

/**
 * An emergency bay (wiki: Tag:highway=emergency_bay, an emergency refuge area in the UK): a layby beside the road, past
 * any hard shoulder, on the side `direction=forward|backward` gives, else the side of the road's traffic. 100 m long with
 * its 30 m tapers, and 4.6 m deep, as UK refuge areas are
 */
function emergencyBay(node: osmNode, cs: CrossSection, out: StreetGeometry, left: number, right: number) {
    const forwardSide = cs.layout.model.driveSide === 'left' ? -1 : 1;
    const backward = node.tags.direction ? node.tags.direction === 'backward' : cs.layout.model.oneway === 'backward';
    const s = backward ? -forwardSide : forwardSide;
    const strips = cs.layout.roadside[s > 0 ? 'right' : 'left'].filter(strip => strip.kind === 'shoulder' || strip.kind === 'cycle_lane');
    const edge = (s > 0 ? right : left) + s * strips.reduce((sum, strip) => sum + strip.width, 0);
    const at = (along: number, offset: number) => cs.frame.toLoc(add(scale(cs.direction, along), scale(cs.normal, offset)));
    const points = [at(-50, edge - s * 0.3), at(-50, edge), at(-20, edge + s * 4.6), at(20, edge + s * 4.6), at(50, edge), at(50, edge - s * 0.3)];
    out.surfaces.push({ key: `${node.id}-emergency-bay`, kind: 'emergency_bay_surface', nodeID: node.id, closed: true, points });
}

function nodeMarkings(node: osmNode, graph: coreGraph, out: StreetGeometry, visuals?: Map<string, WayVisual>) {
    const tags = node.tags;
    const parents = graph.parentWays(node);
    const road = parents.find(isLaneRoad) as osmWay | undefined;
    if (!road) {
        // other barriers on paths: a marker
        if (tags.barrier && tags.barrier !== 'kerb' && parents.length) {
            const frame = metricFrame(node.loc);
            out.markings.push({
                key: `${node.id}-barrier`, kind: 'barrier_node', nodeID: node.id, closed: true, variant: tags.barrier,
                points: circle([0, 0], 0.35, 12).map(frame.toLoc)
            });
            return;
        }
        // kerb points on footways
        if (tags.barrier === 'kerb' || tags.kerb) {
            const frame = metricFrame(node.loc);
            const r = 0.5;
            out.markings.push({
                key: `${node.id}-kerb`, kind: 'kerb_node', nodeID: node.id, closed: true, variant: kerbKind(tags.kerb),
                points: [[-r, -r], [r, -r], [r, r], [-r, r]].map(p => frame.toLoc(p as Vec2))
            });
        }
        return;
    }

    const cs = crossSection(road, road.nodes.indexOf(node.id), graph, visuals);
    const left = cs.edges[0];
    const right = cs.edges[cs.edges.length - 1];
    const highway = tags.highway;

    // crossings drawn as a crossing way are drawn with the way
    const crossingWay = parents.some(w => isCrossingPath(w.tags));
    // (a node tagged both as signals and as their crossing is drawn as the crossing, its line before it)
    const signalCrossing = highway === 'traffic_signals' && !!tags.crossing && tags.crossing !== 'no';
    if ((highway === 'crossing' || (tags.crossing && !highway) || signalCrossing) && !crossingWay) {
        crossingNodeMarkings(node, cs, out, signalCrossing);
    }
    crossingSurroundings(node, road, cs, parents, signalCrossing, graph, out);
    if (tags.cycleway === 'asl') advancedStopLine(node, cs, graph, out);
    if (highway === 'passing_place') passingPlace(node, cs, out, left, right);
    if (highway === 'emergency_bay') emergencyBay(node, cs, out, left, right);

    // signals, stop or give way tagged on a junction node itself: the lines go on the approaches, at the
    // edge of the junction, not across the middle of it
    const roads = parents.filter(isLaneRoad) as osmWay[];
    const armCount = roads.reduce((n, w) => {
        const i = w.nodes.indexOf(node.id);
        return n + (i > 0 ? 1 : 0) + (i < w.nodes.length - 1 ? 1 : 0);
    }, 0);
    const atJunction = armCount >= 3;
    const paintedStopLine = tags.road_marking === 'stop_line' || tags.road_marking === 'solid_stop_line';
    if (highway === 'traffic_signals' && atJunction) junctionSignalLines(node, roads, graph, out, visuals);

    // flashing amber signals and lane control signals have no stop line, only their heads (wiki: Key:traffic_signals)
    const signalKind = signalsKind(tags);
    if (highway === 'traffic_signals' && !atJunction && (signalKind === 'signals_blinker' || signalKind === 'signals_lane_control')) {
        out.symbols.push({ key: `${node.id}-signals`, kind: signalKind, loc: cs.frame.toLoc(scale(cs.normal, right + 0.8)),
            ahead: cs.frame.toLoc(add(scale(cs.normal, right + 0.8), cs.direction)), size: 1.8 });
    } else if (highway === 'stop' || highway === 'give_way' || (highway === 'traffic_signals' && !atJunction) || paintedStopLine) {
        // (a stop line painted on its own, `road_marking=stop_line` on the road's node, is the line alone)
        const kind: MarkingKind = highway === 'give_way' ? 'give_way_line' : highway === 'stop' || paintedStopLine ? 'stop_line' : 'signal_line';
        // at a junction node, the line stands back by half the width of the widest other road
        const back = atJunction ? junctionClearance(node, road, graph) : 0;
        for (const direction of approachDirections(tags, cs, graph)) {
            const range = approachRange(cs, direction);
            if (!range) continue;
            // the line faces traffic coming towards the node
            const travel = direction === 'forward' ? cs.direction : scale(cs.direction, -1);
            const line = lineBeforeCrossing(road, cs.nodeIndex, graph, direction, -back);
            const at = (along: number, across: number) => cs.frame.toLoc(add(scale(travel, along + line), scale(cs.normal, across)));
            out.markings.push({ key: `${node.id}-${kind}-${direction}`, kind, nodeID: node.id, closed: false, points: [at(0, range[0]), at(0, range[1])] });

            // painted STOP or give-way triangles on each approach lane, a few metres before the line
            if (highway === 'traffic_signals' || (paintedStopLine && highway !== 'stop' && highway !== 'give_way')) continue;
            cs.layout.lanes.forEach((lane, i) => {
                if (lane.ref.direction !== direction) return;
                const mid = (cs.edges[i] + cs.edges[i + 1]) / 2;
                out.symbols.push({
                    key: `${node.id}-${kind}-${direction}-${i}`,
                    kind: highway === 'stop' ? 'stop_text' : 'give_way_triangle',
                    loc: at(-4, mid), ahead: at(-3, mid), size: Math.min(lane.width * 0.8, 2.5)
                });
            });
        }
        if (highway === 'traffic_signals') {
            const loc = cs.frame.toLoc(scale(cs.normal, right + 0.8));
            out.symbols.push({ key: `${node.id}-signals`, kind: signalKind, loc, ahead: cs.frame.toLoc(add(scale(cs.normal, right + 0.8), cs.direction)), size: 1.8 });
        }
    }

    if (tags.traffic_calming && tags.traffic_calming !== 'no') calmingShapes(node, cs, out, left, right);

    // a ford on a road node: water across the road
    if (isFord(tags)) out.markings.push({ key: `${node.id}-ford`, kind: 'ford', nodeID: node.id, closed: true, points: band(cs, -2.5, 2.5, left, right) });

    if (highway === 'mini_roundabout') miniRoundaboutMarkings(node, parents, cs, graph, out, visuals);
    if (tags.barrier && tags.barrier !== 'kerb' && tags.barrier !== 'no') barrierMarkings(node, cs, out);
}


/**
 * The kind of signal head a `traffic_signals=*` node has: flashing amber (`blinker`), lane control signals over the lanes
 * (`lane_control`), signals for emergency vehicles (`emergency`), or ordinary signals (`signal`, `ramp_meter` and the rest)
 */
export function signalsKind(tags: Tags): 'signals' | 'signals_blinker' | 'signals_lane_control' | 'signals_emergency' {
    switch (tags.traffic_signals) {
        case 'blinker': return 'signals_blinker';
        case 'lane_control': return 'signals_lane_control';
        case 'emergency': return 'signals_emergency';
        default: return 'signals';
    }
}

/** How many 2 m zig-zag marks stand on each approach to a UK crossing, as a rule, and the fewest there may be */
const zigzagMarks = 8;
const zigzagMinimum = 2;

/**
 * Whether a UK crossing has a controlled area (TSRGD diagram 1001.3): a zebra (without signals), and pelican, puffin,
 * toucan, pegasus and other signal crossings; not an unmarked or informal one
 */
export function ukControlledCrossing(tags: Tags): 'zebra' | 'signals' | null {
    if (tags.crossing === 'no' || tags.crossing === 'unmarked' || tags.crossing === 'informal') return null;
    if (isSignalCrossing(tags)) return 'signals';
    const markings = crossingMarkingList(tags, true);
    return markings.includes('zebra') || markings.includes('tiger') || markings.includes('zebra_double') ? 'zebra' : null;
}

/**
 * A UK crossing's controlled area, implied by the crossing as painted on British roads (Highway Code rule 191, TSRGD
 * diagram 1001.3): white zig-zags along both kerbs and down the centre line on each approach, up to eight 2 m marks,
 * stopping short of a junction (fewer than two, none); a give way line before a zebra (or a stop line before a signal
 * crossing whose signals are not drawn with their own line) where none is mapped near it; and at a zebra a Belisha
 * beacon at each kerb. Drawn along the road the crossing is on.
 */
function ukCrossingMarkings(node: osmNode, road: osmWay, cs: CrossSection, tags: Tags, signalCrossing: boolean, graph: coreGraph, out: StreetGeometry) {
    const controlled = ukControlledCrossing(tags);
    if (!controlled) return;
    const left = cs.edges[0];
    const right = cs.edges[cs.edges.length - 1];
    const half = crossingMarkings(tags, true) === 'tiger' ? 2.5 : 1.5;
    const frame = cs.frame;
    const points = road.nodes.map(id => frame.toMetres((graph.entity(id) as osmNode).loc));
    const cumulative = cumulativeLengths(points);
    const here = cumulative[cs.nodeIndex];
    const total = cumulative[cumulative.length - 1];
    // where a junction (a node another road shares) is along the road, so the zig-zags stop before it
    const junctions = road.nodes.flatMap((id, k) => (k !== cs.nodeIndex &&
        graph.parentWays(graph.entity(id)).some(w => w.id !== road.id && isLaneRoad(w)) ? [cumulative[k]] : []));
    // across the road: the kerbs, and the centre line between the two directions
    const forward = approachRange(cs, 'forward');
    const backward = approachRange(cs, 'backward');
    const centre = forward && backward ? (cs.layout.model.driveSide === 'left' ? (forward[1] + backward[0]) / 2 : (backward[1] + forward[0]) / 2) : undefined;
    const lines = [left + 0.3, right - 0.3, ...(centre !== undefined ? [centre] : [])];

    for (const side of [1, -1]) {
        // `side` 1: the approach further along the way, traffic coming back towards the node
        const direction = side > 0 ? 'backward' : 'forward';
        const start = half + (controlled === 'zebra' ? 1.1 : 1.7);
        const room = side > 0 ? total - here : here;
        const nearestJunction = Math.min(Infinity, ...junctions.map(s => side * (s - here)).filter(d => d > 0));
        const end = Math.min(start + zigzagMarks * 2, room, nearestJunction - 3);
        const marks = Math.floor((end - start) / 2);
        const at = (s: number, across: number) => {
            const p = pointAlong(points, here + side * s);
            return frame.toLoc(add(p.point, scale(rightNormal(p.direction), across)));
        };
        if (marks >= zigzagMinimum) {
            lines.forEach((across, l) => {
                const zig: Vec2[] = [];
                for (let k = 0; k <= marks; k++) zig.push(at(start + k * 2, across + (k % 2 ? 0.15 : -0.15)));
                out.markings.push({ key: `${node.id}-zigzag-${side}-${l}`, kind: 'zigzag', nodeID: node.id, closed: false, points: zig });
            });
        }
        // the line traffic waits at, unless one is mapped on the approach or the signals draw their own
        const range = approachRange(cs, direction);
        if (range && !signalCrossing && !mappedLine(road, cs.nodeIndex, side, start + 6, graph)) {
            const kind: MarkingKind = controlled === 'zebra' ? 'give_way_line' : 'stop_line';
            out.markings.push({ key: `${node.id}-uk-${kind}-${side}`, kind, nodeID: node.id, closed: false, points: [at(start, range[0]), at(start, range[1])] });
        }
    }

    // Belisha beacons: an amber globe on a black and white post at each end of a zebra
    if (controlled === 'zebra') {
        for (const [k, across] of [[0, left - 0.9], [1, right + 0.9]] as const) {
            const loc = frame.toLoc(add(scale(cs.normal, across), scale(cs.direction, (k ? 1 : -1) * (half + 0.4))));
            out.symbols.push({ key: `${node.id}-belisha-${k}`, kind: 'belisha', loc, ahead: frame.toLoc(add(scale(cs.normal, across), add(scale(cs.direction, (k ? 1 : -1) * (half + 0.4)), cs.direction))), size: 0.9 });
        }
    }
}

/**
 * What stands round a crossing on a road: in the UK its controlled area and beacons, and its tactile paving. Its tags
 * are the node's, or the crossing way's where the node says nothing of its own.
 */
function crossingSurroundings(node: osmNode, road: osmWay, cs: CrossSection, parents: OsmEntity[], signalCrossing: boolean,
    graph: coreGraph, out: StreetGeometry) {
    const tags = node.tags;
    const crossingPath = parents.find(w => isCrossingPath(w.tags));
    const own = tags.highway === 'crossing' || !!tags.crossing;
    const crossingTags = own ? tags : crossingPath?.tags;
    if (!crossingTags) return;
    if (ukMarkings(node.loc)) ukCrossingMarkings(node, road, cs, crossingTags, signalCrossing, graph, out);
    tactilePaving(node, cs, { ...crossingTags, ...tags }, out);
}

/** Is a stop, give way or signals line mapped on a road within `distance` metres of node `index`, going `side` along it? */
function mappedLine(way: osmWay, index: number, side: number, distance: number, graph: coreGraph): boolean {
    const origin = (graph.entity(way.nodes[index]) as osmNode).loc;
    const frame = metricFrame(origin);
    for (let i = index + side; i >= 0 && i < way.nodes.length; i += side) {
        const node = graph.entity(way.nodes[i]) as osmNode;
        const p = frame.toMetres(node.loc);
        if (Math.hypot(p[0], p[1]) > distance) break;
        if (['give_way', 'stop', 'traffic_signals'].includes(node.tags.highway ?? '')) return true;
    }
    return false;
}

/**
 * Tactile paving at a crossing (`tactile_paving=yes`, wiki: Key:tactile_paving): blister paving on the pavement at each
 * end, red at a crossing with signals and buff at others, as laid in the UK; at one end only where it is `partial` or
 * `incorrect`
 */
function tactilePaving(node: osmNode, cs: CrossSection, tags: Tags, out: StreetGeometry) {
    const value = tags.tactile_paving;
    if (!value || value === 'no') return;
    const ends = value === 'partial' || value === 'incorrect' ? ['left'] as const : ['left', 'right'] as const;
    const half = crossingMarkings(tags) === 'tiger' ? 2.5 : 1.5;
    for (const side of ends) {
        // beyond whatever is on the road on that side: the kerb is where the pavement starts
        const onRoad = cs.layout.roadside[side].filter(strip => strip.kind !== 'sidewalk' && strip.kind !== 'sidewalk_unknown' &&
            strip.kind !== 'cycle_track' && !(strip.kind === 'parking' && strip.parking?.position === 'on_kerb')).reduce((sum, s) => sum + s.width, 0);
        const kerb = side === 'left' ? cs.edges[0] - onRoad : cs.edges[cs.edges.length - 1] + onRoad;
        const outward = side === 'left' ? -1 : 1;
        out.markings.push({
            key: `${node.id}-tactile-${side}`, kind: 'tactile', nodeID: node.id, closed: true,
            variant: isSignalCrossing(tags) ? 'red' : 'buff',
            points: band(cs, -half, half, Math.min(kerb, kerb + outward * 1.2), Math.max(kerb, kerb + outward * 1.2))
        });
    }
}

/**
 * An advanced stop line for cycles (`cycleway=asl`, on the cycles' stop line, wiki: Tag:cycleway=asl): the cycles' stop
 * line at the node and the other traffic's 5 m before it across the lanes coming in, the box between them (often
 * coloured), and a cycle symbol in it
 */
function advancedStopLine(node: osmNode, cs: CrossSection, graph: coreGraph, out: StreetGeometry) {
    for (const direction of approachDirections(node.tags, cs, graph)) {
        const range = approachRange(cs, direction);
        if (!range) continue;
        const travel = direction === 'forward' ? cs.direction : scale(cs.direction, -1);
        const at = (along: number, across: number) => cs.frame.toLoc(add(scale(travel, along), scale(cs.normal, across)));
        out.markings.push({ key: `${node.id}-asl-box-${direction}`, kind: 'asl_box', nodeID: node.id, closed: true,
            points: [at(0, range[0]), at(0, range[1]), at(-5, range[1]), at(-5, range[0])] });
        out.markings.push({ key: `${node.id}-asl-cycles-${direction}`, kind: 'stop_line', nodeID: node.id, closed: false, points: [at(0, range[0]), at(0, range[1])] });
        out.markings.push({ key: `${node.id}-asl-traffic-${direction}`, kind: 'stop_line', nodeID: node.id, closed: false, points: [at(-5, range[0]), at(-5, range[1])] });
        const mid = (range[0] + range[1]) / 2;
        out.symbols.push({ key: `${node.id}-asl-cycle-${direction}`, kind: 'cycle', loc: at(-2.5, mid), ahead: at(-1.5, mid), size: 1.8 });
    }
}


/** A mini-roundabout: its circular carriageway, the white disc, and give way where roads join it */
function miniRoundaboutMarkings(node: osmNode, parents: OsmEntity[], cs: CrossSection, graph: coreGraph, out: StreetGeometry, visuals?: Map<string, WayVisual>) {
    const R = miniRoundaboutRadius(node, graph) ?? 6;
    // the circular carriageway, under the lanes, and the white disc in the middle
    out.surfaces.push({ key: `${node.id}-mini-surface`, kind: 'mini_roundabout_surface', nodeID: node.id, closed: true, points: circle([0, 0], R).map(cs.frame.toLoc) });
    const r = Math.max(1, Math.min(4, R * 0.35));
    out.markings.push({ key: `${node.id}-mini`, kind: 'mini_roundabout', nodeID: node.id, closed: true, points: circle([0, 0], r, 24).map(cs.frame.toLoc) });
    // give way where each road joins the circle: traffic on a mini-roundabout has priority, so
    // the lines are implied (one mapped on the approach is used instead)
    for (const way of parents.filter(isLaneRoad) as osmWay[]) {
        const i = way.nodes.indexOf(node.id);
        const arm = crossSection(way, i, graph, visuals);
        for (const side of [1, -1]) {
            if ((side > 0 && i === way.nodes.length - 1) || (side < 0 && i === 0)) continue;
            const approach = side > 0 ? 'backward' : 'forward';
            const range = approachRange(arm, approach);
            if (!range || mappedGiveWay(way, i, side, R + 10, graph)) continue;
            const dir = scale(arm.direction, side);
            const at = (across: number) => arm.frame.toLoc(add(scale(dir, R), scale(arm.normal, across)));
            out.markings.push({
                key: `${node.id}-mini-giveway-${way.id}-${side}`, kind: 'give_way_line', nodeID: node.id, closed: false,
                points: [at(range[0]), at(range[1])]
            });
        }
    }
}


/** A barrier on a road: a line across it, a row of posts, or a cattle grid */
function barrierMarkings(node: osmNode, cs: CrossSection, out: StreetGeometry) {
    const left = cs.edges[0];
    const right = cs.edges[cs.edges.length - 1];
    const barrier = node.tags.barrier!;
    if (barrier === 'cattle_grid') {
        out.markings.push({ key: `${node.id}-cattle`, kind: 'cattle_grid', nodeID: node.id, closed: true, points: band(cs, -1.25, 1.25, left, right) });
    } else if (postBarriers[barrier]) {
        const { spacing, size } = postBarriers[barrier];
        const count = Math.max(2, Math.round((right - left) / spacing));
        for (let k = 0; k < count; k++) {
            const x = left + (right - left) * (k + 0.5) / count;
            out.markings.push({
                key: `${node.id}-post-${k}`, kind: 'barrier_post', nodeID: node.id, closed: true, variant: barrier,
                points: band(cs, -size / 2, size / 2, x - size / 2, x + size / 2)
            });
        }
    } else if (lineBarriers.has(barrier)) {
        out.markings.push({
            key: `${node.id}-barrier`, kind: 'barrier_line', nodeID: node.id, closed: false, variant: barrier,
            points: [scale(cs.normal, left), scale(cs.normal, right)].map(cs.frame.toLoc)
        });
    }
}

/** How far back from a junction node its approach lines stand: half the widest other road, plus 1 m */
function junctionClearance(node: osmNode, approach: osmWay, graph: coreGraph): number {
    const others = graph.parentWays(node).filter(w => w.id !== approach.id && isLaneRoad(w)) as osmWay[];
    const widest = Math.max(0, ...others.map(w => cachedLayout(w, graph).total));
    return widest / 2 + 1;
}

/** Traffic signals on a junction node: a stop line on every road approaching it, at the junction's edge */
function junctionSignalLines(node: osmNode, roads: osmWay[], graph: coreGraph, out: StreetGeometry, visuals?: Map<string, WayVisual>) {
    for (const way of roads) {
        const i = way.nodes.indexOf(node.id);
        const arm = crossSection(way, i, graph, visuals);
        const back = junctionClearance(node, way, graph);
        for (const side of [1, -1]) {
            if ((side > 0 && i === way.nodes.length - 1) || (side < 0 && i === 0)) continue;
            // traffic on the arm leaving along the way approaches against it
            const range = approachRange(arm, side > 0 ? 'backward' : 'forward');
            if (!range) continue;
            const dir = scale(arm.direction, side);
            const line = lineBeforeCrossing(way, i, graph, side > 0 ? 'backward' : 'forward', -back);
            const at = (across: number) => arm.frame.toLoc(add(scale(dir, -line), scale(arm.normal, across)));
            out.markings.push({
                key: `${node.id}-signal_line-${way.id}-${side}`, kind: 'signal_line', nodeID: node.id, closed: false,
                points: [at(range[0]), at(range[1])]
            });
        }
    }
}

/** Is there a mapped give way on a road within `distance` metres of node `index`, going `side` along it? */
function mappedGiveWay(way: osmWay, index: number, side: number, distance: number, graph: coreGraph): boolean {
    const origin = (graph.entity(way.nodes[index]) as osmNode).loc;
    const frame = metricFrame(origin);
    for (let i = index + side; i >= 0 && i < way.nodes.length; i += side) {
        const node = graph.entity(way.nodes[i]) as osmNode;
        const p = frame.toMetres(node.loc);
        if (Math.hypot(p[0], p[1]) > distance) break;
        if (node.tags.highway === 'give_way' || node.tags.highway === 'stop') return true;
    }
    return false;
}


/* ---------- speed limits ---------- */

/** A road's limit as painted: its `maxspeed`, or the limit its UK type sets, but never the national speed limit */
function paintedRoadLimit(tags: Tags): string | undefined {
    if (/^GB:(nsl_single|nsl_dual|motorway)$/.test(speedTypeOf(tags) ?? '')) return undefined;
    return roadMaxspeed(tags);
}

/**
 * Whether a road's limit is the national limit or a motorway's, by its type (or `maxspeed=national`); no limit
 * (`maxspeed=none`, as on German motorways) shows the same white disc with a black band, the end of limits
 */
function nationalKindOf(tags: Tags): 'national' | 'motorway' | undefined {
    const type = speedTypeOf(tags);
    if (type === 'GB:motorway') return 'motorway';
    return type === 'GB:nsl_single' || type === 'GB:nsl_dual' || tags.maxspeed === 'national' || roadMaxspeed(tags) === 'none' ? 'national' : undefined;
}

/** A posted limit as painted on the road (the number), or null when it is not a plain number */
function paintedLimit(value: string | undefined): string | null {
    const match = (value ?? '').trim().toLowerCase().match(/^(\d+)\s*(mph|km\/h|kmh|kph|knots)?$/);
    return match ? match[1] : null;
}

/**
 * Speed roundels painted on each lane at the start of a way:
 *  - a red limit where the lane's limit changes from that lane on the road before (only when the road
 *    before had a limit: a limit appearing from nothing is not painted), or where a lane has its own
 *    limit (`maxspeed:lanes`) that differs from the road's
 *  - a blue minimum speed (`minspeed`, `minspeed:lanes`) where one begins or changes
 *  - the national speed limit's sign (a white disc with a black band) or a motorway's (blue, with the motorway
 *    symbol) where the limit becomes the national limit or a motorway's, from a road with another limit
 */
function speedLimitSymbols(way: osmWay, graph: coreGraph, visuals: Map<string, WayVisual> | undefined, out: StreetGeometry) {
    const layout = cachedLayout(way, graph);
    const frame = metricFrame((graph.entity(way.first()) as osmNode).loc);
    const points = locs(way, graph).map(frame.toMetres);
    const cumulative = cumulativeLengths(points);
    const total = cumulative[cumulative.length - 1];
    if (total < 20) return;
    // (a road tagged only with a UK limit type is painted with its limit; the national limit is never painted, but
    // counts as the limit before a change, so 50 after the national limit is painted)
    const roadLimit = (w: osmWay, key: 'maxspeed' | 'minspeed', direction: 'forward' | 'backward', painted = true) => w.tags[`${key}:${direction}`] ??
        (key === 'maxspeed' ? (painted ? paintedRoadLimit(w.tags) : roadMaxspeed(w.tags)) : w.tags[key]);
    // a lane's own value, else the road's
    const laneLimit = (w: osmWay, key: 'maxspeed' | 'minspeed', direction: 'forward' | 'backward', index: number, painted = true) => {
        const lane = cachedLayout(w, graph).lanes.find(l => l.ref.direction === direction && l.ref.index === index);
        return paintedLimit(lane?.values[`${key}:lanes`] || roadLimit(w, key, direction, painted));
    };

    for (const direction of ['forward', 'backward'] as const) {
        if (!layout.lanes.some(lane => lane.ref.direction === direction)) continue;
        // the road traffic arrives from: the one other road ending here, or the one with the same name or ref
        const entryID = direction === 'forward' ? way.first() : way.last();
        const entry = graph.entity(entryID) as osmNode;
        // (only roads with lanes arriving here: where a road splits into a dual carriageway, the half leaving is not one)
        const arriving = (w: osmWay) => cachedLayout(w, graph).model.lanes[w.last() === entryID ? 'forward' : 'backward'].length > 0;
        const others = (graph.parentWays(entry).filter(w => w.id !== way.id && isLaneRoad(w) &&
            ((w as osmWay).first() === entryID || (w as osmWay).last() === entryID)) as osmWay[]).filter(arriving);
        let previous = others.length === 1 ? others[0] : undefined;
        if (!previous) {
            const same = others.filter(w => (way.tags.ref && w.tags.ref === way.tags.ref) || (way.tags.name && w.tags.name === way.tags.name));
            if (same.length === 1) previous = same[0];
        }
        const previousDirection = previous && previous.last() === entryID ? 'forward' : 'backward';
        const previousCount = previous ? cachedLayout(previous, graph).model.lanes[previousDirection].length : 0;
        // the lane before: the same lane counted from the kerb side traffic keeps to
        const before = (key: 'maxspeed' | 'minspeed', index: number, count: number) => {
            if (!previous) return null;
            const keepLeft = layout.model.driveSide === 'left';
            const i = keepLeft ? index : previousCount - (count - index);
            return i >= 0 && i < previousCount ? laneLimit(previous, key, previousDirection, i, false) : paintedLimit(roadLimit(previous, key, previousDirection, false));
        };

        const s = direction === 'forward' ? 10 : total - 10;
        const edges = edgesAt(layout, visuals?.get(way.id) ?? { start: 0, end: 0, taperStart: [], taperEnd: [] }, s, total);
        const count = layout.model.lanes[direction].length;
        layout.lanes.forEach((lane, k) => {
            if (lane.ref.direction !== direction) return;
            const size = Math.min(lane.width * 0.85, 3);
            const place = (along: number) => {
                const at = pointAlong(points, direction === 'forward' ? s + along : s - along);
                const travel = direction === 'forward' ? at.direction : scale(at.direction, -1);
                const centre = add(at.point, scale(rightNormal(at.direction), (edges[k] + edges[k + 1]) / 2));
                return { loc: frame.toLoc(centre), ahead: frame.toLoc(add(centre, travel)) };
            };

            const limit = laneLimit(way, 'maxspeed', direction, lane.ref.index);
            const road = paintedLimit(roadLimit(way, 'maxspeed', direction));
            const was = before('maxspeed', lane.ref.index, count);
            const changed = !!limit && !!was && was !== limit;
            const ownLimit = !!limit && !!lane.values['maxspeed:lanes'] && limit !== road;
            if (changed || ownLimit) {
                out.symbols.push({ key: `${way.id}-speed-${direction}-${k}`, kind: 'speed_limit', text: limit!, size, ...place(0) });
            }
            // the start of the national limit or a motorway (a lane with a number of its own keeps that)
            const kindHere = lane.values['maxspeed:lanes'] ? undefined : nationalKindOf(way.tags);
            const kindBefore = previous ? nationalKindOf(previous.tags) : undefined;
            const hadLimit = !!previous && (!!kindBefore || !!roadMaxspeed(previous.tags));
            if (kindHere && hadLimit && kindHere !== kindBefore) {
                out.symbols.push({ key: `${way.id}-${kindHere}-${direction}-${k}`, kind: kindHere === 'motorway' ? 'motorway_start' : 'national_limit', size, ...place(0) });
            }

            const minimum = laneLimit(way, 'minspeed', direction, lane.ref.index);
            if (minimum && minimum !== before('minspeed', lane.ref.index, count)) {
                // after the limit, further along the lane
                out.symbols.push({ key: `${way.id}-minspeed-${direction}-${k}`, kind: 'min_speed', text: minimum, size, ...place(changed || ownLimit ? size + 1.5 : 0) });
            }
        });
    }
}


/**
 * Chevrons painted in an area (`pattern=chevron`, as between a motorway and a slip road leaving it): bars 0.6 m wide
 * every 5 m, each a V whose point is on the middle of the area and points back at the traffic coming towards it
 * (against `travel`, the traffic's direction, in metres in the frame of the polygon's first point), its arms sweeping
 * away at 45° either side, as UK chevrons do (clipped to the area when drawn). `direction=*` gives the way the points
 * face instead; with neither they point along the area's length.
 */
export function chevronStripes(polygon: Vec2[], travel: Vec2 | undefined, direction?: string): Vec2[][] {
    const frame = metricFrame(polygon[0]);
    const points = polygon.map(frame.toMetres);
    const shape = longAxis(points);
    const tagged = direction === undefined ? NaN : cardinals[direction.toUpperCase()] ?? parseFloat(direction);
    const along: Vec2 = Number.isFinite(tagged) ? [Math.sin(tagged * Math.PI / 180), Math.cos(tagged * Math.PI / 180)]
        : travel ? scale(travel, -1) : shape.axis;
    const across = rightNormal(along);
    const reach = shape.reach + 1;
    const ring = len(sub(points[0], points[points.length - 1])) < 1e-6 ? points : [...points, points[0]];
    // the middle of the area straight across it, `t` metres along from its centre
    const middleAt = (t: number): Vec2 | null => {
        const origin = add(shape.centre, scale(along, t));
        let low = Infinity;
        let high = -Infinity;
        for (let i = 0; i < ring.length - 1; i++) {
            const a = ring[i];
            const e = sub(ring[i + 1], a);
            const denom = across[0] * e[1] - across[1] * e[0];
            if (Math.abs(denom) < 1e-9) continue;
            const d = sub(a, origin);
            const u = (d[0] * e[1] - d[1] * e[0]) / denom;
            const v = (d[0] * across[1] - d[1] * across[0]) / denom;
            if (v < 0 || v > 1) continue;
            low = Math.min(low, u);
            high = Math.max(high, u);
        }
        return high > low ? add(origin, scale(across, (low + high) / 2)) : null;
    };
    const bars: Vec2[][] = [];
    const thick = 0.6 * Math.SQRT2;
    for (let t = -reach; t < reach; t += 5) {
        const apex = middleAt(t);
        if (!apex) continue;
        for (const side of [-1, 1]) {
            const arm = unit(add(scale(along, -1), scale(across, side)));
            const end = add(apex, scale(arm, reach * 2));
            bars.push([apex, end, sub(end, scale(along, thick)), sub(apex, scale(along, thick))].map(frame.toLoc));
        }
    }
    return bars;
}


/* ---------- street furniture ---------- */

/**
 * Things beside the road drawn as symbols where they stand, upright (wiki: Tag:highway=street_lamp, bus_stop,
 * traffic_mirror, milestone): a lamp with its pool of light, a bus stop flag (and its shelter, `shelter=yes`), a
 * convex mirror, a milestone with its distance (`distance=*`, else `inscription`)
 */
function streetFurniture(node: osmNode, out: StreetGeometry) {
    const tags = node.tags;
    const frame = metricFrame(node.loc);
    const symbol = (kind: SymbolKind, size: number, at: Vec2 = [0, 0], text?: string) =>
        out.symbols.push({ key: `${node.id}-${kind}`, kind, nodeID: node.id, loc: frame.toLoc(at), ahead: frame.toLoc(add(at, [0, 1])), size, ...(text ? { text } : {}) });
    if (tags.highway === 'street_lamp') symbol('street_lamp', 3);
    if (tags.highway === 'traffic_mirror') symbol('traffic_mirror', 2);
    if (tags.highway === 'milestone') symbol('milestone', 1.6, [0, 0], (tags.distance ?? tags.inscription ?? '').split(/[;\n]/)[0].slice(0, 8));
    const busStop = tags.highway === 'bus_stop' || (tags.public_transport === 'platform' && tags.bus === 'yes');
    if (busStop) {
        if (tags.shelter === 'yes') symbol('bus_shelter', 3.5, [0, -1.8]);
        symbol('bus_stop', 2.4);
    }
}


/* ---------- solar panels ---------- */

/** Solar panels (wiki: Tag:generator:source=solar): `power=generator` with `generator:source=solar` */
export function isSolarPanel(tags: Tags): boolean {
    return tags.power === 'generator' && tags['generator:source'] === 'solar';
}

/** The compass bearing panels face (`generator:orientation`, else `direction`), in degrees, or NaN */
function panelFacing(tags: Tags): number {
    const value = tags['generator:orientation'] ?? tags.direction;
    if (value === undefined) return NaN;
    return cardinals[value.toUpperCase()] ?? parseFloat(value);
}

/**
 * The direction rows of panels run, in radians anticlockwise from east: across the way they face, else along the
 * area's length
 */
function panelRows(polygon: Vec2[], tags: Tags): number {
    const facing = panelFacing(tags);
    if (Number.isFinite(facing)) {
        const a = facing * Math.PI / 180;
        const row = rightNormal([Math.sin(a), Math.cos(a)]);
        return Math.atan2(row[1], row[0]);
    }
    const frame = metricFrame(polygon[0]);
    const { axis } = longAxis(polygon.map(frame.toMetres));
    return Math.atan2(axis[1], axis[0]);
}

/**
 * A solar panel mapped as a node: a rectangle of its modules (`generator:solar:modules`, 2 m² each, two deep), else
 * 4 by 2 m, its rows across the way it faces
 */
function panelOnNode(node: osmNode): AreaShape {
    const modules = parseInt(node.tags['generator:solar:modules'] ?? '', 10);
    const area = Number.isFinite(modules) && modules > 0 ? Math.min(modules, 400) * 2 : 8;
    const depth = Math.min(4, Math.sqrt(area / 2));
    const length = area / depth;
    const frame = metricFrame(node.loc);
    const facing = panelFacing(node.tags);
    const along: Vec2 = Number.isFinite(facing) ? rightNormal([Math.sin(facing * Math.PI / 180), Math.cos(facing * Math.PI / 180)]) : [1, 0];
    const across = rightNormal(along);
    const corner = (u: number, v: number) => frame.toLoc(add(scale(along, u * length / 2), scale(across, v * depth / 2)));
    const polygon = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1), corner(-1, -1)];
    return { id: node.id, kind: node.tags['generator:method'] === 'thermal' ? 'solar_thermal' : 'solar', polygon, rows: Math.atan2(along[1], along[0]) };
}


/** Footways, areas, kerbs and road markings among `entities` (usually everything in view) */
export function streetGeometry(entities: OsmEntity[], graph: coreGraph, visuals?: Map<string, WayVisual>): StreetGeometry {
    const out: StreetGeometry = { paths: [], areas: [], kerbs: [], surfaces: [], markings: [], symbols: [], barriers: [] };

    for (const entity of entities) {
        if (entity.type === 'way') {
            const way = entity as osmWay;
            const tags = way.tags;
            if (isTrueWidthPath(way)) {
                out.paths.push(pathShape(way, graph, visuals));
            } else if (way.isClosed() && way.nodes.length > 3) {
                const kind = areaKind(tags);
                const polygon = locs(way, graph);
                if (kind) {
                    out.areas.push({
                        id: way.id, kind, polygon, surface: kind === 'island' ? islandSurface(tags) : surfaceGroup(tags.surface),
                        ...(kind === 'crossing' && (tags.crossing === 'zebra' || tags['crossing:markings'] === 'zebra' || !tags['crossing:markings'] ||
                            tags['crossing:markings'] === 'yes') && tags['crossing:markings'] !== 'no' ? { stripes: zebraStripes(polygon) } : {}),
                        ...(kind === 'hatched' ? { stripes: hatchStripes(polygon, tags.direction) } : {}),
                        ...(kind === 'solar' || kind === 'solar_thermal' ? { rows: panelRows(polygon, tags) } : {})
                    });
                }
            }
            if (tags.barrier === 'kerb') {
                out.kerbs.push({ id: way.id, kerb: kerbKind(tags.kerb), line: locs(way, graph) });
            } else if (tags.barrier && barrierWidths[tags.barrier] !== undefined && way.nodes.length > 1) {
                out.barriers.push({ id: way.id, kind: tags.barrier, line: locs(way, graph), width: parseWidth(tags.width) ?? barrierWidths[tags.barrier] });
            }
            if (isLaneRoad(way)) speedLimitSymbols(way, graph, visuals, out);
        } else if (entity.type === 'node' && Object.keys(entity.tags).length) {
            if (isSolarPanel(entity.tags)) out.areas.push(panelOnNode(entity as osmNode));
            streetFurniture(entity as osmNode, out);
            nodeMarkings(entity as osmNode, graph, out, visuals);
        } else if (entity.type === 'relation') {
            // areas mapped as multipolygons: road and junction areas, pavements, islands… with their holes
            const kind = areaKind(entity.tags);
            const rings = kind ? multipolygonRings(entity, graph) : undefined;
            if (kind && rings) {
                out.areas.push({ id: entity.id, kind, polygon: rings.outer, rings: rings.rings,
                    surface: kind === 'island' ? islandSurface(entity.tags) : surfaceGroup(entity.tags.surface),
                    ...(kind === 'solar' || kind === 'solar_thermal' ? { rows: panelRows(rings.outer, entity.tags) } : {}) });
            }
        }
    }

    // islands sit on top of other areas
    out.areas.sort((a, b) => (a.kind === 'island' ? 1 : 0) - (b.kind === 'island' ? 1 : 0));
    return out;
}
