import { parkingRoad } from '../../../../modules/lanes/geometry/parking_road';

/** 1 m ≈ 1/111320° at the equator */
const m = 1 / 111320;
type Way = InstanceType<typeof iD.osmWay>;

describe('the road a street parking area is beside', () => {
    const roads = (offset: number) => {
        const corners = [[10, offset], [40, offset], [40, offset + 2.5], [10, offset + 2.5]];
        const graph = new iD.coreGraph([
            ...[[0, 0], [100, 0], [0, 25], [100, 25]].map(([x, y], i) => new iD.osmNode({ id: `n${i + 1}` as 'n1', loc: [x * m, y * m] })),
            ...corners.map(([x, y], i) => new iD.osmNode({ id: `n${i + 11}` as 'n11', loc: [x * m, y * m] })),
            new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2'], tags: { highway: 'residential', lanes: '2' } }),
            new iD.osmWay({ id: 'w2', nodes: ['n3', 'n4'], tags: { highway: 'residential', lanes: '2' } }),
            new iD.osmWay({ id: 'w3', nodes: ['n11', 'n12', 'n13', 'n14', 'n11'], tags: { amenity: 'parking', parking: 'street_side' } })
        ]);
        return parkingRoad(graph.entity('w3') as Way, [graph.entity('w1') as Way, graph.entity('w2') as Way], graph)?.id;
    };

    it('is the one with the nearest kerb, all of the area on its side', () => {
        expect(roads(4)).toBe('w1');
        expect(roads(17)).toBe('w2');
        // along the middle of the road it lies across, not beside
        expect(roads(-1.25)).toBeUndefined();
        expect(roads(-60)).toBeUndefined();
    });
});
