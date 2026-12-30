/*
 * The tiles to mesh and send again, those the map shows first. A mode's colours, a label setting or the time may change
 * every tile the engine holds: meshed all at once, the map would wait for places far out of view.
 *
 * Used by the worker (engine/worker.ts), which sends what is in view at once and the rest a few at a time, taking the
 * requests that come meanwhile between them.
 */

/** What the map shows, in iD's Web Mercator (radians, y growing northwards): min x, min y, max x, max y */
export type ViewBox = [number, number, number, number];

/** a tile's size in iD's Web Mercator: the engine's tiles are zoom 14's (engine/crates/lane_engine/src/tiles.rs) */
export const TILE_SIZE = 2 * Math.PI / 2 ** 14;

/** a tile counts as in view this far outside it, in tiles: a way is drawn with the tile it starts in, and may run on */
const REACH = 0.5;

export class TileQueue {
    private waiting = new Set<number>();
    /** what the map shows; until the page says, every tile counts as in view */
    view: ViewBox | null = null;

    /** `originOf`: a tile's north-west corner in iD's Web Mercator */
    constructor(private originOf: (key: number) => ArrayLike<number>) {}

    get size() {
        return this.waiting.size;
    }

    add(keys: ArrayLike<number>) {
        for (let i = 0; i < keys.length; i++) this.waiting.add(keys[i]);
    }

    /** takes tiles off the queue: they are sent another way */
    remove(keys: ArrayLike<number>) {
        for (let i = 0; i < keys.length; i++) this.waiting.delete(keys[i]);
    }

    clear() {
        this.waiting.clear();
    }

    has(key: number) {
        return this.waiting.has(key);
    }

    /** those of some tiles that are in view, the nearest its middle first */
    inView(keys: Iterable<number>): number[] {
        return this.nearestFirst(keys).filter(([, away]) => away <= REACH * TILE_SIZE).map(([key]) => key);
    }

    /** takes the tiles in view, the nearest its middle first */
    takeInView(): number[] {
        const keys = this.inView(this.waiting);
        this.remove(keys);
        return keys;
    }

    /** takes the tile nearest the view, or nothing once the queue is empty */
    takeNext(): number | undefined {
        const nearest = this.nearestFirst(this.waiting)[0];
        if (!nearest) return undefined;
        this.waiting.delete(nearest[0]);
        return nearest[0];
    }

    /** tiles with how far each is outside the view: the nearest first, those in view by their middles */
    private nearestFirst(keys: Iterable<number>): [key: number, away: number][] {
        const view = this.view;
        if (!view) return Array.from(keys, key => [key, 0]);
        const [minX, minY, maxX, maxY] = view;
        const middle = [(minX + maxX) / 2, (minY + maxY) / 2];
        return Array.from(keys, (key): [number, number, number] => {
            const { 0: x, 1: y } = this.originOf(key);
            const away = Math.max(minX - (x + TILE_SIZE), x - maxX, minY - y, y - TILE_SIZE - maxY, 0);
            return [key, away, Math.hypot(x + TILE_SIZE / 2 - middle[0], y - TILE_SIZE / 2 - middle[1])];
        }).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(([key, away]) => [key, away]);
    }
}
