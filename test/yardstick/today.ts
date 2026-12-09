/*
 * Today's engine as the yardstick sees it: roadGeometry and streetGeometry worked out as the lanes layer does
 * (svg/lanes.ts), turned into a Drawing. Its turns go node by node, so a movement through a junction of several nodes
 * is chained along the short links inside it.
 */
import { isLaneRoad } from '../../modules/lanes/core/roads';
import { isLanePart, roadGeometry, type CarriagewayArea, type LaneTurn, type PartArea, type RoadPiece } from '../../modules/lanes/geometry/road_geometry';
import { isCarriagewayArea, streetGeometry } from '../../modules/lanes/geometry/street';
import { isTrafficIsland } from '../../modules/lanes/model/street_features';
import { parseTurn } from '../../modules/lanes/model/values';
import type { Drawing, DrawnMovement, DrawnRoad, Travel, Vec } from './drawing';
import { metresFrom } from './drawing';

/** one test junction's OpenStreetMap data, as the fixtures keep it */
export interface Fixture {
    nodes: Record<string, { loc: [number, number]; tags: Record<string, string> }>;
    ways: Record<string, { nodes: string[]; tags: Record<string, string> }>;
    relations: Record<string, { tags: Record<string, string>; members: { id: string; type: string; role: string }[] }>;
}

/**
 * An iD graph of a fixture's data, and its entities' ids. Ways and relations keep only the members fetched with them
 * (a relation reaching beyond the junction loses the rest, as iD has it before loading them). `hideTurns` leaves out
 * the tags that say where lanes go, so the engine has to guess (see truth.ts).
 */
export function graphOf(fixture: Fixture, { hideTurns = false } = {}): { graph: any; ids: string[] } {
    const has = (id: string) => !!(fixture.nodes[id] || fixture.ways[id] || fixture.relations[id]);
    // with the turn tags hidden: no turn:lanes (or turn, turn:forward…) on any way, and no connectivity relations
    const wayTags = (tags: Record<string, string>) => (hideTurns ? Object.fromEntries(Object.entries(tags).filter(([k]) => !TURN_KEY.test(k))) : tags);
    const nodes = Object.entries(fixture.nodes).map(([id, n]) => new iD.osmNode({ id, loc: n.loc, tags: n.tags } as any));
    const ways = Object.entries(fixture.ways)
        .map(([id, w]) => new iD.osmWay({ id, nodes: w.nodes.filter(has), tags: wayTags(w.tags) } as any))
        .filter((w: any) => w.nodes.length >= 2);
    const relations = Object.entries(fixture.relations)
        .filter(([, r]) => !(hideTurns && r.tags.type === 'connectivity'))
        .map(([id, r]) => new iD.osmRelation({ id, tags: r.tags, members: r.members.filter(m => has(m.id)) } as any));
    const all: any[] = [...nodes, ...ways, ...relations];
    return { graph: new iD.coreGraph(all), ids: all.map(e => e.id) };
}

const RING = /^(roundabout|circular)$/;
const TURN_KEY = /^turn(:|$)/;
const SIGN_KINDS = new Set(['stop_line', 'give_way_line', 'signal_line']);
const travelOf = (direction: string): Travel => (direction === 'forward' ? 'forward' : direction === 'backward' ? 'backward' : 'both');

