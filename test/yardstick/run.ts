/*
 * The yardstick (the rework, plan v3, phase 1): today's drawing of the test junctions, measured by the ten checks.
 *
 *   npm run yardstick                        every junction: pass rates by check, group and junction type, and speed
 *   YARDSTICK_ONLY=uk-crossroads,audit-…     only junctions whose id has one of these in it
 *   YARDSTICK_LIMIT=20                       only the first 20
 *   YARDSTICK_PICTURES=1                     a picture of each junction, its failures circled (out/pictures/<id>.svg)
 *   YARDSTICK_SAVE=1                         saves the figures as the baseline (baseline.json), which later runs
 *                                            are compared with, with the speed harness's redraw times
 *                                            (YARDSTICK_FRAMES=<file>, default test/speed/results.json)
 *   YARDSTICK_REGIONS=propose                proposes region labels (regions.json) for about 200 junctions, with a
 *                                            picture of each to review (out/regions/<id>.svg); reviewed labels stay
 *
 * The junctions are test/yardstick/junctions.json, their OpenStreetMap data test/yardstick/data/<group>.json.gz
 * (scripts/yardstick_junctions.js picks and fetches them). Each is checked within 70 m of the edge of the data
 * fetched round it (50 m for the audit's places), so every junction counted has all its roads. Results go to
 * test/yardstick/out/ (report.md, results.json), which is not committed.
 */
import fs from 'node:fs';
import { readData } from '../../scripts/yardstick_junctions.js';
import { laneStudioVersion } from '../../modules/lanes/version';
import {
    AT_THE_JOIN, checkNames, foldedMovements, noGaps, runChecks, simpleLanes, smoothJoins, steadyDrawing, type CheckResult
} from './checks';
import { tagCoverage } from './coverage';
import { dist, len } from './drawing';
import { picture } from './picture';
import { graphOf, todaysDrawing, type Fixture } from './today';
import { engineChecks, enginesDrawing, loadEngine } from './engine';
import { engineMovementsAgainstTags } from './movements';
import { drawnRegion, overlap, proposeRegion, roadNetwork } from './regions';
import { movementsAgainstTags, type TruthResult } from './truth';

interface Junction {
    id: string;
    name: string;
    group: string;
    country: string;
    type: string;
    /** the rendering audit's places, sampled by type, or checked by you (the Ground truth tool) */
    source: 'audit' | 'sample' | 'truth';
    at: [number, number];
    radius: number;
    /** a sampled junction's node (n…) or roundabout's way (w…) */
    seed?: string;
}

/** A junction's region label: its junction nodes, as proposed and then reviewed by hand */
interface RegionLabel {
    nodes: string[];
    review: 'proposed' | 'right' | 'wrong' | 'corrected';
    note?: string;
}

interface Result extends Junction {
    /** metres from the centre that were checked */
    checked: number;
    /** milliseconds today's engine took to work out the junction's drawing (the faster of two) */
    ms: number;
    error?: string;
    checks: Omit<CheckResult, 'marks'>[];
    /** lanes tagged with arrows, and how many today's engine guesses right with the turn tags hidden */
    truth?: TruthResult;
    /** against its region label: the drawn region most like it, and whether it is the same */
    region?: { label: string[]; drawn: string[]; overlap: number };
    /** checks 1 to 3 on the new engine's drawing and on today's measured alike (joins only, no junctions), and the
     * placement check (11) on the engine's: each as failed and checked */
    engine?: {
        today: Record<number, [number, number]>;
        engine: Record<number, [number, number]>;
        /** against its region label: the engine's region most like it (plan step 3a) */
        region?: { drawn: string[]; overlap: number };
        /** lanes tagged with arrows, and how many the engine's movement solver guesses right with the tags hidden (3b) */
        truth?: TruthResult;
    };
}

const DIR = 'test/yardstick';
const OUT = `${DIR}/out`;
const BASELINE = `${DIR}/baseline.json`;
const REGIONS = `${DIR}/regions.json`;
/** today's checks (14 to 16 are the engine's alone: its lane graph and router) */
const CHECKS = Object.keys(checkNames).map(Number).filter(c => c <= 10);
// eslint-disable-next-line no-process-env
const env = (name: string) => process.env[`YARDSTICK_${name}`];

/**
 * Junctions today's engine never finishes drawing (it loops until memory runs out, so the run would stop there): each is
 * counted as failing to draw, with why, and not drawn. Take one out once the engine is fixed.
 */
const HANGS: Record<string, string> = {
    'eu-channelled-n956431807': 'today\'s engine never finishes: clipping the road surface under connected lanes ' +
        '(polyclip-ts difference, in uncovered) loops forever at n1531069640, Prins Hendrikkade, Amsterdam'
};

