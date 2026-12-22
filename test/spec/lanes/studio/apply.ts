import { actionSplitAt } from '../../../../modules/lanes/actions/split_at';
import { NO_COLOUR, packColour, wayColours } from '../../../../modules/lanes/core/lane_look';
import { withRoadsideFeature, type RoadsideFeature } from '../../../../modules/lanes/studio/mode_roadside';

const m = 1 / 111320;
const way = (tags: Tags, nodes = ['n1', 'n2']) => new iD.osmWay({ id: 'w1', nodes, tags: { highway: 'residential', ...tags } } as any);
const graphOf = (road: InstanceType<typeof iD.osmWay>) => new iD.coreGraph([
    new iD.osmNode({ id: 'n1', loc: [0, 0] }), new iD.osmNode({ id: 'n2', loc: [0, 100 * m] }), new iD.osmNode({ id: 'n3', loc: [0, 200 * m] }), road
]);

describe('what is put beside a road', () => {
    const put = (tags: Tags, side: 'left' | 'right', feature: RoadsideFeature) => {
        const road = way(tags);
        const done = withRoadsideFeature(road, graphOf(road), side, feature);
        return 'refused' in done ? done.refused && 'refused' : Object.fromEntries(Object.entries(done.tags).filter(([key]) => key !== 'highway'));
    };

    it('goes on the side clicked, and a second click takes it away', () => {
        const pairs: [RoadsideFeature, Tags][] = [
            ['bus_bay', { bus_bay: 'left' }], ['verge', { verge: 'left' }],
            ['parking_diagonal', { 'parking:left': 'lane', 'parking:left:orientation': 'diagonal' }],
            ['parking_on_kerb', { 'parking:left': 'on_kerb', 'parking:left:orientation': 'parallel' }],
            ['no_waiting', { 'parking:left': 'no', 'parking:left:restriction': 'no_parking' }],
            ['median_stripes', { median: 'stripes' }]
        ];
        for (const [feature, tags] of pairs) {
            expect(put({}, 'left', feature), feature).toEqual(tags);
            expect(put(tags, 'left', feature), feature).toEqual({});
        }
    });

    it('is said once for both sides where the wiki has a value for both', () => {
        expect(put({ bus_bay: 'left' }, 'right', 'bus_bay')).toEqual({ bus_bay: 'both' });
        expect(put({ bus_bay: 'both' }, 'left', 'bus_bay')).toEqual({ bus_bay: 'right' });
    });

    it('needs the cycleway a separation is of, and the pavement a kerb is of', () => {
        expect(put({}, 'left', 'separation_bollard')).toBe('refused');
        expect(put({ 'cycleway:left': 'track' }, 'left', 'separation_bollard')).toEqual({ 'cycleway:left': 'track', 'cycleway:left:separation': 'bollard' });
        expect(put({}, 'right', 'kerb_raised')).toBe('refused');
        expect(put({ sidewalk: 'both', 'sidewalk:both:kerb': 'flush' }, 'right', 'kerb_raised'))
            .toEqual({ sidewalk: 'both', 'sidewalk:left:kerb': 'flush', 'sidewalk:right:kerb': 'raised' });
    });
});

describe('a road split where it is clicked', () => {
    it('splits at a new node on its line, the first part keeping its id and history', () => {
        const graph = graphOf(way({}));
        const { action, nodeID } = actionSplitAt(graph, 'w1', [3 * m, 40 * m], 'w9' as any)!;
        const after = action(graph);
        expect(after.entity('w1').nodes).toEqual(['n1', nodeID]);
        expect(after.entity('w9' as 'w1').nodes).toEqual([nodeID, 'n2']);
        expect(after.entity(nodeID).loc[1]).toBeCloseTo(40 * m, 9);
        expect(after.entity(nodeID).loc[0]).toBeCloseTo(0, 9);
    });

    it('uses a node there already, and splits nothing at the ends', () => {
        const graph = graphOf(way({}, ['n1', 'n2', 'n3']));
        const split = actionSplitAt(graph, 'w1', [0, 101 * m], 'w9' as any)!;
        expect(split.nodeID).toBe('n2');
        expect(split.action(graph).entity('w1').nodes).toEqual(['n1', 'n2']);
        expect(actionSplitAt(graph, 'w1', [0, 1 * m])).toBeNull();
        expect(actionSplitAt(graph, 'w1', [0, 199.5 * m])).toBeNull();
    });
});

describe('the lanes\' colours for the new engine', () => {
    it('are packed with their pattern in the top byte', () => {
        expect(packColour('#010203')).toBe(0x030201);
        expect(packColour('#010203', 'zone')).toBe(0x03030201);
        expect(packColour('')).toBe(NO_COLOUR);
    });

    it('are the road\'s alone, or each lane\'s where a tag differs by lane', () => {
        const context = iD.coreContext().assetPath('../dist/').init();
        const colours = (name: string) => ({ 'access-no': '#ff0000', 'access-designated': '#00ff00', 'access-yes': '#0000ff' }[name] ?? '#808080');
        expect(wayColours(way({ access: 'no', lanes: '2' }), 'access', context, colours)).toEqual([1, 0, 0, 0, 0x0000ff]);
        const lanes = wayColours(way({ oneway: 'yes', lanes: '2', 'motor_vehicle:lanes': 'no|yes' }), 'access', context, colours);
        expect(lanes.slice(0, 4)).toEqual([1, 2, 0, 0]);
        expect(lanes.slice(5)).toEqual([0x0000ff, 0xff0000]);
    });
});
