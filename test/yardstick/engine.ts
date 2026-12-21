/*
 * The rework's engine as the yardstick sees it: its roads' lane sections turned into a Drawing, so the checks measure
 * them as they measure today's drawing, and (step 3c) its junctions: each region's surface, stop lines and a movement
 * along each connector. Check 2 leaves out the part between a road and its junction, as the phase 2 table compares
 * joins alone. The placement check is the plan's eleventh: the lanes lie within 0.1 m of where
 * placement puts them, at each end it fixes.
 */
import fs from 'node:fs';

import { lanePlace } from '../../modules/lanes/core/drive_side';
import { applyBatch, encodeBatch } from '../../modules/lanes/engine/encode';
import { parseTurn } from '../../modules/lanes/model/values';
import {
    arrowsHaveMovements, AT_THE_JOIN, clearJunctions, drivableMovements, foldedMovements, lanesUsed, noCrossings, noGaps,
    simpleLanes, smoothJoins, squareStopLines, type CheckResult
} from './checks';
import type { Drawing, DrawnRoad, LaneEnd, Travel, Vec } from './drawing';
import { metresFrom } from './drawing';

type Glue = typeof import('../../engine/pkg/lane_engine.js');
type Engine = InstanceType<Glue['Engine']>;

const WASM = 'engine/pkg/lane_engine_bg.wasm';

interface EngineSection {
    way: number;
    nodes: number[];
    lanes: { ref: string; turn: string; polygon: [number, number][] }[];
    edges: [number, number][][];
    /** the lines between its lanes as far as they are painted: short of junction mouths, none where junctions cover it */
    paint?: [number, number][][];
    centre: [number, number][];
    placed: boolean;
    guessed: boolean;
    fitted: number;
    placement: number[];
}

let engine: Engine | null | undefined;

/** The engine, loaded once; null when it isn't built (npm run build:engine) */
export async function loadEngine(): Promise<Engine | null> {
    if (engine !== undefined) return engine;
    if (!fs.existsSync(WASM)) return (engine = null);
    const glue: Glue = await import('../../engine/pkg/lane_engine.js');
    glue.initSync({ module: fs.readFileSync(WASM) });
    return (engine = new glue.Engine());
}

const travelOf = (direction: string): Travel => (direction === 'forward' ? 'forward' : direction === 'backward' ? 'backward' : 'both');

/** The engine's drawing of everything in a graph, in metres from `centre`, how long it took, and its sections */
export function enginesDrawing(e: Engine, graph: any, ids: string[], centre: [number, number]) {
    const entities: any[] = ids.map(id => graph.hasEntity(id)).filter(Boolean);
    const start = performance.now();
    const batch = encodeBatch(entities, [], true, way => lanePlace(way, graph));
    applyBatch(e, batch);
    e.updateRoads(e.takeDirty());
    const sections: EngineSection[] = [];
    for (const id of e.roadIds()) sections.push(...(JSON.parse(e.roadLanes(id)) as EngineSection[] | null ?? []));
    const ms = performance.now() - start;

    const m = metresFrom(centre);
    const drawing: Drawing = { roads: [], junctions: [], movements: [], connectors: [], stopLines: [], nodes: new Map() };
    for (const entity of entities) if (entity.type === 'node') drawing.nodes.set(entity.id, m(entity.loc));
    const count = new Map<number, number>();
    for (const section of sections) {
        const index = count.get(section.way) ?? 0;
        count.set(section.way, index + 1);
        const nodes = section.nodes.map(n => `n${n}`);
        // (the centre is the way line as drawn, the reference line: check 3 measures the lane edges' kinks against it)
        const centreLine = section.centre.map(p => m(p));
        const way = graph.hasEntity(`w${section.way}`);
        const road: DrawnRoad = {
            id: `w${section.way}:${index}`,
            way: `w${section.way}`,
            from: nodes[0],
            to: nodes[nodes.length - 1],
            nodes,
            centre: centreLine,
            lanes: section.lanes.map(l => ({
                ref: l.ref, travel: travelOf(l.ref.split(':')[0]), kind: 'lane', turns: parseTurn(l.turn), polygon: l.polygon.map(p => m(p))
            })),
            edges: section.edges.map(edge => edge.map(p => m(p))),
            paint: (section.paint ?? section.edges.slice(1, -1)).filter(line => line.length > 1).map(line => line.map(p => m(p))),
            arrows: [],
            inJunction: false,
            onRing: /^(roundabout|circular)$/.test(way?.tags.junction ?? ''),
            middle: centreLine[Math.floor(centreLine.length / 2)] ?? [0, 0]
        };
        drawing.roads.push(road);
    }
    addJunctions(e, drawing, m);
    const laneGraph = JSON.parse(e.laneGraph()) as LaneGraph;
    laneGraph.routes = JSON.parse(e.arrowRoutes()) as ArrowRoute[];
    return { drawing, ms, sections, laneGraph };
}

