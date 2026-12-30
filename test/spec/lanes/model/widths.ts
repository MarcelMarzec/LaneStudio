import { laneRefOf } from '../../../../modules/lanes/model';
import { hasWidthEnds, laneWidthTag, roadWidthKey, withoutWidthEnds, withRoadWidth } from '../../../../modules/lanes/model/widths';

describe('a road\'s width at each end', () => {
    it('is found in the wiki\'s keys for it, the road\'s and its lanes\'', () => {
        for (const key of ['width:start', 'est_width:end', 'width:lanes:start', 'width:lanes:forward:end', 'width:lanes:backward:start']) expect(hasWidthEnds({ [key]: '3' }), key).toBe(true);
        for (const key of ['width', 'width:lanes', 'placement:start', 'maxwidth:start', 'cycleway:left:width']) expect(hasWidthEnds({ [key]: '3' }), key).toBe(false);
    });

    it('is written in the key the road has already, else in width', () => {
        expect(roadWidthKey({ 'est_width': '7' })).toBe('est_width');
        expect(roadWidthKey({ 'est_width': '7' }, 'start')).toBe('width:start');
        expect(withRoadWidth({ 'width:carriageway:end': '7' }, '8', 'end')).toEqual({ 'width:carriageway:end': '8' });
        expect(withRoadWidth({ 'width': '7', 'width:end': '9' }, '', 'end')).toEqual({ width: '7' });
    });

    it('is taken off for a road as wide all along', () => {
        expect(withoutWidthEnds({ 'highway': 'primary', 'width': '7', 'width:start': '6', 'width:lanes:forward:start': '3|0', 'placement:start': 'left_of:1' }))
            .toEqual({ 'highway': 'primary', 'width': '7', 'placement:start': 'left_of:1' });
    });

    it('is read for a lane, all along or at an end', () => {
        const tags = { 'highway': 'primary', 'oneway': 'yes', 'lanes': '3', 'width:lanes': '3|3|4', 'width:lanes:start': '||0' };
        expect(laneWidthTag(tags, laneRefOf('forward:2'))).toBe('4');
        expect(laneWidthTag(tags, laneRefOf('forward:2'), 'start')).toBe('0');
        expect(laneWidthTag(tags, laneRefOf('forward:2'), 'end')).toBe('');
    });
});
