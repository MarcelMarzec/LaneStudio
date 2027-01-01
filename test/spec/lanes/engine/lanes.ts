import fs from 'node:fs';
import zlib from 'node:zlib';

import { laneDriveSide } from '../../../../modules/lanes/core/drive_side';
import { applyBatch, encodeBatch } from '../../../../modules/lanes/engine/encode';
import { PAINT_WORDS, pickDrawn, type LineView } from '../../../../modules/lanes/engine/gpu';
import { loadEngine } from '../../../yardstick/engine';
import { graphOf } from '../../../yardstick/today';

/** Step 2d: the lane layer's meshes, by tile and zoom tier, as the worker hands them to the GPU canvas */
describe('the engine\'s lane layer', () => {
    it('meshes every lane of Hyde Park Corner, finer at each tier, and picks each lane where it is drawn', async () => {
        const engine = await loadEngine();
        if (!engine) throw new Error('The engine is not built: run npm run build:engine');
        const data = JSON.parse(zlib.gunzipSync(fs.readFileSync('test/yardstick/data/uk.json.gz')).toString());
        const { graph, ids } = graphOf(data.junctions['audit-hyde-park-corner-london']);
        const entities: any[] = ids.map(id => graph.hasEntity(id)).filter(Boolean);
        // Great Britain's lane widths everywhere, as today's layout has them, so the two compare
        const batch = encodeBatch(entities, [], true, way => ({ left: laneDriveSide(way, graph) === 'left', country: 'GB' }));
        applyBatch(engine, batch);
        engine.updateRoads(engine.takeDirty());
        // every tile drawn is among those changed (the engine is shared by the test files a worker runs, so tiles an
        // earlier one drew, emptied by the reset, are changed too)
        const keys = Array.from(engine.allLaneTiles());
        const changed = [...engine.takeLaneTiles(), ...engine.takeMapTiles()];
        expect(keys.filter(key => !changed.includes(key))).toEqual([]);
        expect(keys.length).toBeGreaterThan(0);

        const glue = await import('../../../../engine/pkg/lane_engine.js');
        // every lane the engine laid along any length, across all the roads (a section the junction trims take whole
        // is a point on each edge, so its outline has two)
        let lanes = 0;
        for (const id of engine.roadIds()) {
            for (const section of JSON.parse(engine.roadLanes(id)) ?? []) {
                for (const lane of section.lanes as { polygon: [number, number][] }[]) {
                    if (lane.polygon.length > 2) lanes++;
                }
            }
        }

        const tiers = Array.from(glue.Engine.laneTierZooms());
        expect(tiers).toEqual([16, 18, 20]);
        let picked = 0;
        let records = 0;
        const vertices = tiers.map(() => 0);
        for (const key of keys) {
            for (let tier = 0; tier < tiers.length; tier++) {
                engine.meshLaneTile(key, tier, false);
                const fills = engine.meshFills();
                const lines = engine.meshLines();
                const picks = engine.meshPicks();
                vertices[tier] += fills.length / 4;
                expect(fills.length % 12).toBe(0);
                expect(lines.length % PAINT_WORDS).toBe(0);
                if (tier < tiers.length - 1) continue;
                // a point inside each lane's middle triangle names that lane
                for (let r = 0; r < picks.length; r += 11) {
                    // (shoulders and turning heads have records of their own: kinds 3 and 4)
                    if (picks[r + 1] > 2) continue;
                    records++;
                    const v = picks[r + 9] + 3 * Math.floor(picks[r + 10] / 6);
                    const centre = [0, 1].map(axis => (fills[v * 4 + axis] + fills[(v + 1) * 4 + axis] + fills[(v + 2) * 4 + axis]) / 3);
                    // a view at zoom 20 with the tile's corner at its top left
                    const k = 2 ** 20 * 256 / (2 * Math.PI);
                    const [ox, oy] = glue.tileOrigin(key);
                    const view: LineView = { k, x: -ox * k, y: oy * k, width: 1000, height: 1000, pixelRatio: 1 };
                    const lane = pickDrawn([{ origin: [ox, oy], fills, picks }], view, centre[0] * k, -centre[1] * k);
                    const direction = ['forward', 'backward', 'both_ways'][picks[r + 1]];
                    // (a lane overlapping its neighbour at a join may be found first: same way or not, it is a lane)
                    if (lane?.kind === 'lane' && lane.way === `w${picks[r]}` && lane.ref === `${direction}:${picks[r + 2]}`) picked++;
                }
            }
        }
        // a pick record for every lane drawn; coarser tiers keep fewer points
        expect(records).toBe(lanes);
        expect(vertices[0]).toBeLessThan(vertices[1]);
        expect(vertices[1]).toBeLessThanOrEqual(vertices[2]);
        expect(picked / records).toBeGreaterThan(0.95);
    });
});
