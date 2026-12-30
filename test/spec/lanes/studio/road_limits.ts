import fs from 'node:fs';

import { withoutAccess } from '../../../../modules/lanes/model/access_picks';
import { withPastedTags } from '../../../../modules/lanes/actions/paste_tags';
import { limitInMetric, limitTags, tightestLimit } from '../../../../modules/lanes/model/vehicle_limits';
import { hasRoadRule, limitSigns, limitSignTags, withConditionalRule, withRoadRule } from '../../../../modules/lanes/model/road_limits';
import { signRule, signTable } from '../../../../modules/lanes/model/sign_rules';
import { limitNumber } from '../../../../modules/lanes/studio/limit_numbers';
import { isTransit, relationKind } from '../../../../modules/lanes/model/relation_kinds';

/** a region profile's `[sign]` section, as the engine sends it */
function signs(country: string) {
    const text = fs.readFileSync(`engine/data/profiles/${country}.toml`, 'utf8');
    const section = text.slice(text.search(/^\[sign\]$/m) + 6).split(/^\[/m)[0];
    const rows: Record<string, string> = {};
    for (const line of section.split('\n')) {
        const m = /^"?([^"=]+?)"?\s*=\s*"(.*)"$/.exec(line.trim());
        if (m) rows[m[1]] = m[2];
    }
    return signTable(rows);
}

describe('a limit put on a road', () => {
    it('is written with the key, and taken away by the same pick again', () => {
        const rule = { tags: [['maxheight', '4.2']] as [string, string][] };
        const once = withRoadRule({ highway: 'primary' }, rule);
        expect(once).toEqual({ highway: 'primary', maxheight: '4.2' });
        expect(hasRoadRule(once, rule)).toBe(true);
        expect(withRoadRule(once, rule)).toEqual({ highway: 'primary' });
    });

    it('has the plain value too when it is for one direction, for data users that read only that', () => {
        expect(withRoadRule({}, { tags: [['maxheight', '4.2']], direction: 'forward' })).toEqual({ 'maxheight:forward': '4.2', maxheight: '4.2' });
        // a value the road has already is left as it is
        expect(withRoadRule({ maxheight: '3.8' }, { tags: [['maxheight', '4.2']], direction: 'forward' }))
            .toEqual({ 'maxheight:forward': '4.2', maxheight: '3.8' });
    });

    it('writes the plate as a condition for limits, and as the value for access keys', () => {
        expect(withRoadRule({}, { tags: [['maxweightrating:hgv', '7.5']], except: 'destination' }))
            .toEqual({ 'maxweightrating:hgv': '7.5', 'maxweightrating:hgv:conditional': 'none @ destination' });
        expect(withRoadRule({}, { tags: [['hgv', 'no']], except: 'delivery' })).toEqual({ hgv: 'delivery' });
    });

    it('is a condition where it holds at times, and keeps the rules there in their order', () => {
        const tags = { 'hgv:conditional': 'no @ (Su); destination @ (Mo-Fr 07:00-10:00)' };
        const rule = { tags: [['hgv', 'no']] as [string, string][], times: '22:00-06:00' };
        const once = withRoadRule(tags, rule);
        expect(once['hgv:conditional']).toBe('no @ (Su); destination @ (Mo-Fr 07:00-10:00); no @ (22:00-06:00)');
        expect(withRoadRule(once, rule)).toEqual(tags);
        // the same condition again is changed where it stands
        expect(withConditionalRule('no @ (Su); 5 @ (wet; dark)', 'yes', '(Su)')).toBe('yes @ (Su); 5 @ (wet; dark)');
    });
});

