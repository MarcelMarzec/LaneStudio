import { actionAddDocks, atNode, dockPlaces, stretchOf, wallOf } from '../../../../modules/lanes/actions/add_docks';
import { actionCountNumbers } from '../../../../modules/lanes/actions/count_numbers';
import { actionArrange, arrangeProblem } from '../../../../modules/lanes/actions/arrange_features';
import { actionDockSpaces, outsideOf, spaceAtDock, widthInRow } from '../../../../modules/lanes/actions/dock_spaces';
import { actionDrawBays } from '../../../../modules/lanes/actions/draw_bays';
import { actionDuplicateRow } from '../../../../modules/lanes/actions/duplicate_row';
import { actionTerrace } from '../../../../modules/lanes/actions/terrace';
import { arrange, copyStep, touching } from '../../../../modules/lanes/geometry/arrange';
import { bayRoom, roadEdgeLine, sideOf } from '../../../../modules/lanes/geometry/bay_room';
import { bayRow, countUp, regionBaySize, ringsOverlap, rowStrip } from '../../../../modules/lanes/geometry/bays';
import { metricFrame } from '../../../../modules/lanes/geometry/frame';
import { snapToGuides } from '../../../../modules/lanes/geometry/guides';
import { placeSpace } from '../../../../modules/lanes/geometry/space_place';
import { capacityDisagrees, countSpaces, withCapacity } from '../../../../modules/lanes/model/car_park';
import { Counter } from '../../../../modules/lanes/model/numbering';
import { kindsOf, markedSpace, withSpaceKinds } from '../../../../modules/lanes/model/space_kinds';
import { validationCarPark } from '../../../../modules/lanes/validations/car_park';

type Loc = [number, number];
const m = 1 / 111319.49;
const at = (x: number, y: number): Loc => [x * m, y * m];
const inMetres = (loc: readonly number[]) => loc.map(v => Math.round(v / m * 100) / 100 + 0);

const node = (id: string, x: number, y: number, tags: Tags = {}) => new iD.osmNode({ id, loc: at(x, y), tags } as any);
const way = (id: string, nodes: string[], tags: Tags = {}) => new iD.osmWay({ id, nodes, tags } as any);
const graphOf = (...entities: any[]) => new iD.coreGraph(entities);
/** a rectangle's nodes and closed way */
const box = (id: string, x: number, y: number, w: number, h: number, tags: Tags) => {
    const ids = [1, 2, 3, 4].map(k => `n${id}${k}`);
    const corners = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    return [...ids.map((n, i) => node(n, corners[i][0], corners[i][1])), way(`w${id}`, [...ids, ids[0]], tags)];
};
const shape = (x: number, y: number, w: number, h: number): Loc[] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
const size = { width: 2.4, length: 4.8 };

