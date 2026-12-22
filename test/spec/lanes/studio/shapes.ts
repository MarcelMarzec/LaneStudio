import { actionCreateJunctions } from '../../../../modules/lanes/actions/create_junctions';
import { actionDrawShape } from '../../../../modules/lanes/actions/draw_shape';
import { actionExtrudeSide, partPressed } from '../../../../modules/lanes/actions/extrude_side';
import { actionFilletCorner } from '../../../../modules/lanes/actions/fillet_corner';
import { actionSplitStretch } from '../../../../modules/lanes/actions/split_at';
import { actionTerrace, terraceProblem } from '../../../../modules/lanes/actions/terrace';
import { angleOfNearest, arcThrough, circle, filletCorner, rectangle, smoothCurve } from '../../../../modules/lanes/geometry/shapes';

type Loc = [number, number];
const m = 1 / 111319.49;
const at = (x: number, y: number): Loc => [x * m, y * m];
const inMetres = (loc: readonly number[]) => loc.map(v => Math.round(v / m * 100) / 100 + 0);

const node = (id: string, x: number, y: number, tags: Tags = {}) => new iD.osmNode({ id, loc: at(x, y), tags } as any);
const way = (id: string, nodes: string[], tags: Tags = {}) => new iD.osmWay({ id, nodes, tags } as any);
const graphOf = (...entities: any[]) => new iD.coreGraph(entities);
const nodesOf = (graph: any, id: string) => graph.childNodes(graph.entity(id)).map((n: any) => inMetres(n.loc));
const far = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

describe('the shapes the shape tools draw', () => {
    it('are rectangles between two corners, lined up with the nearest line', () => {
        const angle = angleOfNearest([0, 0], [[[0, 5], [10, 15]], [[0, 50], [10, 50]]]);
        expect(angle).toBeCloseTo(Math.PI / 4);
        const [a, b, c, d] = rectangle([0, 0], [0, 10], angle);
        expect([a, c]).toEqual([[0, 0], [0, 10]]);
        expect(b.map(v => Math.round(v))).toEqual([5, 5]);
        expect(d.map(v => Math.round(v))).toEqual([-5, 5]);
        expect(angleOfNearest([0, 0], [[[500, 0], [510, 5]]])).toBe(0);
    });

    it('are arcs through three points, near their circle all along, and straight where they are in line', () => {
        const arc = arcThrough([0, 0], [20, 0], [10, 10]);
        for (const p of arc) expect(far(p, [10, 0])).toBeCloseTo(10);
        for (let i = 1; i < arc.length; i++) {
            expect(10 - far([(arc[i][0] + arc[i - 1][0]) / 2, (arc[i][1] + arc[i - 1][1]) / 2], [10, 0])).toBeLessThan(0.11);
        }
        expect(arcThrough([0, 0], [20, 0], [10, 0.01])).toEqual([[0, 0], [20, 0]]);
        // (bent the other way, round the long way)
        expect(Math.min(...arcThrough([0, 0], [20, 0], [10, -30]).map(p => p[1]))).toBeCloseTo(-30, 0);
    });

    it('are circles of the count asked for, and curves through every point clicked', () => {
        const ring = circle([5, 5], [8, 9], 24);
        expect(ring).toHaveLength(24);
        for (const p of ring) expect(far(p, [5, 5])).toBeCloseTo(5);
        const points: Loc[] = [[0, 0], [20, 10], [40, 0], [60, 10]];
        const curve = smoothCurve(points.map(p => ({ at: p })));
        expect(curve.on.map(i => curve.points[i])).toEqual(points);
        // no corners: it never turns by more than a few degrees at a node
        const turns = curve.points.slice(1, -1).map((p, i) => {
            const [a, b] = [curve.points[i], curve.points[i + 2]];
            return Math.abs(Math.atan2((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]), (p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1])));
        });
        expect(Math.max(...turns)).toBeLessThan(0.4);
        const closed = smoothCurve(points.map(p => ({ at: p })), true);
        expect(closed.points[closed.points.length - 1]).not.toEqual(points[0]);
        expect(closed.on).toHaveLength(4);
    });

    it('are arcs touching both sides of a corner, never past the shorter one', () => {
        const fillet = filletCorner([10, 0], [0, 0], [0, 50], 2)!;
        expect(far(fillet.arc[(fillet.arc.length - 1) / 2], [0, 0])).toBeCloseTo(2);
        expect(fillet.arc[0][1]).toBeCloseTo(0);
        expect(fillet.arc[fillet.arc.length - 1][0]).toBeCloseTo(0);
        expect(filletCorner([10, 0], [0, 0], [0, 50], 40)!.radius).toBeCloseTo(10);
        expect(filletCorner([10, 0], [0, 0], [-10, 0.1], 2)).toBeNull();
    });
});

