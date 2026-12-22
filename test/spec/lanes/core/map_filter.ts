import { indoorLevels, isGone, onLevel, parseLevels, pickableLevels, primaryKey } from '../../../../modules/lanes/core/map_filter';
import { levelsInView } from '../../../../modules/lanes/ui/level_picker';

// the examples are the OSM wiki's: Key:level, Simple Indoor Tagging and Lifecycle prefix (the engine's id_style.rs
// tests read the same)
describe('map filter', () => {
    it('reads levels as Key:level writes them', () => {
        expect(parseLevels('0;1')).toEqual([[0, 0], [1, 1]]);
        expect(parseLevels('-1;0')).toEqual([[-1, -1], [0, 0]]);
        expect(parseLevels('-2-32')).toEqual([[-2, 32]]);
        expect(parseLevels('-2;-1;0;0.5;1-11;13')).toEqual([[-2, -2], [-1, -1], [0, 0], [0.5, 0.5], [1, 11], [13, 13]]);
        expect(parseLevels('-2--1')).toEqual([[-2, -1]]);
        expect(parseLevels('ground')).toBeNull();
        expect(pickableLevels([[1, 3], [0.5, 0.5]])).toEqual([1, 2, 3, 0.5]);
    });

    it('filters indoor features by level, repeat_on included', () => {
        const room = indoorLevels({ indoor: 'room', level: '1-3' })!;
        expect(onLevel(room, 2)).toBe(true);
        expect(onLevel(room, 0)).toBe(false);
        expect(onLevel(indoorLevels({ indoor: 'corridor', level: '0', repeat_on: '2;4' })!, 4)).toBe(true);
        expect(indoorLevels({ door: 'hinged', level: '-1' })).toEqual([[-1, -1]]);
        // (a shop with a level, and a room whose level can't be read, are on every level)
        expect(indoorLevels({ shop: 'books', level: '1' })).toBeNull();
        expect(indoorLevels({ indoor: 'room', level: 'G' })).toBeNull();
    });

    it('lists the levels in view, top first, by their level:ref', () => {
        const entity = (tags: Tags) => ({ tags }) as unknown as iD.OsmEntity;
        expect(levelsInView([
            entity({ indoor: 'level', level: '0', 'level:ref': 'G' }),
            entity({ indoor: 'room', level: '-1;1' }),
            entity({ building: 'yes' }),
        ])).toEqual([{ level: 1, ref: undefined }, { level: 0, ref: 'G' }, { level: -1, ref: undefined }]);
    });

    it('knows things gone from things still there', () => {
        expect(isGone({ 'demolished:building': 'yes' })).toBe(true);
        expect(isGone({ 'was:shop': 'bakery', name: 'Smith\'s' })).toBe(true);
        expect(isGone({ railway: 'razed' })).toBe(true);
        expect(isGone({ 'removed:highway': 'footway' })).toBe(true);
        expect(isGone({ building: 'yes', 'was:amenity': 'pub' })).toBe(false);
        expect(isGone({ shop: 'cafe', 'was:shop': 'bakery' })).toBe(false);
        expect(isGone({ 'abandoned:railway': 'rail' })).toBe(false);
        expect(isGone({ railway: 'abandoned' })).toBe(false);
        expect(isGone({ 'ruins:building': 'yes' })).toBe(false);
    });

    it('finds a feature\'s primary class key as iD does', () => {
        expect(primaryKey({ landuse: 'grass' })).toBe('landuse');
        expect(primaryKey({ building: 'yes', landuse: 'retail' })).toBe('building');
        expect(primaryKey({ amenity: 'parking' })).toBe('amenity');
    });
});