/** how far from a junction's centre its checks reach */
const checkRadius = (j: Junction) => (j.source === 'sample' ? Math.max(30, j.radius - 70) : j.radius - 50);

/** one junction measured: its drawing twice, then with the road nearest its centre made 1 m wider */
type LoadedEngine = NonNullable<Awaited<ReturnType<typeof loadEngine>>>;

/** checks 1 to 3 as the engine's phase 2 drawing can be measured, on today's drawing and the engine's alike */
function measureEngine(engine: LoadedEngine, j: Junction, fixture: Fixture, today: ReturnType<typeof todaysDrawing>['drawing'],
    todays: CheckResult[], label?: RegionLabel) {
    const radius = checkRadius(j);
    const { graph, ids } = graphOf(fixture);
    const { drawing, sections, laneGraph } = enginesDrawing(engine, graph, ids, j.at);
    const pair = (c: CheckResult): [number, number] => [c.failed, c.units];
    let region: NonNullable<Result['engine']>['region'];
    if (label && label.review !== 'wrong' && label.nodes.length) {
        const net = roadNetwork(graph, ids);
        const regionOf = new Map<string, string[]>();
        for (const nodes of JSON.parse(engine.junctionRegions()) as number[][]) {
            const named = nodes.map(n => `n${n}`);
            for (const n of named) regionOf.set(n, named);
        }
        region = label.nodes.map(n => (regionOf.get(n) ?? [n]).filter(net.junction).sort())
            .map(found => ({ drawn: found, overlap: Math.round(overlap(label.nodes, found) * 1000) / 1000 }))
            .sort((a, b) => b.overlap - a.overlap)[0];
    }
    return {
        today: Object.fromEntries([
            simpleLanes(today, radius), noGaps(today, radius, false), smoothJoins(today, radius, AT_THE_JOIN),
            ...todays.filter(c => c.check >= 4 && c.check <= 9), foldedMovements(today, radius)
        ].map(c => [c.check, pair(c)])),
        engine: Object.fromEntries(engineChecks(drawing, sections, radius, laneGraph).map(c => [c.check, pair(c)])),
        region,
        truth: engineMovementsAgainstTags(engine, fixture, j.at, radius)
    };
}

function measure(j: Junction, fixture: Fixture, pictures: boolean, label?: RegionLabel, engine?: LoadedEngine | null): Result {
    const checked = checkRadius(j);
    const base = { ...j, checked, ms: 0, checks: [] as Result['checks'] };
    if (HANGS[j.id]) return { ...base, error: HANGS[j.id] };
    try {
        const { graph, ids } = graphOf(fixture);
        const first = todaysDrawing(graph, ids, j.at);
        const again = todaysDrawing(graphOf(fixture).graph, ids, j.at);
        const results = runChecks(first.drawing, checked);

        const road = first.drawing.roads
            .filter(r => !r.inJunction && r.lanes.length && r.edges.length > 1)
            .sort((a, b) => len(a.middle) - len(b.middle))[0];
        if (road) {
            const way = graph.entity(road.way);
            const width = Number.parseFloat(way.tags.width) || dist(road.edges[0][0], road.edges[road.edges.length - 1][0]);
            const edited = graph.replace(way.update({ tags: { ...way.tags, width: (Math.round(width * 10) / 10 + 1).toFixed(1) } }));
            results.push(steadyDrawing(first.drawing, again.drawing, todaysDrawing(edited, ids, j.at).drawing, way.id, way.nodes));
        }
        // where lanes are tagged with arrows: drawn again without them, to see how well it guesses
        const truth = first.drawing.roads.some(r => r.lanes.some(l => l.turns.length))
            ? movementsAgainstTags(first.drawing, todaysDrawing(graphOf(fixture, { hideTurns: true }).graph, ids, j.at).drawing, checked)
            : undefined;
        // the region the drawing finds, against the label (the drawn region round any of its nodes most like it)
        let region: Result['region'];
        if (label && label.review !== 'wrong' && label.nodes.length) {
            const net = roadNetwork(graph, ids);
            region = label.nodes.map(n => drawnRegion(first.drawing, n, net.junction))
                .map(drawn => ({ label: label.nodes, drawn, overlap: Math.round(overlap(label.nodes, drawn) * 1000) / 1000 }))
                .sort((a, b) => b.overlap - a.overlap)[0];
        }
        if (pictures) {
            fs.mkdirSync(`${OUT}/pictures`, { recursive: true });
            fs.writeFileSync(`${OUT}/pictures/${j.id}.svg`, picture(first.drawing, results, checked, `${j.name} (${j.id})`));
        }
        return {
            ...base, ms: Math.min(first.ms, again.ms), truth, region,
            engine: engine ? measureEngine(engine, j, fixture, first.drawing, results, label) : undefined,
            checks: results.map(r => ({ check: r.check, units: r.units, failed: r.failed, examples: r.examples }))
        };
    } catch (error) {
        return { ...base, error: error instanceof Error ? `${error.message}\n${error.stack?.split('\n').slice(1, 4).join('\n')}` : String(error) };
    }
}