describe('a row of parking spaces', () => {
    it('has the region\'s sizes: Manual for Streets in the UK, 9 × 18 ft in the United States', () => {
        expect(regionBaySize('GB', 90)).toEqual({ width: 2.4, length: 4.8 });
        expect(regionBaySize('GB', 0)).toEqual({ width: 2, length: 6 });
        expect(regionBaySize('US', 90).width).toBeCloseTo(2.74);
        expect(regionBaySize('DE', 90)).toEqual({ width: 2.5, length: 5 });
        // an HGV's: 3.5 by 17 m (Thurrock Parking Strategy and Standards, 2022)
        expect(regionBaySize('GB', 90, true)).toEqual({ width: 3.5, length: 17 });
    });

    it('stands square, at an angle or parallel to its line, neighbours sharing their painted lines', () => {
        const row = bayRow([[0, 0], [24, 0]], { size, angle: 90, side: 'left' });
        expect(row).toHaveLength(10);
        expect(row[0].map(p => p.map(v => Math.round(v * 100) / 100 + 0))).toEqual([[0, 0], [2.4, 0], [2.4, 4.8], [0, 4.8]]);
        expect(row[1][0]).toEqual(row[0][1]);
        expect(row[1][3]).toEqual(row[0][2]);
        const angled = bayRow([[0, 0], [24, 0]], { size, angle: 45, side: 'right' });
        expect(angled).toHaveLength(7);
        expect(angled[0][3][1]).toBeCloseTo(-4.8 * Math.SQRT1_2);
        expect(angled[0][3][0]).toBeCloseTo(4.8 * Math.SQRT1_2);
        expect(bayRow([[0, 0], [24, 0]], { size, angle: 45, side: 'right', leanBack: true })[0][3][0]).toBeCloseTo(-4.8 * Math.SQRT1_2);
        expect(bayRow([[0, 0], [24, 0]], { size: regionBaySize('GB', 0), angle: 0, side: 'left' })).toHaveLength(4);
    });

    it('stretches to end where the line does, or to the count asked for, and leaves a gap where there is no room', () => {
        const row = bayRow([[0, 0], [24.6, 0]], { size, angle: 90, side: 'left' });
        expect(row[row.length - 1][1][0]).toBeCloseTo(24.6);
        expect(bayRow([[0, 0], [24, 0]], { size, angle: 90, side: 'left', count: 8 })[7][1][0]).toBeCloseTo(24);
        const gap = bayRow([[0, 0], [24, 0]], { size, angle: 90, side: 'left' }, ring => ring.every(p => p[0] < 10 || p[0] > 13) && !(ring[0][0] < 10 && ring[1][0] > 13));
        expect(gap).toHaveLength(8);
        // round a corner, no two spaces overlap
        const bent = bayRow([[0, 0], [24, 0], [24, 24]], { size, angle: 90, side: 'left' });
        for (const [i, a] of bent.entries()) for (const b of bent.slice(i + 1)) expect(ringsOverlap(a, b)).toBe(false);
        expect(bent.length).toBeGreaterThan(14);
    });

    it('runs along an aisle\'s edge, clear of what crosses it, a crossing, buildings and other spaces', () => {
        const graph = graphOf(
            node('n1', 0, 0), node('n2', 60, 0), way('w1', ['n1', 'n2'], { highway: 'service', service: 'parking_aisle', width: '6' }),
            node('n3', 30, 0), node('n4', 30, 40), way('w2', ['n3', 'n4'], { highway: 'service', width: '4' }),
            ...box('5', 50, 2, 10, 10, { building: 'yes' }),
        );
        const frame = metricFrame([0, 0]);
        const aisle = graph.entity('w1') as any;
        const line = roadEdgeLine(aisle, graph, frame, 'left');
        expect(line.map(p => p.map(v => Math.round(v * 100) / 100))).toEqual([[0, 3], [60, 3]]);
        expect(sideOf([[0, 0], [60, 0]], [5, 4])).toBe('left');
        const row = { size, angle: 90 as const, side: 'left' as const };
        const near = ['w1', 'w2', 'w5'].map(id => graph.entity(id as any)) as any[];
        const spaces = bayRow(line, row, bayRoom(near, graph, frame, rowStrip(line, row), '0'));
        expect(spaces.every(ring => ring.every(([x]) => x <= 28.21 || x >= 31.79))).toBe(true);
        expect(spaces.every(ring => ring.every(([x]) => x <= 50.21))).toBe(true);
        expect(spaces.length).toBe(11 + 7);
        // inside the car park alone, where one is given
        const inside = bayRoom(near, graph, frame, rowStrip(line, row), '0', { outer: [[0, 0], [12, 0], [12, 20], [0, 20]], holes: [] });
        expect(bayRow(line, row, inside)).toHaveLength(5);
    });

    it('is drawn as the wiki has it: amenity=parking_space areas, the painted number in name', () => {
        const rings = bayRow([[0, 0], [7.2, 0]], { size, angle: 90, side: 'left' }).map(ring => ring.map(([x, y]) => at(x, y)));
        const { action, ids } = actionDrawBays(rings, { first: 'A9' });
        const graph = action(graphOf());
        expect(ids.map(id => graph.entity(id).tags)).toEqual([
            { amenity: 'parking_space', name: 'A9' }, { amenity: 'parking_space', name: 'A10' }, { amenity: 'parking_space', name: 'A11' }
        ]);
        expect(new Set(ids.flatMap(id => (graph.entity(id) as any).nodes)).size).toBe(8);
        // counted down, as the operator's own numbers, each with the row's tags
        const down = actionDrawBays(rings, { first: '12', step: -1, numberKey: 'ref', tags: { parking_space: 'hgv;delivery', operator: 'DHL' } });
        const counted = down.action(graphOf());
        expect(down.ids.map(id => counted.entity(id).tags)).toEqual(['12', '11', '10'].map(ref => ({ amenity: 'parking_space', parking_space: 'hgv;delivery', operator: 'DHL', ref })));
        // a second row back to back shares the first one's corners
        const back = bayRow([[0, 9.6], [7.2, 9.6]], { size, angle: 90, side: 'right' }).map(ring => ring.map(([x, y]) => at(x, y)));
        const corners = ids.flatMap(id => graph.childNodes(graph.entity(id))) as any[];
        const second = actionDrawBays(back, {}, corners);
        const both = second.action(graph);
        expect(new Set([...ids, ...second.ids].flatMap(id => (both.entity(id) as any).nodes)).size).toBe(12);
    });

    it('counts painted numbers up', () => {
        expect(['9', 'L6F-09', 'A', '12b'].map(text => countUp(text, 1))).toEqual(['10', 'L6F-10', 'B', '13b']);
        expect([countUp('Z', 1), countUp('', 1), countUp('Lamp', 1)]).toEqual([null, null, null]);
    });
});

