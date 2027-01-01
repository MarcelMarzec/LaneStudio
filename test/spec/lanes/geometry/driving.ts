import type { Vec2 } from '../../../../modules/geo/vector';
import { bodies, driveAlong, driveTo, isBehind, lockOf, outlined, rewound, turnRound, turningCircle, wheels, type Pose } from '../../../../modules/lanes/geometry/driving';
import { ghostKinds, ghostLines, turned, middleOf } from '../../../../modules/lanes/geometry/ghosts';

const kind = (id: string) => ghostKinds.find(k => k.id === id)!;
const steering = (id: string) => kind(id).steering!;
const north: Pose = { front: [0, 0], heading: Math.PI / 2, trailer: Math.PI / 2 };
const last = <T>(list: T[]) => list[list.length - 1];
const width = (points: Vec2[], axis: 0 | 1) => Math.max(...points.map(p => p[axis])) - Math.min(...points.map(p => p[axis]));

describe('how a ghost drives', () => {
    it('goes straight to a place ahead, its trailer behind it', () => {
        const end = last(driveTo(north, steering('articulated'), [0, 30]));
        expect(end.front[0]).toBeCloseTo(0);
        expect(end.front[1]).toBeCloseTo(30, 0);
        expect(end.heading).toBeCloseTo(Math.PI / 2);
        expect(end.trailer).toBeCloseTo(Math.PI / 2);
    });

    it('can\'t be steered into its own turning circle, and is not driven to what is behind it', () => {
        expect(driveTo(north, steering('bus'), [5, 1])).toEqual([]);
        expect(driveTo(north, steering('bus'), [0, -10])).toEqual([]);
        expect(isBehind(north, [0, -10])).toBe(true);
        expect(isBehind(north, [0, 10])).toBe(false);
        // a car turns where a bus can't
        expect(driveTo(north, steering('car'), [10, 2]).length).toBeGreaterThan(0);
        expect(driveTo(north, steering('bus'), [10, 2])).toEqual([]);
    });

    it('goes back the way it came', () => {
        const poses = [north, ...driveTo(north, steering('bus'), [0, 20])];
        const back = rewound(poses, [0, 5]);
        expect(last(back).front[1]).toBeCloseTo(5, 0);
        expect(back.length).toBeLessThan(poses.length);
        expect(rewound(poses, [0, -50])).toEqual([north]);
    });

    it('turns round between kerbs as far apart as its turning circle', () => {
        for (const id of ['car', 'van', 'fire_engine', 'refuse', 'rigid', 'bus']) {
            const outer = turnRound(north, steering(id), 'right').map(pose => wheels(pose, steering(id))[0]);
            // (the front wheel starts out straight ahead, so a little of the circle is before it)
            expect(width(outer, 0), id).toBeGreaterThan(turningCircle(steering(id)) * 0.9);
            expect(width(outer, 0), id).toBeLessThan(turningCircle(steering(id)) * 1.01);
        }
    });

    it('keeps the longest within the circle European law asks of them: 12.5 m outside, 5.3 m inside', () => {
        for (const id of ['articulated', 'bus', 'bendy_bus']) {
            const s = steering(id);
            const lock = lockOf({ ...s, kerbRadius: turningCircle(s) / 2 });
            // (once it has gone round and its trailer follows; the middle of the turn is to the left of its back axle)
            const settled = last(turnRound(last(turnRound(north, s, 'left')), s, 'left'));
            const { front: [x, y], heading } = settled;
            const back: Vec2 = [x - s.wheelbase * Math.cos(heading), y - s.wheelbase * Math.sin(heading)];
            const across = s.wheelbase / Math.tan(lock);
            const middle: Vec2 = [back[0] - across * Math.sin(heading), back[1] + across * Math.cos(heading)];
            // (the inside of a side is nearer than its corners)
            const edges = bodies(settled, s, kind(id).width).flatMap(part => part.flatMap((a, i) => {
                const b = part[(i + 1) % part.length];
                return Array.from({ length: 20 }, (_, n): Vec2 => [a[0] + (b[0] - a[0]) * n / 20, a[1] + (b[1] - a[1]) * n / 20]);
            }));
            const far = edges.map(p => Math.hypot(p[0] - middle[0], p[1] - middle[1]));
            expect(Math.max(...far), id).toBeLessThan(12.55);
            expect(Math.min(...far), id).toBeGreaterThan(5);
        }
    });

    it('follows a line, and says where that asks for more than it can steer', () => {
        const corner: Vec2[] = [[0, 0], [0, 40], [40, 40]];
        const wide: Vec2[] = Array.from({ length: 30 }, (_, i): Vec2 => [60 - 60 * Math.cos(i * Math.PI / 58), 60 * Math.sin(i * Math.PI / 58)]);
        expect(driveAlong(wide, steering('articulated')).tight).toEqual([]);
        const { poses, tight } = driveAlong(corner, steering('articulated'));
        expect(tight.length).toBe(1);
        expect(Math.hypot(tight[0][0][0], tight[0][0][1] - 40)).toBeLessThan(5);
        expect(last(poses).front[0]).toBeCloseTo(40, 0);
        // its trailer cuts the corner
        const trailers = poses.map(pose => wheels(pose, steering('articulated'))[4]);
        expect(trailers.some(([x, y]) => x > 2 && y < 37)).toBe(true);
        expect(driveAlong([[0, 0], [0, 0]], steering('car'))).toEqual({ poses: [], tight: [] });
        expect(driveAlong([[0, 0], [0, 5000]], steering('car'), 100).poses.length).toBe(401);
    });

    it('draws fewer outlines where it goes straight, leaving no gap', () => {
        const straight = outlined([north, ...driveTo(north, steering('car'), [0, 100])], 4.5);
        expect(straight.length).toBeLessThan(60);
        straight.slice(1).forEach((pose, i) => expect(pose.front[1] - straight[i].front[1]).toBeLessThan(4.5));
    });
});

describe('the ghosts', () => {
    it('are as large as they say', () => {
        for (const k of ghostKinds) {
            const { outlines, details } = ghostLines(k, { front: [0, 0], heading: 0, trailer: 0 });
            const points = outlines.flat();
            expect(width(points, 0), k.id).toBeCloseTo(k.length, 0);
            expect(width(k.id === 'bicycle' ? details.flat() : points, 1), k.id).toBeCloseTo(k.width, 0);
        }
    });

    it('turn about their middles, and bend to the left or the right', () => {
        const pose = turned(kind('bus'), north, 0);
        expect(pose.heading).toBe(0);
        const [a, b] = [middleOf(kind('bus'), north), middleOf(kind('bus'), pose)];
        expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeCloseTo(0);
        const ends = (flipped: boolean) => ghostLines(kind('bend_50'), { front: [0, 0], heading: 0, trailer: 0 }, flipped).outlines[0][0][1];
        expect(ends(false)).toBeGreaterThan(0);
        expect(ends(true)).toBeCloseTo(-ends(false));
    });
});
