import fs from 'node:fs';

import { parseLanes } from '../../../../modules/lanes/model';
import { difference, examples, facts } from '../../../../scripts/wiki_check.js';

const file = 'test/spec/lanes/fixtures/tags/wiki_lanes.json';

interface Examples { note: string; cases: { page: string; tags: Tags; model?: unknown }[] }

/**
 * The OpenStreetMap wiki's own lane examples, read afresh each month (scripts/wiki_check.js). One that is new or has
 * changed has no lane model yet and fails here until someone has checked that Lane Studio reads it as its page says, then
 * run this with LANES_WRITE_FIXTURES=1.
 */
describe('the wiki\'s lane examples', () => {
    const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

    // values for each lane with no direction are for one carriageway, which an example may leave unsaid
    const road = (tags: Tags): Tags => (Object.keys(tags).some(key => /:lanes$/.test(key)) && !tags.oneway && !tags['lanes:forward'] ? { ...tags, oneway: 'yes' } : tags);

    it('are read as their pages say', () => {
        const all = JSON.parse(fs.readFileSync(file, 'utf8')) as Examples;
        // eslint-disable-next-line no-process-env
        if (process.env.LANES_WRITE_FIXTURES) {
            for (const c of all.cases) c.model = plain(parseLanes(road(c.tags)));
            fs.writeFileSync(file, JSON.stringify(all, null, 1) + '\n');
        }
        expect(all.cases.length).toBeGreaterThan(10);
        expect(all.cases.filter(c => !c.model).map(c => `${c.page}: ${JSON.stringify(c.tags)}`), 'not checked yet').toEqual([]);
        for (const c of all.cases) expect(plain(parseLanes(road(c.tags))), `${c.page}: ${JSON.stringify(c.tags)}`).toEqual(c.model);
    });
});

describe('the wiki check', () => {
    it('finds the examples in a page: blocks of tags, and table cells of them', () => {
        const page = [
            'Text with {{Tag|lanes|3}} in it.', '', ' lanes=3', ' turn:lanes=left|through|right', '', '| {{Tag|lanes||2}}<br>{{Tag|lane_markings||no}}',
            '| {{Tag|turn:lanes||left{{!}}through}}<br />{{Tag|lanes|subkey=forward||2}}', '| {{Tag|lanes||8}}', '| {{Tag|leisure|track}} <br>{{Tag|lanes||8}}'
        ].join('\n');
        expect(examples(page)).toEqual([
            { lanes: '3', 'turn:lanes': 'left|through|right' }, { lanes: '2', lane_markings: 'no' }, { 'turn:lanes': 'left|through', 'lanes:forward': '2' }
        ]);
    });

    it('says what about a page\'s tags changed, and nothing when only its words did', () => {
        const before = '{{KeyDescription|key=turn|status=in use|onWay=yes}} Use {{Tag|turn|left}} or {{Value|right}}.';
        expect(difference(before, before.replace('Use', 'You may use [[Lanes]] and'))).toBe('');
        expect(difference(before, before.replace('in use', 'approved').replace('{{Value|right}}', '{{Value|reverse}}')))
            .toBe('added `status: approved`, `reverse`; removed `status: in use`, `right`');
        expect(facts('{{Tag|hgv|:=lanes||no{{!}}yes}}').has('hgv:lanes=no|yes')).toBe(true);
    });
});
