import fs from 'node:fs';
import path from 'node:path';

/**
 * The drawing the engine replaces (plan phase 10b deletes it): Compare and a browser the engine can't run in still show
 * it, through `svg/lanes.ts`. Nothing else may use it, so taking it away takes nothing else with it.
 */
const old = [
    'actions/connect_lanes', 'geometry/connectivity', 'geometry/junction_shares', 'geometry/lane_symbols', 'geometry/parking',
    'geometry/parking_spaces', 'geometry/rail_features', 'geometry/railway', 'geometry/road_geometry', 'geometry/road_marking',
    'geometry/route_labels', 'geometry/routing', 'geometry/signs', 'geometry/street', 'geometry/turning_head', 'geometry/water',
    'geometry/works', 'svg/lane_symbols', 'svg/lane_under', 'svg/parking_spaces', 'svg/railway', 'svg/route_labels', 'svg/street',
    'svg/water', 'svg/works'
].map(name => `modules/lanes/${name}.ts`);
const door = 'modules/lanes/svg/lanes.ts';

/** The files of Lane Studio a file's code imports (its types leave nothing in the page) */
function importsOf(file: string): string[] {
    const text = fs.readFileSync(file, 'utf8');
    return [...text.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+'(\.[^']+)'/gm)]
        .filter(([statement]) => !/^import\s*\{(?:\s*type\s+\w+(?:\s+as\s+\w+)?\s*,?)+\}/.test(statement))
        .map(([, to]) => `${path.join(path.dirname(file), to)}.ts`);
}

describe('the old drawing', () => {
    const files = fs.readdirSync('modules/lanes', { recursive: true, encoding: 'utf8' })
        .filter(name => name.endsWith('.ts')).map(name => path.join('modules/lanes', name));

    it('is used by nothing but the layer that shows it', () => {
        const users = files.filter(file => file !== door && !old.includes(file))
            .flatMap(file => importsOf(file).filter(to => old.includes(to)).map(to => `${file} uses ${to}`));
        expect(users).toEqual([]);
    });

    it('is where this list says', () => {
        expect(old.filter(file => !files.includes(file))).toEqual([]);
        expect(importsOf(door).filter(to => old.includes(to)).length).toBeGreaterThan(10);
    });
});