/* ---------- region labels ---------- */

/** the audit's places that are one junction, rather than a stretch of road or an interchange of many */
const LABELLED_AUDIT = new Set(['roundabout_single', 'roundabout_multi', 'roundabout_turbo', 'gyratory', 'complex', 'crossroads_signals']);
/** sampled junctions labelled per type: eight in the UK, four in the EU and two elsewhere where there are */
const LABELLED_PER_TYPE: [string, number][] = [['uk', 8], ['eu', 4], ['world', 2]];
/** how many each type is made up to, from wherever there are more */
const LABELLED_TYPE_MIN = 14;

/** The junctions given region labels: about 200 */
function labelSet(junctions: Junction[]) {
    const out = junctions.filter(j => j.source === 'audit' && LABELLED_AUDIT.has(j.type));
    for (const type of new Set(junctions.filter(j => j.source === 'sample').map(j => j.type))) {
        const ofType = junctions.filter(j => j.source === 'sample' && j.type === type);
        const chosen = LABELLED_PER_TYPE.flatMap(([group, n]) => ofType.filter(j => j.group === group).slice(0, n));
        // (made up from wherever there are more)
        chosen.push(...ofType.filter(j => !chosen.includes(j)).slice(0, LABELLED_TYPE_MIN - chosen.length));
        out.push(...chosen);
    }
    return out;
}

/**
 * Proposes labels for the label set (keeping those reviewed), and draws each to review: a picture of today's drawing
 * (out/regions/<id>.svg) and its junction nodes' places on it (out/regions/review.json), the label's in blue, to click
 * in or out on the review page.
 */
function proposeLabels(junctions: Junction[], data: Record<string, Record<string, Fixture>>) {
    const labels: Record<string, RegionLabel> = fs.existsSync(REGIONS) ? JSON.parse(fs.readFileSync(REGIONS, 'utf8')).junctions : {};
    fs.mkdirSync(`${OUT}/regions`, { recursive: true });
    const SIZE = 800;
    const review: object[] = [];
    let proposed = 0;
    for (const j of labelSet(junctions)) {
        const fixture = data[j.group]?.[j.id];
        if (!fixture) continue;
        const { graph, ids } = graphOf(fixture);
        if (!labels[j.id] || labels[j.id].review === 'proposed') {
            const nodes = proposeRegion(graph, ids, j);
            if (!nodes) continue;
            labels[j.id] = { nodes, review: 'proposed' };
            proposed++;
        }
        const { drawing } = todaysDrawing(graph, ids, j.at);
        const net = roadNetwork(graph, ids);
        const at = (n: string) => drawing.nodes.get(n)!;
        const nodes = labels[j.id].nodes.filter(n => drawing.nodes.has(n));
        const centre = nodes.reduce((sum, n) => [sum[0] + at(n)[0] / nodes.length, sum[1] + at(n)[1] / nodes.length] as [number, number], [0, 0] as [number, number]);
        const reach = Math.max(0, ...nodes.map(n => Math.hypot(at(n)[0] - centre[0], at(n)[1] - centre[1])));
        // (wide enough to show nodes the proposal left out)
        const view = Math.max(reach + 45, Math.min(checkRadius(j), 160));
        fs.writeFileSync(`${OUT}/regions/${j.id}.svg`, picture(drawing, [], 0, j.name, { view, centre, size: SIZE, caption: `${j.type}, ${j.country}` }));
        // each junction node in the picture, in its pixels
        const k = SIZE / (2 * view);
        const pixel = ([x, y]: number[]) => [Math.round((x - centre[0] + view) * k * 10) / 10, Math.round((view - y + centre[1]) * k * 10) / 10];
        const inView = (n: string) => Math.abs(at(n)[0] - centre[0]) < view && Math.abs(at(n)[1] - centre[1]) < view;
        const candidates = [...net.arms.keys()].filter(n => net.junction(n) && drawing.nodes.has(n) && inView(n)).sort();
        const loc = (n: string) => (graph.entity(n) as any).loc as [number, number];
        review.push({
            id: j.id, name: j.name, type: j.type, group: j.group, country: j.country,
            at: loc(nodes[0] ?? candidates[0]).map(v => Math.round(v * 1e6) / 1e6),
            size: SIZE, review: labels[j.id].review, label: labels[j.id].nodes,
            nodes: candidates.map(n => ({ id: n, xy: pixel(at(n)) }))
        });
    }
    const about = 'Junction regions for the yardstick (test/yardstick/regions.ts): each junction\'s junction nodes, proposed from ' +
        'the roads\' structure and reviewed by hand (review: proposed, right, wrong or corrected).';
    fs.writeFileSync(REGIONS, `${JSON.stringify({ about, junctions: Object.fromEntries(Object.entries(labels).sort(([a], [b]) => a.localeCompare(b))) }, null, 1)}\n`);
    fs.writeFileSync(`${OUT}/regions/review.json`, `${JSON.stringify(review)}\n`);
    console.log(`${proposed} region labels proposed, ${Object.keys(labels).length} in ${REGIONS}; pictures in ${OUT}/regions/`);
}

