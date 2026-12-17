import { actionConnectPlan } from '../../../../modules/lanes/actions/connect_on_model';
import { applyBatch, encodeBatch } from '../../../../modules/lanes/engine/encode';
import type { ConnectPlan } from '../../../../modules/lanes/engine/protocol';
import type { coreGraph } from '../../../../modules/core/graph';
import type { NodeId, OsmEntity } from '../../../../modules/osm';
import type { osmRelation } from '../../../../modules/osm/relation';
import { loadEngine } from '../../../yardstick/engine';

const M = 1 / 111_195;

/** A crossroads at n1: one-way in from the west (w10, two lanes), north (w11), east (w12, one-way out, two lanes), south (w13) */
function crossroads(turns: string) {
    const node = (id: NodeId, x: number, y: number) => new iD.osmNode({ id, loc: [x * M, y * M] });
    return new iD.coreGraph([
        node('n1', 0, 0), node('n2', -100, 0), node('n3', 0, 100), node('n4', 100, 0), node('n5', 0, -100),
        new iD.osmWay({ id: 'w10', nodes: ['n2', 'n1'], tags: { highway: 'primary', oneway: 'yes', lanes: '2', 'turn:lanes': turns } }),
        new iD.osmWay({ id: 'w11', nodes: ['n1', 'n3'], tags: { highway: 'residential' } }),
        new iD.osmWay({ id: 'w12', nodes: ['n1', 'n4'], tags: { highway: 'primary', oneway: 'yes', lanes: '2' } }),
        new iD.osmWay({ id: 'w13', nodes: ['n1', 'n5'], tags: { highway: 'residential' } })
    ]);
}

/*
 * Step 3e of the plan: a drop from one lane onto another is worked out on the engine's model (connect.rs), written as
 * the wiki's tags in one action, and read back by the engine as the connection dropped.
 */
describe('connecting lanes on the engine\'s model', () => {
    async function engineOf(graph: coreGraph) {
        const engine = await loadEngine();
        if (!engine) throw new Error('The engine is not built: run npm run build:engine');
        applyBatch(engine, encodeBatch(Object.values(graph.base().entities).concat(Object.values(graph.entities)).filter(Boolean) as never, [], true));
        return engine;
    }
    const plan = async (graph: coreGraph, lane: number, to: number, toLane: number) =>
        JSON.parse((await engineOf(graph)).connectPlan(10, 1, lane, to, 1, toLane)) as ConnectPlan;
    /** where the engine's connectors from w10 run: [lane, way, lane] */
    async function connections(graph: coreGraph) {
        const engine = await engineOf(graph);
        engine.updateRoads(engine.takeDirty());
        const junction = JSON.parse(engine.junctionGeometry())[0] as { arms: { way: number }[]; connectors: { from: number[]; to: number[] }[] };
        return junction.connectors.filter(c => junction.arms[c.from[0]].way === 10)
            .map(c => [c.from[1], junction.arms[c.to[0]].way, c.to[1]]);
    }

    it('writes an arrow when the arrows can say it, and the engine reads it back', async () => {
        const graph = crossroads('left|through;right');
        const p = await plan(graph, 0, 12, 0);
        expect(p).toEqual({ kind: 'arrows', way: 10, direction: 'forward', arrows: [['left', 'through'], ['through', 'right']] });
        const after = actionConnectPlan(p)!(graph);
        expect(after.entity('w10').tags['turn:lanes']).toBe('left;through|through;right');
        expect(await connections(after)).toContainEqual([0, 12, 0]);
        expect(await plan(after, 0, 12, 0)).toEqual({ kind: 'already' });
    });

    it('writes a connectivity relation when they can\'t, and the engine reads it back', async () => {
        const graph = crossroads('left|through;right');
        const p = await plan(graph, 1, 12, 0);
        expect(p).toMatchObject({ kind: 'connectivity', from: 10, viaNode: 1, to: 12, value: '2:1,2' });
        const after = actionConnectPlan(p)!(graph);
        const relation = Object.values(after.entities).find(e => e?.type === 'relation') as osmRelation;
        expect(relation.tags).toEqual({ type: 'connectivity', connectivity: '2:1,2' });
        expect(relation.members.map(m => `${m.role} ${m.id}`)).toEqual(['from w10', 'via n1', 'to w12']);
        expect(await connections(after)).toContainEqual([1, 12, 0]);
    });

    it('is one undo', async () => {
        const context = iD.coreContext().assetPath('../dist/').init();
        const graph = crossroads('left|through;right');
        const all = Object.values(graph.base().entities).filter(Boolean) as OsmEntity[];
        context.perform(...all.map(e => iD.actionAddEntity(e)), 'Add the crossroads');
        const before = context.graph();
        context.perform(actionConnectPlan(await plan(graph, 1, 12, 0))!, 'Connect');
        expect(context.graph()).not.toBe(before);
        context.undo();
        expect(context.graph()).toBe(before);
    });

    it('refuses a turn that can\'t be made, and writes nothing', async () => {
        const graph = crossroads('left|through;right');
        expect(await plan(graph, 0, 10, 0)).toEqual({ kind: 'refused', reason: 'no_lane' });
        expect(actionConnectPlan({ kind: 'refused', reason: 'banned' })).toBeNull();
    });
});
