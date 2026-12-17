import { encodeBatch, engineId } from '../../../../modules/lanes/engine/encode';

describe('the engine\'s batches', () => {
    const node = (id: iD.OsmEntity['id'], lon: number, lat: number, tags: Record<string, string> = {}) =>
        new iD.osmNode({ id, loc: [lon, lat], tags });

    it('numbers features without their letter', () => {
        expect(engineId('n123')).toBe(123);
        expect(engineId('w-4')).toBe(-4);
        expect(engineId('n12345678901')).toBe(12345678901);
    });

    it('puts nodes and ways in flat arrays, with their tags in one string', () => {
        const batch = encodeBatch([
            node('n1', -0.15, 51.5, { highway: 'traffic_signals' }),
            node('n-2', -0.14, 51.51),
            new iD.osmWay({ id: 'w7', nodes: ['n1', 'n-2'], tags: { highway: 'primary', lanes: '2' } }),
            new iD.osmRelation({ id: 'r9', members: [], tags: { type: 'route' } })
        ]);
        expect(Array.from(batch.nodes)).toEqual([1, -0.15, 51.5, -2, -0.14, 51.51]);
        expect(batch.nodeTags).toBe('highway\u0001traffic_signals\u0002');
        expect(Array.from(batch.ways)).toEqual([7, 2, 1, -2]);
        expect(batch.wayTags).toBe('highway\u0001primary\u0001lanes\u00012');
        expect(batch.reset).toBe(false);
    });

    it('puts relations apart, with their members\' kinds, ids and roles', () => {
        const batch = encodeBatch([
            new iD.osmRelation({ id: 'r9', tags: { type: 'restriction', restriction: 'no_left_turn' }, members: [
                { type: 'way', id: 'w1', role: 'from' }, { type: 'way', id: 'w2', role: 'via' }, { type: 'node', id: 'n3', role: '' }
            ] }),
            new iD.osmRelation({ id: 'r-1', members: [], tags: { type: 'route' } })
        ]);
        expect(Array.from(batch.relations)).toEqual([9, 3, 1, 1, 1, 2, 0, 3, -1, 0]);
        expect(batch.relationTags).toBe('type\u0001restriction\u0001restriction\u0001no_left_turn\u0002type\u0001route');
        expect(batch.relationRoles).toBe('from\u0001via\u0001\u0002');
    });

    it('lists deleted nodes, ways and relations by id', () => {
        const batch = encodeBatch([], ['n5', 'w6', 'r7'], true);
        expect(Array.from(batch.deletedNodes)).toEqual([5]);
        expect(Array.from(batch.deletedWays)).toEqual([6]);
        expect(Array.from(batch.deletedRelations)).toEqual([7]);
        expect(batch.reset).toBe(true);
        expect(batch.nodes.length + batch.ways.length).toBe(0);
        expect(batch.nodeTags + batch.wayTags).toBe('');
    });

    it('drops the separators from tags an edit could have typed', () => {
        const batch = encodeBatch([node('n1', 0, 0, { 'na\u0001me': 'A\u0002B' })]);
        expect(batch.nodeTags).toBe('name\u0001AB');
    });
});