/* ---------- the figures ---------- */

interface Figures {
    junctions: number;
    errors: number;
    /** each check: things checked and failed, and junctions it applied to and passed */
    checks: Record<number, { units: number; failed: number; junctions: number; passed: number }>;
    /** junctions with every check that applies passed */
    allPassed: number;
    /** lanes tagged with arrows, and those guessed right with the tags hidden */
    truth: { lanes: number; right: number };
    /** labelled junctions, those whose region was found exactly, and the regions' mean overlap with their labels */
    regions: { labelled: number; found: number; overlap: number };
    ms: { median: number; p90: number; max: number };
}

const percent = (part: number, whole: number) => (whole ? Math.round(part / whole * 1000) / 10 : null);
const quantile = (values: number[], q: number) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0;
};

function figures(results: Result[]): Figures {
    const checks: Figures['checks'] = {};
    for (const check of CHECKS) checks[check] = { units: 0, failed: 0, junctions: 0, passed: 0 };
    let allPassed = 0;
    const truth = { lanes: 0, right: 0 };
    const regions = { labelled: 0, found: 0, overlap: 0 };
    for (const r of results) {
        if (r.error) continue;
        if (r.region) {
            regions.labelled++;
            if (r.region.overlap === 1) regions.found++;
            regions.overlap += r.region.overlap;
        }
        truth.lanes += r.truth?.lanes ?? 0;
        truth.right += r.truth?.right ?? 0;
        for (const c of r.checks) {
            const f = checks[c.check];
            f.units += c.units;
            f.failed += c.failed;
            if (c.units) {
                f.junctions++;
                if (!c.failed) f.passed++;
            }
        }
        if (r.checks.every(c => !c.failed)) allPassed++;
    }
    const ms = results.filter(r => !r.error).map(r => r.ms);
    const round = (v: number) => Math.round(v * 10) / 10;
    return {
        junctions: results.length, errors: results.filter(r => r.error).length, checks, allPassed, truth,
        regions: { ...regions, overlap: regions.labelled ? Math.round(regions.overlap / regions.labelled * 1000) / 1000 : 0 },
        ms: { median: round(quantile(ms, 0.5)), p90: round(quantile(ms, 0.9)), max: round(Math.max(0, ...ms)) }
    };
}

/** a table of junctions passing each check (and all of them), by group or type */
function table(results: Result[], by: (r: Result) => string, title: string) {
    const keys = [...new Set(results.map(by))].sort();
    const rows = keys.map(key => {
        const f = figures(results.filter(r => by(r) === key));
        const cells = CHECKS.map(c => {
            const p = percent(f.checks[c].passed, f.checks[c].junctions);
            return p === null ? '–' : `${p}`;
        });
        return `| ${key} | ${f.junctions} | ${cells.join(' | ')} | ${percent(f.allPassed, f.junctions - f.errors) ?? '–'} | ` +
            `${percent(f.truth.right, f.truth.lanes) ?? '–'} (${f.truth.lanes}) |`;
    });
    return [
        `## Junctions passing each check, by ${title} (%)`, '',
        'The last column is the tagged lanes guessed right with the turn tags hidden (%), and how many lanes were tagged.', '',
        `| ${title} | Junctions | ${CHECKS.join(' | ')} | All | Guessed |`,
        `| --- | ---: | ${CHECKS.map(() => '---:').join(' | ')} | ---: | ---: |`,
        ...rows, ''
    ].join('\n');
}

