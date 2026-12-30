import fs from 'node:fs';
import { select as d3_select } from 'd3-selection';
import { load as loadYaml } from 'js-yaml';
import { actionConnectPlan } from '../../../../modules/lanes/actions/connect_on_model';
import { applyBatch, encodeBatch } from '../../../../modules/lanes/engine/encode';
import type { ConnectPlan, JunctionHandles, TurnRule } from '../../../../modules/lanes/engine/protocol';
import type { coreGraph } from '../../../../modules/core/graph';
import type { NodeId, OsmEntity } from '../../../../modules/osm';
import type { osmRelation } from '../../../../modules/osm/relation';
import {
    actionDropArrows, actionRemoveAllAtJunction, actionResetJunction, compassPoint, junctionConnectivity
} from '../../../../modules/lanes/ui/section_junction';
import { crossingConnectors, describePlan, junctionTurns, nextRule, refusalsFrom } from '../../../../modules/lanes/ui/connect_on_map';
import { hasConnections, junctionOutline } from '../../../../modules/lanes/ui/pressable_on_map';
import { junctionPanel } from '../../../../modules/lanes/ui/junction_panel';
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
        JSON.parse((await engineOf(graph)).connectPlan(10, 1, 0, lane, to, 1, 0, toLane, 'lead')) as ConnectPlan;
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

    it('takes a connection away, and the engine no longer has it', async () => {
        const graph = crossroads('left;through|through;right');
        const p = JSON.parse((await engineOf(graph)).disconnectPlan(10, 1, 0, 0, 12, 1, 0, 0)) as ConnectPlan;
        expect(p).toEqual({ kind: 'arrows', way: 10, direction: 'forward', arrows: [['left'], ['through', 'right']] });
        const after = actionConnectPlan(p)!(graph);
        expect(await connections(after)).not.toContainEqual([0, 12, 0]);
        // the only lane into a road is refused: a turn restriction says that
        expect(JSON.parse((await engineOf(after)).disconnectPlan(10, 1, 0, 1, 12, 1, 0, 1))).toEqual({ kind: 'refused', reason: 'last_lane' });
    });

    it('gives the lane connector its junction: lane ends, connections and the exits each approach can\'t reach', async () => {
        const graph = crossroads('left|through;right');
        const engine = await engineOf(graph);
        engine.updateRoads(engine.takeDirty());
        const junction = JSON.parse(engine.junctionAt(1)) as JunctionHandles;
        expect(junction.nodes).toEqual([1]);
        const west = junction.arms.findIndex(a => a.way === 10);
        // two lanes in from the west; the one-way road east has two lanes out
        expect(junction.laneEnds.filter(e => e.arm === west && !e.leaving)).toHaveLength(2);
        expect(junction.laneEnds.filter(e => junction.arms[e.arm].way === 12 && e.leaving)).toHaveLength(2);
        expect(junction.connectors.length).toBeGreaterThan(0);
        // (back the way it came is a U-turn)
        expect(refusalsFrom(junction, west).get(west)).toBe('u_turn');
        expect(compassPoint(junction.arms[west].out)).toBe('west');
        expect(engine.junctionAt(5)).toBe('null');
    });

    it('says what a drop writes before it is written', async () => {
        const cache: any = iD.fileFetcher.cache();
        cache.locales_index_lanes = { en: { rtl: false, pct: 1 } };
        cache.locale_lanes_en = loadYaml(fs.readFileSync('data/lanes.yaml', 'utf8'));
        iD.localizer.addLocaleDir('lanes', 'locales/lanes');
        await iD.localizer.ensureLoaded();
        const graph = crossroads('left|through;right');
        expect(describePlan(graph, { kind: 'arrows', way: 10, direction: 'forward', arrows: [['left', 'through'], ['right']] }))
            .toContain('turn:lanes=left;through|right');
        expect(describePlan(graph, { kind: 'connectivity', from: 10, viaNode: 1, viaWays: [], to: 12, value: '2:1,2', ends: [[1, 2], [1, 4]] }))
            .toContain('connectivity=2:1,2');
        expect(describePlan(graph, { kind: 'refused', reason: 'u_turn' })).not.toMatch(/Missing/);
        expect(describePlan(graph, { kind: 'restriction', from: 10, viaNode: 1, viaWays: [], to: 13, value: 'no_right_turn', ends: [[1, 2], [1, 5]] }))
            .toContain('restriction=no_right_turn');
    });

    it('resets a junction to its tags by deleting its connectivity relations, in one action', async () => {
        const graph = crossroads('left|through;right');
        const after = actionConnectPlan(await plan(graph, 1, 12, 0))!(graph);
        const relations = junctionConnectivity(after, ['n1']);
        expect(relations).toHaveLength(1);
        const reset = actionResetJunction(relations.map(r => r.id))(after);
        expect(junctionConnectivity(reset, ['n1'])).toHaveLength(0);
    });
    const restrict = async (graph: coreGraph, from: number, to: number, rule: TurnRule = 'toggle') =>
        JSON.parse((await engineOf(graph)).restrictPlan(from, 1, 0, to, 1, 0, rule)) as ConnectPlan;
    async function junctionOf(graph: coreGraph) {
        const engine = await engineOf(graph);
        engine.updateRoads(engine.takeDirty());
        return JSON.parse(engine.junctionAt(1)) as JunctionHandles;
    }
    const relationsOf = (graph: coreGraph) => Object.values(graph.entities).filter(e => e?.type === 'relation') as osmRelation[];

    it('lists in the left menu what the tool that is on shows: the lanes\' connections, or the turns to ban', async () => {
        const graph = crossroads('left|through;right');
        const context = iD.coreContext().assetPath('../dist/').init();
        context.perform(() => graph);
        const junction = await junctionOf(graph);
        const list = (tool: 'lanes' | 'turns') => {
            const box = d3_select(document.createElement('div'));
            junctionPanel(context, box as any, junction, tool);
            return box;
        };
        expect(list('lanes').selectAll('.lanes-junction-toggle').size()).toBe(0);
        expect(list('lanes').selectAll('.lanes-junction-links li').size()).toBeGreaterThan(2);
        const turns = list('turns');
        const all = junctionTurns(junction);
        // each is allowed, banned or the only one; a U-turn is never the only one
        expect(turns.selectAll('.lanes-junction-toggle.active').size()).toBe(all.length);
        expect(turns.selectAll('.lanes-junction-toggle').size()).toBe(all.reduce((sum, turn) => sum + (turn.uTurn ? 2 : 3), 0));
        expect(turns.text()).not.toBe(list('lanes').text());
        expect(turns.text()).not.toMatch(/Missing/);
    });

    it('bans a turn with a turn restriction named for it, and the same click allows it again', async () => {
        const graph = crossroads('left|through;right');
        const p = await restrict(graph, 10, 13);
        expect(p).toMatchObject({ kind: 'restriction', from: 10, viaNode: 1, to: 13, value: 'no_right_turn' });
        const after = actionConnectPlan(p)!(graph);
        const [relation] = relationsOf(after);
        expect(relation.tags).toEqual({ type: 'restriction', restriction: 'no_right_turn' });
        expect(relation.members.map(m => `${m.role} ${m.id}`)).toEqual(['from w10', 'via n1', 'to w13']);
        const junction = await junctionOf(after);
        const [west, south] = [10, 13].map(w => junction.arms.findIndex(a => a.way === w));
        expect(junction.restrictions).toContainEqual([west, south, Number(relation.id.slice(1)), 'no_right_turn']);
        expect(junctionTurns(junction).find(x => x.from === west && x.to === south)).toMatchObject({ banned: true, value: 'no_right_turn' });
        // (with the turn banned, the right arrow leads nowhere)
        const again = await restrict(after, 10, 13);
        expect(again).toMatchObject({ kind: 'restriction', value: '' });
        expect(relationsOf(actionConnectPlan(again)!(after)).filter(r => after.hasEntity(r.id) && r.tags.type)).toHaveLength(0);
    });

    it('goes from allowed to banned to the only turn and back, as presses on its line do', async () => {
        let graph = crossroads('left|through;right');
        const turnOf = async () => {
            const junction = await junctionOf(graph);
            const [west, south, east] = [10, 13, 12].map(w => junction.arms.findIndex(a => a.way === w));
            const turns = junctionTurns(junction);
            return { turn: turns.find(x => x.from === west && x.to === south)!, other: turns.find(x => x.from === west && x.to === east)! };
        };
        const restrictionsOf = (g: coreGraph) => relationsOf(g).filter(r => g.hasEntity(r.id)).map(r => r.tags.restriction);
        const seen: string[] = [];
        for (let i = 0; i < 4; i++) {
            const { turn, other } = await turnOf();
            const kept = restrictionsOf(graph);
            seen.push(`${turn.state} ${kept.join()} ${other.implied ? 'others banned' : 'others allowed'}`);
            const press = await restrict(graph, 10, 13, nextRule(turn));
            graph = actionConnectPlan(press)!(graph);
        }
        expect(seen).toEqual(['allowed  others allowed', 'banned no_right_turn others allowed', 'only only_right_turn others banned', 'allowed  others allowed']);
    });

    it('says a turn is already as asked', async () => {
        const graph = crossroads('left|through;right');
        expect((await restrict(graph, 10, 13, 'allow')).kind).toBe('already');
    });

    it('bans a U-turn from a road onto itself through the junction node', async () => {
        const graph = crossroads('left|through;right');
        const p = await restrict(graph, 11, 11);
        expect(p).toMatchObject({ kind: 'restriction', from: 11, viaNode: 1, to: 11, value: 'no_u_turn' });
        const [relation] = relationsOf(actionConnectPlan(p)!(graph));
        expect(relation.members.map(m => `${m.role} ${m.id}`)).toEqual(['from w11', 'via n1', 'to w11']);
        // a road leading nowhere in can't be banned from
        expect(await restrict(graph, 12, 13)).toEqual({ kind: 'refused', reason: 'no_lane' });
    });

    it('removes every connection tagged at a junction: relations, restrictions and arrows', async () => {
        const graph = crossroads('left|through;right');
        let after = actionConnectPlan(await plan(graph, 1, 12, 0))!(graph);
        after = actionConnectPlan(await restrict(after, 10, 11))!(after);
        expect(relationsOf(after)).toHaveLength(2);
        const cleared = actionRemoveAllAtJunction(after, await junctionOf(after))(after);
        expect(relationsOf(cleared).filter(r => cleared.hasEntity(r.id))).toHaveLength(0);
        expect(cleared.entity('w10').tags['turn:lanes']).toBeUndefined();
    });

    it('takes reverse arrows off, leaving none on a lane that had only that', () => {
        const graph = crossroads('reverse|through;reverse');
        const after = actionDropArrows('w10', 'forward', v => v === 'reverse', true)(graph);
        expect(after.entity('w10').tags['turn:lanes']).toBe('none|through');
    });
});