/** Today's drawing of everything in a graph, in metres from `centre`, and how long working it out took */
export function todaysDrawing(graph: any, ids: string[], centre: [number, number]): { drawing: Drawing; ms: number } {
    const unique: any[] = ids.map(id => graph.hasEntity(id)).filter(Boolean);
    const ways = unique.filter(isLaneRoad);
    const carriagewayAreas = unique.filter(isCarriagewayArea) as CarriagewayArea[];
    const islands = unique.filter(e => e.type === 'way' && e.isClosed() && isTrafficIsland(e.tags));
    const parts = unique.filter(e => isLanePart(e) && !isLaneRoad(e)) as PartArea[];

    const start = performance.now();
    const roads = roadGeometry(ways, graph, carriagewayAreas, islands, parts);
    const street = streetGeometry(unique, graph, roads.visuals);
    const ms = performance.now() - start;

    const m = metresFrom(centre);
    const line = (points: number[][]) => points.map(p => m(p));
    const drawing: Drawing = { roads: [], junctions: [], movements: [], connectors: [], stopLines: [], nodes: new Map() };
    for (const e of unique) if (e.type === 'node') drawing.nodes.set(e.id, m(e.loc));

    const toRoad = (piece: RoadPiece, inJunction: boolean): DrawnRoad => ({
        id: roadId(piece, inJunction),
        way: piece.wayID,
        from: piece.fromNode,
        to: piece.toNode,
        nodes: centreOf(graph, piece),
        centre: centreOf(graph, piece).map(n => m(graph.entity(n).loc)),
        lanes: piece.lanes.map((polygon, k) => {
            const lane = piece.layout.lanes[k];
            return {
                ref: `${lane.ref.direction}:${lane.ref.index}`, travel: travelOf(lane.ref.direction), kind: lane.kind,
                turns: parseTurn(lane.turn ?? ''), polygon: line(polygon)
            };
        }),
        edges: piece.boundaries.map(line),
        paint: piece.lines.slice(1, -1).filter(l => l.length > 1).map(line),
        arrows: [...piece.arrows, ...piece.travel].map(a => ({ lane: a.lane, at: m(a.loc), ahead: m(a.ahead) })),
        inJunction,
        onRing: RING.test(graph.entity(piece.wayID).tags.junction ?? ''),
        middle: m(piece.middle)
    });
    const shown = roads.pieces.filter(piece => !roads.innerPieces.has(piece));
    drawing.roads.push(...shown.map(piece => toRoad(piece, false)), ...roads.channelled.map(piece => toRoad(piece, true)));

    // junctions: a node's box, or one box for a cluster of nodes (`cluster-n1-n2…`)
    const regionOf = new Map<string, string>();
    for (const junction of roads.junctions) {
        const nodes = junction.nodeID.startsWith('cluster-') ? junction.nodeID.slice(8).split('-') : [junction.nodeID];
        nodes.forEach(n => regionOf.set(n, junction.nodeID));
        drawing.junctions.push({ id: junction.nodeID, nodes, polygons: junction.polygons.map(line) });
    }

    drawing.movements = [...movements(roads.pieces, roads.innerPieces, roads.turns, regionOf, line), ...joinedLanes(drawing, regionOf)];
    drawing.connectors = roads.connections.map(c => line(c.line));
    drawing.stopLines = street.markings.filter(s => SIGN_KINDS.has(s.kind)).map(s => ({ id: s.key, node: s.nodeID, kind: s.kind, line: line(s.points) }));
    return { drawing, ms };
}

/**
 * Today's lanes that join up by themselves: where a road runs on through a junction without a gap, today's engine
 * draws no line from one lane to the next (it needs none), so a lane arriving whose end is where a lane on another road
 * starts (within 0.5 m) carries on into it
 */
function joinedLanes(drawing: Drawing, regionOf: Map<string, string>): DrawnMovement[] {
    const mid = (a: Vec, b: Vec): Vec => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const ends: { junction: string; road: DrawnRoad; lane: number; arriving: boolean; at: Vec }[] = [];
    for (const road of drawing.roads) {
        if (road.inJunction) continue;
        for (const [node, atEnd] of [[road.from, false], [road.to, true]] as const) {
            const junction = regionOf.get(node);
            if (!junction || regionOf.get(atEnd ? road.from : road.to) === junction) continue;
            road.lanes.forEach((lane, k) => {
                if (lane.travel === 'both' || !road.edges[k + 1]) return;
                const pick = (edge: Vec[]) => edge[atEnd ? edge.length - 1 : 0];
                ends.push({ junction, road, lane: k, arriving: (lane.travel === 'forward') === atEnd, at: mid(pick(road.edges[k]), pick(road.edges[k + 1])) });
            });
        }
    }
    const out: DrawnMovement[] = [];
    for (const a of ends.filter(e => e.arriving)) {
        for (const b of ends) {
            if (b.arriving || b.junction !== a.junction || b.road === a.road) continue;
            if (Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]) <= 0.5) {
                out.push({ junction: a.junction, from: { road: a.road.id, lane: a.lane }, to: { road: b.road.id, lane: b.lane }, line: [a.at, b.at] });
            }
        }
    }
    return out;
}

/** a piece's nodes along its way, from its first node to its last */
function centreOf(graph: any, piece: RoadPiece): string[] {
    const nodes: string[] = graph.entity(piece.wayID).nodes;
    const i = nodes.indexOf(piece.fromNode);
    let j = nodes.indexOf(piece.toNode, i + 1);
    if (j < 0) j = nodes.lastIndexOf(piece.toNode);   // a closed way's last node is its first
    return i >= 0 && j > i ? nodes.slice(i, j + 1) : [piece.fromNode, piece.toNode];
}

