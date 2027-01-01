import {
    cell, destinationKey, minorNumbers, pastedSign, readDestinationKey, readRelationSign, readSign, refLook, rowCount, sharedSign, signsOn, splitDirection, symbolsOf, usualLook, withCell, withDirection,
    withMovedRow, withoutRow, withPlace, writeRelationSign, writeSign, type SignAt, type SignColumns
} from '../../../../modules/lanes/model/destination_sign';

/*
 * The sign builder's model: every example on the wiki's pages (Key:destination and its subkeys, Proposal:Destination
 * details, Relation:destination_sign) is read and written back without a letter changing, and an edit changes only the
 * keys it is of.
 */
const wiki: [string, Tags][] = [
    ['Kozani', { destination: 'Λάρισα;Κοζάνη', 'destination:lang:en': 'Larisa;Kozani', 'destination:symbol': ';airport', 'destination:ref': 'A 27', 'destination:int_ref': 'E 65' }],
    ['Eibesbrunn', { destination: 'Brno;Poysdorf;Mistelbach', 'destination:ref': 'A5', 'destination:country': 'CZ' }],
    ['Altmannsdorf', { destination: 'Wien;Altmannsdorf;Inzersdorf', 'destination:symbol': 'centre;;' }],
    ['Ferry', { destination: 'Engeland;Havens 5700-6200', 'destination:symbol': 'ferry;' }],
    ['Bodegraven', { destination: 'Bodegraven;Alphen a/d Rijn;Leiden', 'destination:symbol': ';;;parking,fuel,food,lodging', 'destination:ref': 'N11' }],
    ['Covered parking', { destination: 'Centraal Station;Rotterdam (A4);Utrecht;Amsterdam (A4)', 'destination:symbol': 'covered_parking', 'destination:ref': 'A12' }],
    ['Herentals', {
        destination: 'Lille;Turnhout;Kasterlee;Bobbejaanland;Netepark;A.Z. Sint-Elisabeth;Centrum;P-route', 'destination:colour': ';;;red;red;white;white;white',
        'destination:int_ref:to': 'E34', 'destination:ref': 'N152;N123', 'destination:symbol': 'none;none;none;park;sports_centre;hospital;none;none'
    }],
    ['New Maryland', { 'destination:street:lang:fr': 'Rue Regent Sud', 'destination:street:lang:en': 'Regent Street South', 'destination:ref': '101 South', destination: 'New Maryland' }],
    ['One lane two ways', { destination: 'a-town;b-village;c-city', 'destination:arrow': 'through;through;right' }],
    ['Darmstadt', { destination: 'Darmstadt;Stadtmitte;Griesheim', 'destination:colour': ';white;' }]
];
const lanes: [string, number, Tags][] = [
    ['Oberhausen', 5, {
        'destination:lanes': 'Oberhausen;Düsseldorf;Köln-Nord|Oberhausen;Düsseldorf;Köln-Nord|Oberhausen;Düsseldorf;Köln-Nord|K-Zentrum|Olpe;Gummersbach',
        'destination:ref:lanes': 'A 3|A 3|A 3||A 4'
    }],
    ['Eibesbrunn', 3, {
        'destination:lanes': 'Brno;Poysdorf;Mistelbach|Brno;Poysdorf;Mistelbach;Graz;Wien|Graz;Wien', 'destination:ref:lanes': 'A5|A5;S1|S1',
        'destination:arrow:lanes': 'slight_left;slight_left;slight_left|slight_left;slight_left;slight_left;through;through|through;through'
    }],
    ['Westraven', 2, { 'destination:lanes': 'Transferium Westraven;Kanaleneiland;Jaarbeurs;Centrum|Jaarbeurs;Centrum', 'destination:symbol:lanes': 'park_and_ride|none' }]
];
const edit = (tags: Tags, at: SignAt, changed: SignColumns) => Object.entries(changed).reduce((next, [column, value]) => writeSign(next, at, column, value), tags);

