import { TileCache } from '../../../../modules/lanes/engine/gpu';
import { freeTile, holdTile, partBytes, setHeldTile, totalBytes, type HeldTile, type TileBuffers } from '../../../../modules/lanes/engine/held_tile';
import type { EngineTile, LaneTier } from '../../../../modules/lanes/engine/protocol';

/** What a renderer holds of a tile: whole ones, and the parts an edit changes */
describe('a tile held on the GPU', () => {
    let made: string[];
    let alive: Set<string>;
    const buffers: TileBuffers<string> = {
        make(what, data) {
            if (!data.length) return null;
            const name = `${what}${made.length}`;
            made.push(name);
            alive.add(name);
            return name;
        },
        free(buffer) {
            if (buffer === null) return;
            if (!alive.delete(buffer)) throw new Error(`${buffer} is freed twice`);
        }
    };
    const tier = (floats: number) => ({ fills: new Float32Array(floats), lines: new Float32Array(), picks: new Float32Array(2) }) as unknown as LaneTier;
    const tile = (rest: Partial<EngineTile> = {}) => ({
        key: 7, origin: [0, 0], bounds: [0, 0, 1, 1], segments: new Float32Array(4), tiers: [tier(10), tier(20), tier(30)], ...rest
    }) as EngineTile;

    beforeEach(() => {
        made = [];
        alive = new Set();
    });

    it('keeps what a part of a tile leaves out, and frees what it replaces', () => {
        const held = holdTile(buffers, tile(), undefined)!;
        const before = held.tiers.map(one => one.fills);
        const next = holdTile(buffers, tile({ keepMap: true, segments: new Float32Array(), tiers: [null, tier(24), null] }), held)!;
        expect(next.lines).toBe(held.lines);
        expect([next.tiers[0].fills, next.tiers[2].fills]).toEqual([before[0], before[2]]);
        expect(next.tiers[1].fills).not.toBe(before[1]);
        expect(next.pick).toBe(held.pick);
        expect(alive).toEqual(new Set([next.lines, ...next.tiers.map(one => one.fills)]));
        freeTile(buffers, next);
        expect(alive.size).toBe(0);
    });

    it('takes a part\'s bounds with those it had, so nothing kept is left out of view', () => {
        const held = holdTile(buffers, tile(), undefined)!;
        const next = holdTile(buffers, tile({ keepMap: true, bounds: [0.5, -1, 2, 0.5], tiers: [null, tier(24), null] }), held)!;
        expect(next.tile.bounds).toEqual([0, -1, 2, 1]);
    });

    it('counts the bytes of a part with those kept', () => {
        const whole = partBytes(tile());
        expect(whole).toEqual({ map: 16, tiers: [40, 80, 120], pick: 128 });
        const part = partBytes(tile({ keepMap: true, tiers: [null, tier(24), null] }), whole);
        expect(part).toEqual({ map: 16, tiers: [40, 96, 120], pick: 128 });
        expect(totalBytes(part)).toBe(400);
    });

    it('lets go of a tile with nothing left in it', () => {
        const held = holdTile(buffers, tile(), undefined)!;
        expect(holdTile(buffers, tile({ segments: new Float32Array(), tiers: [tier(0), tier(0), tier(0)] }), held)).toBeNull();
        expect(alive.size).toBe(0);
    });

    it('leaves out a part of a tile that was let go: all of it is asked for later', () => {
        const cache = new TileCache<HeldTile<string>>(100, held => freeTile(buffers, held));
        setHeldTile(buffers, cache, tile(), 1);
        expect(cache.bytes).toBe(16 + 240 + 128);
        cache.trim(new Set());
        expect([cache.size, cache.isLetGo(7), alive.size]).toEqual([0, true, 0]);
        setHeldTile(buffers, cache, tile({ keepMap: true, tiers: [null, tier(24), null] }), 2);
        expect([cache.size, cache.isLetGo(7)]).toEqual([0, true]);
        setHeldTile(buffers, cache, tile(), 3);
        expect([cache.size, cache.isLetGo(7)]).toEqual([1, false]);
    });
});
