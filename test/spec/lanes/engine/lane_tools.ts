import { laneAtJunction, laneLinks, linkFrom, linkTargets, respot, type LaneSpot } from '../../../../modules/lanes/core/lane_connectivity';
import { applyBatch, encodeBatch } from '../../../../modules/lanes/engine/encode';
import type { JunctionHandles, LaneRoutes } from '../../../../modules/lanes/engine/protocol';
import { loadEngine } from '../../../yardstick/engine';

/** 1 m ≈ 1/111320° at the equator */
const m = 1 / 111320;
const node = (id: string, x: number, y: number) => new iD.osmNode({ id: id as `n${number}`, loc: [x * m, y * m] });

/**
 * A T junction at n1 (right-hand traffic): two lanes east (w10, the right one only turning right) into two lanes on (w12)
 * and a road south (w13), and 60 m on a join where the road gains a lane (n4, w14)
 */
const graph = () => new iD.coreGraph([
    node('n1', 0, 0), node('n2', -100, 0), node('n4', 60, 0), node('n5', 0, -100), node('n6', 160, 0),
    new iD.osmWay({ id: 'w10', nodes: ['n2', 'n1'], tags: { highway: 'primary', oneway: 'yes', lanes: '2', 'turn:lanes': 'through|through;right', name: 'High Street' } }),
    new iD.osmWay({ id: 'w12', nodes: ['n1', 'n4'], tags: { highway: 'primary', oneway: 'yes', lanes: '2', name: 'High Street' } }),
    new iD.osmWay({ id: 'w13', nodes: ['n1', 'n5'], tags: { highway: 'residential', name: 'South Road' } }),
    new iD.osmWay({ id: 'w14', nodes: ['n4', 'n6'], tags: { highway: 'primary', oneway: 'yes', lanes: '3', name: 'High Street' } })
]);

const spot = (wayID: `w${number}`, index: number, from: `n${number}`, to: `n${number}`): LaneSpot => ({ wayID, ref: { direction: 'forward', index }, from, to });

/* What the Route and Connect tools ask the engine: the routes from a lane, and the junctions and joins in view */
describe('the Route and Connect tools on the engine', () => {
    const engineOf = async (g = graph()) => {
        const engine = await loadEngine();
        if (!engine) throw new Error('The engine is not built: run npm run build:engine');
        applyBatch(engine, encodeBatch(Object.values(g.base().entities).filter(Boolean) as never, [], true));
        engine.updateRoads(engine.takeDirty());
        return engine;
    };

    it('finds the routes on from a lane, turn by turn', async () => {
        const engine = await engineOf();
        const from = (index: number, mode = 'car') => JSON.parse(engine.laneRoutes(10, 0, 'forward', index, mode)) as LaneRoutes;
        expect(from(0).routes.map(r => r.turns[0].way)).toEqual([12]);
        const right = from(1).routes;
        expect(right.map(r => [r.turns[0].turn, r.turns[0].way])).toEqual(expect.arrayContaining([['through', 12], ['right', 13]]));
        for (const route of right) expect(route.line.length).toBeGreaterThan(1);
        expect(JSON.parse(engine.laneRoutes(999, 0, 'forward', 0, 'car'))).toBeNull();
    });

    it('gives the junctions and joins in view, with each lane\'s connections', async () => {
        const engine = await engineOf();
        const junctions = JSON.parse(engine.junctionsIn(-200 * m, -200 * m, 200 * m, 200 * m)) as JunctionHandles[];
        expect(junctions.map(j => [j.nodes, !!j.join]).sort()).toEqual([[[1], false], [[4], true]]);
        expect(JSON.parse(engine.junctionsIn(1, 1, 2, 2))).toEqual([]);

        const lane = spot('w10', 1, 'n2', 'n1');
        const [crossing, join] = [junctions.find(j => !j.join)!, junctions.find(j => j.join)!];
        const place = laneAtJunction(crossing, lane, false)!;
        expect(crossing.arms[place[0]].way).toBe(10);
        expect(place[1]).toBe(1);
        expect(laneAtJunction(crossing, lane, true)).toBeNull();
        const links = laneLinks(junctions);
        expect(links.filter(l => linkFrom(l, lane)).map(l => crossing.arms[l.to[0]].way).sort()).toEqual([12, 13]);

        // what a click can connect it into: both lanes on and the road south's one lane out, never back the way it came
        const targets = linkTargets(junctions, lane);
        expect(targets.map(({ to: [arm, index], link }) => [crossing.arms[arm].way, index, !!link]).sort())
            .toEqual([[12, 0, false], [12, 1, true], [13, 0, true]]);

        // a join where the road gains a lane is not plain, so its connections are always drawn
        expect(laneLinks([join]).length).toBeGreaterThan(1);
        expect(laneLinks([join]).every(l => !l.plain)).toBe(true);
    });

    it('keeps the lane picked on the half it is on when its road is split', () => {
        const lane = spot('w10', 1, 'n2', 'n1');
        const before = graph();
        expect(respot(before, lane)).toBe(lane);
        const half = new iD.osmWay({ id: 'w20', nodes: ['n2', 'n1'], tags: { highway: 'primary' } });
        const after = before.replace((before.entity('w10') as InstanceType<typeof iD.osmWay>).update({ nodes: ['n2', 'n6'] })).replace(half);
        expect(respot(after, lane)?.wayID).toBe('w20');
        expect(respot(before.remove(before.entity('w10')), lane)).toBeNull();
    });
});
