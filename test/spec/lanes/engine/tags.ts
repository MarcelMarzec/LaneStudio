import fs from 'node:fs';
import zlib from 'node:zlib';

import { encodeTags } from '../../../../modules/lanes/engine/encode';
import { parseLanes, parseLaneTagKey } from '../../../../modules/lanes/model';
import type { DriveSide } from '../../../../modules/lanes/model/types';

type Glue = typeof import('../../../../engine/pkg/lane_engine.js');

const wasm = 'engine/pkg/lane_engine_bg.wasm';
const corpusFile = 'test/spec/lanes/fixtures/tags/lanes.json';

interface Corpus {
    note: string;
    cases: { name: string; driveSide: DriveSide; tags: Tags; model?: unknown }[];
}

interface Osm2lanes {
    cases: {
        name: string; drivingSide: DriveSide; tags: Tags;
        travelLanes: { forward: number; backward: number; both_ways: number };
        osm2lanesRustSkips?: boolean;
    }[];
}

/** a value as JSON would carry it: no undefined properties */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

/**
 * Tags in (plan step 2a): the engine reads a way's tags into the same lane model as model/parse.ts, on hand-made
 * cases, osm2lanes' test cases and every road in the yardstick's data
 */
describe('the engine reads tags as model/parse.ts does', () => {
    let glue: Glue;
    beforeAll(async () => {
        if (!fs.existsSync(wasm)) throw new Error('The engine is not built: run npm run build:engine');
        glue = await import('../../../../engine/pkg/lane_engine.js');
        glue.initSync({ module: fs.readFileSync(wasm) });
    });

    const engineModel = (tags: Tags, driveSide: DriveSide) => JSON.parse(glue.parseLanes(encodeTags(tags), driveSide)) as unknown;
    const tsModel = (tags: Tags, driveSide: DriveSide) => plain(parseLanes(tags, { driveSide }));

    it('gives the corpus\'s lane models, in both languages', () => {
        const corpus = JSON.parse(fs.readFileSync(corpusFile, 'utf8')) as Corpus;
        // eslint-disable-next-line no-process-env
        if (process.env.LANES_WRITE_FIXTURES) {
            for (const c of corpus.cases) c.model = tsModel(c.tags, c.driveSide);
            fs.writeFileSync(corpusFile, JSON.stringify(corpus, null, 1) + '\n');
        }
        for (const c of corpus.cases) {
            expect(c.model, c.name).toBeDefined();
            expect(tsModel(c.tags, c.driveSide), c.name).toEqual(c.model);
            expect(engineModel(c.tags, c.driveSide), c.name).toEqual(c.model);
        }
    });

    it('agrees on osm2lanes\' test cases, and counts their travel lanes as osm2lanes does', () => {
        const { cases } = JSON.parse(fs.readFileSync('test/spec/lanes/fixtures/osm2lanes/cases.json', 'utf8')) as Osm2lanes;
        const differ: string[] = [];
        for (const c of cases) {
            const model = tsModel(c.tags, c.drivingSide) as { lanes: Record<string, unknown[]> };
            expect(engineModel(c.tags, c.drivingSide), c.name).toEqual(model);
            const counts = { forward: model.lanes.forward.length, backward: model.lanes.backward.length, both_ways: model.lanes.both_ways.length };
            if (JSON.stringify(counts) !== JSON.stringify(c.travelLanes)) differ.push(c.name);
        }
        expect(differ).toEqual(osm2lanesDiffer);
    });

    it('agrees on every road in the yardstick\'s data, on both sides of the road', () => {
        const seen = new Set<string>();
        const keys = new Set<string>();
        for (const group of ['uk', 'eu', 'world']) {
            const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(`test/yardstick/data/${group}.json.gz`)).toString()) as {
                junctions: Record<string, { ways: Record<string, { tags: Tags }> }>;
            };
            for (const junction of Object.values(data.junctions)) {
                for (const way of Object.values(junction.ways)) {
                    if (!way.tags.highway && !way.tags['construction:highway']) continue;
                    const json = JSON.stringify(way.tags);
                    if (seen.has(json)) continue;
                    seen.add(json);
                    for (const key of Object.keys(way.tags)) keys.add(key);
                    for (const side of ['left', 'right'] as const) {
                        expect(engineModel(way.tags, side), json).toEqual(tsModel(way.tags, side));
                    }
                }
            }
        }
        expect(seen.size).toBeGreaterThan(1000);
        for (const key of keys) {
            expect(JSON.parse(glue.parseLaneTagKey(key)), key).toEqual(plain(parseLaneTagKey(key)));
        }
    });
});

/**
 * osm2lanes' cases whose travel lanes Lane Studio counts differently, and why. Reading these as osm2lanes does is
 * for the street features of phase 5, which may change model/parse.ts and the engine together.
 */
const osm2lanesDiffer: string[] = [
    // lanes:both_ways=2 is read as two centre lanes, as tagged; osm2lanes rejects it
    'Invalid lanes:both_ways value',
    // highway=steps: model/parse.ts reads any way's tags, but Lane Studio draws lanes only on roads
    'way 40297361',
    // busway=* (deprecated for bus:lanes, wiki: Key:busway) and lanes:bus don't add lanes to the count
    'busway:BACKWARD=lane',
    'busway=* and lanes:bus=*',
    'London\'s Lambeth Bridge',
    // centre_turn_lane=yes is not read: the wiki calls it obsolete, for lanes:both_ways=1 + turn:lanes:both_ways=left
    'way 389654080'
];
