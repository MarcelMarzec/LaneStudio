import { easeInto, joinInto } from '../../../../modules/lanes/svg/routing';

describe('a route line joining the next road', () => {
    it('joins a road whose lanes begin behind the lane turned from further on, so the turn does not loop back', () => {
        // a right-turn slip lane heading south (screen y down) ending 7 m short of the road it turns west into
        const line: [number, number][] = [[606, 345], [415, 289]];
        const joined = joinInto([578, 278], [-0.23, 0.97], line);
        expect(joined[0][0]).toBeLessThan(578);
        expect(joined[joined.length - 1]).toEqual([415, 289]);
    });

    it('leaves a road starting ahead of the lane alone', () => {
        const line: [number, number][] = [[0, 20], [0, 100]];
        expect(joinInto([0, 10], [0, 1], line)).toBe(line);
        const turn: [number, number][] = [[10, 20], [100, 20]];
        expect(joinInto([0, 10], [0, 1], turn)).toBe(turn);
    });
});

describe('a route carrying straight on where the road gains lanes', () => {
    // 10 px to the metre; the lane left ends at x = 0, heading east (x up) along y = 0
    // one to three lanes across (3.5 m each), from a lane ending 1 m past where the new lanes start, on a 50 m road
    // (Ropewalk, Lincoln: w1589747429 into w108897351, one lane across; w1589747424 into w951231045, two)
    it.each([1, 2, 3])('eases %i lane(s) across into a lane beside it, without stepping sideways or folding back', across => {
        const line: [number, number][] = [[-10, 35 * across], [500, 35 * across]];
        const eased = easeInto([0, 0], [1, 0], line, 10)!;
        expect(eased[0]).toEqual([0, 0]);
        expect(eased[eased.length - 1]).toEqual([500, 35 * across]);
        for (let i = 1; i < eased.length; i++) {
            // always going forward, never across more than half the way it goes on, and only ever outwards
            const [dx, dy] = [eased[i][0] - eased[i - 1][0], eased[i][1] - eased[i - 1][1]];
            expect(dx).toBeGreaterThan(0);
            expect(Math.abs(dy)).toBeLessThan(dx / 2);
            expect(dy).toBeGreaterThanOrEqual(0);
        }
        // in its lane well before the road's end
        const inLane = eased.findIndex(p => Math.abs(p[1] - 35 * across) < 0.5);
        expect(eased[inLane][0]).toBeLessThanOrEqual(410);
    });

    it('leaves a turn, or a lane starting across a junction, to be joined by a curve', () => {
        expect(easeInto([0, 0], [1, 0], [[20, 10], [20, 200]], 10)).toBeNull();
        expect(easeInto([0, 0], [1, 0], [[80, 35], [400, 35]], 10)).toBeNull();
    });
});
