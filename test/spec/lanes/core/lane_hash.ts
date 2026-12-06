import { laneHashParams, laneNumbers, laneRefsOf } from '../../../../modules/lanes/core/lane_hash';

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
});
