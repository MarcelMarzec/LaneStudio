/*
 * The engine's canvas: one canvas under iD's SVG drawing and above the imagery, drawn by the GPU (WebGPU, or WebGL2
 * where WebGPU is missing) from iD's projection whenever the map moves.
 *
 * Phase 0 of the rework draws the engine's copy of every way as a thin line, to check the plumbing: turn it on with
 * `engine=lines` in the address (`engine_gpu=webgl2` or `webgpu` to pick one) or `LaneStudio.engine.lines(true)`,
 * and compare it with iD's wireframe (W), whose lines should run down the middle of the engine's.
 */
import type { coreContext } from '../../core/context';
import { utilStringQs } from '../../util';
import { laneEngineConnection, type EngineTilesReply } from './bridge';
import type { GpuBackend, LineRenderer, LineStyle } from './gpu';
import { webGl2Lines } from './webgl2';
import { webGpuLines } from './webgpu';

export interface LaneEngineCanvasStats {
    /** the canvas is shown */
    on: boolean;
    backend: GpuBackend | null;
    /** the tiles and segments the GPU holds */
    tiles: number;
    segments: number;
    /** the tiles and segments in view in the last frame */
    drawnTiles: number;
    drawnSegments: number;
    frames: number;
    /** milliseconds the main thread spent on the last and slowest frames */
    lastFrameMs: number | null;
    slowestFrameMs: number | null;
    /** milliseconds the worker spent building the last tiles */
    meshMs: number | null;
    /** milliseconds from an edit in iD to the frame showing it */
    lastEditToFrameMs: number | null;
    /** why the canvas isn't drawing, if it isn't */
    error: string | null;
}

// a colour iD doesn't use, so the engine's lines stand out from iD's own
const STYLE: LineStyle = { width: 3, color: [0.85, 0.1, 0.8, 1] };
const NAMESPACE = 'lane-engine-canvas';

const fresh = (): LaneEngineCanvasStats => ({
    on: false, backend: null, tiles: 0, segments: 0, drawnTiles: 0, drawnSegments: 0, frames: 0, lastFrameMs: null,
    slowestFrameMs: null, meshMs: null, lastEditToFrameMs: null, error: null
});

let stats = fresh();
let contextRef: coreContext | null = null;
let canvas: HTMLCanvasElement | null = null;
let renderer: LineRenderer | null = null;
// each turn on or off is a new generation, so a renderer that finishes starting after being turned off is dropped
let generation = 0;
// segments per tile the GPU holds
const held = new Map<number, number>();
let scheduled = false;
let editSentAt: number | undefined;

/** The canvas's counts and timings */
export const laneEngineCanvasStats = (): LaneEngineCanvasStats => ({ ...stats });

