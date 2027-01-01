import { directionSign, laneArrow, signBoards, signOf } from '../../../../modules/lanes/engine/direction_sign';

/** Direction signs as they stand beside the road, from the tags the engine sends (direction_signs.rs) */
describe('a direction sign on the map', () => {
    const measure = (text: string, size: number) => text.length * size * 0.6;
    const label = (head: string, tags: Tags) => [head, ...Object.entries(tags).map(([key, value]) => `${key}=${value}`)].join('\u001e');
    const words = (text: string) => directionSign(text, measure).layers.map(layer => layer.words).filter(Boolean);

    it('says what the road\'s destinations are, in the country\'s colours', () => {
        const text = label('way|GB|trunk|forward|2', { destination: 'Newark;Leicester', 'destination:ref': 'A46(S)' });
        expect(words(text)).toEqual(['Newark', 'A46(S)', 'Leicester']);
        expect(directionSign(text, measure).layers[1].paint).toBe('#00703c');
        expect(signOf(text)).toEqual({ direction: 'forward', lanes: false });
        const minor = label('way|GB|tertiary|backward|1', { 'destination:backward': 'Skellingthorpe', 'destination:forward': 'Lincoln' });
        expect(words(minor)).toEqual(['Skellingthorpe']);
        expect(signOf(minor)).toEqual({ direction: 'backward', lanes: false });
    });

    it('puts lanes to the same places under one board, with an arrow down to each', () => {
        const text = label('lanes|GB|motorway|forward|3', { 'destination:lanes': 'London|London|Heathrow', 'destination:ref:lanes': 'M25|M25|M4' });
        const { boards, beside } = signBoards(text);
        expect(beside).toBe(true);
        expect(boards.map(board => [board.columns[''], board.lanes.length])).toEqual([['London', 2], ['Heathrow', 1]]);
        expect(signOf(text).lanes).toBe(true);
    });

    it('lays lanes out as Britain does: one panel, what they share above a line, and each lane\'s arrow', () => {
        const text = label('lanes|GB|primary|forward|4|left,through,right,right|,bus,,', {
            'destination:lanes': 'London|Birmingham;Knowle|Birmingham;Knowle|Birmingham;Earlsdon', 'destination:ref:lanes': 'A45|A45|A45|A45',
            'destination:ref:to:lanes': 'M45;M1|M42|M42|M42'
        });
        // the roads led to are in brackets on one patch, and a place two boards share is said once
        expect(words(text)).toEqual(['London', '(M45, M1)', 'A45', 'Birmingham', '(M42)', 'A45', 'Knowle', 'Except', 'buses', 'Earlsdon']);
        const { lanes, box, layers } = directionSign(text, measure);
        expect(lanes).toHaveLength(4);
        for (let i = 1; i < 4; i++) expect(lanes[i][0]).toBeCloseTo(lanes[i - 1][1]);
        expect(lanes[3][1]).toBeLessThan(box[2]);
        // (one board with one edge, in the lettering of dark letters on white)
        expect(layers.filter(layer => layer.across && layer.scale === 0.7)).toHaveLength(1);
        expect(layers.find(layer => layer.words === 'Knowle')?.font).toBe('heavy');
        expect(layers.find(layer => layer.words === 'A45')?.font).toBe('medium');
        // elsewhere each has its own board
        const french = directionSign(text.replace('|GB|', '|FR|'), measure);
        expect(french.layers.filter(layer => layer.across && layer.scale === 0.7)).toHaveLength(3);
        expect(french.layers.some(layer => layer.font)).toBe(false);
    });

    it('draws a lane\'s arrows by its turns, and down to it where none are tagged', () => {
        const heads = (turn?: string) => laneArrow(turn, '#000000', 1, 0, 0).filter(layer => !layer.line).map(layer => layer.turn ?? 0);
        expect(heads('left')).toEqual([-90]);
        expect(heads('through;slight_right')).toEqual([0, 45]);
        expect(heads('left;right')).toEqual([-90, 90]);
        for (const none of [undefined, '', 'none', 'merge_to_left']) expect(heads(none)).toEqual([180]);
    });

    it('puts the boards on one post one above another, and leaves out one that says nothing', () => {
        const one = label('relation|GB|trunk|forward|2', { type: 'destination_sign', destination: 'Hull', distance: '12 mi' });
        const text = [one, label('way|GB|trunk|forward|2', { 'destination:colour': 'brown' }), label('way|GB|trunk|forward|2', { destination: 'York' })].join('\u001d');
        expect(signBoards(text).boards).toHaveLength(2);
        expect(words(text)).toEqual(['Hull', '12 mi', 'York']);
        const [, top, , bottom] = directionSign(text, measure).box;
        expect(bottom - top).toBeGreaterThan(directionSign(one, measure).box[3] - directionSign(one, measure).box[1]);
    });

    it('ends a long list of places in dots', () => {
        const said = words(label('way|GB|trunk|forward|2', { destination: 'A;B;C;D;E;F;G;H;I' }));
        expect(said).toHaveLength(7);
        expect(said.at(-1)).toBe('…');
    });
});