describe('a direction sign\'s tags', () => {
    it('reads and writes the way along a road its number is signed with', () => {
        const read: [string, string, string?][] = [
            ['A46(S)', 'A46', 'S'], ['M25 (acw)', 'M25', 'ACW'], ['A1(M)(N)', 'A1(M)', 'N'], ['I 95 South', 'I 95', 'S'], ['A46 (south)', 'A46', 'S'],
            ['A1(M)', 'A1(M)'], ['(A346)', '(A346)'], ['US 1 S', 'US 1 S'], ['A46', 'A46'], ['', '']
        ];
        for (const [ref, number, direction] of read) expect(splitDirection(ref), ref).toEqual(direction ? { number, direction } : { number });
        expect(withDirection('A46', 'S', 'GB')).toBe('A46(S)');
        expect(withDirection('A46(S)', 'NE', 'GB')).toBe('A46(NE)');
        expect(withDirection('M25(CW)', undefined, 'GB')).toBe('M25');
        expect(withDirection('I 95', 'N', 'US')).toBe('I 95 North');
        // (a motorway's number keeps its blue)
        const green = usualLook('GB', 'trunk');
        expect(refLook('A1(M)(N)', green, 'GB')).toEqual(refLook('A1(M)', green, 'GB'));
    });

    it('finds what several signs share, and where it is on each', () => {
        const shared = sharedSign([
            { '': 'London;Birmingham;Knowle', symbol: ';airport;', ref: 'A45' },
            { '': 'Birmingham;Derby;Knowle', symbol: ';;hospital', ref: 'A45', street: 'High Street' }
        ]);
        expect(shared).toEqual({ columns: { '': 'Birmingham;Knowle', ref: 'A45' }, rows: [[1, 2], [0, 2]], differ: ['street'], same: false });
        expect(sharedSign([{ '': 'Hull' }, { '': 'Hull' }]).same).toBe(true);
        expect(sharedSign([{ '': 'Hull' }, {}]).rows).toEqual([[], []]);
        expect(pastedSign({ '': 'Hull', ref: 'A63' }, { '': 'York', distance: '5 mi' })).toEqual({ '': 'York', ref: '' });
        expect(pastedSign({}, { '': 'York', distance: '5 mi' }, true)).toEqual({ '': 'York', distance: '5 mi' });
    });

    it('reads and writes the parts of a key in the wiki\'s order', () => {
        expect(readDestinationKey('destination')).toEqual({ mode: '', column: '', lanes: false, direction: undefined, conditional: false });
        expect(readDestinationKey('destination:hgv:ref:to:lanes:backward')).toEqual({ mode: 'hgv', column: 'ref:to', lanes: true, direction: 'backward', conditional: false });
        expect(readDestinationKey('destination:street:to:lang:fr')?.column).toBe('street:to:lang:fr');
        expect(readDestinationKey('destination:colour:text')?.column).toBe('colour:text');
        expect(readDestinationKey('destination:symbol:lanes:forward:conditional')?.conditional).toBe(true);
        for (const other of ['destination:lanes:ref', 'destination:access:hgv', 'destination:backward:ref', 'destination_ref', 'name', 'destination:lang']) {
            expect(readDestinationKey(other)).toBeUndefined();
        }
        for (const key of ['destination', 'destination:ref', 'destination:hgv', 'destination:lang:cy:forward', 'destination:ref:to:backward']) {
            const { column, mode, direction } = readDestinationKey(key)!;
            expect(destinationKey(column, { mode, direction })).toBe(key);
        }
        expect(destinationKey('ref:to', { mode: 'hgv', lane: 0, lanes: 2, direction: 'forward' })).toBe('destination:hgv:ref:to:lanes:forward');
    });

    it.each(wiki)('the wiki\'s %s sign is written back as it was', (_name, tags) => {
        const columns = readSign(tags);
        expect(Object.keys(columns)).toHaveLength(Object.keys(tags).length);
        expect(edit({}, {}, columns)).toEqual(tags);
        // and as a two-way road's, and a relation's
        const backward = edit({}, { direction: 'backward' }, columns);
        expect(readSign(backward, { direction: 'backward' })).toEqual(columns);
        expect(readSign(backward)).toEqual({});
        expect(readRelationSign(Object.entries(columns).reduce((next, [c, v]) => writeRelationSign(next, c, v), {} as Tags))).toEqual(columns);
        // a value written over itself changes nothing, whatever the lengths of the lists
        const rows = Array.from({ length: rowCount(columns) }, (_v, row) => row);
        const named = rows.filter(row => cell(columns, '', row));
        expect(named.map(row => withCell(columns, '', row, cell(columns, '', row)))).toEqual(named.map(() => columns['']));
        // a line moved there and back leaves every tag as it was (a sign of one line has nowhere to move it)
        const last = rows.length - 1;
        const moved = { ...columns, ...withMovedRow(columns, 0, last) };
        expect(cell(moved, '', last)).toBe(cell(columns, '', 0));
        const back = { ...moved, ...withMovedRow(moved, last, 0) };
        const cells = (sign: typeof columns) => rows.map(row => Object.keys(columns).map(c => cell(sign, c, row)));
        expect(cells(back)).toEqual(cells(columns));
    });

    it.each(lanes)('the wiki\'s %s gantry is written back as it was, lane by lane', (_name, count, tags) => {
        let next: Tags = {};
        for (let lane = 0; lane < count; lane++) next = edit(next, { lane, lanes: count }, readSign(tags, { lane, lanes: count }));
        expect(next).toEqual(tags);
        for (let lane = 0; lane < count; lane++) expect(edit(tags, { lane, lanes: count }, readSign(tags, { lane, lanes: count }))).toEqual(tags);
    });

    it('writes only what an edit is of, in its place on the sign', () => {
        const columns = readSign(wiki[0][1]);
        expect(withCell(columns, 'symbol', 0, 'motorway')).toBe('motorway;airport');
        expect(withCell(columns, 'colour', 1, 'blue')).toBe(';blue');
        expect(withCell(columns, 'symbol', 1, '')).toBe('');
        expect(withCell(columns, '', 2, 'Βέροια')).toBe('Λάρισα;Κοζάνη;Βέροια');
        // taking a place away takes what is beside it, and leaves the road numbers
        expect(withoutRow(columns, 0)).toEqual({ '': 'Κοζάνη', symbol: 'airport', 'lang:en': 'Kozani' });
        // several places typed at once are lines of their own, and what is beside the later ones moves down
        expect(withPlace(columns, 0, 'Λάρισα; Βόλος')).toEqual({ '': 'Λάρισα;Βόλος;Κοζάνη', 'lang:en': 'Larisa;;Kozani', symbol: ';;airport' });
        // the last lane's sign alone: the other lanes keep their places
        expect(writeSign({}, { lane: 2, lanes: 3, direction: 'forward' }, 'ref', 'A1')).toEqual({ 'destination:ref:lanes:forward': '||A1' });
        expect(writeSign({ 'destination:ref:lanes': '|A1' }, { lane: 1, lanes: 2 }, 'ref', '')).toEqual({});
    });

    it('takes one country or colour as the whole sign\'s, and a symbol as the first place\'s', () => {
        const columns = readSign(wiki[1][1]);
        expect([0, 1, 2].map(row => cell(columns, 'country', row))).toEqual(['CZ', 'CZ', 'CZ']);
        expect(withCell(columns, 'country', 2, 'A')).toBe('CZ;CZ;A');
        expect(withoutRow(columns, 0)).toEqual({ '': 'Poysdorf;Mistelbach' });
        expect([0, 1].map(row => cell(readSign(wiki[5][1]), 'symbol', row))).toEqual(['covered_parking', '']);
    });

    it('reads a relation\'s own tags, and moves its road numbers with the places where there are as many', () => {
        const tags = { type: 'destination_sign', destination: 'Boston;Spilsby', 'destination:ref': 'A16;A1115', distance: '5 mi;12 mi', 'colour:back': 'green' };
        const columns = readRelationSign(tags);
        expect(columns).toEqual({ '': 'Boston;Spilsby', ref: 'A16;A1115', distance: '5 mi;12 mi', 'colour:back': 'green' });
        expect(withMovedRow(columns, 0, 1, true)).toEqual({ '': 'Spilsby;Boston', ref: 'A1115;A16', distance: '12 mi;5 mi' });
        expect(withMovedRow(columns, 0, 1).ref).toBeUndefined();
        expect(writeRelationSign(tags, 'colour:back', '')).not.toHaveProperty('colour:back');
        expect(writeRelationSign(tags, 'street', 'High Street')['destination:street']).toBe('High Street');
    });

    it('lists the signs a road has', () => {
        expect(signsOn({ 'destination:forward': 'A', 'destination:ref:forward': 'A1', 'destination:hgv:backward': 'B', 'destination:lanes:forward': 'C|D', highway: 'primary' }))
            .toEqual([{ mode: '', lanes: false, direction: 'forward' }, { mode: 'hgv', lanes: false, direction: 'backward' }, { mode: '', lanes: true, direction: 'forward' }]);
        expect(symbolsOf('parking,fuel')).toEqual(['parking', 'fuel']);
        expect(symbolsOf('none')).toEqual([]);
    });

    it('is in the country\'s usual colours', () => {
        // (Britain's primary routes are its trunk roads in OpenStreetMap)
        expect(usualLook('GB', 'trunk_link')).toBe(usualLook('US', 'motorway'));
        expect(usualLook('GB', 'primary').back).toBe('#ffffff');
        expect(usualLook('IE', 'primary')).toBe(usualLook('GB', 'trunk'));
        expect(usualLook('DE', 'motorway_link')).toBe(usualLook('GB', 'motorway'));
        expect(usualLook('IT', 'motorway')).toBe(usualLook('GB', 'trunk'));
        expect(usualLook('GB', 'tertiary').back).toBe('#ffffff');
        const [green, white, blue] = ['trunk', 'tertiary', 'motorway'].map(highway => usualLook('GB', highway));
        expect(refLook('A16', green, 'GB')).toEqual({ text: '#ffd500' });
        expect(refLook('A1(M)', green, 'GB')).toBe(blue);
        // on a patch of its own road's colour where the sign's is another, in brackets too
        expect(refLook('(M45)', white, 'GB')).toBe(blue);
        expect(refLook('M45', blue, 'GB')).toEqual({ text: '#ffffff' });
        expect(refLook('A45(S)', white, 'GB')).toEqual({ back: green.back, text: '#ffd500' });
        expect(refLook('B1190', green, 'GB')).toBe(white);
        expect(refLook('B1190', white, 'GB')).toEqual({ text: white.text });
        expect(refLook('N7', white, 'IE')).toEqual({ back: green.back, text: '#ffd500' });
        // (an A road that isn't a primary route, as its own road says)
        expect(refLook('A607', white, 'GB', false, minorNumbers({ highway: 'primary', ref: 'A607' }))).toEqual({ text: white.text });
        expect(minorNumbers({ highway: 'trunk', ref: 'A46' })).toEqual([]);
    });
});