/** the part of a line between the points nearest two points, without its ends (they are the points themselves) */
function between(line: Vec[], a: Vec, b: Vec): Vec[] {
    const at = (p: Vec) => {
        let best = { d: Infinity, s: 0 };
        let walked = 0;
        for (let i = 1; i < line.length; i++) {
            const [u, v] = [line[i - 1], line[i]];
            const l = Math.hypot(v[0] - u[0], v[1] - u[1]);
            const t = l ? Math.max(0, Math.min(1, ((p[0] - u[0]) * (v[0] - u[0]) + (p[1] - u[1]) * (v[1] - u[1])) / (l * l))) : 0;
            const d = Math.hypot(u[0] + (v[0] - u[0]) * t - p[0], u[1] + (v[1] - u[1]) * t - p[1]);
            if (d < best.d) best = { d, s: walked + t * l };
            walked += l;
        }
        return best.s;
    };
    const [from, to] = [at(a), at(b)];
    const out: Vec[] = [];
    let walked = 0;
    for (let i = 0; i < line.length; i++) {
        if (i) walked += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
        if (walked > from && walked < to) out.push(line[i]);
    }
    return out;
}

const roadId = (piece: RoadPiece, inJunction = false) => `${piece.wayID}:${piece.index}${inJunction ? ':c' : ''}`;

/**
 * Movements through whole junctions: each turn from a lane on a road arriving, followed along the short links inside
 * a junction of several nodes until it leaves on a road (today's turns go from one node to the next)
 */
function movements(pieces: RoadPiece[], inner: Set<RoadPiece>, turns: LaneTurn[], regionOf: Map<string, string>,
    line: (points: number[][]) => Vec[]): DrawnMovement[] {
    const byWay = new Map<string, RoadPiece[]>();
    for (const piece of pieces) byWay.set(piece.wayID, [...(byWay.get(piece.wayID) ?? []), piece]);
    const turnsAt = new Map<string, LaneTurn[]>();
    for (const turn of turns) turnsAt.set(turn.nodeID, [...(turnsAt.get(turn.nodeID) ?? []), turn]);

    /** the piece of a lane's way at a node, arriving there (its traffic going towards the node) or leaving */
    const pieceAt = (lane: LaneTurn['from'], node: string, arriving: boolean) => {
        const options = (byWay.get(lane.wayID) ?? []).filter(p => p.fromNode === node || p.toNode === node);
        const towards = lane.direction === 'backward' ? !arriving : arriving;
        return options.find(p => (towards ? p.toNode : p.fromNode) === node) ?? options[0];
    };
    const laneIndex = (piece: RoadPiece, lane: LaneTurn['from']) =>
        piece.layout.lanes.findIndex(l => l.ref.direction === lane.direction && l.ref.index === lane.index);

    const out: DrawnMovement[] = [];
    const follow = (first: LaneTurn, turn: LaneTurn, points: Vec[], depth: number) => {
        const to = pieceAt(turn.to, turn.nodeID, false);
        if (!to) return;
        const path = [...points, ...line(turn.line)];
        if (inner.has(to) && depth < 6) {
            // on along the link to the node at its other end (down its lane's middle), and the turns from the same
            // lane there
            const forwards = to.fromNode === turn.nodeID;
            const next = forwards ? to.toNode : to.fromNode;
            const centre = line(to.centres[laneIndex(to, turn.to)] ?? []);
            const lane = forwards ? centre : centre.reverse();
            const onward = (turnsAt.get(next) ?? []).filter(t => t.from.wayID === turn.to.wayID && t.from.direction === turn.to.direction && t.from.index === turn.to.index);
            if (onward.length) {
                // (the part of the lane between where this turn ends and the next begins: both are trimmed back)
                onward.forEach(t => follow(first, t, [...path, ...between(lane, path[path.length - 1], line(t.line)[0])], depth + 1));
                return;
            }
        }
        const from = pieceAt(first.from, first.nodeID, true);
        out.push({
            junction: regionOf.get(first.nodeID) ?? first.nodeID,
            from: { road: roadId(from), lane: laneIndex(from, first.from) },
            to: { road: roadId(to), lane: laneIndex(to, turn.to) },
            line: path
        });
    };
    for (const turn of turns) {
        const from = pieceAt(turn.from, turn.nodeID, true);
        if (!from || inner.has(from)) continue;   // a turn from a link inside a junction carries on a movement begun before it
        follow(turn, turn, [], 0);
    }
    return out;
}