describe('car parks\' spaces', () => {
    const park = box('1', 0, 0, 100, 50, { amenity: 'parking', capacity: '3', access: 'customers' });
    const spaces = [
        ...box('2', 1, 1, 2.4, 4.8, { amenity: 'parking_space' }), ...box('3', 5, 1, 2.4, 4.8, { amenity: 'parking_space', parking_space: 'staff;disabled' }),
        ...box('4', 10, 1, 10, 4.8, { amenity: 'parking_space', parking_space: 'charging', capacity: '4' }),
        ...box('5', 200, 1, 2.4, 4.8, { amenity: 'parking_space' }), ...box('6', 20, 20, 2.4, 4.8, { amenity: 'parking_space', layer: '-1' })
    ];

    it('are counted into capacity, all of them and by kind (Key:capacity)', () => {
        const graph = graphOf(...park, ...spaces);
        const near = ['w2', 'w3', 'w4', 'w5', 'w6'].map(id => graph.entity(id as any)) as any[];
        const count = countSpaces(graph.entity('w1') as any, graph, near);
        expect(count).toEqual({ total: 6, kinds: { disabled: 1, charging: 4 } });
        expect(withCapacity(graph.entity('w1').tags, count)).toEqual({
            amenity: 'parking', access: 'customers', capacity: '6', 'capacity:disabled': '1', 'capacity:charging': '4'
        });
    });

    it('are flagged where capacity disagrees, but not while only a few are mapped', () => {
        expect([['3', 4], ['10', 10], ['10', 8], ['10', 2], ['yes', 5]].map(([capacity, n]) => capacityDisagrees({ capacity } as Tags, n as number)))
            .toEqual([true, false, true, false, false]);
        const context = iD.coreContext().assetPath('../dist/').init();
        context.history().merge([...park, ...spaces]);
        const validate = validationCarPark(context);
        const issues = validate(context.entity('w1') as any, context.graph());
        expect(issues.map((i: any) => i.subtype)).toEqual(['capacity']);
        const [fix] = issues[0].fixes(context);
        (fix.onClick as any)(context);
        expect(context.entity('w1').tags.capacity).toBe('6');
        expect(validate(context.entity('w1') as any, context.graph())).toEqual([]);
    });

    it('are marked with parking_space, and unmarked', () => {
        expect(markedSpace({ amenity: 'parking_space', name: '7' }, ['disabled'])).toEqual({ amenity: 'parking_space', name: '7', parking_space: 'disabled' });
        expect(markedSpace({ amenity: 'parking_space', parking_space: 'disabled' }, ['disabled'])).toEqual({ amenity: 'parking_space' });
        expect(markedSpace({ amenity: 'parking_space', parking_space: 'staff' }, [])).toEqual({ amenity: 'parking_space' });
    });

    it('are for several kinds at once, and for LGVs and vans with goods=designated', () => {
        const both = withSpaceKinds({ amenity: 'parking_space', operator: 'DHL' }, ['hgv', 'delivery']);
        expect(both).toEqual({ amenity: 'parking_space', operator: 'DHL', parking_space: 'hgv;delivery' });
        const van = withSpaceKinds(both, ['goods']);
        expect(van).toEqual({ amenity: 'parking_space', operator: 'DHL', goods: 'designated' });
        expect(kindsOf({ parking_space: 'delivery', goods: 'designated' })).toEqual(['delivery', 'goods']);
        // another answer about goods vehicles is not a kind of space, and stays
        expect(withSpaceKinds({ amenity: 'parking_space', goods: 'no' }, ['hgv']).goods).toBe('no');
    });

    it('come from a car park cut up with Terrace, with the tags and numbers asked for', () => {
        const graph = graphOf(...box('1', 0, 0, 10.5, 17, { amenity: 'parking', access: 'delivery' }));
        const { action, ids } = actionTerrace(graph, 'w1', { count: 3, space: i => ({ amenity: 'parking_space', parking_space: 'hgv', ref: String(20 - i) }) })!;
        const after = action(graph);
        expect(ids.map(id => after.entity(id).tags.ref)).toEqual(['20', '19', '18']);
        expect(after.entity(ids[0]).tags).toEqual({ amenity: 'parking_space', parking_space: 'hgv', ref: '20' });
    });
});

