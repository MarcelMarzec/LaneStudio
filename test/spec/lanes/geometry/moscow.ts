import fs from 'node:fs';
import { isLaneRoad } from '../../../../modules/lanes/core/roads';
import { cachedLayout, distancesAlong, edgesAt, isLanePart, roadGeometry } from '../../../../modules/lanes/geometry/road_geometry';
import { isCarriagewayArea, streetGeometry } from '../../../../modules/lanes/geometry/street';
import { pointInPolygon } from '../../../../modules/lanes/geometry/frame';
import { isTrafficIsland } from '../../../../modules/lanes/model/street_features';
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
    return { graph, roads, street, roadAreas, areas, drawn };
}

describe('Moscow: Mytnaya Street', () => {
    const { graph, roads, street, roadAreas, areas, drawn } = moscow();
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
        // w1169101425: pushed off the corner's kerb at the junction, never pulled in towards the bay's kerb beyond
        const { rows, layout } = drawn('w1169101425');
        const n = layout.lanes.length;
        for (const row of rows) expect(row[n]).toBeLessThanOrEqual(layout.edges[n] + 0.05);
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
