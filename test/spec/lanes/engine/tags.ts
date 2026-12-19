import fs from 'node:fs';
import zlib from 'node:zlib';

import { encodeTags } from '../../../../modules/lanes/engine/encode';
import { defaultLaneWidths, parseWidth } from '../../../../modules/lanes/geometry/layout';
import { parseLanes, parseLaneTagKey } from '../../../../modules/lanes/model';
import { parseLaneConditional } from '../../../../modules/lanes/model/conditional_lanes';
import { parseSpeed, speedTypesFor, speedTypeValue } from '../../../../modules/lanes/model/speed_limits';
import type { DriveSide } from '../../../../modules/lanes/model/types';

/** a run over all 500 yardstick junctions: slower on CI than the default 5 s allows */
const YARDSTICK_MS = 120_000;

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

/** every road's tags in the yardstick's data, once each */
function yardstickRoads(): Tags[] {
    const seen = new Map<string, Tags>();
    for (const group of ['uk', 'eu', 'world']) {
        const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(`test/yardstick/data/${group}.json.gz`)).toString()) as {
            junctions: Record<string, { ways: Record<string, { tags: Tags }> }>;
        };
        for (const junction of Object.values(data.junctions)) {
            for (const way of Object.values(junction.ways)) {
                if (way.tags.highway || way.tags['construction:highway']) seen.set(JSON.stringify(way.tags), way.tags);
            }
        }
    }
    return [...seen.values()];
}