describe('drawing a shape', () => {
    it('joins it to the node or way it was put on', () => {
        const graph = graphOf(node('n1', 0, 0), node('n2', 100, 0), way('w1', ['n1', 'n2']));
        const { action, wayID } = actionDrawShape([{ loc: at(0, 0), node: 'n1' }, { loc: at(20, 20) }, { loc: at(50, 0), edge: ['n1', 'n2'] }], false);
        const after = action(graph);
        const drawn = after.entity(wayID);
        expect(drawn.nodes[0]).toBe('n1');
        expect(after.entity('w1').nodes).toEqual(['n1', drawn.nodes[2], 'n2']);
        expect(inMetres(after.entity(drawn.nodes[2]).loc)).toEqual([50, 0]);
    });

    it('closes an area and gives it its tags', () => {
        const { action, wayID } = actionDrawShape([{ loc: at(0, 0) }, { loc: at(9, 0) }, { loc: at(9, 9) }], true, { building: 'yes' });
        const after = action(graphOf());
        expect(after.entity(wayID).isClosed()).toBe(true);
        expect(after.entity(wayID).tags).toEqual({ building: 'yes' });
    });
});

describe('Fillet corner', () => {
    it('keeps the corner\'s node, id and tags, on the arc', () => {
        const graph = graphOf(node('n1', 50, 0), node('n2', 0, 0, { barrier: 'gate' }), node('n3', 0, 50), way('w1', ['n1', 'n2', 'n3'], { highway: 'track' }));
        const { action, radius } = actionFilletCorner(graph, { node: 'n2', from: 'n1', to: 'n3' }, 5)!;
        const after = action(graph);
        const { nodes } = after.entity('w1');
        expect(radius).toBeCloseTo(5 / (Math.SQRT2 - 1), 1);
        expect(nodes.length).toBeGreaterThan(5);
        expect(nodes).toContain('n2');
        expect(nodes.indexOf('n2')).toBe((nodes.length - 1) / 2);
        expect(after.entity('n2').tags).toEqual({ barrier: 'gate' });
    });

    it('is shared by two ways meeting there, and joins what else does', () => {
        const graph = graphOf(node('n1', 50, 0), node('n2', 0, 0), node('n3', 0, 50), node('n4', -50, -50),
            way('w1', ['n1', 'n2']), way('w2', ['n2', 'n3']), way('w3', ['n4', 'n2']));
        const after = actionFilletCorner(graph, { node: 'n2', from: 'n1', to: 'n3' }, 5)!.action(graph);
        expect(after.entity('w1').last()).toBe('n2');
        expect(after.entity('w2').first()).toBe('n2');
        expect(after.entity('w1').nodes.length).toBeGreaterThan(2);
        expect(after.entity('w1').nodes.length).toBe(after.entity('w2').nodes.length);
        expect(after.entity('w3').nodes).toEqual(['n4', 'n2']);
    });

    it('ends on the shorter side\'s node rather than another on top of it', () => {
        const graph = graphOf(node('n1', 5, 0), node('n2', 0, 0), node('n3', 0, 50), way('w1', ['n1', 'n2', 'n3']));
        const points = nodesOf(actionFilletCorner(graph, { node: 'n2', from: 'n1', to: 'n3' }, 40)!.action(graph), 'w1');
        expect(points[0]).toEqual([5, 0]);
        expect(far(points[0], points[1])).toBeGreaterThan(0.3);
    });
});

