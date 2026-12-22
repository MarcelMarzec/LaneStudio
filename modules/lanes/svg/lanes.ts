import { select as d3_select } from 'd3-selection';
import { difference, union } from 'polyclip-ts';

import type { Projection } from '../../geo/raw_mercator';
import type { Vec2 } from '../../geo/vector';
import type { osmWay } from '../../osm/way';
import { modeSelect } from '../../modes/select';
import { actionChangeLanes } from '../actions/change_lanes';
import { actionAddMarking } from '../actions/add_marking';
import { actionAddSign } from '../actions/add_sign';
import { laneState } from '../core/lane_state';
import { laneRouting } from '../core/lane_routing';
import { accessClassNames, laneAccess } from '../core/route_access';
import { junctionSpeedClass, laneSpeed, speedClassOf, speedTypeKind, type SpeedClass, type SpeedMeasure } from '../core/lane_speed';
import type { SpeedUnit } from '../model/speed_limits';
import { shareJunction, type JunctionShare } from '../geometry/junction_shares';
import { drawRoutes, laneUnder } from './routing';
import { drawConnectivity } from './connectivity';
import { laneConnectivity } from '../core/lane_connectivity';
import { isLaneRoad, isUnderConstruction } from '../core/roads';
import { cachedLayout, highwayRank, isLanePart, roadGeometry, type CarriagewayArea, type PartArea, type LaneSwap, type LineTrim, type RoadGeometry, type RoadPiece, type LaneMark, type LaneTurn, type WayVisual } from '../geometry/road_geometry';
import type { CycleDetail, LaneInfo, ParkingLayout } from '../geometry/layout';
import type { SurfaceGroup } from '../model/street_features';
import { laneSymbols } from '../geometry/lane_symbols';
import { drawLaneSymbols, drawMarkingSymbols } from './lane_symbols';
import { ukMarkings } from '../core/drive_side';
import { t } from '../../core/localizer';
import {
    parseLanes, parseTurn, dividerAt, setDivider, nextDivider, setLaneValue,
    conditionalSlot, parseLaneConditional,
    type LaneDirection, type LaneRef
} from '../model';
import { actionPaintLane } from '../actions/paint_lane';
import { laneEngineCanvasStats } from '../engine/canvas';
import { laneTools } from '../core/lane_tools';
import { laneLayout } from '../geometry/layout';
import { offsetFromWay } from '../geometry/way_offset';
import { svgLaneDefs, turnArrowSymbol } from './defs';
import { drawStreet, drawParking, drawRoadMarkings, joinPaths, pathFor, classChanged, withIdState, attrChanged } from './street';
import { streetGeometry, carriagewayAreaEdges, isCarriagewayArea, type StreetGeometry } from '../geometry/street';
import { parkingGeometry, type ParkingShape } from '../geometry/parking';
import { roadMarkingGeometry, roadMarkingIDs } from '../geometry/road_marking';
import { isStreetParking, isTrafficIsland, markingColour, overtakingBanned, surfaceGroup, withOvertaking } from '../model/street_features';
import { metricFrame, offsetPolyline, pointAlong, pointInPolygon, polylineLength } from '../geometry/frame';
import { parkingBadgeParts, parkingUse, parkingValue } from '../model/parking';
import { openRoadsideMenu } from '../ui/roadside_menu';
import { actionChangeTags } from '../../actions/change_tags';
import { edgeStructures, isCovered, ringEdges, type StructureShape } from '../geometry/structures';
import { managedBadge } from '../model/managed';
import { signGeometry } from '../geometry/signs';
import { drawSigns } from './signs';
import { drawRailFeatures, drawRailways } from './railway';
import { railGeometry } from '../geometry/railway';
import { railFeatures } from '../geometry/rail_features';
import { parkingSpaceGeometry } from '../geometry/parking_spaces';
import { drawParkingSpaces } from './parking_spaces';
import { junctionLabels, placeShields, shieldRefs } from '../geometry/route_labels';
import { drawBadges, drawJunctionLabels, drawManagedBadges, drawShields } from './route_labels';
import type { AreaShape } from '../geometry/street';
import type { osmNode } from '../../osm/node';
import type { NodeId, OsmEntity } from '../../osm';
import { onBrandLogos } from '../core/brand_logos';
import { laneSettings } from '../core/lane_settings';
import { drawBrandLogos } from './brand_logos';
import { waterGeometry, type WaterGeometry } from '../geometry/water';
import { stretchIntoJunction, worksGeometry, type WorksShape } from '../geometry/works';
import { drawnWater, drawWater } from './water';
import { drawWorks } from './works';

/** Zoom levels where each level of detail appears (see the plan's zoom rules) */
export const laneZooms = {
    ribbons: 17,
    markings: 18,
    labels: 19
};

type Selection = d3.Selection<SVGGElement>;

/** Pieces grouped by their road, with the shapes of each, for drawing a road as one path */
function byWay(pieces: RoadPiece[], shapes: (piece: RoadPiece) => Vec2[][]): { key: string; piece: RoadPiece; polygons: Vec2[][] }[] {
    const groups = new Map<string, { key: string; piece: RoadPiece; polygons: Vec2[][] }>();
    for (const piece of pieces) {
        const group = groups.get(piece.wayID) ?? { key: piece.wayID, piece, polygons: [] };
        group.polygons.push(...shapes(piece));
        groups.set(piece.wayID, group);
    }
    return [...groups.values()];
}

const closedRing = (ring: Vec2[]): [number, number][] => [...ring, ring[0]].map(p => [p[0], p[1]]);

/**
 * The junction boxes as one shape per kind and class, so where they overlap the surface is one even colour rather than
 * see-through boxes stacked on each other. In the Speed Limit tool (`measure`), a box whose roads' limits differ is
 * shared out among them, each part in its road's colour. `classOf` is a box's classes, `buildingOf` its building class.
 */
function junctionShapes(junctions: { nodeID: string; kind: 'junction' | 'flare'; polygons: Vec2[][] }[], graph: iD.Graph,
    measure: SpeedMeasure | null, classOf: (key: string) => string, buildingOf: (key: string) => string, unit: SpeedUnit = 'mph') {
    const groups = new Map<string, { key: string; kind: 'junction' | 'flare'; cls: string; polygons: Vec2[][]; shapes: Vec2[][][]; split?: boolean }>();
    const add = (kind: 'junction' | 'flare', cls: string, shapes: Vec2[][][], split = false) => {
        const key = kind + cls;
        const group = groups.get(key) ?? { key, kind, cls, polygons: [], shapes: [] };
        group.shapes.push(...shapes);
        if (split) group.split = true;
        groups.set(key, group);
    };
    for (const j of junctions) {
        const shares = measure ? junctionSpeedShares(j.nodeID, j.polygons, graph, measure, unit) : null;
        if (!shares) {
            add(j.kind, classOf(j.nodeID), j.polygons.map(ring => [ring]));
            continue;
        }
        for (const share of shares) {
            const shown = measure === 'minspeed' && share.value === 'missing' ? '' : ` speed-${share.value}`;
            add(j.kind, shown + buildingOf(j.nodeID), share.polygons, true);
        }
    }
    for (const group of groups.values()) {
        group.polygons = group.shapes.flat();
        // (a colour holding parts cut from boxes: one shape, so the cut parts' holes and the boxes' overlaps fill evenly)
        if (!group.split || group.shapes.length < 2) continue;
        try {
            const [first, ...rest] = group.shapes.map(shape => shape.map(ring => ring.map(p => [p[0], p[1]] as [number, number])));
            group.polygons = union(first, ...rest).flatMap(polygon => polygon.map(ring => ring as Vec2[]));
        } catch {
            // drawn as they are
        }
    }
    return [...groups.values()];
}

/** Junction boxes shared out by their roads' limits, by box (the polygons, unchanged while the box is) and limits */
const speedShareCache = new WeakMap<Vec2[][], { sig: string; shares: JunctionShare<SpeedClass>[] | null }>();

/**
 * The Speed Limit tool's colours for a junction box (or a merged junction, keyed `cluster-<node>-<node>…`) where its
 * roads' limits differ: each road's part of the box in its own (see shareJunction), the more major road's where two
 * cross. Null where they all agree, the box is one colour.
 */
function junctionSpeedShares(key: string, polygons: Vec2[][], graph: iD.Graph, measure: SpeedMeasure, unit: SpeedUnit): JunctionShare<SpeedClass>[] | null {
    const ids = key.startsWith('cluster-') ? key.slice('cluster-'.length).split('-') : [key];
    const roads = new Set<osmWay>();
    for (const id of ids) {
        const node = graph.hasEntity(id as NodeId) as osmNode | undefined;
        if (node) graph.parentWays(node).filter(isLaneRoad).forEach(way => roads.add(way as osmWay));
    }
    const ranked = [...roads].map(way => ({ way, cls: speedClassOf(undefined, way, measure, undefined, unit) }))
        .sort((a, b) => (highwayRank[b.way.tags.highway ?? ''] ?? 0) - (highwayRank[a.way.tags.highway ?? ''] ?? 0));
    if (ranked.length < 2 || ranked.every(r => r.cls === ranked[0].cls)) return null;
    const sig = measure + unit + ranked.map(r => `${r.way.id}:${r.cls}`).join(',');
    const cached = speedShareCache.get(polygons);
    if (cached?.sig === sig) return cached.shares;
    const shares = shareJunction(polygons, ranked.map(({ way, cls }) => ({
        line: way.nodes.map(id => (graph.hasEntity(id) as osmNode | undefined)?.loc as Vec2).filter(Boolean),
        halfWidth: cachedLayout(way, graph).total / 2,
        value: cls
    })));
    speedShareCache.set(polygons, { sig, shares });
    return shares;
}

/** How far round the view the roads are worked out, in metres (see draw) */
const roadMargin = 60;

/**
 * The parts of a polygon outside some areas: the stretch of a road outside the road area it runs into (a road from a
 * junction to the middle of a turning circle mapped as an area, as at Carriden Industrial Estate, Bo'ness)
 */
export function outsidePolygons(polygon: Vec2[], areas: Vec2[][]): Vec2[][] {
    if (polygon.length < 3 || !areas.length) return polygon.length < 3 ? [] : [polygon];
    try {
        return difference([closedRing(polygon)], ...areas.filter(a => a.length >= 3).map(a => [closedRing(a)]))
            .map(poly => poly[0].slice(0, -1).map(p => [p[0], p[1]] as Vec2))
            .filter(ring => ring.length >= 3);
    } catch {
        return [];
    }
}

/** A ring's area in square metres and its thickness (twice its area over its perimeter: about its width, for a strip) */
function ringSize(ring: Vec2[]): { area: number; thickness: number } {
    if (ring.length < 3) return { area: 0, thickness: 0 };
    const frame = metricFrame(ring[0]);
    const points = ring.map(p => frame.toMetres(p));
    let twice = 0;
    let perimeter = 0;
    for (let i = 0; i < points.length; i++) {
        const [a, b] = [points[i], points[(i + 1) % points.length]];
        twice += a[0] * b[1] - b[0] * a[1];
        perimeter += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    const area = Math.abs(twice) / 2;
    return { area, thickness: perimeter ? 2 * area / perimeter : 0 };
}

/** Which way a ring winds: + one way, − the other (the sign of its area) */
const winding = (ring: Vec2[]) => Math.sign(ring.reduce((sum, a, i) => {
    const b = ring[(i + 1) % ring.length];
    return sum + a[0] * b[1] - b[0] * a[1];
}, 0));

/**
 * The junction boxes to draw among roads mapped as areas (`area:highway`, or a road with `area=yes`), which are their
 * surface. A box whose node lies in such an area is drawn only where it reaches beyond the areas, with its kerbs there,
 * rather than left out whole: a fork's box runs on past the area's edge to where its roads part, and the roads are cut
 * back to it, so it is all the road there is (Mytnaya Street, Moscow, n10871512100, where the link w1169101421 and
 * w761482981 leave a mapped road area). Slivers where a box is a little wider than the area are left out.
 */
export function junctionsBeyondAreas<J extends { nodeID: string; polygons: Vec2[][]; kerbs: { line: Vec2[]; assumed: boolean }[] }>(
    junctions: J[], areas: Vec2[][], locOf: (nodeID: string) => Vec2 | undefined): J[] {
    if (!areas.length) return junctions;
    return junctions.flatMap(junction => {
        const loc = locOf(junction.nodeID);
        if (!loc || !areas.some(area => pointInPolygon(loc, area))) return [junction];
        const turn = junction.polygons.length ? winding(junction.polygons[0]) : 1;
        const polygons = junction.polygons
            .flatMap(polygon => outsidePolygons(polygon, areas))
            .filter(ring => {
                const { area, thickness } = ringSize(ring);
                return area >= 10 && thickness >= 1.5;
            })
            // (wound as the box was, as boxes drawn in one path fill as one shape)
            .map(ring => (winding(ring) === turn ? ring : ring.slice().reverse()));
        if (!polygons.length) return [];
        const near = (p: Vec2) => polygons.some(ring => pointInPolygon(p, ring) || ring.some(q => Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]) < 1e-7));
        const kerbs = junction.kerbs.flatMap(kerb => outsideLines(kerb.line, areas)
            .filter(line => line.some(near) && polylineLength(line.map(metricFrame(line[0]).toMetres)) >= 1)
            .map(line => ({ ...kerb, line })));
        return [{ ...junction, polygons, kerbs }];
    });
}

/** The stretches of a line outside some areas, cut where it crosses their outlines */
export function outsideLines(line: Vec2[], areas: Vec2[][]): Vec2[][] {
    const out: Vec2[][] = [];
    let run: Vec2[] = [];
    const inside = (p: Vec2) => areas.some(area => pointInPolygon(p, area));
    const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]];
        // where the segment crosses an outline
        const cuts = [0, 1];
        for (const area of areas) {
            for (let k = 0; k < area.length; k++) {
                const [c, d] = [area[k], area[(k + 1) % area.length]];
                const den = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
                if (!den) continue;
                const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / den;
                const u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / den;
                if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t);
            }
        }
        cuts.sort((x, y) => x - y);
        for (let k = 1; k < cuts.length; k++) {
            const [p, q] = [lerp(a, b, cuts[k - 1]), lerp(a, b, cuts[k])];
            if (inside(lerp(a, b, (cuts[k - 1] + cuts[k]) / 2))) {
                if (run.length > 1) out.push(run);
                run = [];
                continue;
            }
            if (!run.length) run.push(p);
            run.push(q);
        }
    }
    if (run.length > 1) out.push(run);
    return out;
}

/** Bay lengths along the road for each way of parking, in metres */
const bayLength = { parallel: 6, diagonal: 3, perpendicular: 2.5 };

/**
 * The markings of a parking strip: the edge of the bays next to the traffic and a line between each pair of bays,
 * slanted for diagonal parking (the other way for back-in parking), as many bays as `capacity` says when it is tagged;
 * none where the bays are not marked (`markings=no`)
 */
