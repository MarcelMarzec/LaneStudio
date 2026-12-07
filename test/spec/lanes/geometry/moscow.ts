import fs from 'node:fs';
import { isLaneRoad } from '../../../../modules/lanes/core/roads';
import { cachedLayout, distancesAlong, edgesAt, isLanePart, roadGeometry } from '../../../../modules/lanes/geometry/road_geometry';
import { isCarriagewayArea, streetGeometry } from '../../../../modules/lanes/geometry/street';
import { metricFrame, pointAlong, pointInPolygon, rightNormal } from '../../../../modules/lanes/geometry/frame';
import { isTrafficIsland } from '../../../../modules/lanes/model/street_features';
import { vehicleRoutes } from '../../../../modules/lanes/geometry/routing';
import { areaClip, junctionsBeyondAreas } from '../../../../modules/lanes/svg/lanes';

/** Mytnaya Street at Apakov Passage, Moscow: a fork leaving a road mapped as an area (area:highway=secondary, r4212470) */
function moscow() {
    const data = JSON.parse(fs.readFileSync('test/spec/lanes/fixtures/moscow_mytnaya.json', 'utf8'));
    const entities: any[] = [
        ...Object.entries<any>(data.nodes).map(([id, n]) => new iD.osmNode({ id: id as never, loc: n.loc, tags: n.tags })),
        ...Object.entries<any>(data.ways).map(([id, w]) => new iD.osmWay({ id: id as never, nodes: w.nodes.filter((n: string) => data.nodes[n]), tags: w.tags })),
        ...Object.entries<any>(data.relations).map(([id, r]) => new iD.osmRelation({ id: id as never, tags: r.tags,
            members: r.members.filter((m: any) => (m.type === 'node' ? data.nodes : m.type === 'way' ? data.ways : data.relations)[m.id]) }))
    ];
    const graph = new iD.coreGraph(entities) as any;
    const all = entities.map(e => graph.entity(e.id));
    const islands = all.filter((e: any) => e.type === 'way' && e.isClosed() && isTrafficIsland(e.tags));
    const parts = all.filter((e: any) => isLanePart(e) && !isLaneRoad(e));
    const roads = roadGeometry(all.filter(isLaneRoad), graph, all.filter(isCarriagewayArea), islands, parts);
    const street = streetGeometry(all, graph, roads.visuals);
    const roadAreas = street.areas.filter(a => a.kind === 'carriageway');
    const areas = roadAreas.map(a => a.polygon);
    /** a way's lane boundaries as drawn, every 2 m along it */
    const drawn = (id: string) => {
        const way = graph.entity(id);
        const along = distancesAlong(way, graph);
        const total = along[along.length - 1];
        const rows: number[][] = [];
        for (let s = 0; s <= total; s += 2) rows.push(edgesAt(cachedLayout(way, graph), roads.visuals.get(id) ?? { start: 0, end: 0, taperStart: [], taperEnd: [] }, s, total));
        return { rows, layout: cachedLayout(way, graph) };
    };
    /**
     * Where a way's lane boundaries are drawn every 2 m along it, and where a kerb line crosses straight across it there
     * (offsets from the way's line, in metres; the crossing nearest `near`)
     */
    const across = (id: string, kerbID: string, near: number) => {
        const way = graph.entity(id);
        const frame = metricFrame(graph.entity(way.first()).loc);
        const points = way.nodes.map((n: string) => frame.toMetres(graph.entity(n).loc));
        const kerb = graph.entity(kerbID).nodes.map((n: string) => frame.toMetres(graph.entity(n).loc));
        const { rows } = drawn(id);
        return rows.map((edges, i) => {
            const at = pointAlong(points, i * 2);
            const normal = rightNormal(at.direction);
            let best: number | undefined;
            for (let j = 0; j + 1 < kerb.length; j++) {
                const e = [kerb[j + 1][0] - kerb[j][0], kerb[j + 1][1] - kerb[j][1]];
                const denom = normal[0] * e[1] - normal[1] * e[0];
                if (Math.abs(denom) < 1e-9) continue;
                const d = [kerb[j][0] - at.point[0], kerb[j][1] - at.point[1]];
                const t = (d[0] * e[1] - d[1] * e[0]) / denom;
                const u = (d[0] * normal[1] - d[1] * normal[0]) / denom;
                if (u >= 0 && u <= 1 && (best === undefined || Math.abs(t - near) < Math.abs(best - near))) best = t;
            }
            return { s: i * 2, edges, kerb: best };
        });
    };
    /** A point `offset` metres right of a way's line, `s` metres along it, in metres about `origin` */
    const beside = (id: string, s: number, offset: number, origin: [number, number]) => {
        const way = graph.entity(id);
        const frame = metricFrame(origin);
        const at = pointAlong(way.nodes.map((n: string) => frame.toMetres(graph.entity(n).loc)), s);
        const normal = rightNormal(at.direction);
        return [at.point[0] + normal[0] * offset, at.point[1] + normal[1] * offset] as [number, number];
    };
    return { graph, roads, street, roadAreas, areas, drawn, across, beside };
}

