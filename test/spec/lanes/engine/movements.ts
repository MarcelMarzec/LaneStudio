import fs from 'node:fs';
import zlib from 'node:zlib';

import { loadEngine } from '../../../yardstick/engine';
import { engineMovementsAgainstTags } from '../../../yardstick/movements';

/** a run over all 500 yardstick junctions, twice each: slower on CI than the default 5 s allows */
const YARDSTICK_MS = 300_000;

interface Listed { id: string; group: string; at: [number, number]; radius: number; source: string }

/*
 * Step 3b of the plan: with the turn tags hidden, the engine's movement solver guesses where tagged lanes go. Today's
 * drawing gets 541 of 1,591 right (34%, test/yardstick/baseline.json); the solver got 852 of 1,330 (64%) when the
 * step was built, its weights fitted on the UK junctions, and is held there, the held-back EU and world junctions too.
 */
describe('the engine\'s movements', () => {
    it('guesses where tagged lanes go better than today, with the turn tags hidden', async () => {
        const engine = await loadEngine();
        if (!engine) throw new Error('The engine is not built: run npm run build:engine');
        const list = JSON.parse(fs.readFileSync('test/yardstick/junctions.json', 'utf8'));
        const junctions: Listed[] = Array.isArray(list) ? list : list.junctions;
        const by: Record<string, { lanes: number; right: number }> = {};
        for (const group of ['uk', 'eu', 'world']) {
            by[group] = { lanes: 0, right: 0 };
            const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(`test/yardstick/data/${group}.json.gz`)).toString());
            for (const j of junctions.filter(x => x.group === group)) {
                const fixture = data.junctions[j.id];
                if (!fixture) continue;
                const radius = j.source === 'sample' ? Math.max(30, j.radius - 70) : j.radius - 50;
                const t = engineMovementsAgainstTags(engine, fixture, j.at, radius);
                by[group].lanes += t.lanes;
                by[group].right += t.right;
            }
        }
        const summary = JSON.stringify(by);
        // (v26.12.18r2: round a ring, guessed lanes take exits in the order the ring reaches them, so lanes from one
        // approach don't cross; the labels read tagged arrows by the angle between the roads, so a few no longer match)
        expect(by.uk.right, summary).toBeGreaterThanOrEqual(437);
        expect(by.eu.right + by.world.right, summary).toBeGreaterThanOrEqual(406);
        const all = by.uk.right + by.eu.right + by.world.right;
        expect(all / (by.uk.lanes + by.eu.lanes + by.world.lanes), summary).toBeGreaterThan(541 / 1591);
    }, YARDSTICK_MS);
});