export function parkingBays(key: string, polygon: Vec2[], parking: ParkingLayout): { key: string; edge: Vec2[]; dividers: Vec2[][] } {
    const [inner, outer] = ringEdges(polygon);
    if (parking.markings === false) return { key, edge: [], dividers: [] };
    const frame = metricFrame(inner[0]);
    const a = inner.map(frame.toMetres);
    const b = outer.map(frame.toMetres);
    const lengthA = polylineLength(a);
    const lengthB = polylineLength(b);
    const dividers: Vec2[][] = [];
    const step = parking.capacity ? Math.max(2, lengthA / parking.capacity) : bayLength[parking.orientation];
    // diagonal bays lean back against the traffic beside them, at about 60° (forwards for back-in parking)
    const width = a.length && b.length ? Math.hypot(a[0][0] - b[0][0], a[0][1] - b[0][1]) : 0;
    const lean = parking.orientation === 'diagonal' ? width * 0.58 * (parking.direction === 'back_in' ? -1 : 1) : 0;
    for (let s = step; s < lengthA - step / 2; s += step) {
        const t = lengthA ? (s + lean) / lengthA : 0;
        if (t > 1) break;
        if (t < 0) continue;
        dividers.push([pointAlong(a, s).point, pointAlong(b, t * lengthB).point].map(frame.toLoc));
    }
    return { key, edge: inner, dividers };
}

/** A line moved sideways by `metres` (right of its direction positive), in map coordinates */
function insetLine(line: Vec2[], metres: number): Vec2[] {
    if (line.length < 2) return [];
    const frame = metricFrame(line[0]);
    return offsetPolyline(line.map(frame.toMetres), line.map(() => metres)).map(frame.toLoc);
}

/** A parking strip's badge on the map: what it costs, how long you may stay, its zone and what it is kept for */
function parkingBadgeText(get: (key: string) => string | undefined, use: string | undefined): string {
    const parts = parkingBadgeParts(get);
    const words = [
        use ? t(`_lanes.parking.badge.${use}`) : '',
        parts.fee === 'yes' ? t('_lanes.parking.badge.pay') : parts.fee === 'no' ? t('_lanes.parking.badge.free') : '',
        parts.maxstay ?? '',
        parts.zone ? t('_lanes.parking.badge.zone', { zone: parts.zone }) : '',
        parts.disc ? t('_lanes.parking.badge.disc') : ''
    ].filter(Boolean);
    return words.length ? ['P', ...words].join(' · ') : '';
}


/** The edge line round the rounded end of a road that stops with nothing joining it */
function capEdges(pieces: RoadPiece[], building: (piece: RoadPiece) => boolean) {
    return pieces.flatMap(piece => (piece.caps ?? []).map((cap, i) => ({
        key: `${piece.wayID}-${piece.index}-cap-${i}`, line: cap, assumed: piece.layout.assumed, construction: building(piece), edgeClass: ''
    })));
}


/** A parking strip's classes: where it is, what it is kept for and its own surface */
// the symbols UK direction signs carry, as a character before the destination (`destination:symbol`)
const destinationSymbols: Record<string, string> = {
    airport: '✈', ferry: '⛴', hospital: 'H', train_station: '⇌', railway: '⇌', parking: 'P', motorway: 'M', centre: '◎', city_centre: '◎',
    industrial: '⚙', services: '⛽', fuel: '⛽', tourism: '✿'
};
// sign colours with a style of their own (`destination:colour`): motorway blue, primary route green, local white,
// tourist brown, diversion yellow
const signColours = ['blue', 'green', 'white', 'brown', 'yellow'];

/**
 * A lane's label: its destinations and road numbers (with the sign's symbol, `destination:symbol`), its own speed limit
 * and its restrictions, and the colour of the sign the destination is on (`destination:colour`). A destination the whole
 * road has (`destination`, not `destination:lanes`) is shown once per direction, on its middle lane.
 */
export function laneLabel(piece: RoadPiece, lane: LaneInfo, tags: Tags): { text: string; sign: string } {
    const sameWay = piece.layout.lanes.filter(l => l.ref.direction === lane.ref.direction);
    const middle = sameWay[Math.floor((sameWay.length - 1) / 2)] === lane;
    const shownKey = (key: string) => (!lane.inherited?.includes(key) || middle ? lane.values[key] : undefined);
    const symbol = destinationSymbols[(lane.values['destination:symbol:lanes'] || '').split(';')[0]];
    const arrow = destinationArrows[(lane.values['destination:arrow:lanes'] || '').split(';')[0]];
    const country = lane.values['destination:country:lanes'];
    const places = shownKey('destination:lanes') ?? lane.values['destination:street:lanes'];
    const text = [
        [shownKey('destination:ref:lanes'), lane.values['destination:int_ref:lanes']].filter(Boolean).join(' '),
        // (several destinations on one lane: the first two, after the sign's arrow and symbol)
        [arrow, symbol, places?.split(';').slice(0, 2).join(' / '), country ? `(${country.split(';')[0]})` : ''].filter(Boolean).join(' '),
        lane.values['maxspeed:lanes'],
        ...laneRestrictions(lane.values),
        ...lanePayment(lane.values),
        ...laneConditions(piece, lane, tags),
        ...(middle ? roadSpeedNotes(tags, lane.ref.direction) : [])
    ].filter(Boolean).join(' · ');
    const colour = (lane.values['destination:colour:lanes'] || tags['destination:colour'] || '').split(';')[0].toLowerCase();
    return { text, sign: signColours.includes(colour) ? colour : '' };
}

// the arrow a direction sign shows beside a lane's destination (`destination:arrow`)
const destinationArrows: Record<string, string> = {
    left: '←', right: '→', through: '↑', slight_left: '↖', slight_right: '↗', sharp_left: '↙', sharp_right: '↘', reverse: '↶'
};

/** A toll lane and how it is paid (`toll:lanes`, `payment:cash:lanes`, `payment:cards:lanes`) */
function lanePayment(values: Record<string, string>): string[] {
    const out: string[] = [];
    if (values['toll:lanes'] === 'yes') out.push(t('_lanes.labels.toll'));
    if (values['payment:cash:lanes'] === 'yes') out.push(t('_lanes.labels.cash'));
    if (values['payment:cards:lanes'] === 'yes') out.push(t('_lanes.labels.cards'));
    return out;
}

/**
 * A lane's values at times (wiki: Conditional restrictions): a bus lane at times (`bus:lanes:conditional`, or the
 * kerb-side lanes `lanes:bus:conditional` counts), closed at times (`access:lanes:conditional`), a speed limit at times
 */
function laneConditions(piece: RoadPiece, lane: LaneInfo, tags: Tags): string[] {
    const model = piece.layout.model;
    const out: string[] = [];
    for (const base of ['bus', 'psv', 'access', 'maxspeed']) {
        const { key, slot } = conditionalSlot(model, tags, base, lane.ref);
        const rules = tags[key] ? parseLaneConditional(tags[key]) : null;
        for (const rule of rules ?? []) {
            const value = rule.values[slot];
            if (!value) continue;
            const word = base === 'maxspeed' ? value : value === 'designated' || value === 'yes' ? (base === 'access' ? t('_lanes.labels.open') : t('_lanes.labels.bus'))
                : value === 'no' ? t('_lanes.labels.closed') : `${base} ${value}`;
            out.push(`${word} ${rule.condition}`);
        }
    }
    // bus lanes counted from the kerb at times (`lanes:bus:conditional=1 @ (Mo-Fr 07:00-10:00)`)
    const counted = tags[model.oneway ? 'lanes:bus:conditional' : `lanes:bus:${lane.ref.direction}:conditional`] ?? tags['lanes:bus:conditional'];
    if (counted) {
        const sameWay = model.lanes[lane.ref.direction].length;
        const fromKerb = model.driveSide === 'left' ? lane.ref.index : sameWay - 1 - lane.ref.index;
        for (const rule of parseLaneConditional(counted) ?? []) {
            if (fromKerb < (parseInt(rule.values[0], 10) || 0)) out.push(`${t('_lanes.labels.bus')} ${rule.condition}`);
        }
    }
    return out;
}

/**
 * The road's other limits, once per direction: for lorries (`maxspeed:hgv`), advised (`maxspeed:advisory`), at times
 * (`maxspeed:conditional`), and lorries not overtaking (`overtaking:hgv=no`)
 */
function roadSpeedNotes(tags: Tags, direction: LaneDirection): string[] {
    const own = (key: string) => tags[`${key}:${direction}`] ?? tags[key];
    return [
        own('maxspeed:hgv') ? t('_lanes.labels.hgv_limit', { limit: own('maxspeed:hgv') }) : '',
        own('maxspeed:advisory') ? t('_lanes.labels.advisory', { limit: own('maxspeed:advisory') }) : '',
        own('maxspeed:conditional') ?? '',
        tags['overtaking:hgv'] === 'no' ? t('_lanes.labels.no_hgv_overtaking') : ''
    ].filter(Boolean);
}

/**
 * A lane's restrictions as short words on its label (wiki: Lanes): no lorries (`hgv:lanes=no`), a crawler lane
 * (`hgv:lanes=designated`), and its height, width and weight limits (`maxheight:lanes`, `maxwidth:lanes`,
 * `maxweight:lanes`)
 */
export function laneRestrictions(values: Record<string, string>): string[] {
    const out: string[] = [];
    if (values['hgv:lanes'] === 'no') out.push(t('_lanes.labels.no_hgv'));
    if (values['hgv:lanes'] === 'designated') out.push(t('_lanes.labels.hgv'));
    if (values['maxheight:lanes'] && values['maxheight:lanes'] !== 'none') out.push(`↕ ${values['maxheight:lanes']}`);
    if (values['maxwidth:lanes'] && values['maxwidth:lanes'] !== 'none') out.push(`↔ ${values['maxwidth:lanes']}`);
    if (values['maxweight:lanes'] && values['maxweight:lanes'] !== 'none') out.push(`${values['maxweight:lanes']}${/\d$/.test(values['maxweight:lanes']) ? ' t' : ''}`);
    return out;
}

/** How traffic calming tagged on a road way is drawn along it: a table, a painted table, a hump, rumble strips, or hatched */
function calmingAlongWay(tags: Tags): string | undefined {
    const value = tags.traffic_calming?.split(';')[0].trim();
    if (!value || value === 'no') return undefined;
    if (value === 'table' || value === 'choked_table' || value === 'ramp') return 'table';
    if (value === 'painted_table') return 'painted';
    if (['hump', 'bump', 'cushion', 'choked_cushion', 'dynamic_bump', 'speed_hump', 'speed_bump'].includes(value)) return 'hump';
    if (value === 'rumble_strip' || value === 'mini_bumps') return 'rumble';
    return 'other';
}

/** A strip's colour or surface: a coloured cycle lane (`cycleway:<side>:surface:colour`), a pavement's `sidewalk:<side>:surface` */
function stripDetailClass(strip: { cycle?: CycleDetail; surface?: SurfaceGroup }): string {
    return (strip.cycle?.colour && strip.cycle.colour !== 'white' ? ` colour-${strip.cycle.colour}` : '') + (strip.surface ? ` surface-${strip.surface}` : '');
}

function parkingClass(parking: ParkingLayout | undefined): string {
    if (!parking) return '';
    const surface = surfaceGroup(parking.surface);
    return ` parking-${parking.position}` + (parking.use ? ` parking-use-${parking.use}` : '') + (surface ? ` surface-${surface}` : '');
}


/**
 * A side's kerb, as drawn: a hard shoulder, a bus lane, a cycle lane and its buffer, a pedestrian lane, parking on the
 * road and a bus bay are inside it, so it runs beyond the last of them; `edge` is the lanes' own edge, where the white
 * line beside the first of them goes (`edge` says how it is drawn, with the strip beside it), and `kerb` names the
 * pavement's kerb (`sidewalk:<side>:kerb`)
 */
function kerbLine(piece: RoadPiece, side: 'left' | 'right') {
    const edge = piece.lines[side === 'left' ? 0 : piece.lines.length - 1];
    const strips = piece.roadside.filter(strip => strip.side === side);
    const onRoad = (strip: typeof strips[number]) => ['shoulder', 'cycle_lane', 'cycle_buffer', 'sidewalk_lane', 'bus_lane', 'bus_bay'].includes(strip.kind) ||
        (strip.kind === 'parking' && strip.parking?.position !== 'on_kerb');
    let inside = 0;
    while (inside < strips.length && onRoad(strips[inside])) inside++;
    const first = inside ? strips[0] : undefined;
    // (a buffer's line belongs to the cycle lane beyond it)
    const beside = first?.kind === 'cycle_buffer' && strips[1] ? strips[1] : first;
    const kerbStyle = strips.find(strip => strip.kind === 'sidewalk')?.kerb;
    return {
        edge,
        kerb: inside ? ringEdges(strips[inside - 1].polygon)[1] : edge,
        edgeClass: beside && beside.kind !== 'parking' && beside.kind !== 'bus_bay' ? edgeLineClass(beside) : '',
        kerbClass: kerbStyle && ['raised', 'lowered', 'flush', 'rolled', 'no'].includes(kerbStyle) ? ` kerb-${kerbStyle}` : ''
    };
}

/**
 * The class of the white line at the lanes' edge: a hard shoulder's, a bus lane's (wide, TSRGD diagram 1049), or a cycle
 * lane's, solid unless it is advisory (`cycleway:<side>:lane=advisory`), with what keeps it apart from the lanes
 * (`cycleway:<side>:separation`); a pedestrian lane's
 */
function edgeLineClass(strip: RoadPiece['roadside'][number]): string {
    if (strip.kind === 'bus_lane') return 'shoulder-edge bus-lane-edge';
    if (strip.kind === 'sidewalk_lane') return 'shoulder-edge sidewalk-lane-edge';
    if (strip.kind === 'cycle_lane' || strip.kind === 'cycle_buffer') {
        const cycle = strip.cycle;
        const separation = cycle?.separation?.split(';')[0].trim();
        return 'shoulder-edge cycle-lane-edge' + (cycle?.lane === 'advisory' ? ' advisory' : '') +
            (separation && separation !== 'no' ? ` separation separation-${separation.replace(/[^a-z_]/g, '')}` : '');
    }
    return 'shoulder-edge';
}

/**
 * No-waiting lines just inside the kerb, as painted in the UK: double or single yellow, red for no stopping. A single
 * line is one stroke; a double one a wide stroke with a dark gap down its middle, so its lines stay apart at every zoom.
 */
function kerbMarkingData(show: boolean, pieces: RoadPiece[], path: (locs: Vec2[], closed: boolean) => string) {
    return !show ? [] : pieces.flatMap(piece => (['left', 'right'] as const).flatMap(side => {
        const marking = piece.layout.kerbMarkings[side];
        if (!marking) return [];
        const line = insetLine(kerbLine(piece, side).kerb, side === 'left' ? 0.4 : -0.4);
        const [count, colour] = marking.split('_');
        const key = `${piece.wayID}-${piece.index}-${side}-${marking}`;
        return [
            { key, cls: `kerb-marking ${count} ${colour}`, d: path(line, false) },
            ...(count === 'double' ? [{ key: `${key}-gap`, cls: 'kerb-marking-gap', d: path(line, false) }] : [])
        ];
    }));
}


/** Where a parking strip's badge goes on the screen: the middle of the strip */
function stripMiddle(polygon: Vec2[], projection: Projection): [number, number] {
    const [inner, outer] = ringEdges(polygon);
    const frame = metricFrame(inner[0]);
    const middle = (line: Vec2[]) => {
        const metres = line.map(frame.toMetres);
        return pointAlong(metres, polylineLength(metres) / 2).point;
    };
    const a = middle(inner);
    const b = middle(outer);
    return projection(frame.toLoc([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])) as [number, number];
}

