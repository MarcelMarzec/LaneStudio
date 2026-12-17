import fs from 'node:fs';
import zlib from 'node:zlib';

import { applyBatch, encodeBatch } from '../../../../modules/lanes/engine/encode';
import { loadEngine } from '../../../yardstick/engine';
import { overlap, roadNetwork } from '../../../yardstick/regions';
import { graphOf } from '../../../yardstick/today';

/** a run over the yardstick's labelled junctions: slower on CI than the default 5 s allows */
const YARDSTICK_MS = 300_000;

interface Listed { id: string; group: string; type: string }
interface Label { nodes: string[]; review: string }

/*
 * Step 3a of the plan: the engine's junction regions against the 201 hand-checked labels in test/yardstick/regions.json.
 * Today's drawing finds 111 exactly; the engine found 156 when the step was built, and is held there.
 */
describe('the engine\'s junction regions', () => {
    it('finds at least 156 of the labelled junctions exactly', async () => {
        const engine = await loadEngine();
        if (!engine) throw new Error('The engine is not built: run npm run build:engine');
        const list = JSON.parse(fs.readFileSync('test/yardstick/junctions.json', 'utf8'));
        const junctions: Listed[] = Array.isArray(list) ? list : list.junctions;
        const labels: Record<string, Label> = JSON.parse(fs.readFileSync('test/yardstick/regions.json', 'utf8')).junctions;
        let labelled = 0;
        const missed: string[] = [];
        for (const group of ['uk', 'eu', 'world']) {
            const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(`test/yardstick/data/${group}.json.gz`)).toString());
            for (const j of junctions.filter(x => x.group === group)) {
                const label = labels[j.id];
                const fixture = data.junctions[j.id];
                if (!fixture || !label || label.review === 'wrong' || !label.nodes.length) continue;
                const { graph, ids } = graphOf(fixture);
                applyBatch(engine, encodeBatch(ids.map(id => graph.hasEntity(id)).filter(Boolean), [], true));
                const regionOf = new Map<string, string[]>();
                for (const nodes of JSON.parse(engine.junctionRegions()) as number[][]) {
                    const named = nodes.map(n => `n${n}`);
                    for (const n of named) regionOf.set(n, named);
                }
                const net = roadNetwork(graph, ids);
                const best = Math.max(...label.nodes.map(n => overlap(label.nodes, (regionOf.get(n) ?? [n]).filter(net.junction))));
                labelled++;
                if (best < 1) missed.push(`${j.id} (${j.type}): ${best.toFixed(2)}`);
            }
        }
        expect(labelled).toBe(201);
        expect(labelled - missed.length, missed.join('\n')).toBeGreaterThanOrEqual(156);
    }, YARDSTICK_MS);
});