describe('one parking space', () => {
    const square = { size, angle: 90 as const };
    const round = (ring: number[][]) => ring.map(p => p.map(v => Math.round(v * 100) / 100 + 0));
    const middle = (ring: number[][]) => [0, 1].map(k => Math.round(ring.reduce((sum, p) => sum + p[k], 0) / ring.length * 100) / 100 + 0);
    const first = [[0, 0], [2.4, 0], [2.4, 4.8], [0, 4.8]] as Loc[];

    it('goes beside the one before it, edge to edge, either side, in front or behind', () => {
        expect(middle(placeSpace([3.5, 2], square, [first], []))).toEqual([3.6, 2.4]);
        expect(middle(placeSpace([-1, 3], square, [first], []))).toEqual([-1.2, 2.4]);
        expect(middle(placeSpace([1, 7], square, [first], []))).toEqual([1.2, 7.2]);
        // not on one that is there, and not beside one of another size
        const second = first.map(([x, y]) => [x + 2.4, y]) as Loc[];
        expect(middle(placeSpace([5.9, 2], square, [first, second], []))).toEqual([6, 2.4]);
        expect(middle(placeSpace([5, 8.5], { size: { width: 3.5, length: 17 }, angle: 90 }, [first], []))).toEqual([5, 8.5]);
    });

    it('stands against a wall or kerb near it, else square to it where it is put', () => {
        const wall: Loc[] = [[0, 0], [30, 0]];
        expect(round(placeSpace([10, 2], square, [], [{ line: wall }])).map(p => p[1]).sort((a, b) => a - b)).toEqual([0, 0, 4.8, 4.8]);
        expect(middle(placeSpace([10, -2], square, [], [{ line: wall }]))).toEqual([10, -2.4]);
        expect(middle(placeSpace([10, 12], square, [], [{ line: wall }]))).toEqual([10, 12]);
        // turned by hand, or put just where it is, it settles on nothing
        expect(middle(placeSpace([10, 2], { ...square, turn: 15 }, [], [{ line: wall }]))).toEqual([10, 2]);
        expect(middle(placeSpace([3.5, 2], square, [first], [], true))).toEqual([3.5, 2]);
    });
});