/** the new engine against today's drawing, by junction type: each check's failures per hundred checked */
function engineTable(results: Result[]) {
    const measured = results.filter(r => r.engine);
    const sum = (rs: Result[], side: 'today' | 'engine', check: number) => rs.reduce(
        (s, r) => [s[0] + (r.engine![side][check]?.[0] ?? 0), s[1] + (r.engine![side][check]?.[1] ?? 0)], [0, 0]);
    const rate = ([failed, units]: number[]) => (units ? Math.round(failed / units * 1000) / 10 : null);
    const cell = (rs: Result[], check: number) => {
        const [today, engine] = [rate(sum(rs, 'today', check)), rate(sum(rs, 'engine', check))];
        const mark = today === null || engine === null ? '' : engine < today ? ' ✓' : engine > today ? ' ✗' : ' =';
        return `${today ?? '–'} → ${engine ?? '–'}${mark}`;
    };
    const types = [...new Set(measured.map(r => r.type))].sort();
    const row = (name: string, rs: Result[]) => {
        const placement = sum(rs, 'engine', 11);
        return `| ${name} | ${rs.length} | ${[1, 2, 3].map(c => cell(rs, c)).join(' | ')} | ${placement[1] ? `${placement[1] - placement[0]} of ${placement[1]}` : '–'} |`;
    };
    return [
        '## The new engine against today (phase 2)', '',
        'Failures per hundred checked, today → the engine (✓ fewer, ✗ more). Both are measured alike: roads and their joins, ' +
        'as the engine draws no junctions until phase 3 (check 2 leaves out the gap between a road and its junction), ' +
        'and check 3 taken at the join itself, as the engine\'s lines curve round a bend there. ' +
        'The last column is the placement check: placed ends within 0.1 m.', '',
        `| type | Junctions | ${[1, 2, 3].map(c => `${c}. ${checkNames[c]}`).join(' | ')} | Placement |`,
        '| --- | ---: | ---: | ---: | ---: | ---: |',
        ...types.map(type => row(type, measured.filter(r => r.type === type))),
        row('**all**', measured), ''
    ].join('\n');
}

/** the engine's junctions against today's, by junction type: checks 4 to 9 and folded movements, failures per hundred */
function junctionTable(results: Result[]) {
    const measured = results.filter(r => r.engine);
    const sum = (rs: Result[], side: 'today' | 'engine', check: number) => rs.reduce(
        (s, r) => [s[0] + (r.engine![side][check]?.[0] ?? 0), s[1] + (r.engine![side][check]?.[1] ?? 0)], [0, 0]);
    const rate = ([failed, units]: number[]) => (units ? Math.round(failed / units * 1000) / 10 : null);
    const checks = [4, 5, 6, 7, 8, 9, 12];
    const cell = (rs: Result[], check: number) => {
        const [today, engine] = [rate(sum(rs, 'today', check)), rate(sum(rs, 'engine', check))];
        const mark = today === null || engine === null ? '' : engine < today ? ' ✓' : engine > today ? ' ✗' : ' =';
        return `${today ?? '–'} → ${engine ?? '–'}${mark}`;
    };
    const folds = (rs: Result[], side: 'today' | 'engine') => sum(rs, side, 12)[0];
    const types = [...new Set(measured.map(r => r.type))].sort();
    const row = (name: string, rs: Result[]) => `| ${name} | ${rs.length} | ${checks.map(c => cell(rs, c)).join(' | ')} |`;
    return [
        '## Junctions: the new engine against today (phase 3)', '',
        'Failures per hundred checked, today → the engine (✓ fewer, ✗ more), on each one\'s own junctions and movements. ' +
        `Folded movements cross themselves or turn back on their heading: today ${folds(measured, 'today')}, ` +
        `the engine ${folds(measured, 'engine')}; the engine flags ${sum(measured, 'engine', 13)[0]} where no curve fits ` +
        'without folding, and draws them straight across.', '',
        `| type | Junctions | ${checks.map(c => (c === 12 ? 'Folded' : `${c}. ${checkNames[c]}`)).join(' | ')} |`,
        `| --- | ---: | ${checks.map(() => '---:').join(' | ')} |`,
        ...types.map(type => row(type, measured.filter(r => r.type === type))),
        row('**all**', measured), ''
    ].join('\n');
}

/** the lane graph's two tests on the engine's junctions (step 3d), by junction type: failures per hundred */
function laneGraphTable(results: Result[]) {
    const measured = results.filter(r => r.engine?.engine[14]);
    if (!measured.length) return '';
    const sum = (rs: Result[], check: number) => rs.reduce((s, r) => [s[0] + r.engine!.engine[check][0], s[1] + r.engine!.engine[check][1]], [0, 0]);
    const cell = (rs: Result[], check: number) => {
        const [failed, units] = sum(rs, check);
        return units ? `${Math.round(failed / units * 1000) / 10} (${failed} of ${units})` : '–';
    };
    const types = [...new Set(measured.map(r => r.type))].sort();
    const row = (name: string, rs: Result[]) => `| ${name} | ${rs.length} | ${cell(rs, 14)} | ${cell(rs, 15)} |`;
    return [
        '## The lane graph (phase 3)', '',
        'Failures per hundred checked in the engine\'s lane graph (engine/crates/lane_engine/src/graph.rs), near each ' +
        'junction: arrows that point to no road the lane can take, and lanes that lead nowhere at a junction or that nothing ' +
        'leads into. Today\'s drawing has no lane graph to compare.', '',
        `| type | Junctions | 14. ${checkNames[14]} | 15. ${checkNames[15]} |`,
        '| --- | ---: | ---: | ---: |',
        ...types.map(type => row(type, measured.filter(r => r.type === type))),
        row('**all**', measured), ''
    ].join('\n');
}

