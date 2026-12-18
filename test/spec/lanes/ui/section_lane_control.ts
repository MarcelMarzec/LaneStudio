import { laneControlOf, withLaneControl } from '../../../../modules/lanes/ui/section_lane_control';

/** a two-way road (two lanes forward, one back) with a node on it */
function road(nodeTags: Tags, wayTags: Tags = { highway: 'primary', lanes: '3', 'lanes:forward': '2', 'lanes:backward': '1' }) {
    return new iD.coreGraph([
        new iD.osmNode({ id: 'n1', loc: [0, 51] }), new iD.osmNode({ id: 'n2', loc: [0.0005, 51], tags: nodeTags }),
        new iD.osmNode({ id: 'n3', loc: [0.001, 51] }),
        new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2', 'n3'], tags: wayTags })
    ]);
}

/**
 * Plan step 3f, per-lane lines (Proposal:Per-lane or vehicle-based priority and signal control, a draft): which
 * lanes of the traffic a stop, give way or signals node faces stop at its line, marked Proposed
 */
describe('per-lane lines', () => {
    it('reads the lanes of the traffic the node faces', () => {
        const g = road({ highway: 'traffic_signals', direction: 'forward', 'traffic_signals:lanes': 'signal|continuous_green' });
        expect(laneControlOf(g, g.entity('n2') as any)).toEqual({
            control: 'traffic_signals', key: 'traffic_signals:lanes', lanes: 2, values: ['signal', 'continuous_green']
        });
        const back = road({ highway: 'stop', direction: 'backward' });
        expect(laneControlOf(back, back.entity('n2') as any)).toMatchObject({ lanes: 1, values: ['yes'] });
    });

    it('asks for a direction on a two-way road, and reads a one-way road\'s own', () => {
        const g = road({ highway: 'give_way' });
        expect(laneControlOf(g, g.entity('n2') as any)).toEqual({ problem: 'direction' });
        const one = road({ highway: 'give_way' }, { highway: 'primary', oneway: 'yes', lanes: '2' });
        expect(laneControlOf(one, one.entity('n2') as any)).toMatchObject({ lanes: 2, values: ['yes', 'yes'] });
        expect(laneControlOf(g, g.entity('n1') as any)).toBeNull();
    });

    it('writes the key only while a lane is freed of the line', () => {
        const tags = { highway: 'stop', direction: 'forward' };
        const freed = withLaneControl(tags, 'stop', ['yes', 'yes'], 1, 'no');
        expect(freed).toEqual({ ...tags, 'stop:lanes': 'yes|no' });
        expect(withLaneControl(freed, 'stop', ['yes', 'no'], 1, 'yes')).toEqual(tags);
    });
});
