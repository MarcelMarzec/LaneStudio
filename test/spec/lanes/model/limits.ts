import { formattedLimit, limitBase, limitProblems } from '../../../../modules/lanes/model/limits';

describe('limits are written as the wiki says (plan step 5d)', () => {
    it('reads which keys are limit values', () => {
        expect(limitBase('maxheight:forward')).toBe('maxheight');
        expect(limitBase('maxweightrating:hgv')).toBe('maxweightrating');
        expect(limitBase('maxweight:signed')).toBeUndefined();
        expect(limitBase('maxheight:conditional')).toBeUndefined();
        expect(limitBase('maxspeed')).toBeUndefined();
    });

    it('formats Key:maxheight\'s common mistakes as its table does', () => {
        // wiki: Key:maxheight, "Common mistakes"
        expect(formattedLimit('maxheight', '3.8m')).toBe('3.8 m');
        expect(formattedLimit('maxheight', '3.8 meters')).toBe('3.8 m');
        expect(formattedLimit('maxheight', '0,6')).toBe('0.6');
        expect(formattedLimit('maxheight', '7 ft')).toBe('7\'0"');
        expect(formattedLimit('maxheight', '7\'')).toBe('7\'0"');
        expect(formattedLimit('maxheight', '14\' 6"')).toBe('14\'6"');
        // already right
        for (const v of ['3.8', '3.8 m', '14\'6"']) expect(formattedLimit('maxheight', v), v).toBeUndefined();
        expect(formattedLimit('maxweight', '7.5')).toBeUndefined();
        expect(formattedLimit('maxweight', '25 lt')).toBeUndefined();
        expect(formattedLimit('maxweight', '10 st')).toBeUndefined();
        expect(formattedLimit('maxweight', '4,4')).toBe('4.4');
        expect(formattedLimit('maxweight', '7.5t')).toBe('7.5 t');
    });

    it('flags each mistake, with the documented form where it is sure', () => {
        const codes = (tags: Tags, country = '', signs: string[] = []) => limitProblems(tags, country, signs).map(p => p.code);
        expect(codes({ maxheight: '4.4', maxweight: '7.5', maxspeed: '30 mph' })).toEqual([]);
        expect(codes({ maxheight: '2.3; 7\'9"' })).toEqual(['limit_format']);
        expect(codes({ maxwidth: '2 yards' })).toEqual(['limit_format']);
        const none = limitProblems({ maxweight: 'none' });
        expect(none.map(p => p.code)).toEqual(['limit_none']);
        expect(none[0].fix).toEqual({ 'maxweight:signed': 'no' });
        expect(codes({ maxweight: '7.5', 'maxweight:bus': 'none' })).toEqual([]);
        expect(codes({ 'maxheight:forward': '4' })).toEqual(['limit_direction_only']);
        expect(codes({ 'maxheight:forward': '4', maxheight: '4.5' })).toEqual([]);
        expect(codes({ 'maxweight:conditional': '7.5 @ (Mo-Fr)' })).toEqual(['limit_conditional_base']);
        // the UK's 622.1A on the road: offered as maxweightrating:hgv, only where the sign is
        const uk = limitProblems({ maxweight: '7.5' }, 'GB', ['GB:622.1A[7.5]']);
        expect(uk.map(p => p.code)).toEqual(['limit_lookalike']);
        expect(uk[0].fix).toEqual({ 'maxweightrating:hgv': '7.5' });
        expect(codes({ maxweight: '7.5' }, 'GB', ['GB:626.1'])).toEqual([]);
        expect(codes({ maxweight: '7.5' }, 'DE', ['GB:622.1A'])).toEqual([]);
    });

    it('flags the speed values Key:maxspeed lists as mistakes', () => {
        const one = (value: string) => limitProblems({ highway: 'primary', maxspeed: value });
        expect(one('signals')[0]).toMatchObject({ code: 'speed_variable', fix: { highway: 'primary', 'maxspeed:variable': 'yes' } });
        expect(one('variable')[0].code).toBe('speed_variable');
        expect(one('default')[0].fix).toEqual({ highway: 'primary', maxspeed: 'implicit' });
        expect(one('unposted')[0]).toMatchObject({ code: 'speed_unknown', fix: { highway: 'primary' } });
        expect(one('national')[0].code).toBe('speed_national');
        expect(one('30;80')[0].code).toBe('speed_list');
        expect(one('50mph')[0].fix).toEqual({ highway: 'primary', maxspeed: '50 mph' });
        expect(one('50 MPH')[0].fix?.maxspeed).toBe('50 mph');
        for (const ok of ['50 mph', '60', '10 knots', 'none', 'walk', 'implicit', 'GB:nsl_single']) expect(one(ok), ok).toEqual([]);
    });
});
