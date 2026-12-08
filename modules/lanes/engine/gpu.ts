/*
 * The GPU renderer's common ground: what is drawn (tiles of lines from the engine) and from where (iD's projection).
 * WebGPU (webgpu.ts) and WebGL2 (webgl2.ts) draw the same shader, engine/shaders/lines.wgsl, translated for WebGL2
 * when the engine is built; canvas.ts picks one.
 */
import type { EngineTile } from './protocol';

/** what the map shows: iD's projection and the canvas */
export interface LineView {
    /** iD's projection, `projection.transform()`: CSS pixels per radian of Web Mercator, and the translation */
    k: number;
    x: number;
    y: number;
    /** the canvas in CSS pixels, and device pixels per CSS pixel */
    width: number;
    height: number;
    pixelRatio: number;
}

export interface LineStyle {
    /** in CSS pixels */
    width: number;
    /** red, green, blue and alpha from 0 to 1, premultiplied by alpha */
    color: [number, number, number, number];
}

export type GpuBackend = 'webgpu' | 'webgl2';

export interface LineRenderer {
    readonly backend: GpuBackend;
    /** adds, replaces or (with no segments) removes a tile */
    setTile(tile: EngineTile): void;
    /** draws the tiles in view, clearing the canvas first */
    draw(view: LineView, style: LineStyle): { tiles: number; segments: number };
    /** frees the GPU's memory; the canvas is the caller's to remove */
    destroy(): void;
}

/** where a tile is, without its lines: what the renderers keep once the lines are on the GPU */
export type TileArea = Pick<EngineTile, 'key' | 'origin' | 'bounds'>;

/** a tile's area, with its lines left behind */
export const tileArea = ({ key, origin, bounds }: TileArea): TileArea => ({ key, origin, bounds });

/** the uniforms of one draw, as `struct Draw` in lines.wgsl lays them out: 12 floats, 48 bytes */
export const DRAW_FLOATS = 12;

/** A tile on screen: where its corner is, in CSS pixels */
export interface PlacedTile<T> {
    entry: T;
    origin: [number, number];
}

/**
 * The tiles whose lines can be seen, with their corners placed on screen. The corner is placed in 64-bit floats here,
 * so the GPU only adds the tile's own small coordinates to it.
 */
export function placeTiles<T extends { tile: TileArea }>(tiles: Iterable<T>, view: LineView, margin: number): PlacedTile<T>[] {
    const placed: PlacedTile<T>[] = [];
    for (const entry of tiles) {
        const { origin: [ox, oy], bounds: [minX, minY, maxX, maxY] } = entry.tile;
        const x = ox * view.k + view.x;
        const y = view.y - oy * view.k;
        // y grows northwards in Web Mercator and downwards on screen
        if (x + maxX * view.k < -margin || x + minX * view.k > view.width + margin) continue;
        if (y - minY * view.k < -margin || y - maxY * view.k > view.height + margin) continue;
        placed.push({ entry, origin: [x, y] });
    }
    return placed;
}

/** writes one draw's uniforms at `offset` (in floats) */
export function writeDraw(out: Float32Array, offset: number, origin: [number, number], view: LineView, style: LineStyle) {
    out.set([origin[0], origin[1], view.k, style.width, view.width, view.height, view.pixelRatio, 0, ...style.color], offset);
}
