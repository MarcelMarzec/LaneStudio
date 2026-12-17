/*
 * The engine's movements against the tags (plan step 3b): each junction worked out twice by the engine, with its turn
 * tags and with them hidden (no turn:lanes, no connectivity relations), and each lane tagged with arrows scored as
 * truth.ts scores today's drawing: right when every arrow has a guessed movement that turns its way and every guessed
 * movement turns the way of one of its arrows. Only lanes arriving at a junction node within the check's radius count.
 */
import { applyBatch, encodeBatch } from '../../modules/lanes/engine/encode';
import { laneDriveSide } from '../../modules/lanes/core/drive_side';
import { turnMatches } from './checks';
import type { TruthResult } from './truth';
import { graphOf, type Fixture } from './today';
import type { loadEngine } from './engine';

type Engine = NonNullable<Awaited<ReturnType<typeof loadEngine>>>;

interface MovementLane { arrows: string[]; exits: number[]; turns: number[]; guessed: boolean }
interface MovementJunction {
    nodes: number[];
    arms: { way: number; node: number; forward: boolean; out: number }[];
    approaches: { arm: number; lanes: MovementLane[] }[];
}

const RAD = Math.PI / 180;
const metres = (a: number[], b: number[]) => Math.hypot((b[0] - a[0]) * Math.cos((a[1] + b[1]) / 2 * RAD), b[1] - a[1]) * RAD * 6371008.8;

/** every approach lane the engine finds, by way, arrival node, side of the node and place from the left: its arrows and
 * its turns */
function lanesOf(engine: Engine, fixture: Fixture, hideTurns: boolean) {
    const { graph, ids } = graphOf(fixture, { hideTurns });
    const entities = ids.map(id => graph.hasEntity(id)).filter(Boolean);
    applyBatch(engine, encodeBatch(entities, [], true, way => laneDriveSide(way, graph) === 'left'));
    const out = new Map<string, { node: number; lane: MovementLane }>();
    for (const j of JSON.parse(engine.junctionMovements()) as MovementJunction[]) {
        for (const approach of j.approaches) {
            const arm = j.arms[approach.arm];
            approach.lanes.forEach((lane, k) => out.set(`${arm.way}|${arm.node}|${arm.forward}|${k}`, { node: arm.node, lane }));
        }
    }
    return { graph, out };
}

export function engineMovementsAgainstTags(engine: Engine, fixture: Fixture, centre: [number, number], radius: number): TruthResult {
    const result: TruthResult = { lanes: 0, right: 0, examples: [] };
    const tagged = lanesOf(engine, fixture, false);
    const hidden = lanesOf(engine, fixture, true);
    for (const [key, { node, lane }] of tagged.out) {
        const arrows = lane.arrows.filter(value => turnMatches(value, 0) !== undefined);
        if (!arrows.length) continue;
        const loc = tagged.graph.hasEntity(`n${node}`)?.loc;
        if (!loc || metres(loc, centre) > radius) continue;
        result.lanes++;
        const angles = hidden.out.get(key)?.lane.turns ?? [];
        const missing = arrows.filter(value => !angles.some(angle => turnMatches(value, angle)));
        const extra = angles.filter(angle => !arrows.some(value => turnMatches(value, angle)));
        if (!missing.length && !extra.length) result.right++;
        else if (result.examples.length < 5) {
            result.examples.push(`w${key.split('|')[0]} lane ${key.split('|')[3]} at n${node}: tagged ${arrows.join(';')}, guessed ` +
                (angles.length ? angles.map(a => `${Math.round(a)}°`).join(', ') : 'nothing'));
        }
    }
    return result;
}