/** the router's test on the engine's junctions (step 6a), by junction type: arrows with no route, per hundred */
function routeTable(results: Result[]) {
    const measured = results.filter(r => r.engine?.engine[16]);
    if (!measured.length) return '';
    const cell = (rs: Result[], check: number) => {
        const [failed, units] = rs.reduce((s, r) => [s[0] + (r.engine!.engine[check]?.[0] ?? 0), s[1] + (r.engine!.engine[check]?.[1] ?? 0)], [0, 0]);
        return units ? `${Math.round(failed / units * 1000) / 10} (${failed} of ${units})` : '–';
    };
    const types = [...new Set(measured.map(r => r.type))].sort();
    const row = (name: string, rs: Result[]) => `| ${name} | ${rs.length} | ${cell(rs, 16)} | ${cell(rs, 17)} | ${cell(rs, 18)} |`;
    return [
        '## Routing (phase 6)', '',
        'Failures per hundred checked: turn arrows near each junction that point to an exit, for which the engine\'s ' +
        'router (engine/crates/lane_engine/src/route.rs) finds no route from the approach to that exit through the ' +
        'junction, for a car or, where the lanes are a bus\'s, a bus. Turn restrictions apply, via ways included. ' +
        'Then the routes found that the lane graph doesn\'t lead along (engine/crates/lane_engine/src/lane_route.rs), ' +
        'and the turns whose guidance (engine/crates/lane_engine/src/guidance.rs) highlights other lanes than those ' +
        'whose turn:lanes arrows point there, the tags taken as ground truth.', '',
        `| type | Junctions | 16. ${checkNames[16]} | 17. ${checkNames[17]} | 18. ${checkNames[18]} |`,
        '| --- | ---: | ---: | ---: | ---: |',
        ...types.map(type => row(type, measured.filter(r => r.type === type))),
        row('**all**', measured), ''
    ].join('\n');
}

/** junction regions found exactly by today's drawing and by the engine's region solver, by junction type */
function regionTable(results: Result[]) {
    const labelled = results.filter(r => r.region && r.engine?.region);
    if (!labelled.length) return '';
    const found = (rs: Result[], side: 'today' | 'engine') =>
        rs.filter(r => (side === 'today' ? r.region!.overlap : r.engine!.region!.overlap) === 1).length;
    const mean = (rs: Result[], side: 'today' | 'engine') =>
        Math.round(rs.reduce((s, r) => s + (side === 'today' ? r.region!.overlap : r.engine!.region!.overlap), 0) / rs.length * 100);
    const row = (name: string, rs: Result[]) => {
        const [today, engine] = [found(rs, 'today'), found(rs, 'engine')];
        const mark = engine > today ? ' ✓' : engine < today ? ' ✗' : ' =';
        return `| ${name} | ${rs.length} | ${today} → ${engine}${mark} | ${mean(rs, 'today')}% → ${mean(rs, 'engine')}% |`;
    };
    const types = [...new Set(labelled.map(r => r.type))].sort();
    return [
        '## Junction regions: the engine against today (phase 3)', '',
        'Labelled junctions whose region is found exactly, today\'s drawing → the engine\'s region solver ' +
        '(engine/crates/lane_engine/src/regions.rs; ✓ more, ✗ fewer), and the regions\' mean share of nodes with their labels.', '',
        '| type | Labelled | Found exactly | Mean overlap |',
        '| --- | ---: | ---: | ---: |',
        ...types.map(type => row(type, labelled.filter(r => r.type === type))),
        row('**all**', labelled), ''
    ].join('\n');
}