const fixture = <T>(name: string) => (JSON.parse(fs.readFileSync(`test/spec/lanes/fixtures/tags/${name}`, 'utf8')) as { cases: T[] }).cases;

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
        const roads = yardstickRoads();
        const keys = new Set<string>();
        for (const tags of roads) {
            for (const key of Object.keys(tags)) keys.add(key);
            for (const side of ['left', 'right'] as const) {
                expect(engineModel(tags, side), JSON.stringify(tags)).toEqual(tsModel(tags, side));
            }
        }
        expect(roads.length).toBeGreaterThan(1000);
        for (const key of keys) {
            expect(JSON.parse(glue.parseLaneTagKey(key)), key).toEqual(plain(parseLaneTagKey(key)));
        }
    }, YARDSTICK_MS);

    it('reads widths and speeds as today\'s code does, wherever it reads them', () => {
        // each value today's code reads, with its answer and the engine's, in metres or km/h to a millionth
        const round = (n: number | null | undefined) => (n === null || n === undefined ? n : Math.round(n * 1e6) / 1e6);
        const pairs: [string, number | null | undefined, number | null | undefined][] = [];
        for (const tags of yardstickRoads()) {
            for (const [key, value] of Object.entries(tags)) {
                const engine = JSON.parse(glue.parseUnits(key, value)) as { value?: number | null }[] | null;
                if (!engine || engine.length !== 1) continue;
                const number = engine[0].value;
                const width = /(^|:)(width|est_width)$/.test(key) ? parseWidth(value) : undefined;
                const speed = /^(maxspeed|minspeed)(:|$)/.test(key) && !key.endsWith(':conditional') ? parseSpeed(value) : null;
                if (width !== undefined) pairs.push([`${key}=${value}`, round(number), round(width)]);
                // (today's code rounds knots to whole km/h)
                if (speed) {
                    const kmh = /knots/i.test(value) ? Math.round(number ?? NaN) : number;
                    pairs.push([`${key}=${value}`, round(kmh), round(speed.unit === 'mph' ? speed.n * 1.609344 : speed.n)]);
                }
            }
        }
        expect(pairs.length).toBeGreaterThan(500);
        expect(pairs.filter(([, a, b]) => a !== b)).toEqual([]);
    });

    it('splits conditional lane values into the rules today\'s code finds', () => {
        let compared = 0;
        const conditionals = fixture<{ value: string }>('conditional.json').map(c => c.value);
        for (const tags of yardstickRoads()) {
            for (const [key, value] of Object.entries(tags)) if (key.endsWith(':conditional')) conditionals.push(value);
        }
        for (const value of conditionals) {
            const ts = parseLaneConditional(value);
            const engine = JSON.parse(glue.parseConditional(value)) as { rules: { value: string }[]; problems: string[] };
            if (!ts || engine.problems.some(p => ['no_condition', 'unbalanced_brackets', 'unbracketed_semicolon'].includes(p))) continue;
            expect(engine.rules.map(r => r.value.split('|').map(v => v.trim())), value).toEqual(ts.map(r => r.values));
            compared++;
        }
        expect(compared).toBeGreaterThan(50);
    });

    it('reads the wiki\'s examples as the fixtures say: units, conditions and opening hours', () => {
        for (const c of fixture<{ key: string; value: string; read: { number?: number; problems: string[]; formatted: string }[] }>('units.json')) {
            const engine = JSON.parse(glue.parseUnits(c.key, c.value)) as { value: number | null; problems: string[]; formatted: string }[];
            expect(engine.map(v => v.problems), `${c.key}=${c.value}`).toEqual(c.read.map(r => r.problems));
            expect(engine.map(v => v.formatted), `${c.key}=${c.value}`).toEqual(c.read.map(r => r.formatted));
            const numbers = c.read.map((r, i) => (r.number === undefined ? undefined : Math.round((engine[i].value ?? NaN) * 1e6) / 1e6));
            expect(numbers, `${c.key}=${c.value}`).toEqual(c.read.map(r => r.number));
        }
        for (const c of fixture<{ value: string; values: string[]; problems: string[]; formatted: string }>('conditional.json')) {
            const engine = JSON.parse(glue.parseConditional(c.value)) as { rules: { value: string }[]; problems: string[]; formatted: string };
            expect([engine.rules.map(r => r.value), engine.problems, engine.formatted], c.value).toEqual([c.values, c.problems, c.formatted]);
            const again = JSON.parse(glue.parseConditional(engine.formatted)) as { formatted: string };
            expect(again.formatted, c.value).toBe(engine.formatted);
        }
        for (const c of fixture<{ value: string; valid: boolean }>('hours.json')) {
            expect((JSON.parse(glue.checkOpeningHours(c.value)) as { valid: boolean }).valid, c.value).toBe(c.valid);
        }
        // Christmas Day 2026 is a Friday and a bank holiday: closed when it is given as a public holiday
        const holidays = ['2026-12-25', '2026-12-28'];
        expect(JSON.parse(glue.openingHoursState('Mo-Fr 09:00-17:00; PH off', '2026-12-25T12:00', holidays))).toMatchObject({ state: 'closed' });
        expect(JSON.parse(glue.openingHoursState('Mo-Fr 09:00-17:00; PH off', '2026-12-25T12:00', []))).toMatchObject({ state: 'open' });
        expect(JSON.parse(glue.openingHoursState('Mo-Fr 09:00-17:00; PH off', '2026-12-24T12:00', holidays))).toEqual({ state: 'open', comment: '', nextChange: '2026-12-24T17:00' });
    });

    it('gives the UK profile\'s lane widths, the same as today\'s', () => {
        expect(JSON.parse(glue.profileLaneWidths('GB'))).toEqual(defaultLaneWidths);
        expect(JSON.parse(glue.profileLaneWidths('ZZ'))).toBeNull();
    });

    it('gives each country\'s region rules with their sources, and the world default where none is written', () => {
        const gb = JSON.parse(glue.regionRules('IM')) as { layers: string[]; countries: string[];
            sections: Record<string, Record<string, string | number>> };
        expect(gb).toMatchObject({ layers: ['world', 'gb'], countries: ['GB', 'IM', 'JE', 'GG'] });
        expect(gb.sections.profile).toMatchObject({ country: 'GB', drive_side: 'left', extends: 'world' });
        expect(gb.sections.paint.lane).toBe('0.1 1 5');
        expect(gb.sections.source.paint).toContain('Traffic Signs Manual');
        const world = JSON.parse(glue.regionRules('ZZ')) as { layers: string[]; sections: Record<string, Record<string, string>> };
        expect(world.layers).toEqual(['world']);
        expect(world.sections.profile.name).toBe('World default');
        expect(world.sections.paint).toBeUndefined();
    });

    it('gives the router the same limits for road and zone types as the speed tools (step 6a)', () => {
        const types = JSON.parse(glue.regionRules('ZZ')).sections.maxspeed_type as Record<string, string>;
        const countries = ['GB', ...new Set(Object.keys(types).map(t => t.split(':')[0]))];
        const listed = countries.flatMap(c => speedTypesFor(c));
        expect(listed.length).toBeGreaterThan(100);
        for (const type of listed) expect(String(types[type]), type).toBe(speedTypeValue(type));
        expect(Object.keys(types).sort()).toEqual([...new Set(listed)].sort());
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
