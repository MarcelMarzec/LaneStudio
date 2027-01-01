import type { Vec2 } from '../../../../modules/geo/vector';
import { anglesBetween, leaves, speedsFor, tightestBend } from '../../../../modules/lanes/geometry/bends';
import { metricFrame } from '../../../../modules/lanes/geometry/frame';
import { anglesOf, bendOf } from '../../../../modules/lanes/studio/road_shape';

const { toLoc } = metricFrame([100, 20]);
const arc = (radius: number, step: number, count = 8): Vec2[] => Array.from({ length: count }, (_, i) => toLoc([radius * Math.cos(i * step), radius * Math.sin(i * step)]));

describe('how tight a road is', () => {
    it('finds the radius a bend was drawn with', () => {
        expect(tightestBend(arc(100, 0.1))!.radius).toBeCloseTo(100, -1);
        expect(tightestBend(arc(1020, 0.05))!.radius / 1020).toBeCloseTo(1, 1);
        const closed = arc(20, Math.PI / 6, 12);
        expect(tightestBend([...closed, closed[0]])!.radius).toBeCloseTo(20, -1);
    });

    it('takes a corner with nothing round it as a tight one, and a straight road as none', () => {
        const corner = tightestBend([toLoc([0, 0]), toLoc([0, 200]), toLoc([200, 200])])!;
        expect(corner.index).toBe(1);
        expect(corner.radius).toBeLessThan(6);
        expect(tightestBend([toLoc([0, 0]), toLoc([0, 200]), toLoc([0, 400])])).toBeNull();
    });

    it('gives the speeds of CD 109 from 50 km/h, and slower ones for tighter bends', () => {
        for (const [radius, speed] of [[1020, 120], [720, 100], [510, 85], [360, 70], [255, 60], [180, 50]]) {
            expect(Math.abs(speedsFor(radius).comfortable - speed), String(radius)).toBeLessThan(1.5);
        }
        // a town corner of 16 m: slower than 30 km/h, but not a crawl
        const { comfortable, possible } = speedsFor(16);
        expect(comfortable).toBeGreaterThan(15);
        expect(possible).toBeGreaterThan(comfortable);
        expect(possible).toBeLessThan(30);
        // no jump where one rule takes over from the other
        expect(speedsFor(89).possible - speedsFor(88).possible).toBeLessThan(0.5);
    });

    it('takes a road\'s direction a little way from the junction', () => {
        const direction = leaves([toLoc([0, 0]), toLoc([0, 1]), toLoc([40, 1])])!;
        expect(direction[0]).toBeGreaterThan(0.99);
        expect(leaves([toLoc([0, 0]), toLoc([0, 0])])).toBeNull();
    });

    it('measures the angles round a junction', () => {
        const angles = anglesBetween([[1, 0], [0, 1], [-1, 0]]).map(({ degrees }) => Math.round(degrees));
        expect(angles).toEqual([90, 90, 180]);
        expect(anglesBetween([[1, 0]])).toEqual([]);
    });
});

describe('the road selected', () => {
    const node = (id: `n${number}`, at: Vec2) => new iD.osmNode({ id, loc: toLoc(at) });
    const graph = new iD.coreGraph([
        node('n1', [-100, 0]), node('n2', [0, 0]), node('n3', [100, 0]), node('n4', [60, 60]), node('n5', [60, 200]),
        new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2', 'n3'], tags: { highway: 'primary', name: 'High Street', maxspeed: '50' } }),
        new iD.osmWay({ id: 'w2', nodes: ['n2', 'n4', 'n5'], tags: { highway: 'residential', name: 'Hill Road', maxspeed: '80' } }),
        new iD.osmWay({ id: 'w3', nodes: ['n2', 'n5'], tags: { waterway: 'stream' } })
    ]) as unknown as iD.Graph;

    it('says whether its tightest bend suits its limit', () => {
        expect(bendOf(graph, ['w1'])).toBeNull();
        const bend = bendOf(graph, ['w1', 'w2'])!;
        expect(bend.way).toBe('w2');
        expect(bend.limit).toBe(80);
        expect(bend.verdict).toBe('too_tight');
        expect(bendOf(graph, ['w3'])).toBeNull();
    });

    it('gives the angles it meets other roads at, sharpest first', () => {
        const [sharpest, ...rest] = anglesOf(graph, ['w1']);
        expect(Math.round(sharpest.degrees)).toBe(45);
        expect(sharpest.road).toBe('Hill Road');
        expect(rest).toEqual([]);
        expect(anglesOf(graph, ['n2']).length).toBe(1);
        expect(anglesOf(graph, ['n1'])).toEqual([]);
        expect(anglesOf(graph, ['w1', 'w2'])).toEqual([]);
    });
});
