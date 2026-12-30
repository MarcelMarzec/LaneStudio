import type { linePaints } from '../../../../modules/lanes/actions/paint_line';
import { actionPaintLine } from '../../../../modules/lanes/actions/paint_line';
import { laneRefOf } from '../../../../modules/lanes/model';

const graphOf = (tags: Tags) => new iD.coreGraph([
    new iD.osmNode({ id: 'n1', loc: [0, 0] }), new iD.osmNode({ id: 'n2', loc: [0, 0.001] }),
    new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2'], tags: { highway: 'primary', ...tags } })
]);

describe('painting the line between two lanes', () => {
    /** what is written, without the road's own tags; null where nothing is */
    const paint = (tags: Tags, left: string, right: string, clicked: 'left' | 'right', line: typeof linePaints[number]) => {
        const graph = graphOf(tags);
        const done = actionPaintLine(graph, 'w1', laneRefOf(left), laneRefOf(right), clicked, line);
        if (!done) return null;
        const after = done.action(graph).entity('w1').tags;
        return Object.fromEntries(Object.entries(after).filter(([key, value]) => tags[key] !== value && key !== 'highway'));
    };
    const oneway = { oneway: 'yes', lanes: '3' };
    const twoWay = { 'lanes': '4', 'lanes:forward': '2', 'lanes:backward': '2' };

    it('says who may change lanes across it, keeping the lanes\' other sides', () => {
        expect(paint(oneway, 'forward:0', 'forward:1', 'left', 'solid')).toEqual({ 'change:lanes': 'not_right|not_left|' });
        expect(paint({ ...oneway, 'change:lanes': 'not_right|not_left|yes' }, 'forward:1', 'forward:2', 'left', 'solid')).toEqual({ 'change:lanes': 'not_right|no|not_left' });
        expect(paint({ ...oneway, 'change:lanes': 'not_right|no|not_left' }, 'forward:0', 'forward:1', 'left', 'dashed')).toEqual({ 'change:lanes': 'yes|not_right|not_left' });
    });

    it('is solid for the traffic on the side clicked, either way it goes', () => {
        expect(paint(oneway, 'forward:0', 'forward:1', 'left', 'one_side')).toEqual({ 'change:lanes': 'not_right|yes|' });
        expect(paint(oneway, 'forward:0', 'forward:1', 'right', 'one_side')).toEqual({ 'change:lanes': 'yes|not_left|' });
        // backward lanes 0 and 1, whose drivers see lane 0 on their left: on the way's right it is lane 0
        expect(paint(twoWay, 'backward:1', 'backward:0', 'left', 'one_side')).toEqual({ 'change:lanes:backward': 'yes|not_left' });
        expect(paint(twoWay, 'backward:1', 'backward:0', 'right', 'one_side')).toEqual({ 'change:lanes:backward': 'not_right|yes' });
    });

    it('is overtaking on the centre line', () => {
        expect(paint(twoWay, 'forward:1', 'backward:1', 'left', 'solid')).toEqual({ overtaking: 'no' });
        expect(paint(twoWay, 'forward:1', 'backward:1', 'left', 'one_side')).toEqual({ 'overtaking:forward': 'no' });
        expect(paint(twoWay, 'forward:1', 'backward:1', 'right', 'one_side')).toEqual({ 'overtaking:backward': 'no' });
        expect(paint({ ...twoWay, overtaking: 'no' }, 'forward:1', 'backward:1', 'right', 'dashed')).toEqual({ overtaking: 'yes' });
    });

    it('makes no edit where it is painted so already, or the lanes\' values do not fit the road', () => {
        expect(paint({ ...oneway, 'change:lanes': 'not_right|not_left|yes' }, 'forward:0', 'forward:1', 'right', 'solid')).toBeNull();
        expect(paint({ ...twoWay, 'overtaking:forward': 'no' }, 'forward:1', 'backward:1', 'left', 'one_side')).toBeNull();
        expect(paint({ ...oneway, 'change:lanes': 'no|no' }, 'forward:0', 'forward:1', 'left', 'solid')).toBeNull();
    });
});