describe('Moscow: Mytnaya Street', () => {
    const { graph, roads, street, roadAreas, areas, drawn, across, beside } = moscow();
    const shown = junctionsBeyondAreas(roads.junctions, areas, id => graph.hasEntity(id)?.loc);

    it('lines the fork up lane for lane: the link and the road carrying on run out of the stem\'s lanes', () => {
        // w1169101418 (4 lanes north, 3 south: bus, right, right) parts into w761482981 (4 north, 1 south) and the
        // two-lane link w1169101421: no box the length of the fork, the link's lanes drawn nearly all its length
        expect(roads.junctions.some(j => j.nodeID === 'n10871512100')).toBe(false);
        const link = roads.pieces.filter(piece => piece.wayID === 'w1169101421');
        expect(link.reduce((sum, piece) => sum + piece.length, 0)).toBeGreaterThan(25);
        expect(link.every(piece => piece.lanes.length === 2)).toBe(true);
    });

    it('keeps the road carrying on from the fork where the stem\'s lanes are, rather than bending back to its line', () => {
        const { rows } = drawn('w761482981');
        // straight: every boundary at the same offset from the way's line all along it (bar its first metres, at the
        // junction with Apakov Passage)
        const steady = rows.slice(3);
        for (const row of steady) row.forEach((e, k) => expect(e).toBeCloseTo(steady[0][k], 1));
    });

    it('runs Apakov Passage straight past the parking bay rather than pulling in to its kerb', () => {
        // w1169101425: pushed off the corner's kerb at the junction, never pulled in towards the bay's kerb (w725975852,
        // 10.1 to 10.5 m off its line) beyond
        const { rows, layout } = drawn('w1169101425');
        const n = layout.lanes.length;
        for (const row of rows) expect(row[n]).toBeLessThan(10.1 - 1.5);
    });

    it('fits the stem\'s seven lanes between its kerbs, not over them', () => {
        // w1169101418: seven lanes, no width tagged, 3.65 m each would be 25.6 m; its kerbs are 23.9 m apart
        const west = across('w1169101418', 'w313688842', -11).filter(r => r.kerb !== undefined);
        const east = across('w1169101418', 'w1271791341', 12).filter(r => r.kerb !== undefined);
        expect(west.length).toBeGreaterThan(10);
        expect(east.length).toBeGreaterThan(10);
        for (const { edges, kerb } of west) expect(Math.abs(edges[0] - kerb!)).toBeLessThan(0.3);
        for (const { edges, kerb } of east) expect(Math.abs(edges[edges.length - 1] - kerb!)).toBeLessThan(0.3);
        expect(roads.visuals.get('w1169101418')?.widths?.length).toBeGreaterThan(0);
    });

    it('keeps the link to Apakov Passage inside the corner\'s kerb as it turns', () => {
        // w1169101421 runs out of the stem's lanes in a straight line, which cut over the kerb w313684112 at the corner
        const rows = across('w1169101421', 'w313684112', 6).filter(r => r.kerb !== undefined && r.s > 12);
        expect(rows.length).toBeGreaterThan(3);
        for (const { edges, kerb } of rows) expect(edges[edges.length - 1]).toBeLessThan(kerb! + 0.3);
        expect(roads.visuals.get('w1169101421')?.alongKerbs?.length).toBeGreaterThan(0);
    });

    it('eases the link along the corner\'s kerb rather than pushing and pulling it in steps', () => {
        // w1169101421: kept off the kerb w313684112 and pulled back towards it, it moved in steps of up to 0.6 m at its
        // nodes; every 0.5 m along it, no boundary bends by more than a few centimetres
        const way = graph.entity('w1169101421');
        const total = distancesAlong(way, graph).slice(-1)[0];
        const visual = roads.visuals.get('w1169101421')!;
        const rows: number[][] = [];
        for (let s = 0; s <= total; s += 0.5) rows.push(edgesAt(cachedLayout(way, graph), visual, s, total));
        for (let i = 1; i + 1 < rows.length; i++) {
            rows[i].forEach((e, k) => expect(Math.abs(rows[i + 1][k] - 2 * e + rows[i - 1][k])).toBeLessThan(0.1));
        }
        // and drawn without a notch or a hook: no boundary turns sharply anywhere along it
        const frame = metricFrame(graph.entity('n10871512125').loc);
        for (const piece of roads.pieces.filter(p => p.wayID === 'w1169101421')) {
            for (const boundary of piece.boundaries) {
                const steps = boundary.map(frame.toMetres).flatMap((p, i, all) => (i > 0 ? [[p[0] - all[i - 1][0], p[1] - all[i - 1][1]]] : []))
                    .filter(d => Math.hypot(d[0], d[1]) > 0.1);
                for (let i = 1; i < steps.length; i++) {
                    const turn = Math.atan2(steps[i][1], steps[i][0]) - Math.atan2(steps[i - 1][1], steps[i - 1][0]);
                    expect(Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) * 180 / Math.PI).toBeLessThan(20);
                }
            }
        }
    });

    it('runs the link into the two kerb-side lanes of Apakov Passage, lane for lane, with no box where it joins', () => {
        // w1169101421 (two lanes) and w1169101422 (two) join into w1169101425 (four) at n10871512125: the link's
        // boundaries end where w1169101425's right three start, rather than in a box folded over Apakov Passage
        expect(roads.junctions.some(j => j.nodeID === 'n10871512125')).toBe(false);
        const frame = metricFrame(graph.entity('n10871512125').loc);
        const link = roads.pieces.filter(p => p.wayID === 'w1169101421').slice(-1)[0];
        const into = roads.pieces.find(p => p.wayID === 'w1169101425' && p.index === 0)!;
        link.boundaries.forEach((boundary, k) => {
            const end = frame.toMetres(boundary[boundary.length - 1]);
            const start = frame.toMetres(into.boundaries[k + 2][0]);
            expect(Math.hypot(end[0] - start[0], end[1] - start[1])).toBeLessThan(0.1);
        });
    });

    it('keeps Apakov Passage\'s lanes off the street parking bay beside it', () => {
        // w776849968 (amenity=parking, parking=street_side) lies along w1169101425's right: its right lane ran into
        // the bay; its right edge now stays outside it (bar the ends, where the lanes ease off it)
        const way = graph.entity('w1169101425');
        const frame = metricFrame(graph.entity(way.first()).loc);
        const bay = graph.entity('w776849968').nodes.map((n: string) => frame.toMetres(graph.entity(n).loc));
        const { rows, layout } = drawn('w1169101425');
        const n = layout.lanes.length;
        const inside = rows.filter((edges, i) => {
            const p = beside('w1169101425', i * 2, edges[n] - 0.3, graph.entity(way.first()).loc);
            return pointInPolygon(p, bay);
        });
        expect(inside.length).toBeLessThanOrEqual(2);
        expect(rows.filter((edges, i) => pointInPolygon(beside('w1169101425', i * 2, edges[n] - 2, graph.entity(way.first()).loc), bay)))
            .toEqual([]);
    });

    it('turns left from Mytnaya Street lane for lane into Apakov Passage, by its arrows and its contraflow bus lane', () => {
        // w83938809: oneway=yes, oneway:psv=no, lanes=4, lanes:forward=3, lanes:psv:backward=1,
        // turn:lanes:forward=left|left;through|through
        const way = graph.entity('w83938809');
        const routes = (index: number) => vehicleRoutes(graph, 'w83938809' as never, { direction: 'forward', index }, 0, way.nodes.length - 1, 'car', { junctions: 1 })
            .routes.map(route => route.runs.map(run => `${run.wayID}:${run.enter.index}${run.also ? '+' + run.also.length : ''}`).join(' '));
        // the left lane only turns left; the left;through lane turns into the second of w1169101422's two lanes, or
        // goes on in one lane (not fanning across lanes Apakov Passage's left turns run into); the through lane goes on
        expect(routes(0)).toEqual(['w83938809:0 w1169101422:0']);
        expect(routes(1).sort()).toEqual(['w83938809:1 w1169101422:1', 'w83938809:1 w761482981:2'].sort());
        expect(routes(2)).toEqual(['w83938809:2 w761482981:3']);
        // the junction has a line down each lane's middle for the turn, for the route to follow
        const turns = roads.turns.filter(t => t.nodeID === 'n60768222' && t.from.wayID === 'w83938809' && t.to.wayID === 'w1169101422');
        expect(turns.map(t => [t.from.index, t.to.index]).sort()).toEqual([[0, 0], [1, 1]]);
        for (const t of turns) expect(t.line.length).toBeGreaterThan(2);
    });

    it('lines Apakov Passage up with the two lanes it gives where the link joins beside them', () => {
        // w1169101422 (two lanes) carries on into the left two of w1169101425's four; the link takes the right two. Its
        // 3.65 m shift is one of its lanes, no more
        const into = (id: string, atEnd: boolean) => {
            const { rows } = drawn(id);
            return atEnd ? rows[rows.length - 1] : rows[0];
        };
        const end = into('w1169101422', true);
        const start = into('w1169101425', false);
        // (the last row is up to 2 m short of the end; the roads run on in nearly the same direction)
        end.forEach((e, k) => expect(Math.abs(e - start[k])).toBeLessThan(0.35));
    });

    it('keeps Apakov Passage\'s two carriageways apart where they are mapped closer than their lanes are wide', () => {
        // w1169101425 west and w1169101415 east, 10 m apart, four lanes each: each gives way to the other by half the
        // overlap, narrowing a little, rather than the westbound left lane lying over the eastbound one
        const origin = graph.entity('n10871512125').loc;
        const west = graph.entity('w1169101425');
        const westTotal = distancesAlong(west, graph).slice(-1)[0];
        const eastDistances = distancesAlong(graph.entity('w1169101415'), graph);
        const eastTotal = eastDistances[eastDistances.length - 1];
        const east = drawn('w1169101415').rows.map((edges, i) => beside('w1169101415', i * 2, edges[0], origin));
        let closest = Infinity;
        drawn('w1169101425').rows.forEach((edges, i) => {
            if (i * 2 < 6 || i * 2 > westTotal - 6) return;
            const p = beside('w1169101425', i * 2, edges[0], origin);
            // the eastbound's left (north) edge nearest; the westbound's left (south) edge must stay north of it
            const q = east.reduce((a, b) => (Math.hypot(b[0] - p[0], b[1] - p[1]) < Math.hypot(a[0] - p[0], a[1] - p[1]) ? b : a));
            const k = east.indexOf(q);
            const r = beside('w1169101415', Math.min(eastTotal, k * 2 + 1), drawn('w1169101415').rows[k][0], origin);
            const dir = [r[0] - q[0], r[1] - q[1]];
            const side = (dir[0] * (p[1] - q[1]) - dir[1] * (p[0] - q[0])) / Math.hypot(dir[0], dir[1]);
            closest = Math.min(closest, side);
        });
        expect(closest).toBeGreaterThan(-0.6);
        expect(roads.visuals.get('w1169101425')?.fit?.length).toBeGreaterThan(0);
    });

    it('takes the road area mapped on its own as the surface of every road running into it', () => {
        const clip = areaClip(street, roads.pieces, roadAreas, roads.areaRoads, graph);
        // the stem lies in r4212470, though the area was matched to w23165940: no surface of its own there
        const stem = roads.pieces.filter(piece => piece.wayID === 'w1169101418');
        expect(stem.length).toBeGreaterThan(0);
        expect(stem.every(piece => clip.inArea.has(piece))).toBe(true);
        // the road carrying on from the fork keeps its surface beyond the area's edge, none inside it
        const on = roads.pieces.filter(piece => piece.wayID === 'w761482981');
        for (const piece of on) {
            expect(clip.outside.get(piece)?.length).toBeGreaterThan(0);
            for (const ring of clip.outside.get(piece)!) {
                const centre: [number, number] = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
                expect(areas.some(area => pointInPolygon(centre, area))).toBe(false);
            }
        }
    });

    it('still leaves out a box wholly inside a road area', () => {
        const isInside = (nodeID: string) => {
            const node = graph.hasEntity(nodeID);
            return !!node && areas.some(area => pointInPolygon(node.loc, area));
        };
        // boxes outside the areas are drawn as they were; those inside are drawn beyond the area, or not at all
        const outside = roads.junctions.filter(junction => !isInside(junction.nodeID));
        expect(outside.map(junction => shown.find(j => j.nodeID === junction.nodeID))).toEqual(outside);
        const keptInside = shown.filter(junction => isInside(junction.nodeID));
        expect(keptInside.every(junction => junction.polygons.length > 0)).toBe(true);
    });
});
