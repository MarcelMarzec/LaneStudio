import { TILE_SIZE, TileQueue, type ViewBox } from '../../../../modules/lanes/engine/tile_queue';

// tiles numbered as the engine numbers them: column × 2^14 + row, from the north-west corner of the map
const key = (column: number, row: number) => column * 2 ** 14 + row;
const originOf = (k: number) => [Math.floor(k / 2 ** 14) * TILE_SIZE - Math.PI, Math.PI - (k % 2 ** 14) * TILE_SIZE];

/** a view of part of a tile: from and to in tiles, from the map's north-west corner */
const viewOf = (left: number, top: number, right: number, bottom: number): ViewBox =>
    [left * TILE_SIZE - Math.PI, Math.PI - bottom * TILE_SIZE, right * TILE_SIZE - Math.PI, Math.PI - top * TILE_SIZE];

describe('TileQueue', () => {
    let queue: TileQueue;
    const london = [key(8186, 5448), key(8187, 5448)];
    const belfast = [key(7920, 5266), key(7920, 5267), key(7921, 5266)];

    beforeEach(() => {
        queue = new TileQueue(originOf);
        queue.add([...london, ...belfast]);
    });

    it('takes the tiles in view first, the nearest the middle first', () => {
        queue.view = viewOf(7920.4, 5266.6, 7920.9, 5266.9);
        expect(queue.takeInView()).toEqual([key(7920, 5266), key(7920, 5267), key(7921, 5266)]);
        expect(queue.takeInView()).toEqual([]);
        expect(queue.size).toBe(2);
    });

    it('counts a tile half a tile outside the view as in view, since its roads may run on into it', () => {
        queue.view = viewOf(7921.6, 5266.2, 7921.8, 5266.4);
        expect(queue.takeInView()).toEqual([key(7921, 5266)]);
        queue.view = viewOf(7922.4, 5266.2, 7922.6, 5266.4);
        queue.add(belfast);
        expect(queue.takeInView()).toEqual([key(7921, 5266)]);
        queue.view = viewOf(7922.6, 5266.2, 7922.8, 5266.4);
        queue.add(belfast);
        expect(queue.takeInView()).toEqual([]);
    });

    it('then takes the rest one by one, following the map as it moves', () => {
        queue.view = viewOf(7000, 5000, 7001, 5001);
        expect(queue.takeInView()).toEqual([]);
        expect(belfast).toContain(queue.takeNext());
        queue.view = viewOf(8186.2, 5448.2, 8186.4, 5448.4);
        expect(queue.takeNext()).toBe(london[0]);
        expect(queue.takeNext()).toBe(london[1]);
        expect(queue.size).toBe(2);
        queue.takeNext();
        queue.takeNext();
        expect(queue.takeNext()).toBeUndefined();
    });

    it('holds a tile once, and lets go of one sent another way', () => {
        queue.add(london);
        expect(queue.size).toBe(5);
        queue.remove(london);
        expect(queue.size).toBe(3);
        queue.clear();
        expect(queue.takeInView()).toEqual([]);
    });

    it('counts every tile as in view until the page says what the map shows', () => {
        expect(queue.takeInView()).toHaveLength(5);
    });

    it('says which of some tiles are in view, and leaves the queue as it is', () => {
        queue.view = viewOf(7920.4, 5266.6, 7920.9, 5266.9);
        expect(queue.inView([...london, belfast[1]])).toEqual([belfast[1]]);
        expect([queue.size, queue.has(belfast[1]), queue.has(key(1, 1))]).toEqual([5, true, false]);
    });
});
