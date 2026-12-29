import fs from 'node:fs';
import zlib from 'node:zlib';

import { laneDriveSide } from '../../../../modules/lanes/core/drive_side';
import { applyBatch, encodeBatch } from '../../../../modules/lanes/engine/encode';
import { loadEngine } from '../../../yardstick/engine';
import { graphOf } from '../../../yardstick/today';

const YARDSTICK_MS = 300_000;
const PLACEMENT = (key: string) => key === 'placement' || key.startsWith('placement:');

/** `left_of:3` and `right_of:2` put the way line on the same lane edge */
function same(a: string, b: string) {
    const norm = (tag: string) => tag.replace(/left_of:(\d+)$/, (_, n) => `right_of:${Number(n) - 1}`);
    return a === b || norm(a) === norm(b);
}

/*
 * Step 3f, Suggest placement, scored as the plan asks: on the yardstick's ways tagged with a placement, the tag is
 * hidden and the engine's suggestion compared with it. The fit suggests a placement only where the lanes line up off
 * the middle of the road, so it finds few, but those it finds should be the mapper's.
 */
describe('suggested placements', () => {
    it('match the placement mappers tagged, where the fit suggests one with the tag hidden', async () => {
        const engine = await loadEngine();
        if (!engine) throw new Error('The engine is not built: run npm run build:engine');
        const junctions = JSON.parse(fs.readFileSync('test/yardstick/junctions.json', 'utf8')).junctions as any[];
        let hidden = 0;
        let found = 0;
        let right = 0;
        for (const group of ['uk', 'eu', 'world']) {
            const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(`test/yardstick/data/${group}.json.gz`)).toString());
            for (const j of junctions.filter(x => x.group === group)) {
                const fixture = data.junctions[j.id];
                if (!fixture) continue;
                const tagged: Record<string, string> = {};
                const ways: Record<string, any> = {};
                for (const [id, w] of Object.entries<any>(fixture.ways)) {
                    const keys = Object.keys(w.tags).filter(PLACEMENT);
                    if (keys.length === 1 && w.tags[keys[0]] !== 'transition') tagged[id] = `${keys[0]}=${w.tags[keys[0]]}`;
                    ways[id] = keys.length ? { ...w, tags: Object.fromEntries(Object.entries(w.tags).filter(([k]) => !PLACEMENT(k))) } : w;
                }
                const { graph, ids } = graphOf({ ...fixture, ways });
                const entities: any[] = ids.map(id => graph.hasEntity(id)).filter(Boolean);
                // Great Britain's lane widths everywhere, as today's layout has them, so the two compare
                applyBatch(engine, encodeBatch(entities, [], true, way => ({ left: laneDriveSide(way, graph) === 'left', country: 'GB' })));
                engine.updateRoads(engine.takeDirty());
                const got = JSON.parse(engine.placementSuggestions()) as { way: number; key: string; value: string }[];
                for (const [id, tag] of Object.entries(tagged)) {
                    hidden++;
                    const suggestion = got.find(g => `w${g.way}` === id);
                    if (!suggestion) continue;
                    found++;
                    if (same(`${suggestion.key}=${suggestion.value}`, tag)) right++;
                }
            }
        }
        const summary = JSON.stringify({ hidden, found, right });
        expect(hidden, summary).toBeGreaterThan(200);
        expect(right, summary).toBeGreaterThanOrEqual(14);
        // (5 wrong until each direction's lanes joined their own where a two-way road gains a lane, v26.12.29)
        expect(found - right, summary).toBeLessThanOrEqual(3);
    }, YARDSTICK_MS);
});