/** iD's stretch of its layers while a gesture lasts, until it redraws them: x and y in pixels, and the scale */
function stretch(element: HTMLElement): [number, number, number] {
    const style = element.style.transform;
    const translate = /translate(?:3d)?\(\s*([-+\d.e]+)px,\s*([-+\d.e]+)px/.exec(style);
    const scale = /scale\(\s*([-+\d.e]+)/.exec(style);
    return [translate ? Number(translate[1]) : 0, translate ? Number(translate[2]) : 0, scale ? Number(scale[1]) : 1];
}

function frame() {
    scheduled = false;
    const context = contextRef;
    if (!context || !canvas || !renderer) return;
    const surface = context.container().select<HTMLElement>('.main-map > .supersurface').node();
    if (!surface) return;  // iD hasn't drawn the map yet: its first redraw schedules a frame
    // under iD's data (z-index 3 too, but before it) and above the imagery and overlays (z-index 1 and 2)
    if (canvas.parentNode !== surface) surface.insertBefore(canvas, surface.querySelector(':scope > .layer-data'));

    const [width, height] = context.map().dimensions();
    if (!width || !height) return;  // the map is hidden: nothing to draw until it is shown and moves
    const pixelRatio = window.devicePixelRatio || 1;
    const [deviceWidth, deviceHeight] = [Math.round(width * pixelRatio), Math.round(height * pixelRatio)];
    if (canvas.width !== deviceWidth || canvas.height !== deviceHeight) {
        canvas.width = deviceWidth;
        canvas.height = deviceHeight;
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
    }
    // the canvas is drawn for where the map is now, so it takes off the stretch iD gives its layers during a gesture
    const [x, y, scale] = stretch(surface);
    canvas.style.transform = x || y || scale !== 1 ? `translate3d(${-x / scale}px, ${-y / scale}px, 0) scale(${1 / scale})` : '';

    const t = context.projection.transform();
    const start = performance.now();
    const drawn = renderer.draw({ k: t.k, x: t.x, y: t.y, width, height, pixelRatio }, STYLE);
    const ms = performance.now() - start;
    Object.assign(stats, {
        drawnTiles: drawn.tiles, drawnSegments: drawn.segments, frames: stats.frames + 1, lastFrameMs: ms,
        slowestFrameMs: Math.max(stats.slowestFrameMs ?? 0, ms)
    });
    if (editSentAt !== undefined) {
        stats.lastEditToFrameMs = performance.now() - editSentAt;
        editSentAt = undefined;
    }
}

/**
 * Draws once the code running now has finished: after all of a gesture's or an edit's changes, and in the same frame
 * as iD's own (also when iD moves the map from an animation frame, where a new animation frame would come too late).
 */
function schedule() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(frame);
}

function receive(reply: EngineTilesReply, sentAt: number | undefined) {
    if (!renderer) return;
    for (const tile of reply.tiles) {
        renderer.setTile(tile);
        if (tile.segments.length) held.set(tile.key, tile.segments.length / 4);
        else held.delete(tile.key);
    }
    let segments = 0;
    for (const count of held.values()) segments += count;
    Object.assign(stats, { tiles: held.size, segments, meshMs: reply.meshMs });
    if (sentAt !== undefined) editSentAt = sentAt;
    schedule();
}

function stop() {
    const link = laneEngineConnection();
    if (stats.on && link) {
        link.send({ kind: 'lines', on: false });
        link.onTiles = null;
    }
    contextRef?.map().on(`move.${NAMESPACE}`, null).on(`drawn.${NAMESPACE}`, null);
    renderer?.destroy();
    canvas?.remove();
    renderer = null;
    canvas = null;
    held.clear();
    stats = fresh();
}

/**
 * Shows or hides the engine's lines. `prefer` picks WebGPU or WebGL2 rather than the best the browser has. Resolves
 * with the canvas's stats once it is drawing (or has failed to start).
 */
export async function laneEngineLines(on: boolean, prefer?: GpuBackend): Promise<LaneEngineCanvasStats> {
    const mine = ++generation;
    stop();
    const context = contextRef;
    const link = laneEngineConnection();
    if (!on || !context) return laneEngineCanvasStats();
    if (!link) {
        stats.error = 'the engine is not running';
        return laneEngineCanvasStats();
    }

    const element = document.createElement('canvas');
    element.className = NAMESPACE;
    Object.assign(element.style, { position: 'absolute', left: '0', top: '0', zIndex: '3', pointerEvents: 'none', transformOrigin: '0 0' });
    let made: LineRenderer | null = null;
    try {
        if (prefer !== 'webgl2') made = await webGpuLines(element).catch(() => null);
        if (!made && prefer !== 'webgpu') made = webGl2Lines(element);
    } catch (error) {
        stats.error = `the GPU did not start: ${error}`;
    }
    if (mine !== generation) {
        made?.destroy();  // turned off or on again meanwhile
        return laneEngineCanvasStats();
    }
    if (!made) {
        stats.error ??= prefer ? `this browser has no ${prefer}` : 'this browser has neither WebGPU nor WebGL2';
        console.warn(`Lane Studio's engine: ${stats.error}`);
        return laneEngineCanvasStats();
    }

    canvas = element;
    renderer = made;
    Object.assign(stats, { on: true, backend: made.backend });
    link.onTiles = receive;
    link.send({ kind: 'lines', on: true });
    context.map().on(`move.${NAMESPACE}`, schedule).on(`drawn.${NAMESPACE}`, schedule);
    schedule();
    return laneEngineCanvasStats();
}

/** Sets the canvas up for this context, and shows the engine's lines when the address asks for them */
export function laneEngineCanvas(context: coreContext) {
    contextRef = context;
    const q = utilStringQs(window.location.hash);
    if (q.engine === 'lines') {
        const prefer = q.engine_gpu === 'webgl2' || q.engine_gpu === 'webgpu' ? q.engine_gpu : undefined;
        laneEngineLines(true, prefer).catch(error => console.warn(`Lane Studio's engine: ${error}`));
    }
}
