import type { coreGraph } from '../../core/graph';
import type { NodeId } from '../../osm';
import type { osmWay } from '../../osm/way';
import { laneDriveSide } from '../core/drive_side';
import { builtHighway, isLaneRoad, sidewalkExpectedHighways } from '../core/roads';
import { assumedShoulder, busValue, contraflowSide, cyclewayValue, cyclewayWidth, shoulderValue, type Side } from '../core/roadside';
import { drawnLaneKind, type LaneKindValue } from '../model/kinds';
import { markingColour, surfaceGroup, type MarkingColour, type SurfaceGroup } from '../model/street_features';
import { kerbMarking, parkingUse, parkingValue, type KerbMarking, type ParkingUse } from '../model/parking';
import {
    parseLanes, laneOneway, laneRefsInWayOrder, parseChange,
    type LaneChange, type LaneModel, type LaneRef
} from '../model';

/** What a lane is for, which decides its colour and pattern */
export type LaneKind = LaneKindValue;

export interface LaneInfo {
    ref: LaneRef;
    /** metres */
    width: number;
    kind: LaneKind;
    turn: string;
    change?: LaneChange;
    values: Record<string, string>;
    /** lane keys whose value this lane takes from the road's plain key, having none of its own */
    inherited?: string[];
}

export type RoadsideKind = 'shoulder' | 'sidewalk' | 'sidewalk_unknown' | 'sidewalk_lane' | 'cycle_lane' | 'cycle_buffer' | 'cycle_track'
    | 'parking' | 'bus_lane' | 'bus_bay' | 'verge';

/** A cycle lane or track's details (wiki: Key:cycleway) */
export interface CycleDetail {
    /** `cycleway:<side>:lane`: a solid line others may not cross (`exclusive`) or a dashed one (`advisory`) */
    lane?: 'exclusive' | 'advisory';
    /** which way its cycles go along the way: with it, against it, or both (`cycleway:<side>:oneway=no`) */
    travel: 'forward' | 'backward' | 'both';
    /** `cycleway:<side>:separation`: what keeps it apart from the lanes (bollards, a kerb, planters…) */
    separation?: string;
    /** `cycleway:<side>:surface:colour`, when it is coloured */
    colour?: MarkingColour;
}

export interface RoadsideStrip {
    kind: RoadsideKind;
    /** metres */
    width: number;
    /** true when the width is a default rather than tagged */
    assumed: boolean;
    /** parking: how cars stand, and whether they stand on the road or on the pavement */
    parking?: ParkingLayout;
    /** cycle lanes and tracks */
    cycle?: CycleDetail;
    /** pavements: their surface (`sidewalk:<side>:surface`) and the kerb between them and the road (`sidewalk:<side>:kerb`) */
    surface?: SurfaceGroup;
    kerb?: string;
}

export interface ParkingLayout {
    orientation: 'parallel' | 'diagonal' | 'perpendicular';
    /**
     * `lane`, `half_on_kerb` and `yes` (parking, nothing more said) on the carriageway, `street_side` in a layby,
     * `shoulder` on the road's shoulder, `on_kerb` on the pavement
     */
    position: 'lane' | 'street_side' | 'half_on_kerb' | 'on_kerb' | 'shoulder' | 'yes';
    /** `back_in`: diagonal bays lean the other way (wiki: Street parking § Special rules on parking direction) */
    direction?: 'back_in' | 'head_in';
    /** bay lines are painted, unless `markings=no` */
    markings: boolean;
    /** how many bays the strip holds (`capacity`), when tagged */
    capacity?: number;
    /** what the bays are kept for: loading, charging, disabled drivers or permit holders */
    use?: ParkingUse;
    /** the parking's own `surface` */
    surface?: string;
}

export interface LaneLayout {
    model: LaneModel;
    /** lanes left to right looking along the way */
    lanes: LaneInfo[];
    /** carriageway width in metres */
    total: number;
    /** true when the lane count or any width comes from defaults rather than tags */
    assumed: boolean;
    /** false for `lane_markings=no`: lanes exist but have no painted lines */
    markings: boolean;
    /** lane boundary offsets from the way line in metres (right positive), before placement */
    edges: number[];
    /** placement shift at the way's first and last node (the way line moves this far right of the carriageway's reference) */
    shiftStart: number;
    shiftEnd: number;
    /** strips outside the carriageway, kerb outwards, per side of the way */
    roadside: { left: RoadsideStrip[]; right: RoadsideStrip[] };
    /** yellow or red lines along the kerb where parking is restricted, per side of the way */
    kerbMarkings: { left?: KerbMarking; right?: KerbMarking };
    /** lanes widening or narrowing along the way (`width:lanes:start`, `width:lanes:end`): each lane's width at each end */
    widthsAlong?: { start: number[]; end: number[] };
    /**
     * the ends whose kerbs are the joining road's (`placement=transition`, or an end with no placement of its own), so
     * the outline runs straight from road to road: nothing at the join moves them
     */
    joined?: { start: boolean; end: boolean };
}