/**
 * Street parking's badges: one per side of each road (on its longest stretch in view), and one per parking area mapped
 * on its own, saying what it costs, how long you may stay, its zone and what it is kept for (none when nothing is said)
 */
function parkingBadgeData(show: boolean, shown: RoadPiece[], areas: ParkingShape[], tagsOf: (id: string) => Tags, projection: Projection) {
    if (!show) return [];
    const longest = new Map<string, { polygon: Vec2[]; wayID: string; side: 'left' | 'right'; use?: string; length: number }>();
    for (const piece of shown) {
        for (const strip of piece.roadside) {
            if (strip.kind !== 'parking' || !strip.parking) continue;
            const key = `${piece.wayID}-${strip.side}`;
            if (piece.length > (longest.get(key)?.length ?? 0)) {
                longest.set(key, { polygon: strip.polygon, wayID: piece.wayID, side: strip.side, use: strip.parking.use, length: piece.length });
            }
        }
    }
    return [
        ...[...longest].map(([key, strip]) => ({
            key, point: stripMiddle(strip.polygon, projection),
            text: parkingBadgeText(k => parkingValue(tagsOf(strip.wayID), strip.side, k), strip.use)
        })),
        ...areas.map(area => {
            const tags = tagsOf(area.id);
            const n = area.polygon.length || 1;
            const centre = area.polygon.reduce((sum, p) => [sum[0] + p[0] / n, sum[1] + p[1] / n] as Vec2, [0, 0] as Vec2);
            return { key: area.id, point: projection(centre) as [number, number], text: parkingBadgeText(k => tags[k], parkingUse(tags)) };
        })
    ].filter(badge => badge.text);
}


/**
 * The line style between two neighbouring lanes, from `change:lanes` (left and right as seen along the way). Between
 * lanes going opposite ways it follows the Highway Code: a dashed centre line, unless `overtaking=*` bars a direction,
 * when a double white line is solid on the side of the traffic that may not cross it.
 */
export function dividerClass(left: LaneInfo, right: LaneInfo, layoutMarkings: boolean, tags: Tags, uk = false): string {
    if (!layoutMarkings) return 'none';
    if (left.ref.direction !== right.ref.direction) {
        const leftBanned = overtakingBanned(tags, left.ref.direction);
        const rightBanned = overtakingBanned(tags, right.ref.direction);
        if (leftBanned && rightBanned) return 'double-solid';
        if (leftBanned) return 'solid-left';
        return rightBanned ? 'solid-right' : 'dashed';
    }
    // a variable-access lane (a running hard shoulder) is kept apart by a solid line
    if ((left.kind === 'variable') !== (right.kind === 'variable')) return 'solid';
    // in the UK a bus lane is kept apart from the lane beside it by a wide solid line (TSRGD diagram 1049)
    const bus = (lane: LaneInfo) => lane.kind === 'bus' || lane.kind === 'psv';
    if (!left.change && !right.change) return uk && bus(left) !== bus(right) ? 'solid wide unknown' : 'dashed unknown';

    // backward lanes are seen from behind their drivers, so their left and right swap
    const flipped = left.ref.direction === 'backward';
    const leftCrosses = flipped ? (left.change?.toLeft ?? true) : (left.change?.toRight ?? true);
    const rightCrosses = flipped ? (right.change?.toRight ?? true) : (right.change?.toLeft ?? true);
    if (leftCrosses && rightCrosses) return 'dashed';
    if (!leftCrosses && !rightCrosses) return 'solid';
    // the solid line sits on the side of the lane that may not cross
    return leftCrosses ? 'solid-right' : 'solid-left';
}


/** Active traffic management: a dotted line along a road's lanes, and on its longest stretch in view a badge naming the scheme or a variable limit */
function drawManaged(group: (name: string) => Selection, pieces: RoadPiece[], tagsOf: (id: string) => Tags, path: ReturnType<typeof pathFor>,
    projection: Projection, markings: boolean) {
    const badgeOf = (piece: RoadPiece) => managedBadge(tagsOf(piece.wayID), piece.layout.lanes.some(lane => lane.kind === 'variable'));
    const managed = markings ? pieces.filter(badgeOf) : [];
    joinPaths(group('managed-edges'), managed.filter(piece => badgeOf(piece) !== 'variable_speed').flatMap(piece => [
        { key: `${piece.wayID}-${piece.index}-l`, line: piece.lines[0] },
        { key: `${piece.wayID}-${piece.index}-r`, line: piece.lines[piece.lines.length - 1] }
    ]), d => d.key, () => 'managed-edge', d => path(d.line, false));
    const longest = new Map<string, { piece: RoadPiece; line: Vec2[]; length: number }>();
    for (const piece of managed) {
        const line = piece.centres[0] ?? [];
        const length = polylineLength(line);
        if (length > (longest.get(piece.wayID)?.length ?? 0)) longest.set(piece.wayID, { piece, line, length });
    }
    drawManagedBadges(group('managed-badges'), [...longest].map(([wayID, { piece, line, length }]) => ({
        key: wayID,
        point: projection(pointAlong(line, length / 2).point) as [number, number],
        text: t(`_lanes.managed.badge.${badgeOf(piece)}`)
    })));
}


/** Whether most of a road piece lies inside one of the given areas */
function insideAreas(piece: RoadPiece, areas: AreaShape[]): boolean {
    const centre = piece.centres[Math.floor(piece.centres.length / 2)] ?? [];
    if (centre.length < 2) return false;
    // evenly along the road, so a long road that only passes through an area keeps its own surface
    const lengths = centre.slice(1).map((p, i) => Math.hypot(p[0] - centre[i][0], p[1] - centre[i][1]));
    const total = lengths.reduce((a, b) => a + b, 0);
    const samples: Vec2[] = [];
    for (let k = 0; k < 20; k++) {
        let d = total * (k + 0.5) / 20;
        let i = 0;
        while (i < lengths.length - 1 && d > lengths[i]) d -= lengths[i++];
        const f = lengths[i] ? d / lengths[i] : 0;
        samples.push([centre[i][0] + (centre[i + 1][0] - centre[i][0]) * f, centre[i][1] + (centre[i + 1][1] - centre[i][1]) * f]);
    }
    return areas.some(area => samples.filter(p => pointInPolygon(p, area.polygon)).length >= samples.length * 0.6);
}


/** The bounding box of a ring, [west, south, east, north] */
const boxOf = (ring: Vec2[]): [number, number, number, number] => {
    let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of ring) {
        w = Math.min(w, x); e = Math.max(e, x);
        s = Math.min(s, y); n = Math.max(n, y);
    }
    return [w, s, e, n];
};
const boxesMeet = (a: [number, number, number, number], b: [number, number, number, number]) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

export interface AreaClip {
    /** the road areas that are each piece's surface where they cover it (only pieces some area covers) */
    areas: Map<RoadPiece, Vec2[][]>;
    /** pieces lying in such an area: it is their surface, so they draw no carriageway, kerbs or roadside of their own */
    inArea: Set<RoadPiece>;
    /** each covered piece's carriageway outside its areas (empty: none) */
    outside: Map<RoadPiece, Vec2[][]>;
    /** a covered piece's lane `i` outside its areas */
    lane(piece: RoadPiece, i: number): Vec2[][];
}

let _areaClip: { street: unknown; pieces: unknown; result: AreaClip } | null = null;

/**
 * Which road areas are the surface of each road piece. An area mapped for a road (a road with `area=yes`, or an
 * `area:highway` area the road lies mostly in) is its own surface; one mapped on its own (`area:highway`, a closed way
 * or a multipolygon) is also the surface of every other road running into it, as a junction's area, or a street's area
 * taking in the roads forking off it (r4212470 at Mytnaya Street, Moscow): there those roads draw only their lanes,
 * with no carriageway, kerbs or general lane fill of their own under or over the area. Worked out once per geometry.
 */
export function areaClip(street: unknown, pieces: RoadPiece[], roadAreas: AreaShape[], areaRoads: Map<string, string>,
    graph: { hasEntity(id: string): { tags: Record<string, string> } | undefined }): AreaClip {
    if (_areaClip && _areaClip.street === street && _areaClip.pieces === pieces) return _areaClip.result;
    const mappedAlone = new Set(roadAreas.filter(area => !!graph.hasEntity(area.id)?.tags['area:highway']).map(area => area.id));
    const boxes = new Map(roadAreas.map(area => [area.id, boxOf(area.polygon)]));
    const areas = new Map<RoadPiece, Vec2[][]>();
    const inArea = new Set<RoadPiece>();
    const outside = new Map<RoadPiece, Vec2[][]>();
    for (const piece of pieces) {
        const box = boxOf(piece.carriageway);
        const own = roadAreas.filter(area => areaRoads.get(area.id) === piece.wayID);
        const others = roadAreas.filter(area => !own.includes(area) && mappedAlone.has(area.id) && boxesMeet(box, boxes.get(area.id)!));
        const covering = [...own, ...others];
        if (!covering.length) continue;
        const inside = insideAreas(piece, covering);
        const parts = outsidePolygons(piece.carriageway, covering.map(area => area.polygon));
        if (!inside) {
            // a road only passing an area it doesn't run into keeps its own surface (as one it is mapped for but only
            // touches): it runs into it where some of its carriageway (a square metre or more) lies inside
            const whole = ringSize(piece.carriageway).area;
            const left = parts.reduce((sum, ring) => sum + ringSize(ring).area, 0);
            if (!others.length || whole - left < 1) continue;
        }
        if (inside) inArea.add(piece);
        areas.set(piece, covering.map(area => area.polygon));
        outside.set(piece, parts);
    }
    const lanes = new Map<RoadPiece, Vec2[][][]>();
    const result: AreaClip = {
        areas, inArea, outside,
        lane(piece, i) {
            const done = lanes.get(piece) ?? [];
            lanes.set(piece, done);
            return (done[i] ??= outsidePolygons(piece.lanes[i], areas.get(piece) ?? []));
        }
    };
    _areaClip = { street, pieces, result };
    return result;
}

/** Lane lines as they meet the swaps' diagonals: each piece's line `k`, trimmed or carried on (see LaneSwap) */
function swapTrimmer(swaps: LaneSwap[], keyOf: (piece: RoadPiece) => string) {
    const trims = new Map<string, LineTrim[]>();
    for (const swap of swaps) {
        for (const t of swap.trims) {
            const key = `${t.wayID}-${t.pieceIndex}`;
            trims.set(key, [...(trims.get(key) ?? []), t]);
        }
    }
    return (piece: RoadPiece, k: number, line: Vec2[]) =>
        (trims.get(keyOf(piece)) ?? []).filter(t => t.k === k).reduce((points, t) => trimLine(points, t.atStart, t.by), line);
}

/**
 * A line with one end cut short (`by` > 0) or carried on straight (`by` < 0), by `by` metres, in map coordinates: the
 * end is its start when `atStart`
 */
function trimLine(line: Vec2[], atStart: boolean, by: number): Vec2[] {
    if (line.length < 2 || !by) return line;
    const points = atStart ? line.slice().reverse() : line.slice();
    const frame = metricFrame(points[points.length - 1]);
    const metres = points.map(frame.toMetres);
    const total = polylineLength(metres);
    let result: Vec2[];
    if (by > 0) {
        if (by >= total - 0.1) return [];
        // keep up to `total - by` along the line
        const keep = total - by;
        result = [metres[0]];
        let walked = 0;
        for (let i = 1; i < metres.length; i++) {
            const step = Math.hypot(metres[i][0] - metres[i - 1][0], metres[i][1] - metres[i - 1][1]);
            if (walked + step >= keep) {
                const f = (keep - walked) / step;
                result.push([metres[i - 1][0] + (metres[i][0] - metres[i - 1][0]) * f, metres[i - 1][1] + (metres[i][1] - metres[i - 1][1]) * f]);
                break;
            }
            result.push(metres[i]);
            walked += step;
        }
    } else {
        const [p, q] = [metres[metres.length - 2], metres[metres.length - 1]];
        const step = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
        result = [...metres, [q[0] + (q[0] - p[0]) / step * -by, q[1] + (q[1] - p[1]) / step * -by]];
    }
    const out = result.map(frame.toLoc);
    return atStart ? out.reverse() : out;
}

/** The road pieces the lanes layer last drew, by way (none while it draws nothing): for outlining a way or its lanes */
/** the areas whose iD fill Lane Studio hides (its own surface is shown), and the ways whose drawing it draws itself */
let _filledAreas = new Set<string>();
let _drawnWays = new Set<string>();
/**
 * Whether iD's fill of an area is hidden while the lanes layer shows (css-lanes/20_lanes_layer.css): an area it fills
 * itself, and with the "hide iD's lines" setting one it draws; the lanes layer's own targets take the pointer there
 */
export function lanesHideIdFill(id: string, hideOriginals: boolean): boolean {
    return _filledAreas.has(id) || (hideOriginals && _drawnWays.has(id));
}

let _drawnPieces = new Map<string, RoadPiece[]>();
export function drawnRoadPieces(wayID: string): RoadPiece[] {
    return _drawnPieces.get(wayID) ?? [];
}