describe('connections that cross', () => {
    it('finds lanes of one road whose connections cross, and leaves out other roads, one lane and the ends', () => {
        const connectors: { from: [number, number] }[] = [{ from: [0, 0] }, { from: [0, 1] }, { from: [1, 0] }, { from: [0, 0] }];
        const lines: [number, number][][] = [
            [[0, 0], [10, 10]],
            [[10, 0], [0, 10]],
            [[0, 5], [10, 5]],
            [[2, 0], [2, 10]]
        ];
        const found = crossingConnectors(connectors, lines);
        expect(found.map(([a, b]) => [a, b])).toEqual([[0, 1], [1, 3]]);
        expect(found[0][2]).toEqual([5, 5]);
        // lines meeting only within the trimmed ends don't count
        expect(crossingConnectors([{ from: [0, 0] }, { from: [0, 1] }], [[[0, 0], [10, 0]], [[1, 1], [0, -1]]])).toEqual([]);
    });
});

describe('junctions lit up in Connect', () => {
    const junction = (more: Partial<JunctionHandles>) => ({ arms: [], laneEnds: [], connectors: [], relations: [], surface: [], join: false, ...more }) as unknown as JunctionHandles;

    it('has something to connect at a junction, and at a join only where the lanes change or a relation says how they lead', () => {
        const arm = (inn: number, out: number) => ({ in: Array(inn).fill(0), leaving: Array(out).fill(0) });
        const join = (from: number, to: number) => ({ join: true, arms: [arm(from, 0), arm(0, to)], connectors: [{ from: [0, 0], to: [1, 0] }] }) as any;
        expect(hasConnections(junction({ arms: [arm(1, 1), arm(1, 1), arm(1, 1)] as any }))).toBe(true);
        expect(hasConnections(junction(join(2, 2)))).toBe(false);
        expect(hasConnections(junction(join(2, 3)))).toBe(true);
        expect(hasConnections(junction({ ...join(2, 2), relations: [5] }))).toBe(true);
    });

    it('is lit up over its surface, or as a dot where its lanes meet', () => {
        const ring: [number, number][] = [[0, 0], [1, 0], [1, 1]];
        expect(junctionOutline(junction({ surface: [ring] as any }))).toEqual({ rings: [ring] });
        expect(junctionOutline(junction({ laneEnds: [{ point: [0, 0] }, { point: [2, 4] }] as any }))).toEqual({ rings: [], at: [1, 2] });
        expect(junctionOutline(junction({}))).toEqual({ rings: [] });
    });
});