function report(results: Result[], all: Figures, baseline: { figures: Figures; version: string } | null) {
    const change = (now: number | null, before: number | null) =>
        now === null || before === null || now === before ? '' : ` (${now > before ? '+' : ''}${Math.round((now - before) * 10) / 10})`;
    const lines = [
        '# Yardstick: today\'s drawing', '',
        `Lane Studio ${laneStudioVersion}, ${new Date().toISOString().slice(0, 10)}: ${all.junctions} junctions` +
        `${all.errors ? `, ${all.errors} of which today's engine failed on` : ''}. ` +
        `${percent(all.allPassed, all.junctions - all.errors)}% pass every check.` +
        (baseline ? ` Changes are against the baseline (${baseline.version}).` : ''), '',
        '## By check', '',
        '| Check | Checked | Failed | Passed (%) | Junctions passing (%) |',
        '| --- | ---: | ---: | ---: | ---: |'
    ];
    for (const c of CHECKS) {
        const f = all.checks[c];
        const before = baseline?.figures.checks[c];
        const units = percent(f.units - f.failed, f.units);
        const junctions = percent(f.passed, f.junctions);
        lines.push(`| ${c}. ${checkNames[c]} | ${f.units} | ${f.failed} | ${units ?? '–'}` +
            `${change(units, before ? percent(before.units - before.failed, before.units) : null)} | ` +
            `${junctions ?? '–'}${change(junctions, before ? percent(before.passed, before.junctions) : null)} |`);
    }
    const guessed = percent(all.truth.right, all.truth.lanes);
    const guessedBefore = baseline?.figures.truth ? percent(baseline.figures.truth.right, baseline.figures.truth.lanes) : null;
    lines.push('', '## Movements with the turn tags hidden', '',
        `Of ${all.truth.lanes} lanes tagged with arrows (turn:lanes), today's engine guesses ${guessed ?? '–'}%` +
        `${change(guessed, guessedBefore)} right when the turn tags and connectivity relations are hidden.`, '');
    const engineTruth = (group?: string) => results.filter(r => r.engine?.truth && (!group || r.group === group))
        .reduce((s, r) => ({ lanes: s.lanes + r.engine!.truth!.lanes, right: s.right + r.engine!.truth!.right }), { lanes: 0, right: 0 });
    const all3b = engineTruth();
    if (all3b.lanes) {
        const part = (group: string) => { const t = engineTruth(group); return `${t.right} of ${t.lanes} (${percent(t.right, t.lanes)}%)`; };
        lines.push(`The engine's movement solver (phase 3) guesses ${all3b.right} of the ${all3b.lanes} tagged lanes arriving at its ` +
            `junctions right (${percent(all3b.right, all3b.lanes)}%): ${part('uk')} in the UK, whose junctions its weights were ` +
            `fitted on, and ${part('eu')} in Europe and ${part('world')} elsewhere, held back.`, '');
    }
    if (all.regions.labelled) {
        lines.push('## Junction regions', '', `Of ${all.regions.labelled} junctions with a region label, today's drawing finds ` +
            `${all.regions.found} (${percent(all.regions.found, all.regions.labelled)}%) exactly; its regions share ` +
            `${Math.round(all.regions.overlap * 100)}% of their nodes with the labels on average.`, '');
    }
    const truthJunctions = results.filter(r => r.source === 'truth' && r.truth);
    if (truthJunctions.length) {
        const t = truthJunctions.reduce((s, r) => ({ lanes: s.lanes + r.truth!.lanes, right: s.right + r.truth!.right }), { lanes: 0, right: 0 });
        lines.push(`Your ground truth: ${t.right} of ${t.lanes} lanes at ${truthJunctions.length} junctions (${percent(t.right, t.lanes)}%).`, '');
    }
    lines.push(table(results, r => r.group, 'group'), table(results, r => r.type, 'type'));
    if (results.some(r => r.engine)) {
        lines.push(engineTable(results), junctionTable(results), laneGraphTable(results), routeTable(results), regionTable(results));
    }
    const coverage = tagCoverage();
    lines.push('## Tag coverage', '', `Of the ${coverage.total.tags} keys and tags on the OpenStreetMap wiki (docs/TAGS.md), ` +
        `Lane Studio draws ${coverage.total.drawn}; ${coverage.total.could} more could be drawn. The groups it draws most of:`, '',
        ...Object.entries(coverage.groups).filter(([, g]) => g.drawn).sort((a, b) => b[1].drawn - a[1].drawn).slice(0, 12)
            .map(([name, g]) => `- ${name}: ${g.drawn} of ${g.tags}`), '');
    lines.push('## Speed', '', 'Today\'s engine working out a junction\'s drawing (in Node, so slower than a browser): ' +
        `median ${all.ms.median} ms, 90% within ${all.ms.p90} ms, slowest ${all.ms.max} ms.`, '');
    const slowest = results.filter(r => !r.error).sort((a, b) => b.ms - a.ms).slice(0, 5);
    lines.push(...slowest.map(r => `- ${r.name}: ${Math.round(r.ms)} ms`), '');
    const worst = results.filter(r => !r.error)
        .map(r => ({ r, failed: r.checks.reduce((s, c) => s + c.failed, 0) }))
        .sort((a, b) => b.failed - a.failed).slice(0, 15);
    lines.push('## Most failures', '', ...worst.map(({ r, failed }) =>
        `- [${r.name}](https://www.openstreetmap.org/#map=18/${r.at[1]}/${r.at[0]}) (\`${r.id}\`): ${failed}, ` +
        r.checks.filter(c => c.failed).map(c => `${c.check}: ${c.failed}`).join(', ')), '');
    const errors = results.filter(r => r.error);
    if (errors.length) lines.push('## Errors', '', ...errors.map(r => `- \`${r.id}\`: ${r.error!.split('\n')[0]}`), '');
    return lines.join('\n');
}