describe('numbers', () => {
    it('go on from the last one, up or down, and back when it is undone', () => {
        const here = graphOf(node('n1', 0, 0));
        const gone = graphOf();
        const count = new Counter('ref', '9');
        expect([0, 1].map(i => count.at(here, i))).toEqual(['9', '10']);
        count.take(here, 2, graph => !!graph.hasEntity('n1' as any));
        expect(count.next(here)).toBe('11');
        expect(count.next(gone)).toBe('9');
        count.step = '-1';
        count.take(here, 1, () => true);
        expect(count.next(here)).toBe('8');
        count.set(' ');
        expect(count.next(here)).toBeUndefined();
        expect(count.at(here, 1)).toBeUndefined();
    });

    it('of docks and spaces selected count up or down together', () => {
        const graph = graphOf(
            node('n1', 0, 0, { amenity: 'loading_dock', ref: '9' }), node('n2', 0, 0, { amenity: 'loading_dock' }), node('n3', 0, 0, { amenity: 'bench', ref: '4' }),
            ...box('1', 0, 0, 2.4, 4.8, { amenity: 'parking_space', name: 'L6F-09' }), ...box('2', 5, 0, 2.4, 4.8, { amenity: 'parking_space', name: 'Jo', ref: '3' })
        );
        const after = actionCountNumbers(graph, ['n1', 'n2', 'n3', 'w1', 'w2'] as any, 1)!(graph);
        expect(['n1', 'n2', 'n3', 'w1', 'w2'].map(id => [after.entity(id as any).tags.ref, after.entity(id as any).tags.name]))
            .toEqual([['10', undefined], [undefined, undefined], ['4', undefined], [undefined, 'L6F-10'], ['4', 'Jo']]);
        expect(actionCountNumbers(graph, ['n2', 'n3'] as any, 1)).toBeNull();
    });
});