describe('Extrude', () => {
    const square = () => graphOf(node('n1', 0, 0), node('n2', 20, 0), node('n3', 20, 10), node('n4', 0, 10), way('w1', ['n1', 'n2', 'n3', 'n4', 'n1'], { building: 'yes' }));

    it('takes the whole side from its middle, or the part from a corner to where it is pressed', () => {
        expect(partPressed(0.5)).toEqual([0, 1]);
        expect(partPressed(0.25)).toEqual([0, 0.25]);
        expect(partPressed(0.8)).toEqual([0.8, 1]);
    });

    it('moves a square building\'s wall, keeping its four corners and their ids', () => {
        const graph = square();
        const after = actionExtrudeSide(graph, { way: 'w1', index: 1, part: [0, 1] }, 5, 'extrude')!.action(graph);
        expect(after.entity('w1').nodes).toEqual(['n1', 'n2', 'n3', 'n4', 'n1']);
        expect(nodesOf(after, 'w1')[0]).toEqual([0, -5]);
        expect(nodesOf(after, 'w1')[1]).toEqual([20, -5]);
    });

    it('adds the corners of an L, out or in', () => {
        const graph = square();
        const out = actionExtrudeSide(graph, { way: 'w1', index: 1, part: [0, 0.25] }, 5, 'extrude')!.action(graph);
        expect(nodesOf(out, 'w1')).toEqual([[0, -5], [5, -5], [5, 0], [20, 0], [20, 10], [0, 10], [0, -5]]);
        const notch = actionExtrudeSide(graph, { way: 'w1', index: 1, part: [0.75, 1] }, -4, 'extrude')!.action(graph);
        expect(nodesOf(notch, 'w1')).toEqual([[0, 0], [15, 0], [15, 4], [20, 4], [20, 10], [0, 10], [0, 0]]);
    });

    it('leaves a corner other ways use where it is', () => {
        const graph = square().replace(node('n9', -20, 0)).replace(way('w2', ['n9', 'n1']));
        const after = actionExtrudeSide(graph, { way: 'w1', index: 1, part: [0, 1] }, 5, 'extrude')!.action(graph);
        expect(inMetres(after.entity('n1').loc)).toEqual([0, 0]);
        expect(nodesOf(after, 'w1')).toEqual([[0, 0], [0, -5], [20, -5], [20, 10], [0, 10], [0, 0]]);
    });

    it('bumps out a line, moves a side, and makes a new way', () => {
        const graph = graphOf(node('n1', 0, 0), node('n2', 20, 0), way('w1', ['n1', 'n2']));
        const side = { way: 'w1' as const, index: 1, part: [0, 1] as [number, number] };
        expect(nodesOf(actionExtrudeSide(graph, side, -5, 'extrude')!.action(graph), 'w1')).toEqual([[0, 0], [0, 5], [20, 5], [20, 0]]);
        expect(nodesOf(actionExtrudeSide(graph, side, -5, 'move')!.action(graph), 'w1')).toEqual([[0, 5], [20, 5]]);
        const { action, wayID } = actionExtrudeSide(graph, side, -5, 'new')!;
        const after = action(graph);
        expect(after.entity('w1').nodes).toEqual(['n1', 'n2']);
        expect(after.entity(wayID!).nodes).toHaveLength(5);
        expect(after.entity(wayID!).nodes[0]).toBe('n1');
    });
});

describe('Split here', () => {
    const road = () => graphOf(node('n1', 0, 0), node('n2', 100, 0), node('n3', 200, 0), way('w1', ['n1', 'n2', 'n3'], { highway: 'residential' }));

    it('splits a stretch out at both ends, using a node close by', () => {
        const graph = road();
        // (dragged backwards)
        const { action, stretchID } = actionSplitStretch(graph, 'w1', at(150, 3), at(99, 0))!;
        const after = action(graph);
        expect(nodesOf(after, 'w1')).toEqual([[0, 0], [100, 0]]);
        expect(nodesOf(after, stretchID)).toEqual([[100, 0], [150, 0]]);
        expect(after.parentWays(after.entity('n3'))).toHaveLength(1);
        expect(after.entity(stretchID).tags).toEqual({ highway: 'residential' });
    });

    it('splits once at a road\'s end, and nothing for the whole road or too short a stretch', () => {
        const graph = road();
        const start = actionSplitStretch(graph, 'w1', at(0, 0), at(50, 0))!;
        expect(start.stretchID).toBe('w1');
        expect(nodesOf(start.action(graph), 'w1')).toEqual([[0, 0], [50, 0]]);
        const whole = actionSplitStretch(graph, 'w1', at(0, 0), at(200, 0))!;
        expect(whole.stretchID).toBe('w1');
        expect(whole.action(graph)).toBe(graph);
        expect(actionSplitStretch(graph, 'w1', at(50, 0), at(51, 0))).toBeNull();
    });
});

