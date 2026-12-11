import { laneLayout, placementProblems, type LaneLayout } from '../../../../modules/lanes/geometry/layout';
import { roadGeometry } from '../../../../modules/lanes/geometry/road_geometry';
import { parseLanes } from '../../../../modules/lanes/model';
import { placementPicks, withPlacement } from '../../../../modules/lanes/ui/placement';

// The examples of the wiki's Proposal:Placement, near Berlin (right-hand traffic): ways run west to east, so a way's
// left is north. 1 m ≈ 1/111320° of latitude.
const m = 1 / 111320;
const mx = m / Math.cos(52.52 * Math.PI / 180);
const origin: [number, number] = [13.40, 52.52];
const at = (dx: number, dy: number): [number, number] => [origin[0] + dx * mx, origin[1] + dy * m];
const back = (p: [number, number]): [number, number] => [(p[0] - origin[0]) / mx, (p[1] - origin[1]) / m];

type Section = { tags: Tags; reversed?: boolean };

/** A straight road of sections 40 m long, each its own way (w1, w2…) */
function road(sections: Section[]) {
    const nodes = sections.concat([{ tags: {} }]).map((_, i) => new iD.osmNode({ id: `n${i + 1}` as `n${number}`, loc: at(i * 40, 0) }));
    const ways = sections.map(({ tags, reversed }, i) => {
        const ids = [`n${i + 1}`, `n${i + 2}`] as `n${number}`[];
        return new iD.osmWay({ id: `w${i + 1}` as `w${number}`, nodes: reversed ? ids.reverse() : ids, tags });
    });
    return new iD.coreGraph([...nodes, ...ways]);
}

const layoutOf = (graph: InstanceType<typeof iD.coreGraph>, id: string) => laneLayout(graph.entity(id as `w${number}`) as any, graph);

/** A layout's kerbs at an end, as offsets from its way line (right positive) */
function kerbs(layout: LaneLayout, end: 'start' | 'end'): [number, number] {
    const widths = layout.widthsAlong ? layout.widthsAlong[end] : layout.lanes.map(l => l.width);
    const total = widths.reduce((sum, w) => sum + w, 0);
    const shift = end === 'start' ? layout.shiftStart : layout.shiftEnd;
    return [shift - total / 2, shift + total / 2];
}

/** Where the way line is across the lanes: lane edges as offsets from it, in lanes of 3.65 m */
const edgesInLanes = (layout: LaneLayout, end: 'start' | 'end' = 'start') =>
    layout.edges.map(e => Math.round((e + (end === 'start' ? layout.shiftStart : layout.shiftEnd)) / 3.65 * 100) / 100);

const motorway = (tags: Tags): Tags => ({ highway: 'motorway', oneway: 'yes', ...tags });
const primary = (tags: Tags): Tags => ({ highway: 'primary', ...tags });