describe('docks', () => {
    // a warehouse whose long side has a node half way, and a neighbour sharing that side
    const graph = graphOf(
        node('n1', 0, 0), node('n2', 20, 0), node('n3', 40, 0), node('n4', 40, 30), node('n5', 0, 30), node('n6', 40, -10), node('n7', 0, -10),
        way('w1', ['n1', 'n2', 'n3', 'n4', 'n5', 'n1'], { building: 'warehouse' }), way('w2', ['n1', 'n2', 'n3', 'n6', 'n7', 'n1'], { landuse: 'industrial' })
    );
    const wall = () => wallOf(graph, graph.entity('w1') as any, 1);

    it('go on the building\'s outline, evenly spaced, numbered with ref and tagged as the wiki has it', () => {
        expect(wall().nodes).toEqual(['n1', 'n2', 'n3']);
        const { action, ids } = actionAddDocks(graph, wall(), {
            places: dockPlaces(0, 40, 4), tags: { door: 'overhead', 'dock:height': '1.2', maxweight: '44' }, first: '1'
        });
        const after = action(graph);
        expect(ids.map(id => inMetres((after.entity(id) as any).loc))).toEqual([[5, 0], [15, 0], [25, 0], [35, 0]]);
        expect(after.entity(ids[1]).tags).toEqual({ amenity: 'loading_dock', door: 'overhead', 'dock:height': '1.2', maxweight: '44', ref: '2' });
        expect((after.entity('w1') as any).nodes).toEqual(['n1', ids[0], ids[1], 'n2', ids[2], ids[3], 'n3', 'n4', 'n5', 'n1']);
        expect((after.entity('w2') as any).nodes).toEqual(['n1', ids[0], ids[1], 'n2', ids[2], ids[3], 'n3', 'n6', 'n7', 'n1']);
    });

    it('go along the wall between two of its nodes, which a node part of the way splits', () => {
        const first = stretchOf(graph, graph.entity('w1') as any, 1);
        expect([first.nodes, Math.round(first.length)]).toEqual([['n1', 'n2'], 20]);
        expect(stretchOf(graph, graph.entity('w1') as any, 2).nodes).toEqual(['n2', 'n3']);
        // the pointer settles on a node near it
        expect(atNode(wall(), 19.4, 1)).toBeCloseTo(20);
        expect(atNode(wall(), 17, 1)).toBe(17);
        expect(atNode(wall(), 19.4, 1, id => id !== 'n2')).toBe(19.4);
        const { action, ids } = actionAddDocks(graph, first, { places: dockPlaces(0, 20, 2), tags: {}, first: '8', step: -1 });
        const after = action(graph);
        expect(ids.map(id => after.entity(id).tags.ref)).toEqual(['8', '7']);
    });

    it('go beside a corner that has tags of its own', () => {
        const gate = graphOf(node('n1', 0, 0, { entrance: 'yes' }), node('n2', 20, 0), node('n3', 20, 9), way('w1', ['n1', 'n2', 'n3', 'n1'], { building: 'yes' }));
        const { action, ids } = actionAddDocks(gate, stretchOf(gate, gate.entity('w1') as any, 1), { places: [0], tags: {} });
        const after = action(gate);
        expect(after.entity('n1').tags).toEqual({ entrance: 'yes' });
        expect((after.entity('w1') as any).nodes).toEqual(['n1', ids[0], 'n2', 'n3', 'n1']);
    });

    it('are one point with capacity where asked, on the node already there', () => {
        const { action, ids } = actionAddDocks(graph, wall(), { places: [20.1], tags: {}, capacity: 6 });
        expect(ids).toEqual(['n2']);
        expect(action(graph).entity('n2').tags).toEqual({ amenity: 'loading_dock', capacity: '6' });
    });
});