describe('Terrace', () => {
    const house = (tags: Tags = { building: 'house' }) => graphOf(node('n1', 0, 0), node('n2', 30, 0), node('n3', 30, 10), node('n5', 0, 10),
        // an entrance on the wall between the corners
        node('n4', 12, 10, { entrance: 'yes' }), way('w1', ['n1', 'n2', 'n3', 'n4', 'n5', 'n1'], tags));

    it('cuts strips that share their walls, the first keeping the id, numbered as asked', () => {
        const graph = house();
        const { action, ids } = actionTerrace(graph, 'w1', { count: 3, first: 12, step: 2 })!;
        const after = action(graph);
        expect(ids[0]).toBe('w1');
        expect(ids.map(id => after.entity(id).tags)).toEqual([12, 14, 16].map(n => ({ building: 'house', 'addr:housenumber': String(n) })));
        const strips = ids.map(id => nodesOf(after, id));
        expect(strips[0]).toEqual([[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]);
        expect(strips[1]).toEqual([[10, 0], [20, 0], [20, 10], [12, 10], [10, 10], [10, 0]]);
        expect(strips[2]).toEqual([[20, 0], [30, 0], [30, 10], [20, 10], [20, 0]]);
        const shared = after.entity(ids[0]).nodes.filter((id: string) => after.entity(ids[1]).nodes.includes(id as any));
        expect(new Set(shared).size).toBe(2);
        expect(after.entity(ids[1]).nodes).toContain('n4');
    });

    it('numbers from the other end, leaves the tags alone with no number, and keeps every relation\'s members', () => {
        const relation = new iD.osmRelation({ id: 'r1', tags: { type: 'site' }, members: [{ id: 'w1', type: 'way', role: '' }] } as any);
        const graph = house().replace(relation);
        const back = actionTerrace(graph, 'w1', { count: 2, first: 1, step: 1, reversed: true })!;
        expect(back.ids.map(id => back.action(graph).entity(id).tags['addr:housenumber'])).toEqual(['2', '1']);
        const plain = actionTerrace(graph, 'w1', { count: 2 })!;
        const after = plain.action(graph);
        expect(after.entity(plain.ids[1]).tags).toEqual({ building: 'house' });
        expect((after.entity('r1' as any) as any).members.map((x: any) => x.id)).toEqual(plain.ids);
    });

    it('cuts a car park into spaces inside it', () => {
        const graph = house({ amenity: 'parking' });
        const { action, ids } = actionTerrace(graph, 'w1', { count: 10 })!;
        const after = action(graph);
        expect(ids).not.toContain('w1');
        expect(after.entity('w1').tags).toEqual({ amenity: 'parking' });
        expect(ids.map(id => after.entity(id).tags.amenity)).toEqual(Array(10).fill('parking_space'));
        expect(after.entity(ids[9]).isClosed()).toBe(true);
    });

    it('needs four corners and 2 to 50 strips', () => {
        const graph = graphOf(node('n1', 0, 0), node('n2', 30, 0), node('n3', 30, 10), way('w1', ['n1', 'n2', 'n3', 'n1']), way('w2', ['n1', 'n2']));
        expect(terraceProblem(graph, graph.entity('w1'))).toBe('corners');
        expect(terraceProblem(graph, graph.entity('w2'))).toBe('closed');
        expect(actionTerrace(house(), 'w1', { count: 51 })).toBeNull();
    });
});

describe('Create junction', () => {
    const crossing = (a: Tags = {}, b: Tags = {}) => graphOf(node('n1', 0, 0), node('n2', 100, 0), node('n3', 50, -50), node('n4', 50, 50), node('n5', 70, 50), node('n6', 70, -50),
        way('w1', ['n1', 'n2'], { highway: 'residential', ...a }), way('w2', ['n3', 'n4', 'n5', 'n6'], { highway: 'residential', ...b }));

    it('adds a node of both wherever they cross', () => {
        const graph = crossing();
        const made = actionCreateJunctions(graph, ['w1', 'w2'])!;
        expect(made.count).toBe(2);
        const after = made.action(graph);
        const shared = after.entity('w1').nodes.filter((id: any) => after.entity('w2').nodes.includes(id));
        expect(shared.map((id: any) => inMetres(after.entity(id).loc))).toEqual([[50, 0], [70, 0]]);
        expect(actionCreateJunctions(after, ['w1', 'w2'])).toBeNull();
    });

    it('leaves bridges, tunnels and other layers alone', () => {
        for (const tags of [{ bridge: 'yes' }, { tunnel: 'culvert' }, { layer: '1' }] as Tags[]) expect(actionCreateJunctions(crossing(tags), ['w1', 'w2'])).toBeNull();
        expect(actionCreateJunctions(crossing({ bridge: 'no', layer: '0' }), ['w1', 'w2'])!.count).toBe(2);
    });
});