/** The engine's lane graph (step 3d), as `laneGraph` gives it */
export interface LaneGraph {
    lanes: number;
    links: Record<'along' | 'fork' | 'merge' | 'change' | 'connector', number>;
    checked: number;
    arrows: number;
    /** by node: arrows arriving there, checked lanes ending there */
    units: [node: number, arrows: number, lanes: number][];
    checks: { code: string; way?: number; node?: number; direction?: string; index?: number; arrow?: string; relation?: number }[];
    /** each arrow's route through its junction (step 6a), as `arrowRoutes` gives them */
    routes?: ArrowRoute[];
}

/** A turn arrow's route from its approach to the exit it points to, kept to the junction (step 6a) */
export interface ArrowRoute {
    node: number;
    way: number;
    lane: number;
    arrow: string;
    exit: number;
    found: 'car' | 'bus' | null;
    refused: number | null;
    /** with a route: whether it can be driven lane by lane (step 6b) */
    lanes: boolean | null;
    /** and the approach's lanes guidance says to use for it, from the left (step 6e) */
    guided?: number[] | null;
}

/**
 * The lane graph's tests near the centre: every arrow has a successor (check 14: arrows on lanes arriving at nodes
 * in reach, failed where the arrow points to no road), every drawn lane can be driven (check 15: lanes ending at
 * nodes in reach, failed where a lane leads nowhere or nothing leads into it), and every arrow has a route (check 16:
 * the router's way from the approach to the exit the arrow points to, through the junction alone), and lane by lane
 * (check 17: the lane graph leads along that route)
 */
function laneGraphChecks(graph: LaneGraph, drawing: Drawing, radius: number): CheckResult[] {
    const near = (node?: number) => Math.hypot(...(drawing.nodes.get(`n${node}`) ?? [Infinity, 0])) <= radius;
    const units = graph.units.filter(([node]) => near(node));
    const describe = (c: LaneGraph['checks'][number]) =>
        `w${c.way} ${c.direction}:${c.index} at n${c.node}: ${c.code}${c.arrow ? ` (${c.arrow})` : ''}`;
    const arrows = graph.checks.filter(c => c.code === 'arrow_nowhere' && near(c.node));
    const lanes = graph.checks.filter(c => (c.code === 'lane_nowhere' || c.code === 'lane_from_nowhere') && near(c.node));
    // check 16: every arrow that points to an exit has a route there through the junction (step 6a)
    const routes = (graph.routes ?? []).filter(r => near(r.node));
    const unrouted = routes.filter(r => !r.found);
    // check 17: and each route can be driven lane by lane (step 6b)
    const laneless = routes.filter(r => r.found && r.lanes === false);
    // check 18: of the lanes with arrows, guidance at the junction picks exactly those whose arrows point to the exit
    // (the tags as ground truth; step 6e), each approach and exit once; a lane with no arrow may go either way
    const arrowed = new Map<string, Set<number>>();
    for (const r of routes) arrowed.set(`${r.way}|${r.node}`, (arrowed.get(`${r.way}|${r.node}`) ?? new Set()).add(r.lane));
    const turns = new Map<string, { tagged: Set<number>; guided: number[] }>();
    for (const r of routes) {
        if (!r.found || !r.guided) continue;
        const key = `${r.way}|${r.node}|${r.exit}`;
        const withArrows = arrowed.get(`${r.way}|${r.node}`)!;
        const turn = turns.get(key) ?? { tagged: new Set<number>(), guided: r.guided.filter(l => withArrows.has(l)).sort() };
        turn.tagged.add(r.lane);
        turns.set(key, turn);
    }
    const misguided = [...turns].filter(([, t]) => t.guided.length !== t.tagged.size || t.guided.some(l => !t.tagged.has(l)));
    const why = (r: ArrowRoute) =>
        `w${r.way} lane ${r.lane} at n${r.node} (${r.arrow}) to w${r.exit}: ${r.refused ? `refused by r${r.refused}` : 'no route'}`;
    return [
        { check: 14, units: units.reduce((s, u) => s + u[1], 0), failed: arrows.length, marks: [], examples: arrows.slice(0, 5).map(describe) },
        { check: 15, units: units.reduce((s, u) => s + u[2], 0), failed: lanes.length, marks: [], examples: lanes.slice(0, 5).map(describe) },
        { check: 16, units: routes.length, failed: unrouted.length, marks: [], examples: unrouted.slice(0, 5).map(why) },
        { check: 17, units: routes.filter(r => r.found).length, failed: laneless.length, marks: [], examples: laneless.slice(0, 5).map(why) },
        {
            check: 18, units: turns.size, failed: misguided.length, marks: [],
            examples: misguided.slice(0, 5).map(([key, t]) => `w${key.split('|')[0]} at n${key.split('|')[1]} to w${key.split('|')[2]}: arrows on lanes ${[...t.tagged].sort().join(',')}, guided ${t.guided.join(',')}`)
        }
    ];
}

