import fs from 'node:fs';
import { load } from 'js-yaml';

import { regionLines, signEntry, whyTopics, wikiPage } from '../../../../modules/lanes/ui/pane_why';
import { alongWay } from '../../../../modules/lanes/ui/place_on_map';

/** Step 2e's tools: the Why pane and Lanes › Place on the map */
describe('the Why pane', () => {
    const strings = (load(fs.readFileSync('data/lanes.yaml', 'utf8')) as any).en.why;

    it('has a name for every topic, option and direction it shows', () => {
        for (const topic of whyTopics) expect(strings.topics[topic], topic).toBeTruthy();
        for (const option of ['lanes', 'shade', 'compare', 'place']) expect(strings.options[option], option).toBeTruthy();
        for (const direction of ['forward', 'backward', 'both_ways']) expect(strings.directions[direction], direction).toBeTruthy();
    });

    it('names every line and part the Region rules section lists, and reads a sign table\'s entries', () => {
        for (const line of regionLines) expect(strings.region.lines[line], line).toBeTruthy();
        for (const part of ['lane_width', 'paint', 'shield', 'sign']) expect(strings.region.parts[part], part).toBeTruthy();
        expect(signEntry('622.1A', 'No goods vehicles over the maximum gross weight shown | maxweightrating:hgv=N | t'))
            .toEqual({ code: '622.1A', name: 'No goods vehicles over the maximum gross weight shown', tags: 'maxweightrating:hgv=N' });
        expect(signEntry('612', 'No right turn | relation:type=restriction + relation:restriction=no_right_turn |').tags)
            .toBe('relation:type=restriction, relation:restriction=no_right_turn');
    });

    it('links a tag to its key\'s page on the OSM wiki', () => {
        expect(wikiPage('turn:lanes=left|through')).toBe('https://wiki.openstreetmap.org/wiki/Key:turn:lanes');
        expect(wikiPage('lanes=2, lanes:forward=1')).toBe('https://wiki.openstreetmap.org/wiki/Key:lanes');
        expect(wikiPage('placement:forward=right_of:1')).toBe('https://wiki.openstreetmap.org/wiki/Key:placement:forward');
    });
});

describe('Lanes › Place on the map', () => {
    it('puts a handle part way along the way, with its direction there', () => {
        // an L: 100 px east, then 100 px down the screen
        const points: [number, number][] = [[0, 0], [100, 0], [100, 100]];
        expect(alongWay(points, 0.25)).toEqual({ at: [50, 0], direction: [1, 0] });
        expect(alongWay(points, 0.75)).toEqual({ at: [100, 50], direction: [0, 1] });
        expect(alongWay([[5, 5], [5, 5]], 0.5)).toBeNull();
    });
});
