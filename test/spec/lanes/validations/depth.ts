import { misplacedLayer, partInOutline, validationLaneDepth } from '../../../../modules/lanes/validations/depth';

describe('lane_depth validation', () => {
    const node = (id: `n${number}`, loc: [number, number]) => new iD.osmNode({ id, loc, version: 1 });
    // a square building outline, a part inside it sharing two corners, and a part outside it
    const nodes = [
        node('n1', [0, 0]), node('n2', [0.001, 0]), node('n3', [0.001, 0.001]), node('n4', [0, 0.001]),
        node('n5', [0.0005, 0.0005]), node('n6', [0.002, 0.002]), node('n7', [0.003, 0.002]), node('n8', [0.003, 0.003]),
    ];
    const outline = new iD.osmWay({ id: 'w1', version: 1, nodes: ['n1', 'n2', 'n3', 'n4', 'n1'], tags: { building: 'yes' } });
    const inside = new iD.osmWay({ id: 'w2', version: 1, nodes: ['n1', 'n2', 'n5', 'n1'], tags: { 'building:part': 'yes' } });
    const outside = new iD.osmWay({ id: 'w3', version: 1, nodes: ['n6', 'n7', 'n8', 'n6'], tags: { 'building:part': 'yes' } });

    it('flags layer where Key:layer says not to use it', () => {
        expect(misplacedLayer({ landuse: 'residential', layer: '1' })).toBe('layer_landuse');
        expect(misplacedLayer({ man_made: 'embankment', layer: '1' })).toBe('layer_embankment');
        expect(misplacedLayer({ embankment: 'yes', highway: 'primary', layer: '1' })).toBe('layer_embankment');
        expect(misplacedLayer({ indoor: 'room', level: '1', layer: '1' })).toBe('layer_floor');
        expect(misplacedLayer({ highway: 'primary', bridge: 'yes', layer: '1' })).toBeNull();
        expect(misplacedLayer({ landuse: 'residential' })).toBeNull();
    });

    it('knows a building part inside its outline from one outside', () => {
        const graph = new iD.coreGraph([...nodes, outline, inside, outside]);
        expect(partInOutline(inside, [outline], graph)).toBe(true);
        expect(partInOutline(outside, [outline], graph)).toBe(false);
    });

    it('flags a part outside every outline, unless a type=building relation holds it, and removes a misplaced layer', () => {
        const context = iD.coreContext().assetPath('../dist/').init();
        const relation = new iD.osmRelation({ id: 'r1', version: 1, tags: { type: 'building' }, members: [{ id: 'w3', type: 'way', role: 'part' }] });
        const landuse = new iD.osmWay({ id: 'w4', version: 1, nodes: ['n6', 'n7', 'n8', 'n6'], tags: { landuse: 'grass', layer: '-1' } });
        context.history().merge([...nodes, outline, inside, outside, landuse]);
        const validate = validationLaneDepth(context);
        const graph = context.graph();
        expect(validate(inside, graph)).toEqual([]);
        expect(validate(outside, graph).map(i => i.subtype)).toEqual(['part_outside']);
        expect(validate(outside, new iD.coreGraph([...nodes, outline, outside, relation]))).toEqual([]);
        const issues = validate(landuse, graph);
        expect(issues.map(i => i.subtype)).toEqual(['layer_landuse']);
        expect(issues[0].dynamicFixes?.(context).length).toBe(1);
    });
});
