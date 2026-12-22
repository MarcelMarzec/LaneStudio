import type { NodeId, RelationId, WayId } from '../../../../modules/osm';
import type { RelationMember } from '../../../../modules/osm/relation';
import type { Vec2 } from '../../../../modules/geo/vector';
import { applyBatch, encodeBatch } from '../../../../modules/lanes/engine/encode';
import type { RouteLines } from '../../../../modules/lanes/engine/protocol';
import { layRouteLines, routeLineStyle, type RouteLinesDrawn } from '../../../../modules/lanes/geometry/route_lines';
import { routeLineLook } from '../../../../modules/lanes/svg/route_lines';
import { loadEngine } from '../../../yardstick/engine';

/*
 * Step 9f: routes 12, 38 and N205 share High Street, eastwards from A to B. There 38 turns left, up North Road, 12 goes
 * on and N205 turns right. The engine's orders on real streets are tested in Rust (engine/crates/lane_engine/tests).
 */
describe('route lines', () => {
    const M = 1 / 111_195;
    const at = (id: NodeId, x: number, y: number, tags = {}) => new iD.osmNode({ id, loc: [x * M, y * M], tags });
    const way = (id: WayId, nodes: NodeId[]) => new iD.osmWay({ id, nodes, tags: { highway: 'primary' } });
    const route = (id: RelationId, tags: Tags, members: [NodeId | WayId, string?][]) => new iD.osmRelation({
        id, tags: { type: 'route', route: 'bus', ...tags },
        members: members.map(([m, role]) => ({ id: m, type: m[0] === 'n' ? 'node' : 'way', role: role ?? '' }) as RelationMember)
    });
    const entities = [
        at('n1', 0, 0), at('n2', 200, 0), at('n3', 200, 200), at('n4', 400, 0), at('n5', 200, -200), at('n6', 100, 0),
        way('w1', ['n1', 'n6', 'n2']), way('w2', ['n2', 'n3']), way('w3', ['n4', 'n2']), way('w4', ['n2', 'n5']),
        route('r1', { ref: '12' }, [['n6', 'stop'], ['w1'], ['w3']]), route('r2', { ref: '38' }, [['n6', 'stop'], ['w1'], ['w2']]),
        route('r3', { ref: 'N205' }, [['w1'], ['w4']]), route('r4', { ref: '12' }, [['w3'], ['w1']]),
        route('r5', { route: 'hiking', 'osmc:symbol': 'red:white:red_bar' }, [['w1']])
    ];
    let lines: RouteLines;
    let trails: RouteLines;
    let open: RouteLines;
    // a metre a pixel, High Street across the middle
    const project = ([x, y]: Vec2): Vec2 => [x / M + 100, 300 - y / M];
    const size: Vec2 = [600, 600];

    beforeAll(async () => {
        const engine = await loadEngine();
        if (!engine) throw new Error('The engine is not built: run npm run build:engine');
        applyBatch(engine, encodeBatch(entities as any, [], true, () => ({ left: true, country: 'GB' })));
        lines = JSON.parse(engine.routeLines('bus|tram', '', new Float64Array()));
        trails = JSON.parse(engine.routeLines('', 'hiking', new Float64Array()));
        open = JSON.parse(engine.routeLines('', '', Float64Array.of(3)));
    });

    it('draws the kinds of route asked for, and the route that is open', () => {
        expect(trails.lines).toEqual([[5]]);
        expect(open.lines).toEqual([[3]]);
    });

    /** the points of a line's path that aren't curves' handles */
    const pointsOf = (drawn: RouteLinesDrawn, line: number) => drawn.paths.filter(path => path.line === line)
        .flatMap(path => path.d.split('M').filter(d => d && !d.includes('C')).map(d => d.split('L').map(p => p.split(',').map(Number) as Vec2)));

    it('draws both directions of a number as one line, in the order the lines turn off', () => {
        expect(lines.lines).toEqual([[1, 4], [2], [3]]);
        const street = lines.segments.find(s => s.points.length === 3)!;
        const order = street.lines.map(([line]) => line);
        expect(street.points[0][0] < street.points[2][0] ? order : order.reverse()).toEqual([1, 0, 2]);
    });

    it('lays the lines beside each other, apart by their width, on the side they turn off to', () => {
        const style = routeLineStyle(17);
        const drawn = layRouteLines(lines, project, size, style);
        // on High Street, 100 px along from A: 38 above (north of) 12, 12 above N205
        const y = (line: number) => pointsOf(drawn, line).find(points => Math.min(...points.map(p => p[0])) < 110)![0][1];
        expect([y(1), y(0), y(2)]).toEqual([300 - style.width - 1, 300, 300 + style.width + 1]);
        // each goes on without a gap: every end inside the view is where another piece of the line starts, or its own end
        for (const path of drawn.paths) {
            const ends = path.d.split('M').filter(Boolean).flatMap(d => {
                const points = d.split(/[LC ]/);
                return [points[0], points[points.length - 1]];
            });
            const once = ends.filter(end => ends.filter(e => e === end).length === 1);
            expect(once).toHaveLength(2);
        }
    });

    it('draws a stop as one bar across the neighbouring lines that call there', () => {
        const drawn = layRouteLines(lines, project, size, routeLineStyle(17));
        expect(drawn.stops).toHaveLength(1);
        const [stop] = drawn.stops;
        expect([...stop.lines].sort()).toEqual([0, 1]);
        expect(stop.from[0]).toBeCloseTo(200, 0);
        expect(Math.abs(stop.from[1] - stop.to[1])).toBeCloseTo(routeLineStyle(17).width + 1);
    });

    it('names the lines where they end and along the street, never one badge over another', () => {
        const { badges } = layRouteLines(lines, project, size, routeLineStyle(17));
        expect(badges.filter(b => b.end).map(b => b.lines)).toEqual(expect.arrayContaining([[0, 1, 2], [0], [1], [2]]));
        expect(badges.some(b => !b.end && b.lines.length === 1)).toBe(false);
        // lines with nothing to say have none
        expect(layRouteLines(lines, project, size, routeLineStyle(17), new Set(), line => line === 2).badges.every(b => b.lines.join() === '2')).toBe(true);
    });

    it('thins the lines where many share a street, and puts the route asked for over the others', () => {
        const many: RouteLines = { ...lines, segments: lines.segments.map(s => ({ ...s, lines: Array.from({ length: 40 }, (_, i) => [i, [i]] as [number, number[]]) })), joins: [], calls: [], termini: [] };
        const style = routeLineStyle(17);
        const drawn = layRouteLines(many, project, size, style, new Set([7]));
        expect(Math.max(...drawn.paths.map(path => path.width))).toBeLessThan(style.most / 40 + 0.5);
        expect(drawn.paths[drawn.paths.length - 1]).toMatchObject({ line: 7, picked: true });
        const crowd = layRouteLines(many, project, size, style).badges[0];
        expect(crowd.lines).toHaveLength(12);
        expect(crowd.more).toBe(28);
    });

    it('leaves out streets out of view', () => {
        const drawn = layRouteLines(lines, ([x, y]) => [x / M + 5000, y / M], size, routeLineStyle(17));
        expect(drawn).toEqual({ paths: [], stops: [], badges: [] });
    });

    it('colours a line as its route is tagged, its number in ink that reads on it', () => {
        const look = (tags: Tags) => routeLineLook([route('r9', tags, []) as any]);
        expect(look({ colour: '#FFD200', ref: '7' })).toMatchObject({ colour: '#FFD200', ink: '#111111', ref: '7' });
        expect(look({ colour: '#00f' })).toMatchObject({ colour: '#0000ff', ink: '#ffffff', light: false });
        // a trail takes its waymark's path colour, one with none its kind's
        expect(look({ route: 'hiking', 'osmc:symbol': 'blue:white:blue_bar', colour: '#ff0000' }).symbol).toBe('blue:white:blue_bar');
        expect(look({ route: 'hiking', 'osmc:symbol': 'blue:white:blue_bar', colour: '#ff0000' }).colour).not.toBe('#ff0000');
        expect(look({ route: 'tram' }).colour).not.toBe(look({ route: 'bus' }).colour);
    });
});