export function svgLanes(projection: Projection, context: iD.Context) {
    let _layer: Selection = d3_select<SVGGElement, unknown>(null!) as Selection;
    let _enabled = true;
    const state = laneState(context);
    const tools = laneTools(context);
    const routing = laneRouting(context);
    const speed = laneSpeed(context);
    const connectivity = laneConnectivity(context);
    const settings = laneSettings(context);
    // the pieces last drawn, for redrawing routes alone as the pointer moves
    let _pieces: RoadPiece[] = [];
    // what the routes were last drawn over, to redraw them alone as the pointer moves
    let _routePieces: RoadPiece[] = [];
    let _routeInner = new Set<RoadPiece>();
    let _routeVisuals: Map<string, WayVisual> | undefined;
    let _routeTurns: LaneTurn[] = [];

    const path = pathFor(projection);

    const pieceKey = (piece: RoadPiece) => `${piece.wayID}-${piece.index}`;


    // the map surface does not exist yet during iD's first layer draw
    function markSurface(visible: boolean) {
        const surface = context.surface();
        if (surface) surface.classed('lanes-visible', visible);
    }

    function clear() {
        _marked = null;
        _drawnPieces = new Map();
        _layer.selectAll('g.lanes-group > *').remove();
        context.surface().selectAll('g.lanes-brand-logos > *').remove();
        context.surface().selectAll('g.lanes-roadside-add-layer > *').remove();
        hideIdLabels([]);
        markSurface(false);
    }

    /**
     * Hides iD's own labels that Lane Studio draws itself: a road numbered only by its ref (now in
     * shields) and a motorway junction's name (now beside its number). iD redraws its labels on every
     * map move, so they are hidden by a style sheet keyed on the entity ids in their classes.
     */
    function hideIdLabels(ids: string[]) {
        const container = context.container().node() as HTMLElement | null;
        if (!container) return;
        let style = container.querySelector<HTMLStyleElement>('style.lanes-hidden-labels');
        if (!style) {
            style = document.createElement('style');
            style.className = 'lanes-hidden-labels';
            container.appendChild(style);
        }
        const css = ids.length ? ids.map(id => `.ideditor.lane-studio .layer-osm.labels text.${id}`).join(',\n') + ' { display: none; }' : '';
        if (style.textContent !== css) style.textContent = css;
    }


    /**
     * Where brand logos are drawn: in iD's points layer, above its areas, lines and markers (the lanes layer is under
     * iD's data)
     */
    function logoLayer(): Selection {
        const points = context.surface().select<SVGGElement>('.layer-osm.points');
        let layer = points.select<SVGGElement>('g.lanes-brand-logos');
        if (layer.empty()) layer = points.append('g').attr('class', 'lanes-brand-logos');
        // kept last, so the logos stay on top of the markers iD adds
        (layer.node()?.parentNode as Element | null)?.appendChild(layer.node()!);
        return layer as unknown as Selection;
    }

    /**
     * Where the + buttons go: Lane Studio's own layer group, which iD keeps above its touch targets, so a click on a +
     * is not taken by an area or line under it
     */
    function addLayer(): Selection {
        const layer = context.surface().select<SVGGElement>('.data-layer.lanes');
        let g = layer.select<SVGGElement>('g.lanes-roadside-add-layer');
        if (g.empty()) g = layer.append('g').attr('class', 'lanes-roadside-add-layer');
        return g as unknown as Selection;
    }

    function groups() {
        _layer.selectAll('g.lanes-group')
            .data([
                'water', 'water-banks', 'water-features', 'works-sites', 'areas', 'car-parks', 'works-areas', 'rail-beds', 'rail-sleepers', 'rails', 'rail-ground', 'rail-trackside', 'roadside', 'parking-bays', 'parking', 'parking-spaces', 'parking-space-symbols', 'paths', 'carriageway', 'general-lanes', 'lanes', 'calming-ways', 'junctions', 'cycle-links', 'heads', 'works', 'channel-lanes', 'node-surfaces', 'area-markings', 'islands', 'dividers', 'ghost-islands', 'lane-swaps', 'tram-rails', 'kerbs', 'kerb-markings', 'managed-edges',
                'paths-over', 'rail-over-road', 'kerb-lines', 'works-cones', 'structures', 'barriers', 'crossings', 'markings', 'road-markings', 'lane-boxes', 'arrows', 'lane-symbols', 'connectivity', 'enforcement', 'labels', 'symbols', 'gantries', 'signs', 'rail-symbols',
                'shields', 'managed-badges', 'parking-badges', 'junction-labels', 'short', 'selection', 'routes', 'lane-links',
                'surface-targets', 'area-targets', 'targets', 'node-targets', 'short-targets', 'divider-targets'
            ])
            .enter()
            .append('g')
            .each(attrChanged('class', (d: string) => `lanes-group lanes-${d}`));
        return (name: string) => _layer.select<SVGGElement>(`g.lanes-${name}`);
    }


    /**
     * What a draw depends on beyond the graph: the view, the selection, the mode and the features shown. iD reports a
     * map draw for every feature the pointer passes over; with none of these changed, there is nothing to redraw.
     */
    const drawnKey = () => {
        const map = context.map();
        const t = projection.transform();
        return [t.k, t.x, t.y, map.dimensions(), map.editableDataEnabled(), context.mode()?.id, context.selectedIDs(),
            context.features().hidden(), settings.laneWidth()].join('|');
    };
    let _drawn: { graph: iD.Graph; key: string } | null = null;
    let _marked: { drawn: Set<string>; drawnWays: Set<string>; drawnNodes: Set<string>; renderedNodes: Set<string>; filledAreas: Set<string>; spaces: Set<string>; logos: Set<string> } | null = null;
    let _geometry: { graph: iD.Graph; ids: string; roads: RoadGeometry; street: StreetGeometry; water: WaterGeometry; works: WorksShape[] } | null = null;
    let _frame = 0;

    /** Redraws once a frame at most, and only when something the lanes depend on changed */
    function drawWhenChanged() {
        if (_frame) return;
        _frame = requestAnimationFrame(() => {
            _frame = 0;
            if (_drawn && _drawn.graph === context.graph() && _drawn.key === drawnKey()) markIdFeatures();
            else draw();
        });
    }

    function draw() {
        _layer = host();
        if (_layer.empty()) return;
        _drawn = { graph: context.graph(), key: drawnKey() };
        const map = context.map();
        const zoom = map.zoom() as number;
        if (!_enabled || zoom < laneZooms.ribbons || !map.editableDataEnabled()) {
            clear();
            return;
        }

        const graph = context.graph();
        const features = context.features();
        const shownIn = (extent: ReturnType<typeof map.extent>) => context.history().intersects(extent)
            .filter(entity => !features.isHidden(entity, graph, entity.geometry(graph)));
        const visible = shownIn(map.extent());
        // the roads are worked out with those round the view too, so a road at its edge still meets the roads it joins
        // (where it forks, runs on out of another's lanes, lines up with the next) as it does wherever it is looked at
        const around = shownIn(map.extent().padByMeters(roadMargin));
        const ways = around.filter(isLaneRoad);
        // (multipolygon relations too: a road area with holes, such as round a traffic island)
        const carriagewayAreas = around.filter(isCarriagewayArea) as CarriagewayArea[];
        const islands = around.filter(entity => entity.type === 'way' && (entity as osmWay).isClosed() && isTrafficIsland(entity.tags)) as osmWay[];
        // what the lanes keep to: hatching (closed ways, or multipolygons, as round a traffic island), traffic
        // islands, kerbs, barriers and pedestrian areas
        const partAreas = around.filter(entity => isLanePart(entity) && !isLaneRoad(entity)) as PartArea[];
        // the geometry is in map coordinates, so it holds while the graph and the features in view are the same (a new
        // selection, tool or mode redraws without working it out again)
        // (and the Lane width setting, which changes every lane)
        const visibleIDs = around.map(entity => entity.id).join(',') + `|${settings.laneWidth()}`;
        if (!_geometry || _geometry.graph !== graph || _geometry.ids !== visibleIDs) {
            const roads = roadGeometry(ways, graph, carriagewayAreas, islands, partAreas);
            _geometry = {
                graph, ids: visibleIDs, roads, street: streetGeometry(visible, graph, roads.visuals),
                water: waterGeometry(visible, graph), works: worksGeometry(visible, graph, roads.pieces)
            };
        }
        const { pieces, innerPieces, channelled, junctions, connections, heads, areaRoads, swaps, cycleLinks } = _geometry.roads;
        _drawnPieces = new Map();
        for (const piece of pieces) _drawnPieces.set(piece.wayID, [...(_drawnPieces.get(piece.wayID) ?? []), piece]);
        // short links inside a junction cluster are drawn only as lane guide lines (still clickable), except in a
        // junction holding traffic islands, where they are drawn whole over the junction, running between the islands
        const shown = pieces.filter(piece => !innerPieces.has(piece));
        const sameLink = (a: RoadPiece, b: RoadPiece) => a.wayID === b.wayID && a.fromNode === b.fromNode && a.toNode === b.toNode;
        const replaced = new Set([...innerPieces].filter(piece => channelled.some(c => sameLink(c, piece))));
        const islandRings = islands.map(island => island.nodes.map(id => (graph.entity(id) as osmNode).loc as Vec2));
        // a guide line through a junction never crosses an island
        const clearOfIslands = (line: Vec2[]) => !islandRings.some(ring => line.some(p => pointInPolygon(p, ring)));
        const selected = new Set(context.selectedIDs());
        const corridor = context.mode()?.id === 'select' ? state.corridor() : new Set<string>();
        const group = groups();
        const markings = zoom >= laneZooms.markings;
        const labels = zoom >= laneZooms.labels;

        markSurface(true);

        /* footways, mapped areas and kerbs, road markings on nodes */
        const street = _geometry.street;
        // roads lying inside their own road mapped as an area: the area is their surface, so they draw
        // no carriageway, kerbs, roadside or general lane fill of their own (a road it only touches is left alone)
        const roadAreas = street.areas.filter(a => a.kind === 'carriageway');
        // (and a road area mapped on its own, `area:highway` as a closed way or a multipolygon, is the surface of every
        // road running into it, not only the one it was mapped for: a junction's area, or a street's taking in the roads
        // forking off it, as r4212470 at Mytnaya Street, Moscow)
        const clip = areaClip(_geometry.street, pieces, roadAreas, areaRoads, graph);
        const inArea = clip.inArea;
        const ownAreas = (piece: RoadPiece) => clip.areas.get(piece) ?? [];
        // (the stretch of such a road outside its area, from a junction up to the area's edge, is drawn as road)
        const outsideParts = clip.outside;
        // turning heads where the turning circle is mapped as an area (area:highway=turning_circle, or a road area round
        // the road's end): the area is its surface, so no head, kerb or pavement of its own is drawn
        // (micro-mapping: only areas tagged area:highway stand in for it, not a routable area=yes road)
        const inRoadArea = (nodeID: string) => {
            const node = graph.hasEntity(nodeID as NodeId) as osmNode | undefined;
            return !!node && roadAreas.some(a => !!graph.hasEntity(a.id as osmWay['id'])?.tags['area:highway'] && pointInPolygon(node.loc, a.polygon));
        };
        const shownHeads = heads.filter(head => !inRoadArea(head.nodeID));
        const surfaceOf = (piece: RoadPiece) => surfaceGroup((graph.hasEntity(piece.wayID) as osmWay | undefined)?.tags.surface);
        const tagsOf = (id: string): Tags => (graph.hasEntity(id as osmWay['id']) as osmWay | undefined)?.tags ?? {};
        // roads and paths in a tunnel or under a roof are drawn faded
        const coveredTag = (id: string) => isCovered(tagsOf(id)) ? ' lanes-covered' : '';
        // roads being built are drawn as they will be, faded and striped, without markings
        const building = (piece: RoadPiece) => isUnderConstruction(tagsOf(piece.wayID));
        const marked = [...shown, ...channelled].filter(piece => !building(piece));
        const parking = parkingGeometry(visible, graph);
        const roadMarkings = markings ? roadMarkingGeometry(visible, graph) : { lines: [], areas: [], texts: [], shapes: [], symbols: [] };
        drawStreet(group, street, projection, zoom, laneZooms, areaRoads);
        // land use and natural areas, which their settings hide on their own
        group('areas').selectAll<SVGPathElement, { id: string }>('path')
            .each(classChanged('lanes-landuse', d => !!graph.hasEntity(d.id as NodeId)?.tags.landuse))
            .each(classChanged('lanes-natural', d => !!graph.hasEntity(d.id as NodeId)?.tags.natural));

        /* water under everything; building work: sites, scaffolding, works areas and roadworks cones */
        const water = _geometry.water;
        drawWater(group, water, projection);
        drawWorks(group, _geometry.works, projection);

        /* railways, the Underground and trams (sleepers once they can be seen) */
        const tracks = railGeometry(visible, graph, markings);
        drawRailways(group, tracks, projection);
        const rail = railFeatures(visible, graph);
        drawRailFeatures(group, rail, projection, zoom);

        /* car parks and the parking spaces mapped in them */
        const parkingSpaces = parkingSpaceGeometry(visible, graph);
        drawParkingSpaces(group, parkingSpaces.spaces, parkingSpaces.carParks, projection, markings);
        drawParking(group('parking'), parking, projection, markings);
        drawRoadMarkings(group('road-markings'), roadMarkings, projection, labels);
        drawMarkingSymbols(group('road-markings'), roadMarkings.symbols, projection);

        /* traffic signs, message signs, gantries, enforcement cameras */
        // (each sign carries its node for iD's select and hover behaviours)
        const signData = markings ? signGeometry(visible, graph, _geometry.roads.visuals) : { signs: [], gantries: [], sections: [] };
        const signs = signData.signs.map(sign => ({ ...sign, properties: { entity: graph.entity(sign.nodeID as NodeId) } }));
        drawSigns(group, { ...signData, signs }, projection, zoom);

        /* road numbers and motorway junctions */
        const junctionData = junctionLabels(visible, graph).map(label => ({ ...label, properties: { entity: graph.entity(label.nodeID as NodeId) } }));
        drawJunctionLabels(group('junction-labels'), junctionData, projection, zoom);
        const dimensions = map.dimensions();
        drawShields(group('shields'), placeShields(ways, graph, projection, { width: dimensions[0], height: dimensions[1] }), zoom);
        hideIdLabels([
            ...ways.filter(way => !way.tags.name && shieldRefs(way.tags).length).map(way => way.id),
            ...junctionData.map(label => label.nodeID)
        ]);


        /* roadside strips */
        // (short roads inside a merged junction keep their pavements)
        const strips = [
            ...pieces.filter(piece => !inArea.has(piece)).flatMap(piece => piece.roadside.map((strip, i) => ({ ...strip, key: `${pieceKey(piece)}-${i}`, wayID: piece.wayID }))),
            // pavements carried round turning heads
            ...shownHeads.flatMap(head => head.pavements.map((polygon, i) => ({ key: `${head.nodeID}-pavement-${i}`, kind: 'sidewalk', assumed: false, polygon, wayID: '',
                parking: undefined as ParkingLayout | undefined, cycle: undefined as CycleDetail | undefined, surface: undefined as SurfaceGroup | undefined })))
        ];
        const stripPaths = group('roadside').selectAll<SVGPathElement, typeof strips[number]>('path')
            .data(strips, d => d.key);
        stripPaths.exit().remove();
        stripPaths.enter().append('path')
            .merge(stripPaths)
            .each(attrChanged('class', d => `roadside roadside-${d.kind}` + (d.assumed ? ' assumed' : '') + (d.wayID ? coveredTag(d.wayID) : '') +
                parkingClass(d.parking) + stripDetailClass(d) +
                (d.kind === 'shoulder' && state.shoulder()?.wayID === d.wayID && state.shoulder()?.side === (d as { side?: string }).side ? ' selected' : '') +
                (d.wayID && isUnderConstruction(tagsOf(d.wayID)) ? ' lanes-construction' : '')))
            .each(attrChanged('d', d => path(d.polygon, true)));

        // parking bays: a dashed line along the edge of the bays, and a line between each pair of bays
        const bayData = !markings ? [] : strips.flatMap(strip => {
            if (!strip.parking?.markings) return [];
            const bays = parkingBays(strip.key, strip.polygon, strip.parking);
            return [
                { key: `${strip.key}-edge`, cls: 'parking-edge', d: path(bays.edge, false) },
                { key: `${strip.key}-bays`, cls: 'parking-bay', d: bays.dividers.map(line => path(line, false)).join('') }
            ];
        });
        const bays = group('parking-bays').selectAll<SVGPathElement, typeof bayData[number]>('path')
            .data(bayData, d => d.key);
        bays.exit().remove();
        bays.enter().append('path')
            .merge(bays)
            .each(attrChanged('class', d => d.cls))
            .each(attrChanged('d', d => d.d));


        /* carriageways */
        // all pieces of a road in one path: separate shapes leave a faint seam where they meet
        // (round a roundabout, at every road that joins it)
        // (with a rounded end where a road stops with nothing joining it)
        const carriagewayData = byWay(shown.filter(piece => (outsideParts.get(piece)?.length ?? 1) > 0),
            piece => outsideParts.get(piece) ?? [piece.carriageway, ...(piece.caps ?? [])]);
        const carriageways = group('carriageway').selectAll<SVGPathElement, typeof carriagewayData[number]>('path')
            .data(carriagewayData, d => d.key);
        carriageways.exit().remove();
        carriageways.enter().append('path')
            .merge(carriageways)
            // the way id as a class: iD's hover and select behaviours highlight everything with it
            .each(attrChanged('class', function(d) {
                const piece = d.piece;
                return withIdState(this, `carriageway ${piece.wayID}` + coveredTag(piece.wayID) + (building(piece) ? ' lanes-construction' : '') +
                    (piece.layout.assumed ? ' assumed' : '') +
                    (tagsOf(piece.wayID).highway === 'emergency_bay' ? ' lanes-emergency-bay' : '') +
                    (tagsOf(piece.wayID).highway === 'bus_guideway' ? ' lanes-guideway' : '') +
                    (tagsOf(piece.wayID).highway === 'escape' ? ' lanes-escape' : '') +
                    (surfaceOf(piece) ? ` surface-${surfaceOf(piece)}` : '') +
                    (selected.has(piece.wayID) ? ' selected' : '') +
                    (corridor.has(piece.wayID) && !selected.has(piece.wayID) ? ' corridor' : ''));
            }))
            .each(attrChanged('d', d => d.polygons.map(polygon => path(polygon, true)).join('')));
        // cycle lanes carried across a junction where a road parts off and carries the cycle lane on, over its box
        joinPaths(group('cycle-links'), cycleLinks, d => d.key,
            d => 'roadside roadside-cycle_lane cycle-link' + stripDetailClass(d) + coveredTag(d.wayID), d => path(d.polygon, true));

        // traffic calming mapped along a way (a long table, a rumble strip, a chicane…, wiki: Key:traffic_calming)
        // covers the whole carriageway of that way
        const calmingData = byWay(marked.filter(piece => markings && calmingAlongWay(tagsOf(piece.wayID))), piece => [piece.carriageway]);
        joinPaths(group('calming-ways'), calmingData, d => d.key,
            d => `calming-way calming-way-${calmingAlongWay(tagsOf(d.piece.wayID))}`, d => d.polygons.map(polygon => path(polygon, true)).join(''));


        // the Speed Limit tool's class for road surface at a node: a junction, a mini-roundabout, a turning circle (a
        // merged junction is keyed `cluster-<node>-<node>…`: all its nodes' roads count)
        const nodeSpeed = (key: string) => {
            if (!speed.active()) return '';
            const ids = key.startsWith('cluster-') ? key.slice('cluster-'.length).split('-') : [key];
            const roads = new Set<osmWay>();
            for (const id of ids) {
                const node = graph.hasEntity(id as NodeId) as osmNode | undefined;
                if (node) graph.parentWays(node).filter(isLaneRoad).forEach(way => roads.add(way as osmWay));
            }
            const cls = junctionSpeedClass([...roads], speed.measure(), speed.unit());
            return cls === null || (speed.measure() === 'minspeed' && cls === 'missing') ? '' : ` speed-${cls}`;
        };

        // road surface at a node being built: a junction box, cluster or turning head where every road meeting is being
        // built (a box where a new road meets one in use stays a junction of that road)
        const nodeBuilding = (key: string) => {
            const ids = key.startsWith('cluster-') ? key.slice('cluster-'.length).split('-') : [key];
            const roads = ids.flatMap(id => {
                const node = graph.hasEntity(id as NodeId) as osmNode | undefined;
                return node ? graph.parentWays(node).filter(isLaneRoad) as osmWay[] : [];
            });
            return roads.length > 0 && roads.every(way => isUnderConstruction(way.tags));
        };

        /* junction areas (inside a road mapped as an area, which is their surface, only where they reach beyond it) */
        const shownJunctions = junctionsBeyondAreas(junctions, roadAreas.map(a => a.polygon),
            id => (graph.hasEntity(id as NodeId) as osmNode | undefined)?.loc as Vec2 | undefined);
        // all junctions of a kind in one path, so where they overlap the surface is one even colour rather than
        // see-through boxes stacked on each other (the Speed Limit tool colours them too: one path per colour)
        const junctionKinds = junctionShapes(shownJunctions, graph, speed.active() ? speed.measure() : null,
            key => nodeSpeed(key) + (nodeBuilding(key) ? ' lanes-construction' : ''), key => (nodeBuilding(key) ? ' lanes-construction' : ''), speed.unit());
        const areas = group('junctions').selectAll<SVGPathElement, typeof junctionKinds[number]>('path')
            .data(junctionKinds, d => d.key);
        areas.exit().remove();
        areas.enter().append('path')
            .merge(areas)
            .each(attrChanged('class', d => 'junction-area' + (d.kind === 'flare' ? ' junction-flare' : '') + d.cls))
            .each(attrChanged('d', d => d.polygons.map(polygon => path(polygon, true)).join('')));


        /* turning circles, loops and hammerheads: road surface carried on from the road's end (not where a turning
           circle is mapped as an area, area:highway=turning_circle or a road area round the end: that is its surface) */
        const headShapes = shownHeads.flatMap(head => [
            { key: head.nodeID, cls: `turning-head ${head.nodeID}` + nodeSpeed(head.nodeID) + (nodeBuilding(head.nodeID) ? ' lanes-construction' : ''),
                d: head.polygons.map(ring => path(ring, true)).join('') },
            ...(head.island ? [{ key: `${head.nodeID}-island`, cls: 'marking marking-turning_loop_island', d: path(head.island, true) }] : [])
        ]);
        joinPaths(group('heads'), headShapes, d => d.key, d => d.cls, d => d.d);
        // roads mapped as areas take their road's colour in the Speed Limit tool, or, an area of its own (a junction, a
        // turning circle), the colour of the roads that run into it
        group('areas').selectAll<SVGPathElement, { id: string; kind: string; polygon: Vec2[] }>('path.street-area-carriageway')
            .each(function(d) {
                // the Routing tool colours a road area by its own access tags, else its road's
                for (const name of [...this.classList].filter(c => c.startsWith('access-'))) this.classList.remove(name);
                if (routing.active()) {
                    const roadID = areaRoads.get(d.id);
                    const access = laneAccess(tagsOf(d.id), routing.profile()) ?? (roadID ? laneAccess(tagsOf(roadID), routing.profile()) : null);
                    for (const name of accessClassNames(access).trim().split(' ').filter(Boolean)) this.classList.add(name);
                }
                for (const name of [...this.classList].filter(c => c.startsWith('speed-'))) this.classList.remove(name);
                if (!speed.active()) return;
                const roadID = areaRoads.get(d.id);
                const roads = roadID ? [graph.hasEntity(roadID as osmWay['id']) as osmWay].filter(Boolean)
                    : ways.filter(way => (way as osmWay).nodes.some(id => pointInPolygon((graph.entity(id) as osmNode).loc as Vec2, d.polygon))) as osmWay[];
                const cls = junctionSpeedClass(roads, speed.measure(), speed.unit());
                if (cls !== null && !(speed.measure() === 'minspeed' && cls === 'missing')) this.classList.add(`speed-${cls}`);
            });
        // mini-roundabouts' carriageways and passing places (drawn with the street features) take their roads' colour in
        // the Speed Limit tool
        group('node-surfaces').selectAll<SVGPathElement, { kind: string; nodeID: string }>('path.street-surface-mini_roundabout_surface, path.street-surface-passing_place_surface')
            .each(function(d) {
                const cls = nodeSpeed(d.nodeID).trim();
                for (const name of [...this.classList].filter(c => c.startsWith('speed-'))) this.classList.remove(name);
                if (cls) this.classList.add(cls);
            });


        /* lane ribbons */
        // (each lane of a road in one path, as for carriageways)
        // (the Speed Limit tool colours each lane by its limit)
        // (showing minimum speeds, a road without one is drawn as usual: most have none)
        const speedClass = (piece: RoadPiece, lane: LaneInfo) => {
            const road = speed.active() ? graph.hasEntity(piece.wayID) as osmWay | undefined : undefined;
            if (!road) return '';
            const measure = speed.measure();
            const cls = speedClassOf(lane.values[`${measure}:lanes`], road, measure, lane.ref.direction, speed.unit());
            if (measure === 'minspeed' && cls === 'missing') return '';
            // a limit set by its type (national, motorway, 20 zone, restricted road) is patterned over its colour
            const kind = measure === 'maxspeed' && cls !== 'missing' ? speedTypeKind(lane.values['maxspeed:lanes'], road, lane.values['maxspeed:type:lanes']) : null;
            return ` speed-${cls}` + (kind ? ` speed-kind-${kind}` : '');
        };
        // (the Routing tool colours each lane by the access the vehicle picked has there; untagged lanes as usual)
        const routeAccessClass = (piece: RoadPiece, lane: LaneInfo) => !routing.active() ? ''
            : accessClassNames(laneAccess(tagsOf(piece.wayID), routing.profile(), { values: lane.values, kind: lane.kind, direction: lane.ref.direction }));
        const laneClass = (piece: RoadPiece, lane: LaneInfo) => {
            const surface = surfaceGroup(lane.values['surface:lanes']) ?? surfaceOf(piece);
            // (a coloured surface, `surface:colour` or `surface:colour:lanes`, such as a red bus lane)
            const colour = lane.values['surface:colour:lanes'] || tagsOf(piece.wayID)['surface:colour'];
            return `lane lane-${lane.kind} lane-${lane.ref.direction}` + (surface ? ` surface-${surface}` : '') + coveredTag(piece.wayID) +
                (colour ? ` surface-colour-${markingColour({ colour })}` : '') +
                (building(piece) ? ' lanes-construction' : '') + speedClass(piece, lane) + routeAccessClass(piece, lane);
        };
        const laneShapes = new Map<string, { key: string; cls: string; polygons: Vec2[][] }>();
        for (const piece of shown) {
            piece.layout.lanes.forEach((lane, i) => {
                // (inside a road mapped as an area, its surface stands for the general lanes, except in the Speed Limit tool)
                // (but for its stretch outside the area)
                const polygons = outsideParts.has(piece) && lane.kind === 'general' && !speed.active() && !routing.active() ? clip.lane(piece, i)
                    : [piece.lanes[i]];
                if (!polygons.length) return;
                const cls = laneClass(piece, lane);
                const key = `${piece.wayID}-${i}-${cls}`;
                const shape = laneShapes.get(key) ?? { key, cls, polygons: [] };
                shape.polygons.push(...polygons);
                // a rounded end in the colour of the road's general lanes (the first lane's, if it has none)
                const general = piece.layout.lanes.findIndex(l => l.kind === 'general');
                if (piece.caps?.length && !inArea.has(piece) && i === (general >= 0 ? general : 0)) shape.polygons.push(...piece.caps);
                // the V where a lane of the road joined ends beside this one (on its right), in this lane's colour
                for (const run of piece.runLines ?? []) if (run.k === i + 1 && run.area) shape.polygons.push(run.area);
                laneShapes.set(key, shape);
            });
        }
        const channelShapes = channelled.flatMap(piece => piece.layout.lanes.map((lane, i) => ({
            key: `${pieceKey(piece)}-${i}`, cls: laneClass(piece, lane) + ' lane-channelled', polygons: [piece.lanes[i]]
        })));
        joinPaths(group('channel-lanes'), channelShapes, d => d.key, d => d.cls, d => d.polygons.map(polygon => path(polygon, true)).join(''));
        // general traffic lanes in a layer of their own, faded as a whole (see 20_lanes_layer.css): where the roads
        // of a junction overlap, their lanes stay one even colour
        const general = (shape: { cls: string }) => /\blane-general\b/.test(shape.cls);
        for (const [name, shapes] of [['general-lanes', [...laneShapes.values()].filter(general)], ['lanes', [...laneShapes.values()].filter(d => !general(d))]] as const) {
            const ribbons = group(name).selectAll<SVGPathElement, { key: string; cls: string; polygons: Vec2[][] }>('path')
                .data(shapes, d => d.key);
            ribbons.exit().remove();
            ribbons.enter().append('path')
                .merge(ribbons)
                .each(attrChanged('class', d => d.cls))
                .each(attrChanged('d', d => d.polygons.map(polygon => path(polygon, true)).join('')));
        }


        /* ghost islands where a road widens towards a centre turn lane, hatched, and the diagonal line where a centre
           lane's traffic changes direction (back-to-back right turn lanes at a staggered junction) */
        // (in the road's colour under the hatching, over the centre line, which does not run through an island)
        joinPaths(group('ghost-islands'), markings ? shown.filter(piece => piece.ghost).flatMap(piece => [
            { key: `${pieceKey(piece)}-base`, cls: 'ghost-island-base', d: path(piece.ghost!, true) },
            { key: `${pieceKey(piece)}-hatch`, cls: 'ghost-island', d: path(piece.ghost!, true) }
        ]) : [], d => d.key, d => d.cls, d => d.d);
        joinPaths(group('lane-swaps'), markings ? swaps : [], d => d.key, () => 'lane-swap', d => path(d.line, false));

        /* roads and paths being built: work stripes over them, their rounded ends, and the junction boxes and turning
           heads where only roads being built meet */
        const works = [
            ...shown.filter(building).map(piece => ({ key: pieceKey(piece), d: [piece.carriageway, ...(piece.caps ?? [])].map(ring => path(ring, true)).join('') })),
            // (a short link being built inside a merged junction that also holds a road in use, as w1563755167 off Fulney
            // Lane North, Spalding: the link striped, the junction left as it is)
            ...[...innerPieces].filter(building).map(piece => ({ key: `inner-${pieceKey(piece)}`, d: path(piece.carriageway, true) })),
            // (and the stretch of a road being built pulled back into a junction it shares with a road in use)
            ...shownJunctions.filter(j => !nodeBuilding(j.nodeID)).flatMap(j => {
                const ids = j.nodeID.startsWith('cluster-') ? j.nodeID.slice('cluster-'.length).split('-') : [j.nodeID];
                return shown.filter(building).flatMap(piece => [piece.fromNode, piece.toNode].filter(id => ids.includes(id)).flatMap(id => {
                    const stretch = stretchIntoJunction(piece, id, graph);
                    return stretch ? [{ key: `into-${pieceKey(piece)}-${id}`, d: path(stretch, true) }] : [];
                }));
            }),
            ...shownJunctions.filter(j => nodeBuilding(j.nodeID)).map(j => ({ key: `junction-${j.nodeID}`, d: j.polygons.map(ring => path(ring, true)).join('') })),
            ...shownHeads.filter(h => nodeBuilding(h.nodeID)).map(h => ({ key: `head-${h.nodeID}`, d: h.polygons.map(ring => path(ring, true)).join('') })),
            ...street.paths.filter(p => p.construction).map(p => ({ key: p.id, d: path(p.polygon, true) }))
        ];
        joinPaths(group('works'), works, d => d.key, () => 'works', d => d.d);


        /* dividers between lanes, from change:lanes */
        // (lines meeting a swap's diagonal end where it does)
        const trimmed = swapTrimmer(swaps, pieceKey);
        const dividerData = !markings ? [] : marked.flatMap(piece => {
            const lanes = piece.layout.lanes;
            const result: { key: string; style: string; line: string; piece: RoadPiece; k: number }[] = [];
            for (let k = 1; k < lanes.length; k++) {
                const style = dividerClass(lanes[k - 1], lanes[k], piece.layout.markings, tagsOf(piece.wayID), ukMarkings(piece.middle));
                if (style === 'none') continue;
                const key = `${pieceKey(piece)}-${k}`;
                // a double marking: one line either side of the boundary
                if (style === 'double-solid' || style.startsWith('solid-')) {
                    const leftStyle = style === 'solid-right' ? 'dashed' : 'solid';
                    const rightStyle = style === 'solid-left' ? 'dashed' : 'solid';
                    result.push({ key: key + 'l', style: `${leftStyle} double`, line: path(trimmed(piece, k, piece.lineSides[k][0]), false), piece, k });
                    result.push({ key: key + 'r', style: `${rightStyle} double`, line: path(trimmed(piece, k, piece.lineSides[k][1]), false), piece, k });
                } else {
                    result.push({ key, style, line: path(trimmed(piece, k, piece.lines[k]), false), piece, k });
                }
                // the far side of the V where a lane of the road joined ends (or starts) on this boundary
                for (const run of piece.runLines?.filter(r => r.k === k && r.area) ?? []) {
                    result.push({ key: key + 'v', style: style.startsWith('solid') || style === 'double-solid' ? 'solid' : style, line: path(run.line, false), piece, k });
                }
            }
            // the road joined's lane lines closing into a lane or opening out of one, dashed
            (piece.runLines ?? []).filter(r => !r.area).forEach((run, i) => {
                result.push({ key: `${pieceKey(piece)}-run-${i}`, style: 'dashed', line: path(run.line, false), piece, k: run.k });
            });
            return result;
        });
        const dividers = group('dividers').selectAll<SVGPathElement, typeof dividerData[number]>('path')
            .data(dividerData, d => d.key);
        dividers.exit().remove();
        dividers.enter().append('path')
            .merge(dividers)
            .each(attrChanged('class', d => `divider ${d.style}`))
            .each(attrChanged('d', d => d.line));


        /* kerbs */
        // (the short roads inside a merged junction keep their kerbs where no side road joins)
        const kerbPieces = pieces.filter(piece => !inArea.has(piece));
        const kerbData = [
            ...kerbPieces.filter(piece => !outsideParts.has(piece)).flatMap(piece => (['left', 'right'] as const).flatMap(side => {
                const key = `${pieceKey(piece)}-${side === 'left' ? 'l' : 'r'}`;
                const { edge, kerb, edgeClass, kerbClass } = kerbLine(piece, side);
                // a hard shoulder, a bus lane or a cycle lane gets a white line at the lanes' edge
                return [
                    { key, line: kerb, assumed: piece.layout.assumed, construction: building(piece), edgeClass: kerbClass ? `kerb${kerbClass}` : '' },
                    ...(edgeClass ? [{ key: `${key}-edge`, line: edge, assumed: false, construction: false, edgeClass }] : [])
                ];
            })),
            // a road running into an area that is its surface: its kerbs (and edge lines) up to the area's edge
            ...[...outsideParts.keys()].flatMap(piece => (['left', 'right'] as const).flatMap(side => {
                const { edge, kerb, edgeClass, kerbClass } = kerbLine(piece, side);
                const key = `${pieceKey(piece)}-${side === 'left' ? 'l' : 'r'}-outside`;
                return [
                    ...outsideLines(kerb, ownAreas(piece)).map((line, i) => ({
                        key: `${key}-${i}`, line, assumed: piece.layout.assumed, construction: building(piece), edgeClass: kerbClass ? `kerb${kerbClass}` : ''
                    })),
                    ...(edgeClass ? outsideLines(edge, ownAreas(piece)).map((line, i) => ({ key: `${key}-edge-${i}`, line, assumed: false, construction: false, edgeClass })) : [])
                ];
            })),
            // the rounded end of a road that stops with nothing joining it: the edge line carried round it
            ...capEdges(shown.filter(piece => !inArea.has(piece)), building),
            // roads and junctions mapped as areas: their outlines, open where traffic drives across
            ...roadAreas.flatMap(area => carriagewayAreaEdges(area.polygon,
                ways.map(way => way.nodes.map(id => (graph.entity(id) as osmNode).loc as Vec2)),
                [...pieces.filter(piece => !inArea.has(piece)).map(piece => piece.carriageway), ...[...outsideParts.values()].flat()],
                roadAreas.filter(other => other !== area).map(other => other.polygon)
            ).map((line, i) => ({ key: `${area.id}-kerb-${i}`, line, assumed: false }))),
            // junction corners between neighbouring roads
            ...shownJunctions.flatMap(j => j.kerbs.map((kerb, i) => ({ key: `${j.nodeID}-kerb-${i}`, line: kerb.line, assumed: kerb.assumed, construction: nodeBuilding(j.nodeID) }))),
            // round turning heads, from one kerb of the road to the other
            ...shownHeads.flatMap(h => h.kerbs.map((kerb, i) => ({ key: `${h.nodeID}-head-kerb-${i}`, line: kerb.line, assumed: kerb.assumed, construction: nodeBuilding(h.nodeID) })))
        ];
        const kerbs = group('kerbs').selectAll<SVGPathElement, typeof kerbData[number]>('path')
            .data(kerbData, d => d.key);
        kerbs.exit().remove();
        kerbs.enter().append('path')
            .merge(kerbs)
            .each(attrChanged('class', d => ('edgeClass' in d && d.edgeClass ? d.edgeClass : 'kerb') + (d.assumed ? ' assumed' : '') +
                ('construction' in d && d.construction ? ' construction' : '')))
            .each(attrChanged('d', d => path(d.line, false)));


        /* no-waiting lines along the kerb, as painted in the UK: double or single yellow, red for no stopping */
        // (a single line is one stroke; a double one is a wide stroke with a dark gap down its middle, so the two lines
        // stay apart at every zoom)
        joinPaths(group('kerb-markings'), kerbMarkingData(markings, kerbPieces.filter(piece => !building(piece)), path), d => d.key, d => d.cls, d => d.d);


        /* active traffic management */
        drawManaged(group, marked, tagsOf, path, projection, markings);

        /* street parking's badges: what it costs, how long you may stay, its zone, what it is kept for */
        drawBadges(group('parking-badges'), parkingBadgeData(labels, shown, parking, tagsOf, projection), 'parking-badge');


        /* structures: bridge parapets, tunnel walls, cutting and embankment slopes, fords */
        const structures: StructureShape[] = [
            ...shown.filter(piece => !inArea.has(piece)).flatMap(piece => {
                const tags = tagsOf(piece.wayID);
                const outer = (side: 'left' | 'right') => {
                    const strips = piece.roadside.filter(strip => strip.side === side);
                    return strips.length ? ringEdges(strips[strips.length - 1].polygon)[1] : piece.boundaries[side === 'left' ? 0 : piece.boundaries.length - 1];
                };
                return edgeStructures(pieceKey(piece), piece.wayID, tags, outer('left'), outer('right'), piece.carriageway);
            }),
            ...street.paths.filter(p => p.kind !== 'crossing').flatMap(p => {
                const [left, right] = ringEdges(p.polygon);
                return edgeStructures(p.id, p.id, tagsOf(p.id), left, right, p.polygon);
            })
        ];
        joinPaths(group('structures'), structures, d => d.key,
            d => `structure structure-${d.kind}` + (d.variant ? ` ${d.variant}` : ''), d => path(d.points, d.closed));
        _layer.selectAll<SVGPathElement, { key: string }>('g.lanes-paths path.street-path, g.lanes-paths-over path.street-path')
            .each(classChanged('lanes-covered', d => !!d && isCovered(tagsOf(d.key))))
            // (and paths, for a bicycle, by their access in the Routing tool)
            .each(function(d) {
                const names = d && routing.active() ? accessClassNames(laneAccess(tagsOf(d.key), routing.profile())).trim().split(' ').filter(Boolean) : [];
                for (const name of [...this.classList].filter(c => c.startsWith('access-') && !names.includes(c))) this.classList.remove(name);
                for (const name of names) this.classList.add(name);
            });


        /* turn arrows */
        const screenMark = (mark: LaneMark) => {
            const p = projection(mark.loc);
            const q = projection(mark.ahead);
            const pxPerMetre = Math.hypot(q[0] - p[0], q[1] - p[1]);
            const angle = Math.atan2(q[1] - p[1], q[0] - p[0]) * 180 / Math.PI;
            return { p, pxPerMetre, angle };
        };
        // (also on the short links inside a merged junction, which are drawn only as guide lines: their turn lanes'
        // arrows go over the junction box, or a lane there would show no arrow at all)
        const channelledWays = new Set(channelled.map(piece => piece.wayID));
        const innerArrows = [...innerPieces].filter(piece => !channelledWays.has(piece.wayID) && !building(piece));
        const arrowData = !markings ? [] : [...marked, ...innerArrows].flatMap(piece => piece.arrows.flatMap((mark, m) => {
            const lane = piece.layout.lanes[mark.lane];
            const { p, pxPerMetre, angle } = screenMark(mark);
            // arrows are drawn in a 24 unit tall box pointing up; size them to the lane
            const k = Math.min(lane.width * 1.4, 5) * pxPerMetre / 24;
            return parseTurn(lane.turn).map(value => {
                const symbol = turnArrowSymbol(value, piece.layout.model.driveSide);
                return {
                    key: `${pieceKey(piece)}-${m}-${value}`,
                    href: symbol ? `#${symbol.id}` : '',
                    transform: `translate(${p[0].toFixed(1)},${p[1].toFixed(1)}) rotate(${(angle + 90).toFixed(1)}) scale(${(symbol?.mirror ? -k : k).toFixed(3)},${k.toFixed(3)})`
                };
            }).filter(d => d.href);
        }));
        // one-way roads: small direction arrows, about 2 m long (turn arrows are up to 5 m)
        const travelData = !markings ? [] : marked.flatMap(piece => piece.travel.map((mark, m) => {
            const lane = piece.layout.lanes[mark.lane];
            const { p, pxPerMetre, angle } = screenMark(mark);
            const k = Math.min(lane.width * 0.55, 2) * pxPerMetre / 20;
            return {
                key: `${pieceKey(piece)}-t${m}`,
                href: '#lanes-arrow-travel',
                transform: `translate(${p[0].toFixed(1)},${p[1].toFixed(1)}) rotate(${(angle + 90).toFixed(1)}) scale(${k.toFixed(3)})`
            };
        }));
        arrowData.push(...travelData);

        /* symbols painted along lanes and strips: cycle symbols, sharrows, BUS LANE, a bus bay's BUS STOP box */
        const painted = laneSymbols(marked.filter(() => markings), tagsOf, graph, ukMarkings);
        drawLaneSymbols(group('lane-symbols'), group('lane-boxes'), painted.symbols, painted.boxes, projection);
        const arrows = group('arrows').selectAll<SVGUseElement, typeof arrowData[number]>('use')
            .data(arrowData, d => d.key);
        arrows.exit().remove();
        arrows.enter().append('use')
            .merge(arrows)
            .each(attrChanged('class', d => (d.href === '#lanes-arrow-travel' ? 'travel-arrow' : 'turn-arrow')))
            .each(attrChanged('href', d => d.href))
            .each(attrChanged('transform', d => d.transform));


        /* labels: destination and speed */
        const labelData = !labels ? [] : shown.flatMap(piece => piece.labels.map(mark => {
            const lane = piece.layout.lanes[mark.lane];
            const { text, sign } = laneLabel(piece, lane, tagsOf(piece.wayID));
            const { p, pxPerMetre, angle } = screenMark(mark);
            // keep text upright: read along the lane, never upside down
            let rotation = angle;
            if (rotation > 90) rotation -= 180;
            if (rotation < -90) rotation += 180;
            return {
                key: `${pieceKey(piece)}-${mark.lane}`,
                text,
                sign,
                size: Math.max(9, Math.min(13, lane.width * pxPerMetre * 0.4)),
                transform: `translate(${p[0].toFixed(1)},${p[1].toFixed(1)}) rotate(${rotation.toFixed(1)})`
            };
        }).filter(d => d.text));
        const texts = group('labels').selectAll<SVGTextElement, typeof labelData[number]>('text')
            .data(labelData, d => d.key);
        texts.exit().remove();
        texts.enter().append('text')
            .attr('text-anchor', 'middle')
            .attr('dominant-baseline', 'central')
            .merge(texts)
            .each(attrChanged('class', d => 'lane-label' + (d.sign ? ` sign-${d.sign}` : '')))
            .attr('font-size', d => d.size.toFixed(1))
            .each(attrChanged('transform', d => d.transform))
            .text(d => d.text);


        /* lane connections from type=connectivity relations */
        // and guide lines carrying lanes through the junction box
        // a short road inside a merged junction: its lane edges carry on through the box as guide lines
        const innerGuides = [...innerPieces].filter(piece => !replaced.has(piece)).flatMap(piece => piece.boundaries.slice(1, -1).map((line, i) => ({
            key: `${pieceKey(piece)}-inner-${i}`, nodeID: piece.fromNode, kind: 'guide' as const, optional: false, line
        })));
        // and where a road's lane lines stop at a junction box, they carry on through it as guide lines
        const lengthOf = (line: Vec2[]) => line.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - line[i][0], p[1] - line[i][1]), 0);
        // (not into a turning head: there the lane lines simply end)
        const headNodes = new Set(heads.map(h => h.nodeID));
        const guidedPieces = shown.filter(piece => !headNodes.has(piece.fromNode) && !headNodes.has(piece.toNode));
        const stoppedGuides = guidedPieces.flatMap(piece => piece.boundaries.slice(1, -1).flatMap((line, i) => {
            const painted = piece.lines[i + 1];
            if (painted.length && lengthOf(painted) > lengthOf(line) * 0.98) return [];
            return [{ key: `${pieceKey(piece)}-through-${i}`, nodeID: piece.fromNode, kind: 'guide' as const, optional: false, line }];
        }));
        // lanes connected by a connectivity relation get guide lines along their edges like any others; the
        // blue line from lane centre to lane centre shows with one of their roads selected (the Connectivity tool
        // draws every connection itself)
        const connectionLines = connections.filter(c => c.kind !== 'relation' ||
            (!connectivity.active() && (c.ways ?? []).some(id => selected.has(id as osmWay['id']))));
        const guideLines = [...connectionLines, ...innerGuides, ...stoppedGuides].filter(d => d.kind === 'relation' || clearOfIslands(d.line));
        joinPaths(group('connectivity'), markings ? guideLines : [], d => d.key,
            d => (d.kind === 'relation' ? 'connectivity-curve' : 'junction-guide') + (d.optional ? ' optional' : '') +
                ('inferred' in d && d.inferred ? ' inferred' : ''),
            d => path(d.line, false));


        /* very short roads (slivers between junctions): an outline and a marker so they can be seen and clicked */
        // (not the links inside a merged junction: they are drawn as guide lines, and stay clickable)
        const shortData = !markings ? [] : pieces.filter(piece => piece.short && !innerPieces.has(piece));
        joinPaths(group('short'), shortData, pieceKey,
            d => 'short-way' + (selected.has(d.wayID) ? ' selected' : ''), d => path(d.carriageway, true));
        drawShortTargets(group('short-targets'), shortData, selected);

        /* selected lanes */
        const chosen = state.selected();
        const selectionData = !chosen ? [] : pieces.filter(piece => piece.wayID === chosen.wayID).flatMap(piece =>
            piece.layout.lanes
                .map((lane, i) => ({ lane, i, key: `${pieceKey(piece)}-${i}`, polygon: piece.lanes[i] }))
                .filter(d => state.isSelected(chosen.wayID, d.lane.ref)));
        const highlights = group('selection').selectAll<SVGPathElement, typeof selectionData[number]>('path')
            .data(selectionData, d => d.key);
        highlights.exit().remove();
        highlights.enter().append('path')
            .each(attrChanged('class', 'lane-selected'))
            .merge(highlights)
            .each(attrChanged('d', d => path(d.polygon, true)));


        /* the Routing tool's routes */
        _pieces = pieces;
        // (along the links drawn in a junction holding islands; the other inner links' runs are curved across)
        _routePieces = [...pieces.filter(piece => !replaced.has(piece)), ...channelled];
        _routeInner = new Set([...innerPieces].filter(piece => !replaced.has(piece)));
        _routeVisuals = _geometry.roads.visuals;
        _routeTurns = _geometry.roads.turns;
        drawRoutes(group('routes'), context, _routePieces, loc => projection(loc) as Vec2, _routeInner, _routeVisuals, _routeTurns);
        drawConnectivity(group('lane-links'), context, pieces, loc => projection(loc) as Vec2);

        /* click targets: lanes and shoulders wherever lanes are drawn, dividers of the selected road from the editing zoom */
        drawTargets(group('targets'), group('divider-targets'), [...pieces.filter(piece => !replaced.has(piece)), ...channelled], markings, selected);
        // the + at each kerb of the selected road, for the roadside menu
        drawRoadsideAdd(addLayer(), shown, selected, markings);
        // mini-roundabouts and turning heads select their node
        drawEntityTargets(group('node-targets'), [
            ...street.surfaces.map(surface => ({ key: surface.key, entityID: surface.nodeID, d: path(surface.points, true) })),
            ...heads.map(head => ({ key: head.nodeID, entityID: head.nodeID, d: head.polygons.map(ring => path(ring, true)).join('') }))
        ]);
        // a car park or parking space is selected anywhere on its surface, not only on its edge as an iD area is
        // (under every other target, so the roads, lanes and points on it stay clickable)
        // and so is a mapped highway area (area:highway=*) that isn't a road's own carriageway: a junction, a pavement,
        // hatching, a crossing
        drawEntityTargets(group('surface-targets'), [
            ...parkingSpaces.carParks, ...parkingSpaces.spaces,
            ...street.areas.filter(area => !areaRoads.has(area.id))
        ].map(shape => ({ key: shape.id, entityID: shape.id, d: path(shape.polygon, true) })));
        // a road's carriageway area selects the road (under the lanes, so roads crossing it stay clickable)
        drawEntityTargets(group('area-targets'), roadAreas.filter(area => areaRoads.has(area.id))
            .map(area => ({ key: area.id, entityID: areaRoads.get(area.id)!, d: path(area.polygon, true) })));


        /* mark iD's own drawing of what is drawn here: road lines are thinned, and the
           "hide iD's lines and points" setting hides all of it (their touch targets stay clickable) */
        const drawn = new Set<string>(pieces.map(piece => piece.wayID));
        const drawnWays = new Set<string>(drawn);
        for (const p of street.paths) drawnWays.add(p.id);
        for (const a of street.areas) drawnWays.add(a.id);
        for (const k of street.kerbs) drawnWays.add(k.id);
        for (const b of street.barriers) drawnWays.add(b.id);
        for (const p of parking) drawnWays.add(p.id);
        const markingIDs = roadMarkingIDs(roadMarkings);
        markingIDs.ways.forEach(id => drawnWays.add(id));
        // street furniture drawn on its own
        const furniture = street.symbols.flatMap(symbol => (symbol.nodeID ? [symbol.nodeID] : []));
        const drawnNodes = new Set<string>([...[...street.markings, ...street.surfaces, ...signData.signs, ...junctionData].map(m => m.nodeID), ...furniture]);
        for (const gantry of signData.gantries) drawnWays.add(gantry.id);
        for (const track of tracks) drawnWays.add(track.id);
        for (const space of [...parkingSpaces.spaces, ...parkingSpaces.carParks]) drawnWays.add(space.id);
        for (const shape of [...rail.ground, ...rail.trackside, ...rail.overRoad, ...rail.symbols]) (shape.id.startsWith('n') ? drawnNodes : drawnWays).add(shape.id);
        markingIDs.nodes.forEach(id => drawnNodes.add(id));
        const waterIDs = drawnWater(water);
        waterIDs.ways.forEach(id => drawnWays.add(id));
        waterIDs.nodes.forEach(id => drawnNodes.add(id));
        for (const shape of _geometry.works) if (shape.kind !== 'cone') drawnWays.add(shape.id);
        // the nodes drawn here as what they are (markings, signs, railway equipment…), whose icons iD need not draw too
        const renderedNodes = new Set<string>([...[...street.markings, ...street.surfaces, ...signData.signs].map(m => m.nodeID), ...furniture]);
        for (const shape of [...rail.ground, ...rail.trackside, ...rail.overRoad, ...rail.symbols]) if (shape.id.startsWith('n')) renderedNodes.add(shape.id);
        markingIDs.nodes.forEach(id => renderedNodes.add(id));
        waterIDs.nodes.forEach(id => renderedNodes.add(id));
        for (const id of drawnWays) {
            const way = graph.hasEntity(id as osmWay['id']) as osmWay | undefined;
            if (way?.type === 'way') way.nodes.forEach(n => drawnNodes.add(n));
        }
        // brands' logos from Wikidata, from the zoom iD shows points at, over everything else on the map
        const logos = drawBrandLogos(logoLayer(), visible, graph, projection, settings.showLogos() && zoom >= 17);
        // the areas drawn here as a surface (car parks, parking spaces, highway areas, islands): iD's fill is not needed
        const filledAreas = new Set<string>([...parkingSpaces.carParks, ...parkingSpaces.spaces, ...street.areas, ...water.areas,
            ..._geometry.works.filter(shape => shape.kind === 'site')].map(area => area.id));
        _filledAreas = filledAreas;
        _drawnWays = drawnWays;
        _marked = { drawn, drawnWays, drawnNodes, renderedNodes, filledAreas, spaces: new Set(parkingSpaces.spaces.map(space => space.id)), logos };
        markIdFeatures();
    }


    /**
     * Marks iD's own drawing of what the lanes layer draws: road lines are thinned, and the "hide iD's lines and
     * points" setting hides all of it. Run after every draw of iD's, which can add elements without the lanes changing.
     */
    function markIdFeatures() {
        if (!_marked) return;
        const { drawn, drawnWays, drawnNodes, renderedNodes, filledAreas, spaces, logos } = _marked;
        const graph = context.graph();
        const surface = context.surface();
        // (iD draws lines below ground, like tunnels and cuttings, in its `covered` group rather than `lines`)
        surface.selectAll<SVGPathElement, { id: string }>('.layer-osm path.line')
            .each(classChanged('lanes-drawn', d => !!d && drawn.has(d.id)))
            .each(classChanged('lanes-drawn-feature', d => !!d && drawnWays.has(d.id)));
        surface.selectAll<SVGPathElement, { id: string }>('.layer-osm.areas path')
            .each(classChanged('lanes-drawn-feature', d => !!d && drawnWays.has(d.id)))
            // iD's fill along the edge of an area drawn here would lie over the roads beside it (a car park's over the
            // road round it): Lane Studio's own surface is shown, and selects the area anywhere on it
            .each(classChanged('lanes-filled-area', d => !!d && filledAreas.has(d.id)));
        surface.selectAll<SVGGElement, OsmEntity>('.layer-osm .vertices g.vertex, .layer-osm .points g.point')
            .each(classChanged('lanes-drawn-feature', d => !!d && drawnNodes.has(d.id)))
            // a node drawn here as what it is (a buffer stop, a sign, a crossing) is not drawn by iD as well: its marker,
            // icon and direction cone go, keeping the shadow iD shows when it is hovered or selected
            .each(classChanged('lanes-rendered-node', d => !!d && renderedNodes.has(d.id)))
            // street-side parking mapped as a point on a road is already shown by the road's parking strip
            .each(classChanged('lanes-redundant', d => !!d && isStreetParking(d.tags) && graph.parentWays(d).some(isLaneRoad)));
        // a parking space drawn here shows its kind by its colour and symbol, so iD's icon in its middle goes
        surface.selectAll<SVGUseElement, { entity: OsmEntity }>('.layer-osm.labels use.areaicon, .layer-osm.labels use.areaicon-halo')
            .each(classChanged('lanes-redundant', d => !!d?.entity && (spaces.has(d.entity.id) || logos.has(d.entity.id))));
        // a point drawn as its brand's logo: the logo stands in for iD's marker
        surface.selectAll<SVGGElement, OsmEntity>('.layer-osm .points g.point')
            .each(classChanged('lanes-logo-feature', d => !!d && logos.has(d.id)));
        // iD's one-way markers on the way line are replaced by arrows on the lanes themselves
        surface.selectAll<SVGPathElement, { id: string }>('.layer-osm .onewaygroup path')
            .each(classChanged('lanes-drawn-oneway', d => !!d && drawn.has(d.id)));
        // and iD's cutting and embankment triangles by the slopes drawn beside them
        surface.selectAll<SVGPathElement, { id: string }>('.layer-osm .sidedgroup path')
            .each(classChanged('lanes-drawn-oneway', d => !!d && drawnWays.has(d.id)));
    }


    interface ShoulderTarget {
        key: string;
        /** read by iD's select and hover behaviours, so clicking a shoulder selects its road */
        properties: { entity: osmWay };
        wayID: osmWay['id'];
        side: 'left' | 'right';
        d: string;
    }

    interface LaneTarget {
        key: string;
        /** read by iD's select and hover behaviours, so clicking a lane selects its road */
        properties: { entity: osmWay };
        wayID: osmWay['id'];
        ref: LaneRef;
        /** the node indexes the lane runs between, in the order it is driven */
        routeFrom: number;
        routeTo: number;
        d: string;
    }

    interface DividerTarget extends Omit<LaneTarget, 'ref' | 'routeFrom' | 'routeTo'> {
        /** boundary index left to right along the way: 0 is the left kerb */
        k: number;
        /** false for the kerbs, which only the Width tool uses */
        clickable: boolean;
        /** the centre line between the two directions: a click lets the traffic on the side clicked overtake, or not */
        centre: boolean;
        direction: LaneDirection;
        /** the lane on the divider's left, as seen by that direction's drivers */
        leftIndex: number;
    }


    /** Applies the Paint tool's value to one lane, as one undo step */
    function paintLane(d: LaneTarget) {
        const paint = actionPaintLane(context.graph(), d.wayID, d.ref, tools.paint());
        if (paint) context.perform(paint.action, paint.annotation);
    }


    /** Marking tool: puts a crossing, stop sign, … on the road where it was clicked, then selects it */
    function placeMarking(event: MouseEvent, d: LaneTarget) {
        const type = tools.marking();
        if (type === 'none') return;
        const loc = context.projection.invert(context.map().mouse(event));
        const { action, nodeID } = actionAddMarking(d.wayID, loc, type, context.graph());
        context.perform(action, t('_lanes.annotation.marking'));
        context.enter(modeSelect(context, [nodeID]));
    }


    /** Sign tool: puts a sign or camera beside the road, facing the traffic of the clicked lane, then selects it */
    function placeSign(event: MouseEvent, d: LaneTarget) {
        const loc = context.projection.invert(context.map().mouse(event));
        const travel = d.ref.direction === 'backward' ? 'backward' : 'forward';
        const { action, nodeID } = actionAddSign(d.wayID, loc, travel, tools.sign(), context.graph());
        context.perform(action, t('_lanes.annotation.sign'));
        context.enter(modeSelect(context, [nodeID]));
    }


    /**
     * Width tool: drags a lane line or kerb sideways. The lanes either side of a line trade width;
     * a kerb widens or narrows its outer lane. All lane widths are then written to `width:lanes`.
     */
    function dragWidth(event: PointerEvent, d: DividerTarget) {
        // (while the new engine draws lanes, Width works on its lanes: ui/width_on_map.ts)
        if (tools.tool() !== 'width' || laneEngineCanvasStats().layer === 'lanes') return;
        event.preventDefault();
        event.stopPropagation();   // keep iD from panning the map or changing the selection
        const node = event.currentTarget as SVGPathElement;
        node.setPointerCapture(event.pointerId);

        const graph = context.graph();
        const way = graph.entity(d.wayID) as osmWay;
        const layout = laneLayout(way, graph);
        if (layout.model.keys['width:lanes']?.readonly) return;
        const widths = layout.lanes.map(lane => lane.width);
        const total = layout.total;
        const n = widths.length;
        let started = false;

        const move = (e: PointerEvent) => {
            const loc = context.projection.invert(context.map().mouse(e));
            const at = offsetFromWay(way, graph, loc);
            const shift = layout.shiftStart + (layout.shiftEnd - layout.shiftStart) * (at.total ? at.along / at.total : 0);
            const p = at.offset - shift;
            const next = [...widths];
            if (d.k === 0) {
                next[0] = widths[0] + (-2 * p - total);           // the carriageway stays centred, so the kerb moves half as far
            } else if (d.k === n) {
                next[n - 1] = widths[n - 1] + (2 * p - total);
            } else {
                const delta = p - layout.edges[d.k];
                next[d.k - 1] = widths[d.k - 1] + delta;
                next[d.k] = widths[d.k] - delta;
            }
            if (next.some(w => w < 1)) return;
            const values = next.map(w => String(Math.round(w * 10) / 10));
            const action = actionChangeLanes(d.wayID, m => layout.lanes.reduce(
                (acc, lane, i) => setLaneValue(acc, lane.ref, 'width:lanes', values[i]), m));
            const annotation = t('_lanes.annotation.width');
            if (started) {
                context.replace(action, annotation);
            } else {
                context.perform(action, annotation);
                started = true;
            }
        };
        const end = () => {
            node.removeEventListener('pointermove', move);
            node.removeEventListener('pointerup', end);
            node.removeEventListener('pointercancel', end);
        };
        node.addEventListener('pointermove', move);
        node.addEventListener('pointerup', end);
        node.addEventListener('pointercancel', end);
    }


    function drawTargets(target: Selection, dividerTarget: Selection, pieces: RoadPiece[], editable: boolean, selected: Set<string>) {
        const graph = context.graph();
        const laneTargets: LaneTarget[] = pieces.flatMap(piece => {
            const entity = graph.hasEntity(piece.wayID) as osmWay | undefined;
            if (!entity) return [];
            // the stretch of road the piece runs, in the order its lanes are driven (for the Routing tool)
            const nodes = entity.nodes as string[];
            const start = piece.atWayStart ? 0 : nodes.indexOf(piece.fromNode);
            const end = piece.atWayEnd ? nodes.length - 1 : nodes.indexOf(piece.toNode, start + 1);
            return piece.layout.lanes.map((lane, i) => ({
                key: `${pieceKey(piece)}-${i}`,
                properties: { entity },
                wayID: piece.wayID,
                ref: lane.ref,
                routeFrom: lane.ref.direction === 'backward' ? end : start,
                routeTo: lane.ref.direction === 'backward' ? start : end,
                d: path(piece.lanes[i], true)
            }));
        });

        // clicks on lanes and shoulders select only while browsing or selecting, not mid-drawing
        const selectingMode = () => ['browse', 'select'].includes(context.mode()?.id ?? '');
        const lanes = target.selectAll<SVGPathElement, LaneTarget>('path.lane-target')
            .data(laneTargets, d => d.key);
        lanes.exit().remove();
        lanes.enter().append('path')
            .each(attrChanged('class', 'lane-target'))
            .on('click.lanes', (event: MouseEvent, d: LaneTarget) => {
                // the Routing tool edits nothing: it pins the routes itself
                // (nor do the Speed Limit and Connectivity tools: they set limits and connect lanes themselves)
                if (routing.active() || speed.active() || connectivity.active()) return;
                if (tools.tool() === 'paint') {
                    paintLane(d);
                    return;
                }
                if (tools.tool() === 'marking') {
                    placeMarking(event, d);
                    return;
                }
                if (tools.tool() === 'sign') {
                    placeSign(event, d);
                    return;
                }
                // while drawing a line or area (or in any other mode), the click is iD's: it adds a point
                if (!selectingMode()) return;
                const ids = context.selectedIDs();
                if (event.shiftKey) {
                    // iD's select behaviour toggles the road on shift-click; lanes add to the selection instead
                    if (ids.length !== 1 || ids[0] !== d.wayID) context.enter(modeSelect(context, [d.wayID]));
                    state.toggle(d.wayID, d.ref);
                } else if (ids.length === 1 && ids[0] === d.wayID) {
                    state.select(d.wayID, [d.ref]);
                }
            })
            .merge(lanes)
            .each(attrChanged('d', d => d.d));

        // hard shoulders: a click selects the road and opens the shoulder in the sidebar
        const shoulderTargets: ShoulderTarget[] = pieces.flatMap(piece => {
            const entity = graph.hasEntity(piece.wayID) as osmWay | undefined;
            if (!entity) return [];
            return piece.roadside.filter(strip => strip.kind === 'shoulder').map(strip => ({
                key: `${pieceKey(piece)}-shoulder-${strip.side}`,
                properties: { entity },
                wayID: piece.wayID,
                side: strip.side,
                d: path(strip.polygon, true)
            }));
        });
        const shoulders = target.selectAll<SVGPathElement, ShoulderTarget>('path.shoulder-target')
            .data(shoulderTargets, d => d.key);
        shoulders.exit().remove();
        shoulders.enter().append('path')
            .each(attrChanged('class', 'shoulder-target'))
            .on('click.lanes', (_event: MouseEvent, d: ShoulderTarget) => {
                // as on a lane: while drawing, the click is iD's
                if (tools.tool() !== 'select' || !selectingMode()) return;
                const ids = context.selectedIDs();
                if (ids.length !== 1 || ids[0] !== d.wayID) context.enter(modeSelect(context, [d.wayID]));
                state.selectShoulder(d.wayID, d.side);
            })
            .merge(shoulders)
            .each(attrChanged('d', d => d.d));

        // the rounded end of a road: hovering and clicking it hover and select the road, as its lanes do
        const capTargets = pieces.flatMap(piece => {
            const entity = graph.hasEntity(piece.wayID) as osmWay | undefined;
            if (!entity) return [];
            return (piece.caps ?? []).map((cap, i) => ({ key: `${pieceKey(piece)}-cap-${i}`, properties: { entity }, d: path(cap, true) }));
        });
        const caps = target.selectAll<SVGPathElement, typeof capTargets[number]>('path.cap-target')
            .data(capTargets, d => d.key);
        caps.exit().remove();
        caps.enter().append('path')
            .each(attrChanged('class', 'cap-target'))
            .merge(caps)
            .each(attrChanged('d', d => d.d));

        const widthTool = tools.tool() === 'width';
        const dividerTargets: DividerTarget[] = !editable ? [] : pieces.filter(piece => selected.has(piece.wayID)).flatMap(piece => {
            const entity = graph.hasEntity(piece.wayID) as osmWay | undefined;
            const lanesHere = piece.layout.lanes;
            if (!entity) return [];
            const result: DividerTarget[] = [];
            for (let k = 0; k <= lanesHere.length; k++) {
                const left = lanesHere[k - 1]?.ref;
                const right = lanesHere[k]?.ref;
                const clickable = !!left && !!right && left.direction === right.direction && piece.layout.markings;
                const centre = !!left && !!right && left.direction !== right.direction && left.direction !== 'both_ways' &&
                    right.direction !== 'both_ways' && piece.layout.markings;
                if (!clickable && !centre && !widthTool) continue;
                const direction = (left ?? right)!.direction;
                result.push({
                    key: `${pieceKey(piece)}-${k}`,
                    properties: { entity },
                    wayID: piece.wayID,
                    k,
                    clickable: clickable || centre,
                    centre,
                    direction,
                    // backward lanes run against the way, so their drivers' left is the way's right
                    leftIndex: left && right ? (direction === 'backward' ? right.index : left.index) : -1,
                    d: path(piece.boundaries[k], false)
                });
            }
            return result;
        });

        // dividers sit in a group above the lanes, so they win where they overlap
        const dividers = dividerTarget.selectAll<SVGPathElement, DividerTarget>('path.divider-target')
            .data(dividerTargets, d => d.key);
        dividers.exit().remove();
        dividers.enter().append('path')
            .on('pointerdown.lanes', dragWidth)
            .on('click.lanes', (event: MouseEvent, d: DividerTarget) => {
                if (tools.tool() !== 'select' || !d.clickable) return;
                const way = context.entity(d.wayID) as osmWay;
                if (d.centre) {
                    toggleOvertaking(event, way, d.k);
                    return;
                }
                if (parseLanes(way.tags).keys['change:lanes']?.readonly) return;
                context.perform(
                    actionChangeLanes(d.wayID, m => setDivider(m, d.direction, d.leftIndex, nextDivider(dividerAt(m, d.direction, d.leftIndex)))),
                    t('_lanes.annotation.change')
                );
            })
            .merge(dividers)
            .each(attrChanged('class', d => 'divider-target' + (d.clickable ? '' : ' width-only') + (d.centre ? ' centre-line-target' : '')))
            .each(attrChanged('d', d => d.d))
            .each(function(d) {
                // the centre line says what a click does
                const title = d3_select(this).selectAll('title').data(d.centre ? [t('_lanes.centre_line.click_tip')] : []);
                title.exit().remove();
                title.enter().append('title').merge(title as any).text(text => text);
            });
    }


    /**
     * A click on the centre line of the selected road: the traffic on the side clicked may overtake across it, or no
     * longer may (`overtaking:forward` or `overtaking:backward`), as one undo step
     */
    function toggleOvertaking(event: MouseEvent, way: osmWay, k: number) {
        const graph = context.graph();
        const layout = laneLayout(way, graph);
        const loc = context.projection.invert(context.map().mouse(event));
        const at = offsetFromWay(way, graph, loc);
        const shift = layout.shiftStart + (layout.shiftEnd - layout.shiftStart) * (at.total ? at.along / at.total : 0);
        const lane = at.offset - shift < layout.edges[k] ? layout.lanes[k - 1] : layout.lanes[k];
        const direction = lane?.ref.direction;
        if (direction !== 'forward' && direction !== 'backward') return;
        context.perform(actionChangeTags(way.id, withOvertaking(way.tags, direction, !overtakingBanned(way.tags, direction))),
            t('_lanes.annotation.overtaking'));
    }


    /**
     * The + at each kerb of the selected road, just outside its outermost strip, halfway along its longest stretch in
     * view: it opens the roadside menu for that side. Only with the Select tool, while the road is the one selected.
     */
    function drawRoadsideAdd(target: Selection, shownPieces: RoadPiece[], selected: Set<string>, show: boolean) {
        const graph = context.graph();
        const ids = [...selected];
        const editing = show && ids.length === 1 && context.mode()?.id === 'select' && tools.tool() === 'select' && !routing.active() && !speed.active();
        const longest = editing ? shownPieces.filter(piece => piece.wayID === ids[0]).sort((a, b) => b.length - a.length)[0] : undefined;
        const way = longest ? graph.hasEntity(longest.wayID) as osmWay | undefined : undefined;
        const data = !longest || !way ? [] : (['left', 'right'] as const).flatMap(side => {
            const strips = longest.roadside.filter(strip => strip.side === side);
            const outer = strips.length ? ringEdges(strips[strips.length - 1].polygon)[1] : longest.boundaries[side === 'left' ? 0 : longest.boundaries.length - 1];
            if (outer.length < 2) return [];
            const frame = metricFrame(outer[0]);
            const metres = outer.map(frame.toMetres);
            const middle = pointAlong(metres, polylineLength(metres) / 2);
            const p = projection(frame.toLoc(middle.point));
            const q = projection(frame.toLoc([middle.point[0] + middle.direction[0], middle.point[1] + middle.direction[1]]));
            const dx = q[0] - p[0];
            const dy = q[1] - p[1];
            const length = Math.hypot(dx, dy) || 1;
            // outwards on the screen: the left of the way's direction for its left side (the screen's y runs down)
            const nx = (side === 'left' ? dy : -dy) / length;
            const ny = (side === 'left' ? -dx : dx) / length;
            return [{ key: `${way.id}-${side}`, wayID: way.id, side, x: p[0] + nx * 18, y: p[1] + ny * 18 }];
        });
        const open = (event: Event, d: typeof data[number]) => {
            event.preventDefault();
            event.stopPropagation();
            const rect = (event.currentTarget as Element).getBoundingClientRect();
            openRoadsideMenu(context, { wayID: d.wayID, side: d.side, at: [rect.right, rect.top + rect.height / 2] });
        };
        const buttons = target.selectAll<SVGGElement, typeof data[number]>('g.roadside-add-button').data(data, d => d.key);
        buttons.exit().remove();
        const enter = buttons.enter().append('g')
            .attr('class', 'roadside-add-button')
            .attr('role', 'button')
            .attr('tabindex', 0)
            .attr('aria-label', t('_lanes.add_menu.plus_tip'))
            // (iD's map would take the press as panning or as a click on empty map)
            .on('pointerdown.lanes', (event: PointerEvent) => event.stopPropagation())
            .on('mousedown.lanes', (event: MouseEvent) => event.stopPropagation())
            .on('click.lanes', open)
            .on('keydown.lanes', (event: KeyboardEvent, d) => {
                if (event.key === 'Enter' || event.key === ' ') open(event, d);
            });
        enter.append('title').text(t('_lanes.add_menu.plus_tip'));
        enter.append('circle').attr('r', 11);
        enter.append('path').attr('d', 'M-5.5 0H5.5M0 -5.5V5.5');
        enter.merge(buttons)
            .each(attrChanged('transform', d => `translate(${d.x.toFixed(1)},${d.y.toFixed(1)})`));
    }


    /**
     * Click targets that select a feature: mini-roundabout and turning head surfaces select their node,
     * a road's carriageway area its road (iD's select and hover behaviours read `properties.entity`)
     */
    function drawEntityTargets(target: Selection, shapes: { key: string; entityID: string; d: string }[]) {
        const graph = context.graph();
        const data = shapes.flatMap(shape => {
            const entity = graph.hasEntity(shape.entityID as NodeId);
            return entity ? [{ key: shape.key, properties: { entity }, d: shape.d }] : [];
        });
        const targets = target.selectAll<SVGPathElement, typeof data[number]>('path.entity-target')
            .data(data, d => d.key);
        targets.exit().remove();
        targets.enter().append('path')
            .each(attrChanged('class', 'entity-target'))
            .merge(targets)
            .each(attrChanged('d', d => d.d));
    }


    /** A marker in the middle of each short road, clickable to select it */
    function drawShortTargets(target: Selection, shortPieces: RoadPiece[], selected: Set<string>) {
        const graph = context.graph();
        const data = shortPieces.flatMap(piece => {
            const entity = graph.hasEntity(piece.wayID) as osmWay | undefined;
            if (!entity) return [];
            const p = projection(piece.middle);
            return [{ key: pieceKey(piece), properties: { entity }, wayID: piece.wayID, p }];
        });
        const markers = target.selectAll<SVGCircleElement, typeof data[number]>('circle.short-way-marker')
            .data(data, d => d.key);
        markers.exit().remove();
        markers.enter().append('circle')
            .each(attrChanged('r', 7))
            .merge(markers)
            .each(attrChanged('class', d => 'short-way-marker' + (selected.has(d.wayID) ? ' selected' : '')))
            .each(attrChanged('cx', d => d.p[0].toFixed(1)))
            .each(attrChanged('cy', d => d.p[1].toFixed(1)));
    }


    /**
     * Lanes are drawn as the first child of iD's own `osm` data layer, so they sit under iD's ways,
     * nodes and touch targets and fade with it. (iD binds its layer groups by position,
     * so a layer group of our own cannot be moved below the others.)
     */
    function host(): Selection {
        const surface = context.surface();
        if (!surface) return d3_select<SVGGElement, unknown>(null!) as Selection;
        const osm = surface.select<SVGGElement>('.data-layer.osm');
        if (osm.empty()) return osm as Selection;
        let g = osm.select<SVGGElement>(':scope > g.lanes-layer');
        if (g.empty()) {
            g = osm.insert<SVGGElement>('g', ':first-child').each(attrChanged('class', 'lanes-layer'));
            g.append('defs').each(attrChanged('class', 'lanes-defs')).call(svgLaneDefs);
        }
        return g as Selection;
    }


    // the registered layer only triggers a draw; its own group stays empty
    function drawLanes() {
        draw();
    }

    // iD redraws edited features without redrawing layers, so follow map draws (those that change anything)
    context.map().on('drawn.lanes', drawWhenChanged);
    state.on('change.layer', draw);
    // logos as they arrive from Wikidata, and when they are turned on or off
    onBrandLogos('change.layer', () => { if (_enabled) draw(); });
    settings.on('change.layer', draw);
    state.on('corridor.layer', draw);
    tools.on('change.layer', draw);
    speed.on('change.layer', draw);
    // the Connectivity tool's lines: turning it on or off redraws the lanes (relation lines give way to its own),
    // picking or pointing at a lane only its lines
    let _connecting = false;
    connectivity.on('change.layer', () => {
        if (connectivity.active() !== _connecting) {
            _connecting = connectivity.active();
            draw();
        } else if (!_layer.empty()) {
            drawConnectivity(_layer.select<SVGGElement>('g.lanes-lane-links'), context, _pieces, loc => projection(loc) as Vec2);
        }
    });
    // the Routing tool finds the lane under the pointer from the pieces drawn
    routing.setLaneLocator((point, wayID) => laneUnder(_pieces, context.graph(), loc => projection(loc) as Vec2, point, wayID ? Infinity : 8, wayID));
    // the routes follow the pointer: only they are redrawn
    // (the roads are coloured by access for the vehicle picked: turning the tool on or off, or picking another vehicle,
    // redraws them; the pointer moving redraws only the routes)
    let _routeColours = '';
    routing.on('change.layer', () => {
        const colours = routing.active() ? routing.profile() : '';
        if (colours !== _routeColours) {
            _routeColours = colours;
            draw();
        }
        if (!_layer.empty()) {
            drawRoutes(_layer.select<SVGGElement>('g.lanes-routes'), context, _routePieces, loc => projection(loc) as Vec2, _routeInner, _routeVisuals, _routeTurns);
        }
    });

    drawLanes.enabled = function(val?: boolean) {
        if (!arguments.length) return _enabled;
        _enabled = !!val;
        draw();
        return drawLanes;
    };

    drawLanes.redraw = draw;

    return drawLanes;
}
