import { directionSign, signBoards, signOf } from '../../../../modules/lanes/engine/direction_sign';

/** Direction signs as they stand beside the road, from the tags the engine sends (direction_signs.rs) */
describe('a direction sign on the map', () => {
    const measure = (text: string, size: number) => text.length * size * 0.6;
    const label = (head: string, tags: Tags) => [head, ...Object.entries(tags).map(([key, value]) => `${key}=${value}`)].join('\u001e');
    const words = (text: string) => directionSign(text, measure).layers.map(layer => layer.words).filter(Boolean);

    it('says what the road\'s destinations are, in the country\'s colours', () => {
        const text = label('way|GB|trunk|forward|2', { destination: 'Newark;Leicester', 'destination:ref': 'A46(S)' });
        expect(words(text)).toEqual(['A46(S)', 'Newark', 'Leicester']);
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
        expect(boards.map(board => [board.columns[''], board.lanes])).toEqual([['London', 2], ['Heathrow', 1]]);
        expect(signOf(text).lanes).toBe(true);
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
