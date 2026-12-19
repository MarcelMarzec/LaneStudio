import { actionTraceRoadArea } from '../../../../modules/lanes/actions/trace_road_area';

describe('Trace road area adds the carriageway as an area:highway area', () => {
    it('adds one closed area per ring, tagged with the road\'s highway', () => {
        const graph = new iD.coreGraph([]);
        const ring: [number, number][] = [[0, 0], [0.001, 0], [0.001, 0.0001], [0, 0.0001], [0, 0]];
        const { action, wayIDs } = actionTraceRoadArea([ring, [[1, 1], [1, 1]]], 'primary');
        const after = action(graph);
        expect(wayIDs).toHaveLength(1);
        const way = after.entity(wayIDs[0]);
        expect(way.tags).toEqual({ 'area:highway': 'primary' });
        expect(way.nodes).toHaveLength(5);
        expect(way.nodes[0]).toBe(way.nodes[4]);
        expect(after.entity(way.nodes[1]).loc).toEqual([0.001, 0]);
    });
});
