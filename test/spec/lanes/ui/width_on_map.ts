import { actionPaintLane } from '../../../../modules/lanes/actions/paint_lane';
import { laneLayout } from '../../../../modules/lanes/geometry/layout';
import { laneRefOf } from '../../../../modules/lanes/model';
import { placementPicks } from '../../../../modules/lanes/ui/placement';
import {
    actionWidthAtEnd, actionWidthOnModel, edgesAfterDrag, kerbsCrossing, placementAfterDrag, placementAfterEndDrag
} from '../../../../modules/lanes/ui/width_on_map';

const m = 1 / 111320;
const mx = m / Math.cos(52.52 * Math.PI / 180);
const at = (dx: number, dy: number): [number, number] => [13.40 + dx * mx, 52.52 + dy * m];

/** a one-way road west to east, w1 */
function road(tags: Tags) {
    return new iD.coreGraph([
        new iD.osmNode({ id: 'n1', loc: at(0, 0) }), new iD.osmNode({ id: 'n2', loc: at(80, 0) }),
        new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2'], tags: { highway: 'primary', oneway: 'yes', lanes: '3', ...tags } })
    ]);
}
const refs = ['forward:0', 'forward:1', 'forward:2'].map(laneRefOf);
const centred = [-4.5, -1.5, 1.5, 4.5];

/**
 * Plan step 3f, Width on the model: the handles across a way where the new engine draws its lane edges write
 * `width:lanes`, and `placement` only where the way line then sits on another lane edge or middle
 */