/** Reads a width like `3.5`, `3.5 m` or `12'6"` into metres */
export function parseWidth(value: string | undefined): number | undefined {
    if (!value) return undefined;
    const v = value.trim();
    let m = v.match(/^(\d+(?:\.\d+)?)\s*(?:m)?$/);
    if (m) return parseFloat(m[1]);
    m = v.match(/^(\d+)'(?:\s*(\d+(?:\.\d+)?)")?$/);
    if (m) return parseInt(m[1], 10) * 0.3048 + (m[2] ? parseFloat(m[2]) * 0.0254 : 0);
    return undefined;
}


/**
 * Lane widths in metres for lanes with no width tagged, from UK practice: 3.65 m lanes on motorways and
 * dual carriageways and a 7.3 m single carriageway (DMRB CD 127), narrowing on local roads to a 5.5 m
 * residential street and a 4.8 m living street (Manual for Streets). iD's own line widths, used to draw
 * its lines, are 0.3–1.4 m a lane wider.
 */
export const defaultLaneWidths: Record<string, number> = {
    motorway: 3.65, motorway_link: 3.65,
    trunk: 3.65, trunk_link: 3.65,
    primary: 3.65, primary_link: 3.5,
    secondary: 3.5, secondary_link: 3.5,
    tertiary: 3.25, tertiary_link: 3.25,
    unclassified: 3.25, road: 3.25, busway: 3.25, bus_guideway: 3.25, escape: 4.5,
    residential: 2.75, service: 2.75,
    living_street: 2.4
};

/** Per-lane width for a road with none tagged: the UK defaults above, else iD's own highway defaults */
function defaultLaneWidth(way: osmWay): number {
    // a road being built is as wide as the road it will be
    const highway = builtHighway(way.tags);
    if (highway && defaultLaneWidths[highway]) return defaultLaneWidths[highway];
    const implied = way.impliedLineWidthMeters();
    if (!implied) return 3;
    const counted = parseInt(way.tags.lanes ?? '', 10) || (way.isOneWay() ? 1 : 2);
    return implied / counted;
}


/**
 * Whose lanes a `placement` value counts (wiki: Proposal:Placement): a plain `placement` every lane, numbered from 1 on
 * the left looking along the way; `placement:forward` and `placement:backward` only that direction's lanes, looking the
 * way it goes (so lane 1 of `:backward` is the backward lane nearest the middle where traffic keeps right)
 */
export type PlacementScope = 'way' | 'forward' | 'backward';

const placementValue = /^(left_of|right_of|middle_of):(\d+)$/;

/** The shift that puts the way line on the lane edge or middle a `placement` value names, or undefined */
function placementShift(value: string | undefined, scope: PlacementScope, lanes: LaneInfo[], edges: number[]): number | undefined {
    const m = value?.trim().match(placementValue);
    if (!m) return undefined;
    const n = parseInt(m[2], 10);
    const k = scope === 'way' ? n - 1 : lanes.findIndex(l => l.ref.direction === scope && l.ref.index === n - 1);
    if (k < 0 || k >= lanes.length) return undefined;
    const left = edges[k];
    const right = edges[k + 1];
    // backward drivers look the other way, so their left is the way's right
    const [near, far] = scope === 'backward' ? [right, left] : [left, right];
    const pos = m[1] === 'left_of' ? near : m[1] === 'right_of' ? far : (left + right) / 2;
    return -pos;
}

/** The `placement` keys that say where the way line is at one end of the way, most particular first */
function placementKeys(end: 'start' | 'end'): [string, PlacementScope][] {
    return [
        [`placement:forward:${end}`, 'forward'], [`placement:backward:${end}`, 'backward'], [`placement:${end}`, 'way'],
        ['placement:forward', 'forward'], ['placement:backward', 'backward'], ['placement', 'way']
    ];
}

/** Where the way line is at one end of the way, as the carriageway's middle's offset from it, from the tags alone */
export function placementShiftOf(tags: Tags, end: 'start' | 'end', layout: Pick<LaneLayout, 'lanes' | 'edges'>): number | undefined {
    return taggedShift(tags, end, layout.lanes, layout.edges);
}

/** The `placement` keys Lane Studio reads, with and without a direction and an end */
export const placementKey = /^placement(:(forward|backward))?(:(start|end))?$/;

/**
 * The tag the wiki writes for the way line on lane edge `edge` (0 the left kerb, lanes in way order) or along the middle
 * of lane `middle`: on a one-way road `placement`, counting the lanes from the left along the way; on a two-way road
 * `placement:forward` or `placement:backward`, counting only that direction's lanes from the left looking the way it
 * goes. An edge between lanes is said by the lane on its left (`right_of:1`, not `left_of:2`), by a forward lane where
 * one is beside it (the centre line is `placement:forward=left_of:1`). None along a centre turn lane.
 */
export function placementTag(refs: LaneRef[], where: { edge: number } | { middle: number }): { key: string; value: string } | undefined {
    const twoWay = refs.some(r => r.direction === 'forward') && refs.some(r => r.direction === 'backward');
    const tag = (k: number, side: 'left' | 'middle' | 'right') => {
        const { direction, index } = refs[k];
        if (!twoWay) return { key: 'placement', value: `${side}_of:${k + 1}` };
        if (direction === 'both_ways') return undefined;
        // backward drivers look the other way, so the way's left is their right
        const theirs = direction === 'backward' && side !== 'middle' ? (side === 'left' ? 'right' : 'left') : side;
        return { key: `placement:${direction}`, value: `${theirs}_of:${index + 1}` };
    };
    if ('middle' in where) return where.middle >= 0 && where.middle < refs.length ? tag(where.middle, 'middle') : undefined;
    const e = where.edge;
    const n = refs.length;
    const options = [
        e > 0 && refs[e - 1].direction === 'forward' ? tag(e - 1, 'right') : undefined,
        e < n && refs[e].direction === 'forward' ? tag(e, 'left') : undefined,
        e > 0 ? tag(e - 1, 'right') : undefined,
        e < n ? tag(e, 'left') : undefined
    ];
    return options.find(o => o);
}

export interface PlacementProblem {
    key: string;
    value: string;
    /** `value`: not a placement value; `lane`: names a lane the road does not have; `twoway`: a plain value on a two-way road */
    problem: 'value' | 'lane' | 'twoway';
    /** the same place, counted the wiki's way (`placement:forward=left_of:1` for a plain value on a two-way road) */
    fix?: { key: string; value: string };
}

/**
 * `placement` tags that do not follow the wiki (Proposal:Placement): values other than `transition`, `left_of:<n>`,
 * `middle_of:<n>` and `right_of:<n>`, lanes the road does not have, and a plain lane value on a two-way road, where the
 * wiki counts each direction's lanes on their own (`placement:forward`, `placement:backward`)
 */
export function placementProblems(tags: Tags, model: LaneModel): PlacementProblem[] {
    const refs = laneRefsInWayOrder(model);
    const twoWay = model.lanes.forward.length > 0 && model.lanes.backward.length > 0;
    const problems: PlacementProblem[] = [];
    for (const [key, raw] of Object.entries(tags)) {
        const parts = key.match(placementKey);
        if (!parts) continue;
        const value = raw.trim();
        if (value === 'transition') continue;
        const m = value.match(placementValue);
        if (!m) {
            problems.push({ key, value, problem: 'value' });
            continue;
        }
        const n = parseInt(m[2], 10);
        const scope = parts[2] as 'forward' | 'backward' | undefined;
        const count = scope ? model.lanes[scope].length : refs.length;
        if (n < 1 || n > count) {
            problems.push({ key, value, problem: 'lane' });
            continue;
        }
        if (scope || !twoWay) continue;
        // the same place, counted per direction (an edge by the lane on its left, a forward lane where one is beside it)
        const ends = parts[3] ?? '';
        const said = placementTag(refs, m[1] === 'middle_of' ? { middle: n - 1 } : { edge: m[1] === 'left_of' ? n - 1 : n });
        const fix = said && said.key !== 'placement' ? { key: `${said.key}${ends}`, value: said.value } : undefined;
        problems.push({ key, value, problem: 'twoway', ...(fix ? { fix } : {}) });
    }
    return problems;
}

/** Whether any `placement` key is tagged */
export function hasPlacement(tags: Tags): boolean {
    return Object.keys(tags).some(key => key === 'placement' || key.startsWith('placement:'));
}

/**
 * Whether the way line's place at either end of the way comes from the roads joining it there: `placement=transition`
 * (the way does not run along its lanes), or a placement given for one end only (`placement:start` without
 * `placement:end`), as the wiki says the rest can be taken from the roads either side
 */
export function placementJoinsNeighbours(tags: Tags): boolean {
    if (!hasPlacement(tags)) return false;
    const values = Object.entries(tags).filter(([key]) => key === 'placement' || key.startsWith('placement:')).map(([, value]) => value.trim());
    if (values.includes('transition')) return true;
    const ended = (end: string) => Object.keys(tags).some(key => /^placement(:(forward|backward))?:/.test(key) && key.endsWith(`:${end}`));
    const plain = ['placement', 'placement:forward', 'placement:backward'].some(key => placementValue.test(tags[key]?.trim() ?? ''));
    return !plain && ended('start') !== ended('end');
}

/** The edges of lanes this wide side by side, from the middle of them all */
export function edgesOf(widths: number[]): number[] {
    const edges = [-widths.reduce((sum, w) => sum + w, 0) / 2];
    for (const w of widths) edges.push(edges[edges.length - 1] + w);
    return edges;
}

/** The way line's offset from the carriageway's middle at one end, from the tags alone; undefined where none says */
function taggedShift(tags: Tags, end: 'start' | 'end', lanes: LaneInfo[], edges: number[]): number | undefined {
    for (const [key, scope] of placementKeys(end)) {
        const shift = placementShift(tags[key], scope, lanes, edges);
        if (shift !== undefined) return shift;
    }
    return undefined;
}

/**
 * The road a way carries on from (or into) at one of its ends, for a placement taken from it: the only other road
 * there, or at a junction the one ending there that is the same road (by name, else by class). None where it is not
 * clear (a slip road leaving a motorway: the fork it starts at lines it up instead).
 */
function joinedRoad(way: osmWay, nodeID: NodeId, graph: coreGraph): osmWay | undefined {
    const node = graph.hasEntity(nodeID);
    if (!node) return undefined;
    const others = graph.parentWays(node).filter(w => w.id !== way.id && isLaneRoad(w)) as osmWay[];
    const ending = others.filter(w => w.first() === nodeID || w.last() === nodeID);
    if (others.length === 1) return ending[0];
    const score = (w: osmWay) => (way.tags.name && w.tags.name === way.tags.name ? 2 : 0) + (w.tags.highway === way.tags.highway ? 1 : 0);
    const ranked = ending.filter(w => score(w) > 0).sort((a, b) => score(b) - score(a));
    return ranked.length && (ranked.length === 1 || score(ranked[0]) > score(ranked[1])) ? ranked[0] : undefined;
}

/** A layout's lane widths (in way order) and kerbs at its first or last node, as offsets from its way line (right positive) */
function kerbsAt(layout: LaneLayout, atStart: boolean): { widths: number[]; kerbs: [number, number] } {
    const widths = layout.widthsAlong ? (atStart ? layout.widthsAlong.start : layout.widthsAlong.end) : layout.lanes.map(l => l.width);
    const total = widths.reduce((sum, w) => sum + w, 0);
    const shift = atStart ? layout.shiftStart : layout.shiftEnd;
    return { widths, kerbs: [shift - total / 2, shift + total / 2] };
}

/**
 * Where a road joining a way at one of its ends has its kerbs there, as offsets from this way's line (right positive):
 * the red dots of the wiki's pictures, which the outline of a `placement=transition` way joins in straight lines
 */
function joinedKerbs(way: osmWay, atStart: boolean, graph: coreGraph, depth: number): { widths: number[]; kerbs: [number, number] } | undefined {
    const nodeID = atStart ? way.first() : way.last();
    const other = joinedRoad(way, nodeID, graph);
    if (!other) return undefined;
    const layout = laneLayout(other, graph, depth + 1);
    const otherAtStart = other.first() === nodeID;
    const { widths, kerbs: [left, right] } = kerbsAt(layout, otherAtStart);
    // the other road runs on from this one (its start at this way's end, or its end at this way's start) or against it
    const sameWay = otherAtStart !== atStart;
    return sameWay ? { widths, kerbs: [left, right] } : { widths: widths.slice().reverse(), kerbs: [-right, -left] };
}


function sideValue(tags: Tags, key: string, side: 'left' | 'right'): string | undefined {
    const specific = tags[`${key}:${side}`] ?? tags[`${key}:both`];
    if (specific) return specific;
    const plain = tags[key];
    if (!plain) return undefined;
    if (plain === 'both') return 'yes';
    if (plain === 'left' || plain === 'right') return plain === side ? 'yes' : 'no';
    if (plain === 'none') return 'no';
    return plain;
}

/** Which way traffic beside a side of the way goes along it: the side's own traffic on a two-way road, the road's on a one-way one */
function sideTravel(side: Side, driveSide: Side, oneway: LaneLayout['model']['oneway']): 'forward' | 'backward' {
    if (oneway) return oneway;
    // where traffic keeps right, traffic going along the way is on its right
    return (side === 'right') === (driveSide === 'right') ? 'forward' : 'backward';
}

/** A side's cycle lane or track details, from `cycleway:<side>:*` (or `cycleway:both:*`, `cycleway:*`) */
function cycleDetail(tags: Tags, side: Side, value: string, travel: 'forward' | 'backward', contraflow: Side | null): CycleDetail {
    const get = (key: string) => tags[`cycleway:${side}:${key}`] ?? tags[`cycleway:both:${key}`] ?? tags[`cycleway:${key}`];
    const lane = get('lane');
    const oneway = get('oneway');
    const against = travel === 'forward' ? 'backward' : 'forward';
    const colour = get('surface:colour');
    return {
        lane: lane === 'exclusive' || lane === 'advisory' ? lane : undefined,
        // an old contraflow value runs against the road; `cycleway:<side>:oneway` says it outright
        travel: oneway === '-1' ? 'backward' : oneway === 'yes' ? 'forward' : oneway === 'no' ? 'both'
            : (value.startsWith('opposite') && side === contraflow) ? against : travel,
        separation: get('separation') ?? get('separation:left') ?? get('separation:right'),
        colour: colour ? markingColour({ colour }) : undefined
    };
}

function roadsideStrips(tags: Tags, side: Side, shoulderSide: Side | null, runningShoulder: boolean, contraflow: Side | null,
    driveSide: Side, oneway: LaneLayout['model']['oneway'], busLanes: boolean): RoadsideStrip[] {
    const strips: RoadsideStrip[] = [];

    // a hard shoulder runs right beside the carriageway (wiki: Key:shoulder)
    if (shoulderValue(tags, side, shoulderSide) === 'yes' || assumedShoulder(tags, side, shoulderSide, runningShoulder)) {
        const width = parseWidth(tags[`shoulder:${side}:width`] ?? tags['shoulder:both:width'] ?? tags['shoulder:width']);
        strips.push({ kind: 'shoulder', width: width ?? 2.5, assumed: width === undefined });
    }

    // a cycle lane is painted on the carriageway (wiki: Key:cycleway); `opposite_lane` is an old way of tagging a
    // contraflow lane on a one-way road, on the side its cycles keep to
    // a bus lane tagged in the old way (`busway:<side>=lane`, wiki: Key:busway), when the lanes have none of their own
    const bus = busValue(tags, side, shoulderSide, contraflow);
    if (!busLanes && (bus === 'lane' || bus === 'opposite_lane')) strips.push({ kind: 'bus_lane', width: 3, assumed: true });

    const cycleway = cyclewayValue(tags, side, contraflow);
    const cycleWidth = cyclewayWidth(tags, side);
    const travel = sideTravel(side, driveSide, oneway);
    if (cycleway === 'lane' || cycleway === 'opposite_lane') {
        // a painted buffer between the lanes and the cycle lane (`cycleway:<side>:buffer`: yes, or its width)
        const buffer = tags[`cycleway:${side}:buffer`] ?? tags['cycleway:both:buffer'];
        const bufferWidth = buffer === 'yes' ? 0.5 : parseWidth(buffer);
        if (bufferWidth) strips.push({ kind: 'cycle_buffer', width: bufferWidth, assumed: buffer === 'yes' });
        strips.push({ kind: 'cycle_lane', width: cycleWidth ?? 1.5, assumed: cycleWidth === undefined, cycle: cycleDetail(tags, side, cycleway, travel, contraflow) });
    }

    // on-street parking sits between the carriageway (or its cycle lane) and the kerb (wiki: Street parking)
    const parking = parkingValue(tags, side);
    const tagged = parkingValue(tags, side, 'orientation');
    const orientation = tagged === 'perpendicular' || tagged === 'diagonal' ? tagged : 'parallel';
    const taggedWidth = parseWidth(parkingValue(tags, side, 'width'));
    const parkingWidth = taggedWidth ?? (orientation === 'perpendicular' ? 5 : orientation === 'diagonal' ? 4.5 : 2.2);
    const direction = parkingValue(tags, side, 'direction');
    const capacity = parseInt(parkingValue(tags, side, 'capacity') ?? '', 10);
    const details = (position: ParkingLayout['position']): ParkingLayout => ({
        orientation, position,
        direction: direction === 'back_in' || direction === 'head_in' ? direction : undefined,
        markings: parkingValue(tags, side, 'markings') !== 'no',
        capacity: capacity > 0 ? capacity : undefined,
        use: parkingUse(tags, side),
        surface: parkingValue(tags, side, 'surface')
    });
    if (parking === 'lane' || parking === 'street_side' || parking === 'half_on_kerb' || parking === 'shoulder' || parking === 'yes') {
        // half on the kerb: half the car on the carriageway (the other half stands on the pavement)
        const width = parking === 'half_on_kerb' && taggedWidth === undefined ? parkingWidth / 2 : parkingWidth;
        strips.push({ kind: 'parking', width, assumed: taggedWidth === undefined, parking: details(parking) });
    }

    // a pedestrian lane painted on the road (`sidewalk=lane`)
    const sidewalk = sideValue(tags, 'sidewalk', side);
    const sidewalkWidth = parseWidth(tags[`sidewalk:${side}:width`] ?? tags['sidewalk:both:width'] ?? tags['sidewalk:width']);
    if (sidewalk === 'lane') strips.push({ kind: 'sidewalk_lane', width: sidewalkWidth ?? 1.5, assumed: sidewalkWidth === undefined });

    // a bus bay (`bus_bay=left|right|both`, on the stretch of road beside it): a layby the kerb goes round
    if (tags.bus_bay === side || tags.bus_bay === 'both') strips.push({ kind: 'bus_bay', width: 3, assumed: true });

    // a verge beyond the kerb (wiki: Key:verge); one mapped as its own area (`separate`) is drawn there
    if (sideValue(tags, 'verge', side) === 'yes') {
        const vergeTag = (key: string) => tags[`verge:${side}:${key}`] ?? tags[`verge:both:${key}`] ?? tags[`verge:${key}`];
        const vergeWidth = parseWidth(vergeTag('width'));
        strips.push({ kind: 'verge', width: vergeWidth ?? 2, assumed: vergeWidth === undefined, surface: surfaceGroup(vergeTag('surface')) });
    }

    if (cycleway === 'track' || cycleway === 'opposite_track') {
        strips.push({ kind: 'cycle_track', width: cycleWidth ?? 2, assumed: cycleWidth === undefined, cycle: cycleDetail(tags, side, cycleway, travel, contraflow) });
    }
    // parking on the pavement: beyond the kerb, before the walking space
    if (parking === 'on_kerb') {
        strips.push({ kind: 'parking', width: parkingWidth, assumed: taggedWidth === undefined, parking: details('on_kerb') });
    }

    const width = sidewalkWidth;
    if (sidewalk === 'yes') {
        const sidewalkTag = (key: string) => tags[`sidewalk:${side}:${key}`] ?? tags[`sidewalk:both:${key}`] ?? tags[`sidewalk:${key}`];
        strips.push({
            kind: 'sidewalk', width: width ?? 2, assumed: width === undefined,
            surface: surfaceGroup(sidewalkTag('surface')), kerb: sidewalkTag('kerb')
        });
    } else if (sidewalk === undefined && sidewalkExpectedHighways.has(builtHighway(tags) ?? '')) {
        strips.push({ kind: 'sidewalk_unknown', width: 1.5, assumed: true });
    }
    return strips;
}


/** Lane keys whose blank slots take the road's plain key, and the plain key (wiki: Lanes, Key:turn, Key:destination) */
const roadDefaults: [string, string][] = [['turn:lanes', 'turn'], ['destination:lanes', 'destination'], ['destination:ref:lanes', 'destination:ref']];

/**
 * Fills a lane's blank slots from the road (a blank value takes the plain key's, wiki: Lanes): `turn:forward` or `turn`
 * for every lane, `destination:forward` (or plain `destination` on a one-way road, where the wiki puts it, for the
 * lanes running with its traffic) for its direction. Only the drawing's copy of the values is filled, never the tags. Returns the keys it filled.
 */
function fillFromRoad(values: Record<string, string>, tags: Tags, direction: LaneRef['direction'], withOneway: boolean): string[] {
    const filled: string[] = [];
    for (const [laneKey, plain] of roadDefaults) {
        if (values[laneKey]) continue;
        const value = tags[`${plain}:${direction}`] ?? (withOneway || plain === 'turn' ? tags[plain] : undefined);
        if (!value) continue;
        values[laneKey] = value;
        filled.push(laneKey);
    }
    return filled;
}

/** The lane width setting's range and step: every lane is drawn this many times its width */
export const laneWidthScaleRange = { min: 0.5, max: 1.5, step: 0.05 };

let _widthScale = 1;

/** How many times its width every lane is drawn (the Preferences pane's Lane width; 1 when not set) */
export function laneWidthScale(): number {
    return _widthScale;
}

let _epoch = 0;
/** What every cached layout was made with beside its entities: the Lane width setting, and which side traffic keeps to and
 *  whose rules hold where (`dropLayouts` when those change) */
export const layoutsKey = () => _epoch * 1000 + _widthScale;
/** Has every layout made again */
export function dropLayouts() {
    _epoch++;
}

/** Sets how many times its width every lane is drawn, kept within the setting's range and step */
export function setLaneWidthScale(value: number) {
    const { min, max, step } = laneWidthScaleRange;
    const snapped = Math.round(value / step) * step;
    _widthScale = Number.isFinite(snapped) ? Math.round(Math.max(min, Math.min(max, snapped)) * 100) / 100 : 1;
}

/** The narrowest lane a tagged `width` is shared out into once the strips on the road are taken off */
const minimumLaneWidth = 2;

/**
 * Whether a roadside strip is on the carriageway, inside the kerbs `width` is measured between: a cycle lane, a
 * pedestrian lane, and parking on the road (half of it, for half on the kerb). A hard shoulder has its own
 * `shoulder:width`, and bays beside the road, a cycle track and parking on the pavement are beyond the kerb.
 */
export function stripOnCarriageway(strip: RoadsideStrip): boolean {
    if (['cycle_lane', 'cycle_buffer', 'sidewalk_lane', 'bus_lane'].includes(strip.kind)) return true;
    if (strip.kind !== 'parking' || !strip.parking) return false;
    return ['lane', 'yes', 'half_on_kerb'].includes(strip.parking.position);
}


/** Works out a road's lanes, widths, placement and roadside, in metres */
export function laneLayout(way: osmWay, graph: coreGraph, depth = 0): LaneLayout {
    const tags = way.tags;
    const model = parseLanes(tags, { driveSide: laneDriveSide(way, graph) });
    const refs = laneRefsInWayOrder(model);
    const count = refs.length;

    // a plain shoulder=yes on a one-way road is on the side traffic keeps to (the left in the UK); the roadside follows
    // the road's one-way traffic even where a contraflow lane makes its lanes two-way
    const driveSide = laneDriveSide(way, graph);
    const traffic = laneOneway(tags);
    const shoulderSide: Side | null = traffic === 'forward' ? driveSide : traffic === 'backward' ? (driveSide === 'left' ? 'right' : 'left') : null;
    const contraflow = contraflowSide(traffic, driveSide);

    const kinds = refs.map(ref => drawnLaneKind(model.lanes[ref.direction][ref.index].values, tags, ref.direction));
    const runningShoulder = kinds.includes('variable');
    const busLanes = kinds.some(kind => kind === 'bus' || kind === 'psv');
    const roadside = {
        left: roadsideStrips(tags, 'left', shoulderSide, runningShoulder, contraflow, driveSide, traffic, busLanes),
        right: roadsideStrips(tags, 'right', shoulderSide, runningShoulder, contraflow, driveSide, traffic, busLanes)
    };

    // `width` is the carriageway from kerb to kerb, cycle lanes and parking on the road included (wiki: Key:width), so
    // what is left for the lanes is the width less those; lanes with no `width:lanes` share what the others leave
    // (a road whose two ends are given, `width:start` and `width:end`, is as wide as both on average between them)
    const endKerbs = (end: 'start' | 'end') =>
        parseWidth(tags[`width:${end}`]) ?? parseWidth(tags[`width:carriageway:${end}`]) ?? parseWidth(tags[`est_width:${end}`]);
    const kerbsAlong = { start: endKerbs('start'), end: endKerbs('end') };
    const kerbToKerb = parseWidth(tags.width) ?? parseWidth(tags['width:carriageway']) ?? parseWidth(tags.est_width)
        ?? (kerbsAlong.start !== undefined && kerbsAlong.end !== undefined ? (kerbsAlong.start + kerbsAlong.end) / 2 : undefined);
    const onRoad = [...roadside.left, ...roadside.right].reduce((sum, strip) => sum + (stripOnCarriageway(strip) ? strip.width : 0), 0);
    const taggedWidths = refs.map(ref => parseWidth(model.lanes[ref.direction][ref.index].values['width:lanes']));
    let perLane = defaultLaneWidth(way);
    if (kerbToKerb !== undefined) {
        const untagged = taggedWidths.filter(w => w === undefined).length;
        const left = kerbToKerb - onRoad - taggedWidths.reduce<number>((sum, w) => sum + (w ?? 0), 0);
        // (a width too narrow for its lanes and strips is shared out as tagged, as it was before strips were counted)
        perLane = untagged && left / untagged >= minimumLaneWidth ? left / untagged : kerbToKerb / count;
    }
    let assumed = model.countSource !== 'tagged';
    // the Lane width setting draws every lane wider or narrower, tagged or not
    const scale = laneWidthScale();

    const lanes: LaneInfo[] = refs.map((ref, i) => {
        const values = model.lanes[ref.direction][ref.index].values;
        const inherited = fillFromRoad(values, tags, ref.direction, traffic === ref.direction);
        const tagged = taggedWidths[i];
        if (tagged === undefined && kerbToKerb === undefined) assumed = true;
        return {
            ref,
            width: (tagged ?? perLane) * scale,
            kind: kinds[i],
            turn: values['turn:lanes'] ?? '',
            change: parseChange(values['change:lanes'] ?? ''),
            values,
            ...(inherited.length ? { inherited } : {})
        };
    });

    // lanes changing width along the way: at each end a lane's own `width:lanes:start` (or `:end`), and the other lanes
    // sharing what those leave of the road's `width:start` as they share the rest of the way, else as wide as there
    const along = (end: 'start' | 'end') => {
        const own = lanes.map(lane => parseWidth(lane.values[`width:lanes:${end}`]));
        const shared = lanes.reduce((sum, lane, i) => sum + (own[i] === undefined ? lane.width : 0), 0);
        const kerbs = kerbsAlong[end];
        const left = kerbs === undefined ? -1 : kerbs - onRoad - own.reduce<number>((sum, w) => sum + (w ?? 0), 0);
        const share = left >= 0 && shared > 0 ? left * scale / shared : 1;
        return lanes.map((lane, i) => { const w = own[i]; return w === undefined ? lane.width * share : w * scale; });
    };
    const startWidths = along('start');
    const endWidths = along('end');
    const changing = lanes.some((lane, i) => Math.abs(startWidths[i] - lane.width) > 0.01 || Math.abs(endWidths[i] - lane.width) > 0.01);

    const total = lanes.reduce((sum, l) => sum + l.width, 0);
    const edges = edgesOf(lanes.map(lane => lane.width));

    // placement: where the way line sits on the carriageway at each end (wiki: Proposal:Placement); between, it
    // changes evenly
    // (counting the lanes as wide as they are at that end)
    let shiftStart = taggedShift(tags, 'start', lanes, edgesOf(startWidths));
    let shiftEnd = taggedShift(tags, 'end', lanes, edgesOf(endWidths));
    let widthsAlong = changing ? { start: startWidths, end: endWidths } : undefined;
    const joined = { start: false, end: false };
    if (depth === 0 && placementJoinsNeighbours(tags)) {
        // an end with no placement of its own meets the road joining there kerb to kerb, so the outline runs straight
        // from its kerbs to the other end's (the red dots of the wiki's pictures, joined)
        const sum = (widths: number[]) => widths.reduce((total, w) => total + w, 0);
        const ownKerbs = (shift: number, widths: number[]): [number, number] => [shift - sum(widths) / 2, shift + sum(widths) / 2];
        const others = {
            start: shiftStart === undefined ? joinedKerbs(way, true, graph, depth) : undefined,
            end: shiftEnd === undefined ? joinedKerbs(way, false, graph, depth) : undefined
        };
        const kerbs = {
            start: others.start?.kerbs ?? ownKerbs(shiftStart ?? 0, startWidths),
            end: others.end?.kerbs ?? ownKerbs(shiftEnd ?? 0, endWidths)
        };
        for (const end of ['start', 'end'] as const) {
            const other = others[end];
            if (!other || !(kerbs[end][1] - kerbs[end][0] > 0)) continue;
            const own = end === 'start' ? startWidths : endWidths;
            const far = kerbs[end === 'start' ? 'end' : 'start'];
            // how far each kerb moves out going from this end to the other
            const outLeft = kerbs[end][0] - far[0];
            const outRight = far[1] - kerbs[end][1];
            let widths: number[];
            const extra = own.length - other.widths.length;
            if (extra === 0) {
                // as many lanes as the other road: on its lanes, so the lane lines run on
                widths = other.widths.slice();
            } else if (extra > 0) {
                // lanes added along the way open from nothing beside the kerb that moves out (a deceleration lane)
                const zeros: number[] = new Array(extra).fill(0);
                widths = outRight >= outLeft ? [...other.widths, ...zeros] : [...zeros, ...other.widths];
            } else {
                // lanes dropped: the lane beside the kerb that moves in takes the other road's lanes it loses
                const kept = own.length;
                const rightIn = -outRight >= -outLeft;
                const keep = rightIn ? other.widths.slice(0, kept) : other.widths.slice(-kept);
                const lost = sum(other.widths) - sum(keep);
                if (rightIn) keep[kept - 1] += lost;
                else keep[0] += lost;
                widths = keep;
            }
            joined[end] = true;
            widthsAlong = widthsAlong ?? { start: startWidths.slice(), end: endWidths.slice() };
            widthsAlong[end] = widths;
            if (end === 'start') shiftStart = (kerbs.start[0] + kerbs.start[1]) / 2;
            else shiftEnd = (kerbs.end[0] + kerbs.end[1]) / 2;
        }
    }

    return {
        model,
        lanes,
        total,
        assumed,
        markings: tags.lane_markings !== 'no',
        edges,
        shiftStart: shiftStart ?? 0,
        shiftEnd: shiftEnd ?? 0,
        roadside,
        kerbMarkings: { left: kerbMarking(tags, 'left'), right: kerbMarking(tags, 'right') },
        ...(widthsAlong ? { widthsAlong } : {}),
        ...(joined.start || joined.end ? { joined } : {})
    };
}
