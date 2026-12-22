import fs from 'node:fs';
import { load as loadYaml } from 'js-yaml';

import { backgroundShapes, figureShapes, osmcPaths, osmcProblems, parseOsmc, symbolColours, wayColour, writeOsmc } from '../../../../modules/lanes/model/osmc_symbol';
import { networksOf, networkNames } from '../../../../modules/lanes/model/road_networks';
import { routeTagProblems } from '../../../../modules/lanes/model/route_tags';

const strings = (loadYaml(fs.readFileSync('data/lanes.yaml', 'utf8')) as any).en.waymark;

describe('osmc:symbol', () => {
    // (every example on the key's wiki page)
    const wiki = [
        'green:white:green_bar', 'red:white:red_bar:FW:gray', 'black:black::X29:white', 'red:white:green_circle:1:black', 'red:red_circle', 'red::red_dot', 'red:blue_round:red_dot',
        'red:red_round:white_hiker', 'green:black_circle:green_dot', 'blue:blue:shell_modern', 'green:white:yellow_bar:green_stripe', 'blue:yellow:white_diamond:blue_diamond_right'
    ];
    // (and some found on the map)
    const mapped = ['yellow:white:yellow_corner', 'green:green_round::T:white', 'blue:yellow_frame:blue_backslash', 'black:white:black_red_diamond', 'red:none:none', 'no'];

    it('reads and writes every example of the wiki as it is, and finds nothing wrong', () => {
        for (const value of [...wiki, ...mapped]) expect([value, osmcProblems(value)]).toEqual([value, []]);
        for (const value of wiki) expect(writeOsmc(parseOsmc(value))).toBe(value);
    });

    it('tells a text from a figure', () => {
        expect(parseOsmc('red:white:red_bar:FW:gray')).toEqual({ way: 'red', background: 'white', figures: ['red_bar'], text: 'FW', textColour: 'gray' });
        expect(parseOsmc('green:white:yellow_bar:green_stripe:A:red')).toMatchObject({ figures: ['yellow_bar', 'green_stripe'], text: 'A' });
        // the short form the wiki advises against, put right
        expect(parseOsmc('black:black:X29:white')).toMatchObject({ figures: [], text: 'X29', textColour: 'white' });
        expect(osmcProblems('black:black:X29:white')).toEqual([{ code: 'osmc_text_alone', part: 'X29', fixed: 'black:black::X29:white' }]);
    });

    it('draws every figure and background, each with a name', () => {
        for (const shape of figureShapes) {
            expect(osmcPaths(`:white:red_${shape}`).paths.length, shape).toBeGreaterThan(1);
            expect(strings.shapes[shape], shape).toBeTruthy();
        }
        for (const shape of backgroundShapes) {
            expect(osmcPaths(`:${['red', shape].filter(Boolean).join('_')}`).paths, shape).toHaveLength(1);
            expect(strings.shapes[shape || 'square'], shape).toBeTruthy();
        }
        for (const colour of Object.keys(symbolColours)) expect(strings.colours[colour]).toBeTruthy();
        // numbers in every path are finite
        for (const shape of figureShapes) for (const { d } of osmcPaths(`::red_${shape}`).paths) expect(d).not.toMatch(/NaN|undefined|Infinity/);
        expect([wayColour('blue:white'), wayColour(undefined), wayColour('pink:white')]).toEqual([symbolColours.blue, null, null]);
    });
});

describe('a route\'s tags', () => {
    const fixed = (tags: Tags) => Object.fromEntries(routeTagProblems(tags).map(p => [p.key, p.fixed]));

    it('puts right what is only written wrong, and leaves what could mean two things', () => {
        expect(fixed({ route: 'bus', duration: '90 min', interval: '0:75' })).toEqual({ duration: '90', interval: undefined });
        expect(fixed({ route: 'hiking', distance: '12,5 km' })).toEqual({ distance: '12.5 km' });
        expect(fixed({ route: 'hiking', distance: '1,500' })).toEqual({ distance: undefined });
        expect(fixed({ route: 'hiking', ascent: '300M', descent: 'lots' })).toEqual({ ascent: '300 m', descent: undefined });
        expect(fixed({ route: 'mtb', network: 'lwn' })).toEqual({ network: 'lcn' });
    });

    it('takes every form the wiki gives', () => {
        for (const time of ['00:12:30', '0:12:30', '01:30', '1:30', '90', '5']) expect(routeTagProblems({ route: 'bus', duration: time, interval: time })).toEqual([]);
        expect(routeTagProblems({ route: 'hiking', distance: '7.8 mi', ascent: '850', descent: '2800 ft', colour: '#080', network: 'iwn' })).toEqual([]);
        // a cycle route riders may use too says so; a bus takes bicycles
        expect(routeTagProblems({ route: 'bicycle', horse: 'yes' })).toEqual([]);
        expect(routeTagProblems({ route: 'bus', bicycle: 'no' })).toEqual([]);
    });
});

describe('road networks', () => {
    it('offers a country\'s own first, and the E-roads in Europe only', () => {
        expect(networksOf('BE')).toEqual(['BE:A-road', 'BE:B-road', 'BE:R-road', 'BE:N-road', 'e-road']);
        expect(networksOf('US')).toEqual(['US:I', 'US:US']);
        expect(networksOf('GB')).toEqual(['e-road']);
        expect(networksOf(undefined)).toEqual([]);
        for (const value of networksOf('HR')) expect(networkNames[value]).toBeTruthy();
    });
});
