import fs from 'node:fs';
import { packSprites, SHEET } from '../../../../modules/lanes/engine/sprites';

describe('the sprite atlas', () => {
    const SIDE = 2;
    const picture = (n: number) => new Uint8Array(SIDE * SIDE * 4).map((_, i) => (n * 7 + i) % 251 + 1);

    it('has room for more icons than a GPU has to take layers', () => {
        const atlas = packSprites([], 2000, 64);
        expect(atlas.layers).toBeLessThanOrEqual(256);
        expect(atlas.size).toBeLessThanOrEqual(8192);
        expect(atlas.data.length).toBe(atlas.size * atlas.size * 4 * atlas.layers);
    });

    it('puts each sprite where map_points.wgsl reads it', () => {
        const count = 300;
        const pictures = Array.from({ length: count }, (_, n) => picture(n));
        const { size, data } = packSprites(pictures, count, SIDE);
        for (const n of [0, 1, SHEET - 1, SHEET, SHEET * SHEET - 1, SHEET * SHEET, 257, count - 1]) {
            // (its cell as the shader works it out)
            const [column, row, layer] = [n % SHEET, Math.floor(n / SHEET) % SHEET, Math.floor(n / (SHEET * SHEET))];
            const read: number[] = [];
            for (let y = 0; y < SIDE; y++) {
                const at = (layer * size * size + (row * SIDE + y) * size + column * SIDE) * 4;
                read.push(...data.subarray(at, at + SIDE * 4));
            }
            expect(read, `sprite ${n}`).toEqual([...pictures[n]]);
        }
        const shader = fs.readFileSync('engine/shaders/map_points.wgsl', 'utf8');
        expect(shader).toContain(`const SHEET: u32 = ${SHEET}u;`);
    });

    it('leaves a sprite not drawn yet see-through', () => {
        const { data } = packSprites([undefined, picture(1)], 3, SIDE);
        expect([...data.subarray(0, SIDE * 4)]).toEqual(Array(SIDE * 4).fill(0));
        expect(data[SIDE * 4]).toBe(picture(1)[0]);
    });
});
