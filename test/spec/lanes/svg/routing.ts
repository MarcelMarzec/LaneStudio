import { select as d3_select } from 'd3-selection';

import { laneRouting } from '../../../../modules/lanes/core/lane_routing';
import { arrowhead, drawRoutes } from '../../../../modules/lanes/svg/routing';

describe('the Route tool\'s lines', () => {
    it('ends a line with an arrowhead the way it goes over its last few pixels', () => {
        // (a last point a hair back from the one before doesn't turn it round)
        expect(arrowhead([[0, 0], [50, 0], [49.9, 0]], 10, 0.5)).toBe('M49.9,0.0L39.9,5.0L39.9,-5.0Z');
        expect(arrowhead([[0, 0]], 10)).toBe('');
    });

    it('draws each route in its colour, numbered, with the lane it is from, the lanes leading in and the closed ways', () => {
        const context = iD.coreContext();
        const routing = laneRouting(context);
        const focus = { kind: 'lane' as const, wayID: 'w1' as const, ref: { direction: 'forward' as const, index: 0 }, from: 0, to: 1 };
        routing.routes = () => ({ kind: 'lane', focus, result: {
            routes: [
                { turns: [], metres: 100, end: 'limit', line: [[0, 0], [0.001, 0]] },
                { turns: [], metres: 100, end: 'dead_end', line: [[0, 0], [0, 0.001]] }
            ],
            incoming: [{ way: 5, line: [[-0.001, 0], [0, 0]] }],
            blocked: [{ node: 1, from: 1, way: 4, why: 'no_right_turn', line: [[0, 0], [0, -0.001]] }]
        } });
        const g = d3_select(document.createElementNS('http://www.w3.org/2000/svg', 'g'));
        const lane: [number, number][] = [[-0.001, 0], [0, 0], [0, 0.00003], [-0.001, 0.00003]];
        drawRoutes(g as any, context, ([lon, lat]) => [lon * 1e5, -lat * 1e5], lane);
        expect(g.selectAll('.route-line').size()).toBe(2);
        expect(g.selectAll('.route-incoming').size()).toBe(1);
        expect(g.selectAll('.route-start').size()).toBe(1);
        expect(g.select('.route-blocked title').text()).toBe('no_right_turn');
        // the stub is 9 m of the closed road, not all of it
        expect(g.select('.route-blocked').attr('d')).toBe('M0.0,0.0L0.0,8.1');
        expect(g.selectAll('text').nodes().map((n: any) => n.textContent).sort()).toEqual(['1', '2']);

        routing.routes = () => null;
        drawRoutes(g as any, context, ([lon, lat]) => [lon * 1e5, -lat * 1e5]);
        expect(g.selectAll('path').size()).toBe(0);
    });
});
