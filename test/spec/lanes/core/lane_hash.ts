import { laneHashParams, laneNumbers, laneRefsOf } from '../../../../modules/lanes/core/lane_hash';
import { laneLayout } from '../../../../modules/lanes/geometry/layout';

describe('lanes in the URL', () => {
    // a two-way road in Britain (driving on the left): forward lanes on the left looking along the way, backward on the right
    const a = new iD.osmNode({ id: 'n1', loc: [-0.55, 53.22] });
    const b = new iD.osmNode({ id: 'n2', loc: [-0.549, 53.22] });
    const way = new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2'], tags: { highway: 'primary', lanes: '4', 'lanes:forward': '2', 'lanes:backward': '2' } });
    const graph = new iD.coreGraph([a, b, way]) as any;

    it('numbers lanes from 1, left to right along the way, as the Lanes section\'s strip does', () => {
        expect(laneNumbers(way, graph, [{ direction: 'forward', index: 0 }])).toEqual([1]);
        expect(laneNumbers(way, graph, [{ direction: 'backward', index: 0 }, { direction: 'forward', index: 1 }])).toEqual([2, 4]);
    });

    it('reads the numbers back as lanes, leaving out any the way has not got', () => {
        const refs = laneRefsOf(way, graph, '1,2,9,x');
        expect(laneNumbers(way, graph, refs)).toEqual([1, 2]);
        expect(laneRefsOf(way, graph, '')).toEqual([]);
    });

    it('links to the way alone when no lane is picked', () => {
        expect(laneHashParams('w1', [1, 2])).toEqual({ id: 'w1', lane: '1,2' });
        expect(laneHashParams('w1', [])).toEqual({ id: 'w1' });
    });

    // the numbers follow the lanes as drawn, left to right along the way, in either country: the strip, the map and the link
    // agree (Britain drives on the left, Russia on the right: forward lanes on the left of the way there, on the right here)
    it.each([
        ['left', [-0.55, 53.22], [-0.549, 53.22]],
        ['right', [37.614, 55.727], [37.615, 55.727]]
    ] as const)('numbers the lanes as drawn on the map where traffic drives on the %s', (side, from, to) => {
        const nodes = [new iD.osmNode({ id: 'n11', loc: from as any }), new iD.osmNode({ id: 'n12', loc: to as any })];
        for (const tags of [
            { highway: 'primary', lanes: '5', 'lanes:forward': '3', 'lanes:backward': '2' },
            { highway: 'primary', lanes: '5', 'lanes:forward': '2', 'lanes:backward': '2', 'lanes:both_ways': '1' },
            { highway: 'primary', lanes: '3', oneway: 'yes' },
            { highway: 'primary', lanes: '2', oneway: '-1' }
        ] as Record<string, string>[]) {
            const road = new iD.osmWay({ id: 'w11', nodes: ['n11', 'n12'], tags });
            const g = new iD.coreGraph([...nodes, road]) as any;
            // the layout's lanes run left to right across the way (its edges from left to right)
            const drawn = laneLayout(road, g).lanes.map(lane => lane.ref);
            expect(laneNumbers(road, g, drawn), JSON.stringify(tags)).toEqual(drawn.map((_, i) => i + 1));
            expect(laneRefsOf(road, g, drawn.map((_, i) => i + 1).join(','))).toEqual(drawn);
        }
        // and the forward lanes are on the side traffic keeps to
        const twoWay = new iD.osmWay({ id: 'w11', nodes: ['n11', 'n12'], tags: { highway: 'primary', lanes: '4', 'lanes:forward': '2', 'lanes:backward': '2' } });
        const refs = laneRefsOf(twoWay, new iD.coreGraph([...nodes, twoWay]) as any, '1');
        expect(refs[0].direction).toBe(side === 'left' ? 'forward' : 'backward');
    });
});