describe('placement (wiki: Proposal:Placement)', () => {
    describe('the one-way example', () => {
        const graph = road([
            { tags: motorway({ lanes: '1' }) },
            { tags: motorway({ lanes: '2', placement: 'middle_of:1' }) },
            { tags: motorway({ lanes: '4', placement: 'middle_of:2' }) },
            { tags: motorway({ lanes: '3', placement: 'transition' }) },
            { tags: motorway({ lanes: '3', placement: 'right_of:1' }) }
        ]);

        it('counts lanes from 1 on the left, looking along the way', () => {
            // 1: no tag, the way down the middle
            expect(edgesInLanes(layoutOf(graph, 'w1'))).toEqual([-0.5, 0.5]);
            // 2: down the middle of lane 1, the lane added on the right
            expect(edgesInLanes(layoutOf(graph, 'w2'))).toEqual([-0.5, 0.5, 1.5]);
            // 3: down the middle of lane 2 of 4
            expect(edgesInLanes(layoutOf(graph, 'w3'))).toEqual([-1.5, -0.5, 0.5, 1.5, 2.5]);
            // 5: at the right of lane 1, which is the left of lane 2
            expect(edgesInLanes(layoutOf(graph, 'w5'))).toEqual([-1, 0, 1, 2]);
            const left = road([{ tags: motorway({ lanes: '3', placement: 'left_of:2' }) }]);
            expect(edgesInLanes(layoutOf(left, 'w1'))).toEqual([-1, 0, 1, 2]);
        });

        it('draws a transition joining the kerbs of the roads either side in straight lines', () => {
            const transition = layoutOf(graph, 'w4');
            const before = kerbs(layoutOf(graph, 'w3'), 'end');
            const after = kerbs(layoutOf(graph, 'w5'), 'start');
            kerbs(transition, 'start').forEach((k, i) => expect(k).toBeCloseTo(before[i], 6));
            kerbs(transition, 'end').forEach((k, i) => expect(k).toBeCloseTo(after[i], 6));
            expect(transition.joined).toEqual({ start: true, end: true });
            // the lane dropped narrows away beside the kerb moving in (both move in alike: the right)
            expect(transition.widthsAlong!.start.map(w => Math.round(w * 100) / 100)).toEqual([3.65, 3.65, 7.3]);
            expect(transition.widthsAlong!.end).toEqual([3.65, 3.65, 3.65]);
        });

        it('draws the transition straight, with nothing at the joins moving its kerbs', () => {
            const ways = ['w1', 'w2', 'w3', 'w4', 'w5'].map(id => graph.entity(id as `w${number}`) as any);
            const { pieces } = roadGeometry(ways, graph);
            const piece = (id: string) => pieces.find(p => p.wayID === id)!;
            const kerbLines = (id: string) => [piece(id).boundaries[0], piece(id).boundaries[piece(id).boundaries.length - 1]].map(line => line.map(back));
            const [left, right] = kerbLines('w4');
            const [leftBefore, rightBefore] = kerbLines('w3');
            const [leftAfter, rightAfter] = kerbLines('w5');
            // they meet the roads either side's kerbs
            expect(left[0][1]).toBeCloseTo(leftBefore[leftBefore.length - 1][1], 1);
            expect(right[0][1]).toBeCloseTo(rightBefore[rightBefore.length - 1][1], 1);
            expect(left[left.length - 1][1]).toBeCloseTo(leftAfter[0][1], 1);
            expect(right[right.length - 1][1]).toBeCloseTo(rightAfter[0][1], 1);
            // and the kerbs of the roads either side are where their placement puts them, not shifted to line up
            expect(leftAfter[0][1]).toBeCloseTo(3.65, 1);
            expect(rightAfter[0][1]).toBeCloseTo(-7.3, 1);
        });
    });

    describe('the two-way example', () => {
        const graph = road([
            { tags: primary({ lanes: '2' }) },
            { tags: primary({ lanes: '3', 'lanes:backward': '2', 'lanes:forward': '1', 'placement:forward': 'left_of:1' }) },
            { tags: primary({ lanes: '3', 'lanes:backward': '2', 'lanes:forward': '1', placement: 'transition' }) },
            { tags: primary({ lanes: '4', 'lanes:backward': '2', 'lanes:forward': '2', 'placement:backward': 'middle_of:1' }) },
            { tags: primary({ lanes: '3', 'lanes:backward': '2', 'lanes:forward': '1' }) }
        ]);

        it('counts each direction\'s lanes looking the way it goes', () => {
            // 2: on the left of forward lane 1, the centre line
            expect(edgesInLanes(layoutOf(graph, 'w2'))).toEqual([-2, -1, 0, 1]);
            // ... which is also the left of backward lane 1, looking the other way
            const backward = road([{ tags: primary({ lanes: '3', 'lanes:backward': '2', 'lanes:forward': '1', 'placement:backward': 'left_of:1' }) }]);
            expect(edgesInLanes(layoutOf(backward, 'w1'))).toEqual([-2, -1, 0, 1]);
            // 4: down the middle of backward lane 1, the backward lane beside the centre line
            expect(edgesInLanes(layoutOf(graph, 'w4'))).toEqual([-1.5, -0.5, 0.5, 1.5, 2.5]);
            // 5: no tag, the way down the middle
            expect(edgesInLanes(layoutOf(graph, 'w5'))).toEqual([-1.5, -0.5, 0.5, 1.5]);
        });

        it('joins a transition to the kerbs either side', () => {
            const transition = layoutOf(graph, 'w3');
            expect(kerbs(transition, 'start').map(k => Math.round(k / 3.65 * 100) / 100)).toEqual([-2, 1]);
            expect(kerbs(transition, 'end').map(k => Math.round(k / 3.65 * 100) / 100)).toEqual([-1.5, 2.5]);
        });

        it('takes a transition\'s ends from a road drawn the other way', () => {
            const reversed = road([
                { tags: primary({ lanes: '3', 'lanes:backward': '1', 'lanes:forward': '2', 'placement:backward': 'left_of:1' }), reversed: true },
                { tags: primary({ lanes: '3', 'lanes:backward': '2', 'lanes:forward': '1', placement: 'transition' }) },
                { tags: primary({ lanes: '3', 'lanes:backward': '2', 'lanes:forward': '1' }) }
            ]);
            // w1, drawn east to west, has its two forward lanes north of its line: west to east, two lanes on the left
            expect(kerbs(layoutOf(reversed, 'w2'), 'start').map(k => Math.round(k / 3.65 * 100) / 100)).toEqual([-2, 1]);
        });

        it('a lane added along a transition opens from nothing beside the kerb moving out', () => {
            const added = road([
                { tags: primary({ lanes: '3', 'lanes:backward': '2', 'lanes:forward': '1', 'placement:forward': 'left_of:1' }) },
                { tags: primary({ lanes: '4', 'lanes:backward': '2', 'lanes:forward': '2', placement: 'transition' }) },
                { tags: primary({ lanes: '4', 'lanes:backward': '2', 'lanes:forward': '2', 'placement:backward': 'middle_of:1' }) }
            ]);
            const widths = layoutOf(added, 'w2').widthsAlong!;
            expect(widths.start).toEqual([3.65, 3.65, 3.65, 0]);
            expect(widths.end).toEqual([3.65, 3.65, 3.65, 3.65]);
        });
    });

    it('counts a one-way road drawn against its traffic along the way too', () => {
        const graph = road([{ tags: primary({ oneway: '-1', lanes: '2', placement: 'middle_of:1' }) }]);
        // lane 1 is the left one looking along the way (north), whichever way the traffic goes
        expect(edgesInLanes(layoutOf(graph, 'w1'))).toEqual([-0.5, 0.5, 1.5]);
    });

    it('counts every lane along the way for a plain placement on a two-way road', () => {
        const graph = road([{ tags: primary({ lanes: '3', 'lanes:backward': '2', 'lanes:forward': '1', placement: 'right_of:2' }) }]);
        expect(edgesInLanes(layoutOf(graph, 'w1'))).toEqual([-2, -1, 0, 1]);
    });

    it('reads placement:start and placement:end, and placement:forward:start', () => {
        // the wiki's motorway exit drawn down the middle where it can be: B moves from lane 2's middle to its right
        const graph = road([{ tags: motorway({ lanes: '4', 'placement:start': 'middle_of:2', 'placement:end': 'right_of:2' }) }]);
        expect(edgesInLanes(layoutOf(graph, 'w1'), 'start')).toEqual([-1.5, -0.5, 0.5, 1.5, 2.5]);
        expect(edgesInLanes(layoutOf(graph, 'w1'), 'end')).toEqual([-2, -1, 0, 1, 2]);
        const twoWay = road([{ tags: primary({ lanes: '4', 'placement:forward:start': 'left_of:2', 'placement:forward': 'left_of:1' }) }]);
        expect(edgesInLanes(layoutOf(twoWay, 'w1'), 'start')).toEqual([-3, -2, -1, 0, 1]);
        expect(edgesInLanes(layoutOf(twoWay, 'w1'), 'end')).toEqual([-2, -1, 0, 1, 2]);
    });

    it('takes an end with no placement from the road joining there, as the wiki allows', () => {
        const graph = road([
            { tags: motorway({ lanes: '3' }) },
            { tags: motorway({ lanes: '4', 'placement:end': 'right_of:2' }) }
        ]);
        const layout = layoutOf(graph, 'w2');
        // the start meets the three lanes before kerb to kerb, the new lane opening beside the kerb moving out
        expect(kerbs(layout, 'start').map(k => Math.round(k / 3.65 * 100) / 100)).toEqual([-1.5, 1.5]);
        expect(layout.widthsAlong!.start).toEqual([3.65, 3.65, 3.65, 0]);
        expect(edgesInLanes(layout, 'end')).toEqual([-2, -1, 0, 1, 2]);
        // a transition's own start wins over the road before
        const own = road([
            { tags: motorway({ lanes: '3' }) },
            { tags: motorway({ lanes: '4', placement: 'transition', 'placement:start': 'middle_of:1' }) }
        ]);
        expect(edgesInLanes(layoutOf(own, 'w2'), 'start')).toEqual([-0.5, 0.5, 1.5, 2.5, 3.5]);
        expect(layoutOf(own, 'w2').joined).toBeUndefined();
    });

    it('leaves a slip road\'s transition at a fork to the fork, which knows the lane it leaves from', () => {
        const nodes = [
            new iD.osmNode({ id: 'n1', loc: at(0, 0) }), new iD.osmNode({ id: 'n2', loc: at(80, 0) }),
            new iD.osmNode({ id: 'n3', loc: at(160, 0) }), new iD.osmNode({ id: 'n4', loc: at(150, -15) })
        ];
        const graph = new iD.coreGraph([...nodes,
            new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2'], tags: motorway({ lanes: '3', placement: 'right_of:1' }) }),
            new iD.osmWay({ id: 'w2', nodes: ['n2', 'n3'], tags: motorway({ lanes: '2' }) }),
            new iD.osmWay({ id: 'w3', nodes: ['n2', 'n4'], tags: { highway: 'motorway_link', oneway: 'yes', lanes: '1', placement: 'transition' } })
        ]);
        expect(layoutOf(graph, 'w3').joined).toBeUndefined();
        expect(layoutOf(graph, 'w3').shiftStart).toBe(0);
    });

    describe('tags the wiki does not describe', () => {
        const problems = (tags: Tags) => placementProblems(tags, parseLanes(tags, { driveSide: 'right' }));

        it('finds values and lanes that are not placement values', () => {
            expect(problems(motorway({ lanes: '2', placement: 'middle' }))).toEqual([{ key: 'placement', value: 'middle', problem: 'value' }]);
            expect(problems(motorway({ lanes: '2', placement: 'right_of:3' }))).toEqual([{ key: 'placement', value: 'right_of:3', problem: 'lane' }]);
            expect(problems(primary({ lanes: '3', 'lanes:forward': '1', 'lanes:backward': '2', 'placement:forward': 'middle_of:2' })))
                .toEqual([{ key: 'placement:forward', value: 'middle_of:2', problem: 'lane' }]);
            expect(problems(motorway({ lanes: '2', placement: 'transition', 'placement:start': 'left_of:1' }))).toEqual([]);
        });

        it('counts a plain placement on a two-way road per direction, as the wiki does', () => {
            const tags = primary({ lanes: '3', 'lanes:backward': '2', 'lanes:forward': '1' });
            // the centre line, the right of lane 2 along the way: the left of forward lane 1
            expect(problems({ ...tags, placement: 'right_of:2' }))
                .toEqual([{ key: 'placement', value: 'right_of:2', problem: 'twoway', fix: { key: 'placement:forward', value: 'left_of:1' } }]);
            // the left kerb, the left of lane 1 along the way: the right of backward lane 2, looking the other way
            expect(problems({ ...tags, 'placement:start': 'left_of:1' }))
                .toEqual([{ key: 'placement:start', value: 'left_of:1', problem: 'twoway', fix: { key: 'placement:backward:start', value: 'right_of:2' } }]);
            expect(problems({ ...tags, placement: 'transition' })).toEqual([]);
        });
    });

    describe('the field\'s choices', () => {
        it('offers every lane edge and middle, as the wiki tags them', () => {
            const oneWay = road([{ tags: motorway({ lanes: '2' }) }]);
            expect(placementPicks(layoutOf(oneWay, 'w1')).map(p => `${p.key}=${p.value}`)).toEqual([
                'placement=left_of:1', 'placement=middle_of:1', 'placement=right_of:1', 'placement=middle_of:2', 'placement=right_of:2'
            ]);
            const twoWay = road([{ tags: primary({ lanes: '3', 'lanes:backward': '2', 'lanes:forward': '1' }) }]);
            const picks = placementPicks(layoutOf(twoWay, 'w1'));
            expect(picks.map(p => `${p.key}=${p.value}`)).toEqual([
                'placement:backward=right_of:2', 'placement:backward=middle_of:2', 'placement:backward=left_of:2',
                'placement:backward=middle_of:1', 'placement:forward=left_of:1', 'placement:forward=middle_of:1', 'placement:forward=right_of:1'
            ]);
            // each where the drawing puts the way line
            const layout = layoutOf(twoWay, 'w1');
            for (const pick of picks) {
                const placed = road([{ tags: primary({ lanes: '3', 'lanes:backward': '2', 'lanes:forward': '1', [pick.key]: pick.value }) }]);
                expect(layoutOf(placed, 'w1').shiftStart).toBeCloseTo(pick.at, 6);
                expect(pick.at).toBeCloseTo(-layout.edges[Math.floor(pick.slot)] - (pick.slot % 1 ? layout.lanes[Math.floor(pick.slot)].width / 2 : 0), 6);
            }
        });

        it('writes one tag for the whole way, or one for each end, replacing the others', () => {
            const twoWay = road([{ tags: primary({ lanes: '3', 'lanes:backward': '2', 'lanes:forward': '1' }) }]);
            const [kerb, , , , centre] = placementPicks(layoutOf(twoWay, 'w1'));
            const tags = { highway: 'primary', placement: 'middle_of:1', 'placement:end': 'right_of:1' };
            expect(withPlacement(tags, centre, centre)).toEqual({ highway: 'primary', 'placement:forward': 'left_of:1' });
            expect(withPlacement(tags, kerb, centre)).toEqual({
                highway: 'primary', 'placement:backward:start': 'right_of:2', 'placement:forward:end': 'left_of:1'
            });
            // an end left to the road joining there keeps a transition
            expect(withPlacement({ placement: 'transition' }, centre, undefined)).toEqual({ 'placement:forward:start': 'left_of:1', placement: 'transition' });
            expect(withPlacement(tags, undefined, undefined)).toEqual({ highway: 'primary' });
        });
    });
});