/** the speed harness's redraw times (npm run speed), each place and zoom, if it has been run */
function frameTimes(file: string) {
    if (!fs.existsSync(file)) return [];
    const run = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Object.entries(run.results?.this ?? {}).map(([name, r]: [string, any]) => ({
        place: name.replace(/ @\d+$/, ''), zoom: Number(name.match(/@(\d+)$/)?.[1]), cpu: run.cpu,
        redrawMs: Math.round(r.redrawMs), noLanesMs: Math.round(r.noLanesMs), canvasMs: Math.round(r.canvasMs * 100) / 100
    }));
}

/** the junctions to measure, their data, and how many have none yet */
function load() {
    const { junctions } = JSON.parse(fs.readFileSync(`${DIR}/junctions.json`, 'utf8')) as { junctions: Junction[] };
    const only = env('ONLY')?.split(',').filter(Boolean);
    const limit = Number(env('LIMIT')) || Infinity;
    const data: Record<string, Record<string, Fixture>> = Object.fromEntries(['uk', 'eu', 'world'].map(group => [group, readData(group).junctions]));
    const chosen = junctions.filter(j => data[j.group]?.[j.id] && (!only || only.some(o => j.id.includes(o)))).slice(0, limit);
    const missing = junctions.length - junctions.filter(j => data[j.group]?.[j.id]).length;
    return { chosen, data, missing };
}

describe('yardstick', () => {
    const proposing = env('REGIONS') === 'propose';

    it.runIf(proposing)('proposes region labels', () => {
        const { chosen, data } = load();
        proposeLabels(chosen, data);
        expect(fs.existsSync(REGIONS)).toBe(true);
    });

    it.skipIf(proposing)('measures today\'s drawing of the test junctions', async () => {
        const { chosen, data, missing } = load();
        // the new engine as well, where it is built (npm run build:engine)
        const engine = env('ENGINE') === 'off' ? null : await loadEngine();
        const pictures = !!env('PICTURES');

        const labels: Record<string, RegionLabel> = fs.existsSync(REGIONS) ? JSON.parse(fs.readFileSync(REGIONS, 'utf8')).junctions : {};

        const results: Result[] = [];
        const start = performance.now();
        for (const j of chosen) {
            results.push(measure(j, data[j.group][j.id], pictures, labels[j.id], engine));
            if (results.length % 25 === 0) {
                // (to out/progress.txt as well: vitest holds back a test's console until it ends)
                const line = `${results.length}/${chosen.length} junctions, ${Math.round((performance.now() - start) / 1000)} s, ` +
                    `${Math.round(process.memoryUsage().heapUsed / 1e6)} MB`;
                console.log(line);
                fs.mkdirSync(OUT, { recursive: true });
                fs.appendFileSync(`${OUT}/progress.txt`, `${line}\n`);
            }
        }

        const all = figures(results);
        const baseline = !env('SAVE') && fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : null;
        const text = report(results, all, baseline);
        fs.mkdirSync(OUT, { recursive: true });
        fs.writeFileSync(`${OUT}/report.md`, `${text}\n`);
        fs.writeFileSync(`${OUT}/results.json`, `${JSON.stringify({ version: laneStudioVersion, figures: all, results }, null, 1)}\n`);
        if (env('SAVE')) {
            const compact = Object.fromEntries(results.map(r => [r.id, r.error ? { error: r.error.split('\n')[0] } :
                {
                    ms: Math.round(r.ms * 10) / 10, checks: Object.fromEntries(r.checks.map(c => [c.check, [c.failed, c.units]])),
                    ...(r.truth ? { guessed: [r.truth.right, r.truth.lanes] } : {}),
                    ...(r.region ? { region: r.region.overlap } : {})
                }]));
            const baselineFile = {
                version: laneStudioVersion, date: new Date().toISOString().slice(0, 10), figures: all, coverage: tagCoverage(),
                frames: frameTimes(env('FRAMES') ?? 'test/speed/results.json'), junctions: compact
            };
            fs.writeFileSync(BASELINE, `${JSON.stringify(baselineFile, null, 1)}\n`);
        }
        console.log(`\n${text}`);
        if (missing) console.log(`(${missing} junctions have no data yet: npm run yardstick:junctions -- fetch)`);
        expect(results).toHaveLength(chosen.length);
    });
});
