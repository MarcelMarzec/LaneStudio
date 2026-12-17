/*
 * The rework's engine as the yardstick sees it (phase 2): its roads' lane sections turned into a Drawing, so checks 1
 * to 3 measure them as they measure today's drawing. It draws no junctions yet (phase 3), so the checks that need
 * them are left out, and so is check 2's part between a road and its junction. The placement check is the plan's
 * eleventh: the lanes lie within 0.1 m of where placement puts them, at each end it fixes.
 */
import fs from 'node:fs';

import { laneDriveSide } from '../../modules/lanes/core/drive_side';
import { encodeBatch } from '../../modules/lanes/engine/encode';
import { parseTurn } from '../../modules/lanes/model/values';
import { AT_THE_JOIN, noGaps, simpleLanes, smoothJoins, type CheckResult } from './checks';
import type { Drawing, DrawnRoad, Travel } from './drawing';
import { metresFrom } from './drawing';

type Glue = typeof import('../../engine/pkg/lane_engine.js');
type Engine = InstanceType<Glue['Engine']>;

const WASM = 'engine/pkg/lane_engine_bg.wasm';

interface EngineSection {
    way: number;
    nodes: number[];
    lanes: { ref: string; turn: string; polygon: [number, number][] }[];
    edges: [number, number][][];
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
    const batch = encodeBatch(entities, [], true, way => laneDriveSide(way, graph) === 'left');
    e.apply(batch.reset, batch.nodes, batch.nodeTags, batch.ways, batch.wayTags, batch.deletedNodes, batch.deletedWays, batch.leftWays);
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
            paint: section.edges.slice(1, -1).map(edge => edge.map(p => m(p))),
            arrows: [],
            inJunction: false,
            onRing: /^(roundabout|circular)$/.test(way?.tags.junction ?? ''),
            middle: centreLine[Math.floor(centreLine.length / 2)] ?? [0, 0]
        };
        drawing.roads.push(road);
    }
    return { drawing, ms, sections };
}

/** Checks 1 to 3 on the engine's drawing, and the placement check */
export function engineChecks(drawing: Drawing, sections: EngineSection[], radius: number): CheckResult[] {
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
    return [simpleLanes(drawing, radius), noGaps(drawing, radius), smoothJoins(drawing, radius, AT_THE_JOIN), placement];
}