interface EngineJunction {
    nodes: number[];
    arms: { way: number; node: number; forward: boolean; shared: boolean }[];
    mouths: number[];
    surface: [number, number][][];
    stopLines: { arm: number; line: [number, number][] }[];
    connectors: { from: [number, number]; to: [number, number]; guessed: boolean; flagged: boolean; line: [number, number][] }[];
}

/**
 * The engine's junctions (step 3c) added to its drawing: each region's surface, its stop lines, and a movement and
 * connector for each lane movement, from the approach lane's road (the section of its way that ends at the arm's node)
 * to the exit lane's
 */
function addJunctions(e: Engine, drawing: Drawing, m: (loc: number[]) => Vec) {
    const ends = new Map<string, DrawnRoad>();
    for (const road of drawing.roads) {
        ends.set(`${road.way}|${road.from}|out`, road);
        ends.set(`${road.way}|${road.to}|in`, road);
    }
    // a lane of an arm: driving in, its lanes are the way's backward lanes when the way runs out from the node
    const laneEnd = (arm: EngineJunction['arms'][number], k: number, arriving: boolean): LaneEnd | null => {
        // (the way runs out from the node when the arm is forward: its section starting there)
        const road = ends.get(`w${arm.way}|n${arm.node}|${arm.forward ? 'out' : 'in'}`);
        const direction = arm.shared ? 'both_ways' : arm.forward === arriving ? 'backward' : 'forward';
        const lane = road?.lanes.findIndex(l => l.ref === `${direction}:${k}`) ?? -1;
        return road && lane >= 0 ? { road: road.id, lane } : null;
    };
    for (const j of JSON.parse(e.junctionGeometry()) as EngineJunction[]) {
        const id = `j${j.nodes[0]}`;
        drawing.junctions.push({ id, nodes: j.nodes.map(n => `n${n}`), polygons: j.surface.map(ring => ring.map(p => m(p))) });
        j.stopLines.forEach((stop, i) => drawing.stopLines.push({
            id: `${id}:stop${i}`, node: `n${j.arms[stop.arm].node}`, kind: 'stop', line: stop.line.map(p => m(p))
        }));
        for (const c of j.connectors) {
            const line = c.line.map(p => m(p));
            drawing.connectors.push(line);
            const from = laneEnd(j.arms[c.from[0]], c.from[1], true);
            const to = laneEnd(j.arms[c.to[0]], c.to[1], false);
            if (from && to) drawing.movements.push({ junction: id, from, to, line, flagged: c.flagged });
        }
    }
}

/**
 * Checks 1 to 9 on the engine's drawing, the placement check (11), folded movements (12), flagged ones (13) and the
 * lane graph's tests (14 and 15)
 */
export function engineChecks(drawing: Drawing, sections: EngineSection[], radius: number, laneGraph: LaneGraph): CheckResult[] {
    const placement: CheckResult = { check: 11, units: 0, failed: 0, examples: [], marks: [] };
    sections.forEach((section, i) => {
        const road = drawing.roads[i];
        if (!road || Math.hypot(...road.middle) > radius) return;
        for (const error of section.placement) {
            placement.units++;
            if (error > 0.1) {
                placement.failed++;
                if (placement.examples.length < 5) placement.examples.push(`${road.id}: ${error.toFixed(2)} m from its placement`);
            }
        }
    });
    return [
        simpleLanes(drawing, radius), noGaps(drawing, radius, false), smoothJoins(drawing, radius, AT_THE_JOIN), placement,
        ...[lanesUsed, noCrossings, drivableMovements, squareStopLines, clearJunctions, arrowsHaveMovements, foldedMovements]
            .map(check => check(drawing, radius)),
        flaggedMovements(drawing, radius),
        ...laneGraphChecks(laneGraph, drawing, radius)
    ];
}

/** movements near the centre the engine flagged (no curve fits without folding, so it drew them straight) */
function flaggedMovements(drawing: Drawing, radius: number): CheckResult {
    const near = new Set(drawing.junctions.filter(j => j.nodes.some(n => Math.hypot(...(drawing.nodes.get(n) ?? [Infinity, 0])) <= radius))
        .map(j => j.id));
    const here = drawing.movements.filter(m => near.has(m.junction));
    const flagged = here.filter(m => m.flagged);
    return {
        check: 13, units: here.length, failed: flagged.length, marks: [],
        examples: flagged.slice(0, 5).map(m => `${m.from.road} lane ${m.from.lane} to ${m.to.road} lane ${m.to.lane} flagged`)
    };
}
