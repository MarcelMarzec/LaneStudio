import fs from 'node:fs';
import zlib from 'node:zlib';

import { engineChecks, enginesDrawing, loadEngine } from '../../../yardstick/engine';
import { graphOf } from '../../../yardstick/today';

/** a run over all 500 yardstick junctions: slower on CI than the default 5 s allows */
const YARDSTICK_MS = 300_000;

interface Listed { id: string; group: string; at: [number, number]; radius: number; source: string }

/*
 * Step 2c of the plan: the engine lays each road's lanes along its reference line, with placement fixed and the
 * rest fitted. Checks 1 and 2 and the placement check, over the whole yardstick, are held at least as good as
 * when the step was built (today's figures, in test/yardstick/baseline.json: check 1 fails 69, check 2 584); since roads stop at
 * their junctions' mouths (3c) a few more short pieces fail check 1. Step 2e:
 * every lane says where its count, direction, width, arrows and position came from. Step 3c: the junctions' geometry,
 * held at least as good as when it was built on checks 4, 6, 7 and 9 (today fails 7,287, 3,591, 596 and
 * 1,618 of them), check 8 once roads stop at their junctions' mouths (today 329), and the movements that fold (cross themselves or turn back: today 323, the engine none; it flags
 * 15 where no curve fits without folding and draws them straight).
 */
describe('the engine\'s lane fit', () => {
    it('keeps lanes simple, joined and where placement puts them, explains each, and joins them at junctions, across the yardstick', async () => {
        const engine = await loadEngine();
        if (!engine) throw new Error('The engine is not built: run npm run build:engine');
        const list = JSON.parse(fs.readFileSync('test/yardstick/junctions.json', 'utf8'));
        const junctions: Listed[] = Array.isArray(list) ? list : list.junctions;
        const failed: Record<number, number> = {};
        const units: Record<number, number> = {};
        const examples: string[] = [];
        const unexplained: string[] = [];
        let lanes = 0;
        for (const group of ['uk', 'eu', 'world']) {
            const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(`test/yardstick/data/${group}.json.gz`)).toString());
            for (const j of junctions.filter(x => x.group === group)) {
                const fixture = data.junctions[j.id];
                if (!fixture) continue;
                const radius = j.source === 'sample' ? Math.max(30, j.radius - 70) : j.radius - 50;
                const { graph, ids } = graphOf(fixture);
                const { drawing, sections, laneGraph } = enginesDrawing(engine, graph, ids, j.at);
                // step 2e: every lane says where it came from
                for (const section of sections) {
                    for (const lane of section.lanes) {
                        const [direction, index] = lane.ref.split(':');
                        const reasons: { topic: string }[] | null = JSON.parse(engine.laneWhy(section.way, direction, Number(index)));
                        const topics = new Set(reasons?.map(r => r.topic));
                        lanes++;
                        if (!['lanes', 'direction', 'width', 'turns', 'position'].every(topic => topics.has(topic))) unexplained.push(`${j.id}: w${section.way} ${lane.ref}`);
                    }
                }
                for (const c of engineChecks(drawing, sections, radius, laneGraph)) {
                    units[c.check] = (units[c.check] ?? 0) + c.units;
                    failed[c.check] = (failed[c.check] ?? 0) + c.failed;
                    if ([1, 2, 11, 12].includes(c.check)) examples.push(...c.examples.map(x => `${j.id}: ${x}`));
                }
            }
        }
        const summary = `${JSON.stringify({ units, failed })}\n${examples.slice(0, 20).join('\n')}`;
        expect(units[1], summary).toBeGreaterThan(20000);
        // (62 until a reversed way's part of a road was read along it the right way, v26.12.18r32)
        expect(failed[1], summary).toBeLessThanOrEqual(57);
        expect(failed[2], summary).toBeLessThanOrEqual(6);
        expect(failed[3], summary).toBeLessThanOrEqual(80);
        expect(units[11], summary).toBeGreaterThan(300);
        expect(failed[11], summary).toBeLessThanOrEqual(4);
        // step 3c
        expect(units[4], summary).toBeGreaterThan(20000);
        expect(failed[4], summary).toBeLessThanOrEqual(1361);
        // (2213 with Great Britain's lane widths everywhere; 2243 since v26.12.18r18 draws the EU and world fixtures with
        // the world default's 3 m lanes until their countries' profiles give their own; 2244 with Ireland's, r19)
        expect(failed[6], summary).toBeLessThanOrEqual(2244);
        // (657 since Germany's 3.75 m motorway lanes, v26.12.18r20; 671 since a `width` is shared with the cycle lanes
        // and parking on the road, as today's layout shares it, v26.12.18r23; 673 since roads are fitted to their mapped
        // carriageway areas, v26.12.18r32: two stop lines in Berlin reach past fitted lanes)
        // (657 until each direction's lanes joined their own where a two-way road gains a lane, v26.12.29)
        expect(failed[7], summary).toBeLessThanOrEqual(648);
        // (231 until painted lines stopped 1 m short of junction mouths, and none on a road its junctions cover, v26.12.21r17)
        expect(failed[8], summary).toBeLessThanOrEqual(107);
        // (321 until arrows to exits the router refuses lost their movements, v26.12.19r8)
        expect(failed[9], summary).toBeLessThanOrEqual(323);
        expect(failed[12], summary).toBe(0);
        expect(failed[13], summary).toBeLessThanOrEqual(36);
        // lanes from one approach that cross (174 before lanes kept their place round a ring, v26.12.18r2; 101 before
        // crossing connectors were redrawn as plain curves, v26.12.18r7; 73 before crossing connectors held their lanes'
        // places along the roads inside a junction, v26.12.19r15)
        expect(failed[5], summary).toBeLessThanOrEqual(61);
        // step 3d: every arrow has a successor, every drawn lane can be driven (64 and 279 until v26.12.19r8 banned the
        // exits the router refuses: a restriction on a road inside the junction, a closed exit)
        expect(units[14], summary).toBeGreaterThan(1400);
        expect(failed[14], summary).toBeLessThanOrEqual(74);
        expect(units[15], summary).toBeGreaterThan(20000);
        // (306 until each direction's lanes joined their own where a two-way road gains a lane, v26.12.29)
        expect(failed[15], summary).toBeLessThanOrEqual(265);
        // step 6a: every arrow has a route through its junction
        expect(units[16], summary).toBeGreaterThan(1400);
        expect(failed[16], summary).toBeLessThanOrEqual(0);
        // step 6b: and lane by lane
        expect(units[17], summary).toBeGreaterThan(1400);
        expect(failed[17], summary).toBeLessThanOrEqual(8);
        // step 6e: and guidance picks the lanes the arrows say (misses: an exit reached two ways, left and right, where
        // one route takes one of them; lanes the lane graph links to a turn their arrows don't name; and since the signs
        // over lanes are read, v26.12.30, Picardy Place in Edinburgh, whose arrows fit one road but whose signs name two)
        expect(units[18], summary).toBeGreaterThan(800);
        expect(failed[18], summary).toBeLessThanOrEqual(11);
        expect(lanes).toBeGreaterThan(20000);
        expect(unexplained.slice(0, 10)).toEqual([]);
    }, YARDSTICK_MS);
});