describe('the limit signs offered', () => {
    it('are the country\'s, one for each kind first and metres before feet', () => {
        const { first, more } = limitSigns(signs('gb'));
        expect(first.map(rule => rule.code).slice(0, 7)).toEqual(['622.1A', '626.2A', '626.1', '629.2A', '629A', '629.1', '628.1']);
        expect(more.map(rule => rule.code)).toContain('629.2');
        expect(first.length).toBeLessThanOrEqual(9);
    });

    it('writes maxweightrating:goods for a sign of 3.5 t or less, which vans must obey too', () => {
        const table = signs('gb');
        const at = (value: string) => limitSignTags(signRule(table, '622.1A', { highway: 'residential' }, value)!, value);
        expect(at('7.5')).toEqual([['maxweightrating:hgv', '7.5']]);
        expect(at('3.5')).toEqual([['maxweightrating:goods', '3.5']]);
    });

    it('are the wiki\'s common limits in tonnes and metres where no country\'s are known', () => {
        expect(limitSigns([]).first.map(rule => rule.tags[0][0])).toEqual(['maxweight', 'maxheight', 'maxwidth', 'maxlength', 'maxaxleload', 'hazmat', 'hgv']);
    });

    it('write feet and inches and decimal points as the wiki does', () => {
        const height = signs('gb').find(rule => rule.code === '629.2')!;
        expect(['14\'6"', '14 6', '14ft 6in', '14'].map(typed => limitNumber(height, typed))).toEqual(['14\'6"', '14\'6"', '14\'6"', '14\'0"']);
        expect(limitNumber({ ...height, unit: 'm' }, '4,2')).toBe('4.2');
    });
});

describe('the tightest limit for a vehicle', () => {
    it('is read in metres and tonnes from the units signs use', () => {
        expect(limitInMetric('maxheight', '14\'6"')).toBeCloseTo(4.42, 2);
        expect(limitInMetric('maxweight', '10 st')).toBeCloseTo(9.07, 2);
        expect(limitInMetric('maxheight', 'default')).toBeNull();
    });

    it('colours a road over, tight, fitting or unsuitable for it', () => {
        const cls = (tags: Tags, vehicle: Parameters<typeof tightestLimit>[1] = 'lorry') => tightestLimit(tags, vehicle)?.cls;
        expect(cls({ highway: 'primary' })).toBeUndefined();
        expect(cls({ maxheight: '3.8' })).toBe('over');
        expect(cls({ maxheight: '3.8' }, 'van')).toBe('fits');
        expect(cls({ maxheight: '4.2' })).toBe('tight');
        expect(cls({ maxheight: '5' })).toBe('fits');
        expect(cls({ hgv: 'discouraged', maxheight: '5' })).toBe('unsuitable');
        expect(cls({ hazmat: 'no' }, 'hazmat')).toBe('over');
        expect(cls({ 'maxweightrating:hgv': '7.5' }, 'bus')).toBeUndefined();
        expect(limitTags({ highway: 'primary', maxheight: '4', 'source:maxheight': 'survey', hgv: 'discouraged' })).toEqual([['maxheight', '4'], ['hgv', 'discouraged']]);
    });
});

describe('the other modes\' tags', () => {
    it('takes away every access tag, and nothing else', () => {
        expect(withoutAccess({ highway: 'service', access: 'private', 'bus:lanes': 'yes|', 'hgv:conditional': 'no @ (Su)', 'turn:lanes': 'left|', name: 'A' }))
            .toEqual({ highway: 'service', 'turn:lanes': 'left|', name: 'A' });
    });

    it('pastes a road\'s tags without its direction, cycleways and parking onto another road', () => {
        const copied = { highway: 'primary', lanes: '2', oneway: 'yes', 'cycleway:left': 'lane', 'parking:both': 'lane' };
        expect(withPastedTags({ highway: 'service', oneway: 'no' }, copied, true)).toEqual({ highway: 'primary', oneway: 'no', lanes: '2' });
        expect(withPastedTags({ name: 'B' }, { building: 'yes' }, false)).toEqual({ name: 'B', building: 'yes' });
    });

    it('knows public transport from other relations', () => {
        expect(isTransit({ type: 'route', route: 'bus' })).toBe(true);
        expect(isTransit({ type: 'route', route: 'bicycle' })).toBe(false);
        expect(isTransit({ type: 'public_transport' })).toBe(true);
        expect(relationKind({ type: 'route', route: 'light_rail' })).toBe('light rail');
    });
});