describe('docks with their spaces', () => {
    const building = box('1', 0, 0, 40, 30, { building: 'warehouse' });
    const size = { width: 3.5, length: 17 };

    it('have them out from the wall, whichever way round the building is drawn', () => {
        const graph = graphOf(...building);
        const way = graph.entity('w1') as any;
        const turned = way.update({ nodes: [...way.nodes].reverse() });
        const south = stretchOf(graph, way, 1);
        expect(outsideOf(south, way, graph)).toBe('right');
        const back = stretchOf(graph, turned, 4);
        expect(outsideOf(back, turned, graph)).toBe('left');
        for (const [wall, side] of [[south, 'right'], [back, 'left']] as const) {
            const ring = spaceAtDock(wall, 20, side, size).map(p => inMetres(wall.frame.toLoc(p)));
            expect(ring.map(p => p[1])).toEqual([0, 0, -17, -17]);
            expect(ring.map(p => Math.round(p[0] * 100) / 100).sort((a, b) => a - b)).toEqual([18.25, 18.25, 21.75, 21.75]);
        }
    });

    it('have them in a courtyard, out from a wall that is an inner side of the building', () => {
        const inner = box('2', 10, 10, 20, 10, {});
        const relation = new iD.osmRelation({ id: 'r1', tags: { type: 'multipolygon', building: 'yes' }, members: [{ id: 'w1', type: 'way', role: 'outer' }, { id: 'w2', type: 'way', role: 'inner' }] } as any);
        const graph = graphOf(...box('1', 0, 0, 40, 30, {}), ...inner, relation);
        expect(outsideOf(stretchOf(graph, graph.entity('w2') as any, 1), relation as any, graph)).toBe('left');
        expect(outsideOf(stretchOf(graph, graph.entity('w1') as any, 1), relation as any, graph)).toBe('right');
    });

    it('stand side by side where the docks are near enough, and never over each other', () => {
        expect([widthInRow(3.5, 3.6), widthInRow(3.5, 3), widthInRow(3.5, 6)]).toEqual([3.6, 3, 3.5]);
    });

    it('have a parking area round a row, sharing its corners, and the docks\' numbers where asked', () => {
        const graph = graphOf(...building);
        const wall = stretchOf(graph, graph.entity('w1') as any, 1);
        const rings = dockPlaces(0, 12, 3).map(along => spaceAtDock(wall, along, 'right', { width: 4, length: 17 }).map(wall.frame.toLoc));
        const { action, ids, areaID } = actionDockSpaces({ rings, tags: { parking_space: 'hgv;delivery' }, refs: ['1', '2', '3'], area: { access: 'delivery', hgv: 'yes' } });
        const after = action(graph);
        expect(ids.map(id => after.entity(id).tags)).toEqual(['1', '2', '3'].map(ref => ({ amenity: 'parking_space', parking_space: 'hgv;delivery', ref })));
        const area = after.entity(areaID!) as any;
        expect(area.tags).toEqual({ amenity: 'parking', access: 'delivery', hgv: 'yes' });
        expect(area.isClosed()).toBe(true);
        expect(area.nodes.slice(0, -1).map((id: any) => inMetres((after.entity(id) as any).loc))).toEqual([[0, 0], [4, 0], [8, 0], [12, 0], [12, -17], [8, -17], [4, -17], [0, -17]]);
        expect(new Set(ids.flatMap(id => (after.entity(id) as any).nodes))).toEqual(new Set(area.nodes));
        // the building is left as it was
        expect(after.entity('w1')).toBe(graph.entity('w1'));
        expect(actionDockSpaces({ rings, tags: {} }).areaID).toBeUndefined();
    });
});

describe('copies in a row', () => {
    it('settle along the feature\'s own side, edge to edge', () => {
        const bay = shape(0, 0, 2.4, 4.8);
        expect(touching(bay, [1, 0])).toBeCloseTo(2.4);
        expect(touching(bay, [0, 1])).toBeCloseTo(4.8);
        const step = copyStep(bay, [2.6, 0.1], 0.5);
        expect(step[0]).toBeCloseTo(2.4);
        expect(step[1]).toBeCloseTo(0);
        expect(copyStep(bay, [6, 0.1], 0.5)[0]).toBeCloseTo(6);
        expect(copyStep(bay, [2.6, 0.1], 0.5, true)).toEqual([2.6, 0.1]);
    });

    it('keep tags, count name and ref up, and share the corners they touch at', () => {
        const graph = graphOf(...box('1', 0, 0, 2.4, 4.8, { amenity: 'parking_space', name: '7', wikidata: 'Q1' }));
        const { action, ids } = actionDuplicateRow(graph, ['w1'], { count: 3, step: [2.4, 0], countUp: true });
        const after = action(graph) as any;
        expect(ids.map(id => after.entity(id).tags)).toEqual([8, 9, 10].map(n => ({ amenity: 'parking_space', name: String(n) })));
        expect(new Set(['w1', ...ids].flatMap(id => (after.entity(id) as any).nodes)).size).toBe(10);
        expect(inMetres((after.childNodes(after.entity(ids[2]) as any)[1] as any).loc)).toEqual([9.6, 0]);
        expect(after.entity('w1')).toBe(graph.entity('w1'));
    });

    it('put a point on a wall on that wall again', () => {
        const graph = graphOf(node('n1', 0, 0), node('n2', 5, 0, { amenity: 'loading_dock' }), node('n3', 40, 0), way('w1', ['n1', 'n2', 'n3'], { building: 'yes' }));
        const { action, ids } = actionDuplicateRow(graph, ['n2'], { count: 2, step: [4, 0] });
        expect((action(graph).entity('w1') as any).nodes).toEqual(['n1', 'n2', ...ids, 'n3']);
    });
});

