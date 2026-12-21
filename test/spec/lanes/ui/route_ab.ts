import { describe, expect, it } from 'vitest';
import type { EngineRoute } from '../../../../modules/lanes/engine/protocol';
import { bestOrder, joinLegs } from '../../../../modules/lanes/ui/route_ab';

describe('Route from A to B with stops', () => {
    it('puts the stops in the quickest order, A first and B last', () => {
        // A = 0, stops 1…3, B = 4 on a line: A 0, stop 1 at 30, stop 2 at 10, stop 3 at 20, B at 40
        const at = [0, 30, 10, 20, 40];
        const times = at.map(a => at.map(b => Math.abs(a - b)));
        expect(bestOrder(times)).toEqual([1, 2, 0]);
        expect(bestOrder([[0, 1, 2], [1, 0, 1], [2, 1, 0]])).toEqual([0]);
        // a stop no route reaches
        expect(bestOrder([[0, null, 1, 3], [null, 0, null, null], [1, null, 0, 1], [3, null, 1, 0]])).toBeNull();
    });
    it('joins the legs, each arrival but the last a stop', () => {
        const leg = (metres: number, ways: number[]): EngineRoute => ({
            metres, seconds: metres / 10, ways, path: [[0, 0], [1, 1]], lanes: null, lanePath: null,
            steps: [{ turn: 'arrive', metres, seconds: metres / 10 } as EngineRoute['steps'][number]]
        });
        const joined = joinLegs([leg(100, [1]), leg(50, [2, 3])]);
        expect(joined).toMatchObject({ metres: 150, seconds: 15, ways: [1, 2, 3], lanes: null });
        expect(joined.steps.map(s => s.turn)).toEqual(['stop', 'arrive']);
        // each step's distance from the start
        expect(joined.steps.map(s => s.metres)).toEqual([100, 150]);
    });
});