describe('Width on the model', () => {
    it('trades width between the lanes either side of a line, and keeps the other kerb where a kerb is dragged', () => {
        expect(edgesAfterDrag(centred, 1, -1)).toEqual([-4.5, -1, 1.5, 4.5]);
        expect(edgesAfterDrag(centred, 3, 5.5)).toEqual([-4.5, -1.5, 1.5, 5.5]);
        expect(edgesAfterDrag(centred, 0, -5.5)).toEqual([-5.5, -1.5, 1.5, 4.5]);
        expect(edgesAfterDrag(centred, 2, -1)).toBeNull();
    });

    it('writes width:lanes alone while the way line stays in the carriageway\'s middle', () => {
        const graph = road({ 'width:lanes': '3|3|3' });
        expect(actionWidthOnModel('w1', refs, [-4.5, -1, 1.5, 4.5], false)(graph).entity('w1').tags).toEqual(
            { highway: 'primary', oneway: 'yes', lanes: '3', 'width:lanes': '3.5|2.5|3' });
        // a kerb moved 0.4 m moves the middle 0.2 m: still the middle
        expect(actionWidthOnModel('w1', refs, [-4.5, -1.5, 1.5, 4.9], true)(graph).entity('w1').tags).toEqual(
            { highway: 'primary', oneway: 'yes', lanes: '3', 'width:lanes': '3|3|3.4' });
    });

    it('writes placement where a dragged kerb leaves the way line on another lane edge or middle', () => {
        const graph = road({ 'width:lanes': '3|3|3' });
        const tags = actionWidthOnModel('w1', refs, [-4.5, -1.5, 1.5, 7.5], true)(graph).entity('w1').tags;
        expect(tags['width:lanes']).toBe('3|3|6');
        expect(tags.placement).toBe('middle_of:2');
    });

    it('moves placement only when the way line is no longer where it says', () => {
        const graph = road({ 'width:lanes': '3|3|3', placement: 'right_of:1' });
        const picks = placementPicks(laneLayout(graph.entity('w1') as any, graph));
        // the way line still on the first line: left as it is
        expect(placementAfterDrag(graph.entity('w1').tags, picks, [-3, 0, 4, 6], false)).toBeUndefined();
        // the first line dragged 1 m from the way line, which is now on the left kerb
        expect(placementAfterDrag(graph.entity('w1').tags, picks, [0, 1, 6, 9], false)?.value).toBe('left_of:1');
        // the fit's move is not written for a way with no placement
        const plain = road({ 'width:lanes': '3|3|3' });
        expect(placementAfterDrag(plain.entity('w1').tags, picks, [-6, -3, 0, 3], false, -1.5)).toBeUndefined();
        expect(placementAfterDrag(plain.entity('w1').tags, picks, [-6, -3, 0, 3], false)?.value).toBe('right_of:2');
        // placement split at the ends is left alone
        expect(placementAfterDrag({ 'placement:start': 'right_of:1', 'placement:end': 'right_of:2' }, picks, [0, 1, 6, 9], true)).toBeUndefined();
    });

    it('closes a lane to nothing at an end of the road, and stops there', () => {
        expect(edgesAfterDrag(centred, 3, 1.8, true)).toEqual([-4.5, -1.5, 1.5, 1.5]);
        expect(edgesAfterDrag(centred, 3, -2, true)).toEqual([-4.5, -1.5, 1.5, 1.5]);
        expect(edgesAfterDrag(centred, 0, 2, true)).toEqual([-1.5, -1.5, 1.5, 4.5]);
        expect(edgesAfterDrag(centred, 3, 2.3, true)![3]).toBeCloseTo(2.3, 9);
    });

    it('writes the lanes that are not as wide at an end as the rest of the way, in width:lanes:start or :end', () => {
        const graph = road({ 'width:lanes': '3|3|3' });
        const tags = actionWidthAtEnd('w1', refs, { start: [-4.5, -1.5, 1.5, 1.5], end: centred }, 'start', true)(graph).entity('w1').tags;
        expect(tags).toMatchObject({ 'width:lanes': '3|3|3', 'width:lanes:start': '||0', 'placement': 'middle_of:2' });
        // back as wide as the rest: nothing to say about that end
        const back = actionWidthAtEnd('w1', refs, { start: centred, end: centred }, 'start', true)(road(tags)).entity('w1').tags;
        expect(back['width:lanes:start']).toBeUndefined();
        // a line between lanes, and a road with a width of its own there kept in step
        const own = actionWidthAtEnd('w1', refs, { start: centred, end: [-4.5, -1.5, 1.5, 5.5] }, 'end', true)(road({ 'width:lanes': '3|3|3', 'width:end': '9' }));
        expect(own.entity('w1').tags).toMatchObject({ 'width:lanes:end': '3|3|4', 'width:end': '10' });
    });

    it('gives placement to both ends where one pick holds at both, else to each', () => {
        const graph = road({ 'width:lanes': '3|3|3' });
        const picks = placementPicks(laneLayout(graph.entity('w1') as any, graph));
        const values = (drawn: Parameters<typeof placementAfterEndDrag>[2], tags: Tags = {}) => {
            const said = placementAfterEndDrag(tags, picks, drawn, 'end', true);
            return said && [said.start.value, said.end.value];
        };
        expect(values({ start: centred, end: centred })).toBeUndefined();
        expect(values({ start: centred, end: [-4.5, -1.5, 1.5, 7.5] })).toEqual(['middle_of:2', 'middle_of:2']);
        expect(values({ start: centred, end: [-9, -6, -3, 0] })).toEqual(['middle_of:2', 'right_of:3']);
        expect(values({ start: centred, end: [-9, -6, -3, 0] }, { placement: 'transition' })).toBeUndefined();
    });

    it('finds mapped kerbs crossing the rail', () => {
        expect(kerbsCrossing([[[5, -10], [5, 10]], [[0, 5], [10, 5]]], [0, 0], [10, 0])).toEqual([0.5]);
    });

    it('paints the lane the engine draws, as the lanes layer does', () => {
        const graph = road({});
        const paint = actionPaintLane(graph, 'w1', refs[2], { key: 'kind', value: 'bus' })!;
        expect(paint.action(graph).entity('w1').tags['bus:lanes']).toBe('||designated');
    });
});
