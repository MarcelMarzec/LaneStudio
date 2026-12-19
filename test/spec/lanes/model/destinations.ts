import { destinationProblems, destinationSignProblems, orderedDestinationKey, type SignMember } from '../../../../modules/lanes/model/destinations';

/*
 * Plan step 5h: a check test for each destination rule the plan lists (wiki: Key:destination,
 * Relation:destination_sign): every bad example is flagged, every good one passes.
 */
const codes = (tags: Tags, oneway: boolean) => destinationProblems(tags, oneway).map(p => p.code);

describe('destinations on ways', () => {
    it('flags destinations with no direction on a two-way road, and passes them on a one-way road', () => {
        expect(codes({ destination: 'Boston' }, false)).toEqual(['destination_twoway']);
        expect(codes({ 'destination:ref': 'A16' }, false)).toEqual(['destination_twoway']);
        expect(codes({ 'destination:lanes': 'Boston|Spilsby' }, false)).toEqual(['destination_twoway']);
        expect(codes({ destination: 'Boston', 'destination:ref': 'A16' }, true)).toEqual([]);
        expect(codes({ 'destination:forward': 'Boston', 'destination:ref:backward': 'A52' }, false)).toEqual([]);
        expect(codes({ 'destination:lanes:forward': 'Boston|Spilsby' }, false)).toEqual([]);
    });

    it('flags keys out of the wiki\'s order, with the ordered key as the fix', () => {
        expect(orderedDestinationKey('destination:lanes:ref')).toBe('destination:ref:lanes');
        expect(orderedDestinationKey('destination:forward:lanes')).toBe('destination:lanes:forward');
        expect(orderedDestinationKey('destination:conditional:hgv')).toBe('destination:hgv:conditional');
        expect(orderedDestinationKey('destination:lanes:street:cy')).toBe('destination:street:cy:lanes');
        for (const good of ['destination', 'destination:ref', 'destination:ref:lanes', 'destination:street:lang:cy',
            'destination:hgv:ref:to:lanes:backward', 'destination:symbol:lanes:forward:conditional', 'destination:street:cy']) {
            expect(orderedDestinationKey(good)).toBeUndefined();
        }
        expect(destinationProblems({ 'destination:lanes:ref': 'A16|' }, true)).toEqual([
            { code: 'destination_order', key: 'destination:lanes:ref', fixed: 'destination:ref:lanes' }
        ]);
    });

    it('flags osmc:symbol on a way', () => {
        expect(codes({ 'osmc:symbol': 'red:white:red_bar', destination: 'X' }, true)).toEqual(['osmc_on_way']);
        expect(codes({ highway: 'path' }, false)).toEqual([]);
    });
});

describe('destination_sign relations', () => {
    // a junction n0: from way w1 (n1-n0), to way w2 (n0-n2), and a way w3 (n5-n6) that misses it
    const from: SignMember = { role: 'from', type: 'way', nodes: ['n1', 'n0'] };
    const to: SignMember = { role: 'to', type: 'way', nodes: ['n0', 'n2'] };
    const at: SignMember = { role: 'intersection', type: 'node', nodes: ['n0'] };
    const sign: SignMember = { role: 'sign', type: 'node', nodes: ['n9'] };
    const away: SignMember = { role: 'from', type: 'way', nodes: ['n5', 'n6'] };
    const tags = { type: 'destination_sign', destination: 'Boston;Spilsby', distance: '5 mi;12 mi' };
    const problems = (t: Tags, members: SignMember[]) => destinationSignProblems(t, members).map(p => p.code);

    it('passes a well formed sign, with an intersection, with from ways alone, or with both', () => {
        expect(problems(tags, [to, at, sign])).toEqual([]);
        expect(problems(tags, [to, from])).toEqual([]);
        expect(problems(tags, [to, from, at, sign])).toEqual([]);
        expect(problems({ ...tags, distance: '5 mi' }, [to, at])).toEqual([]);
    });

    it('flags no to or two, neither intersection nor from, an empty role, members apart and lists of different lengths', () => {
        expect(problems(tags, [at, from])).toEqual(['destination_sign_to']);
        expect(problems(tags, [to, { ...to, nodes: ['n0', 'n3'] }, at])).toEqual(['destination_sign_to']);
        expect(problems(tags, [to, sign])).toEqual(['destination_sign_from']);
        expect(problems(tags, [to, at, { ...sign, role: '' }])).toEqual(['destination_sign_role']);
        expect(problems(tags, [to, at, away])).toEqual(['destination_sign_apart']);
        expect(problems(tags, [to, away])).toEqual(['destination_sign_apart']);
        expect(problems({ ...tags, distance: '5 mi;12 mi;20 mi' }, [to, at])).toEqual(['destination_sign_lists']);
        expect(problems({ ...tags, 'destination:ref': 'A16;A52;A158' }, [to, at])).toEqual(['destination_sign_lists']);
    });
});