describe('lining up and spacing', () => {
    it('lines features up by an edge or the middle, and spreads them between the ends', () => {
        const shapes = [shape(0, 0, 4, 4), shape(10, 1, 2, 4), shape(20, -1, 4, 6)];
        const middles = arrange(shapes, 'middle', 'gaps');
        expect(middles[0].map(v => v + 0)).toEqual([0, 0]);
        expect(middles[1][0]).toBeCloseTo(1);
        expect(middles[1][1]).toBeCloseTo(-1);
        expect(middles[2][1]).toBeCloseTo(0);
        expect(arrange(shapes, 'right', 'none').map(v => Math.round(v[1]) + 0)).toEqual([0, -1, 1]);
        expect(arrange(shapes, 'left', 'none').map(v => Math.round(v[1]) + 0)).toEqual([0, -1, -1]);
    });

    it('never moves a road, or anything joined to something else', () => {
        const graph = graphOf(
            ...box('1', 0, 0, 5, 5, { building: 'yes' }), ...box('2', 10, 1, 5, 5, { building: 'yes' }),
            node('n30', 0, 20), node('n31', 40, 20), node('n32', 20, 20, { highway: 'crossing' }), way('w3', ['n30', 'n32', 'n31'], { highway: 'service' })
        );
        expect(arrangeProblem(graph, ['w1', 'w2'])).toBeNull();
        expect(arrangeProblem(graph, ['w1'])).toBe('few');
        expect(arrangeProblem(graph, ['w1', 'w3'])).toBe('road');
        expect(arrangeProblem(graph, ['w1', 'n32'])).toBe('joined');
        const after = actionArrange(graph, ['w1', 'w2'], 'middle', 'none')!(graph);
        expect(after.childNodes(after.entity('w2') as any).slice(0, 4).map((n: any) => inMetres(n.loc))).toEqual([[10, 0], [15, 0], [15, 5], [10, 5]]);
        expect(actionArrange(after, ['w1', 'w2'], 'middle', 'none')).toBeNull();
    });
});

describe('snapping guides', () => {
    it('settle a point square or parallel to the last side, and as long as it', () => {
        const drawn = { from: [10, 0] as Loc, before: [[0, 0]] as Loc[] };
        expect(snapToGuides([10.3, 6], drawn, 0.5)!.point.map(v => Math.round(v * 10) / 10)).toEqual([10, 6]);
        expect(snapToGuides([10.3, 9.8], drawn, 0.5)!.point.map(v => Math.round(v * 10) / 10)).toEqual([10, 10]);
        expect(snapToGuides([14, 6], drawn, 0.5)).toBeNull();
    });

    it('settle it where two guides cross, in line with a building, and on a lane\'s edge', () => {
        const corner = snapToGuides([10.2, 4.7], { from: [10, 0], before: [[0, 0]], outlines: [[[20, 5], [30, 5]]] }, 0.5)!;
        expect(corner.point.map(v => Math.round(v * 10) / 10)).toEqual([10, 5]);
        expect(corner.lines).toHaveLength(2);
        expect(snapToGuides([5, 3.2], { edges: [[[0, 3], [50, 3]]] }, 0.5)!.point).toEqual([5, 3]);
        // closing an area square to its first side
        const closing = snapToGuides([0.2, 7.1], { from: [10, 7], before: [[10, 0], [0, 0]], first: [[0, 0], [10, 0]] }, 0.5)!;
        expect(closing.point.map(v => Math.round(v * 10) / 10 + 0)).toEqual([0, 7]);
    });
});
