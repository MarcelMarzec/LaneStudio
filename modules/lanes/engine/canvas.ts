/*
 * The engine's canvas: one canvas under iD's SVG drawing and above the imagery, drawn by the GPU (WebGPU, or WebGL2
 * where WebGPU is missing) from iD's projection whenever the map moves.
 *
 * It shows one layer at a time:
 * - `lines` (phase 0): the engine's copy of every way as a thin line, to check the plumbing; compare it with iD's
 *   wireframe (W), whose lines should run down the middle of the engine's.
 * - `lanes` (step 2d): the lane layer, each road's lanes as the engine lays them, by zoom tier, from zoom 16, over
 *   iD's areas in iD's look (step 7a), outlined, partly or fully filled as iD's area fill setting says.
 * The lane layer is shown from the start. `engine=lines` in the address shows the other, `engine=off` neither (the old
 * drawing, until step 10b takes it out), and `engine_gpu=webgl2` or `webgpu` picks a GPU; so do
 * `LaneStudio.engine.lines(true)` and `LaneStudio.engine.lanes(true)`. `LaneStudio.engine.pick(x, y)` names the lane
 * under a point of the map.
 */
import type { coreContext } from '../../core/context';
import { t } from '../../core/localizer';
import type { OsmEntity } from '../../osm';
import { svgPick, type PickContext, type PickResult } from '../../svg/pick';
import { defaultSurfaceOpacity, laneSettings } from '../core/lane_settings';
import { isDrawnSurface } from '../model/street_features';
import { utilStringQs } from '../../util';
import { laneEngineConnection, laneEngineOnFailed, type EngineTilesReply } from './bridge';
import { DEFAULT_BUDGET_BYTES, hiddenRules, surfaceFade, tierAt, zoomOf, type AreaFill, type GpuBackend, type LabelPointer, type LineRenderer, type LineStyle, type LineView, type Picked, type PickedLane } from './gpu';
import { onLabelPicture } from './id_labels';
import type { EngineLayer } from './protocol';
import { mapPatternNames, mapPatterns, patternAtlas } from './patterns';
import { restartAfter } from './recover';
import { Sprites } from './sprites';
import { TILE_SIZE, type ViewBox } from './tile_queue';
import { webGl2Lines } from './webgl2';
import { webGpuLines } from './webgpu';

export interface LaneEngineCanvasStats {
    /** the canvas is shown, and the layer it shows */
    on: boolean;
    layer: EngineLayer | null;
    backend: GpuBackend | null;
    /** the tiles, segments and triangles the GPU holds, and the bytes they take (the cache's budget limits them) */
    tiles: number;
    segments: number;
    triangles: number;
    bytes: number;
    /** tiles the cache let go and asked the engine for again, as they came back into view */
    refetched: number;
    /** the tiles, segments and triangles in view in the last frame */
    drawnTiles: number;
    drawnSegments: number;
    drawnTriangles: number;
    frames: number;
    /** milliseconds the main thread spent on the last and slowest frames */
    lastFrameMs: number | null;
    slowestFrameMs: number | null;
    /** milliseconds the worker spent building the last tiles */
    meshMs: number | null;
    /** milliseconds from an edit in iD to the frame showing it */
    lastEditToFrameMs: number | null;
    /** how many times the GPU stopped drawing and was started again (recover.ts) */
    restarts: number;
    /** why the canvas isn't drawing, if it isn't */
    error: string | null;
}

// a colour iD doesn't use, so the engine's lines stand out from iD's own
const STYLE: LineStyle = { width: 3, color: [0.85, 0.1, 0.8, 1] };
const NAMESPACE = 'lane-engine-canvas';
// on iD's container while the canvas draws iD's areas (css-lanes/20_lanes_layer.css hides iD's own)
const MAP_CLASS = 'lanes-engine-map';

const fresh = (): LaneEngineCanvasStats => ({
    on: false, layer: null, backend: null, tiles: 0, segments: 0, triangles: 0, bytes: 0, refetched: 0, drawnTiles: 0,
    drawnSegments: 0, drawnTriangles: 0, frames: 0, lastFrameMs: null, slowestFrameMs: null, meshMs: null,
    lastEditToFrameMs: null, restarts: 0, error: null
});

let stats = fresh();
let contextRef: coreContext | null = null;
let canvas: HTMLCanvasElement | null = null;
let renderer: LineRenderer | null = null;
// each turn on or off is a new generation, so a renderer that finishes starting after being turned off is dropped
let generation = 0;
let scheduled = false;
// the GPU asked for in the address or by the caller, and when it failed since the canvas was turned on
let asked: GpuBackend | undefined;
let failures: number[] = [];
let restartTimer = 0;
// guess shading: guessed lanes drawn in amber
let shade = false;
// iD's map alone, without the lane layer's own drawing (golden screenshots against iD)
let mapOnly = false;
let pointerTimer = 0;
let fadeFrame = 0;
let waitTimer = 0;
/** how soon a label whose icon's sheet was still loading is tried again */
const ICON_RETRY_MS = 250;
// iD's labels on the canvas (off for golden screenshots, whose iD side hides its own)
let labels = true;
// iD's own SVG of the map kept under the canvas, hidden (golden screenshots show it); else iD makes none (step 7h)
let keepSvg = false;
// Compare: where the divider is, as a share of the map's width (today's drawing left of it, the engine's right)
let compareAt: number | null = null;
let divider: HTMLDivElement | null = null;
let editSentAt: number | undefined;
// the layer asked for, from when it is asked for (its renderer takes a moment to start) until it is turned off or fails
let wanted: EngineLayer | null = null;
let drawing = false;
const drawingListeners = new Map<string,() => void>();

/**
 * Whether the engine's lane layer is what draws the lanes: on, or starting, and not beside today's drawing in Compare.
 * Today's drawing then needs no working out.
 */
export const laneEngineDrawsLanes = () => wanted === 'lanes' && compareAt === null;

/** Calls `listener` (one per `name`) when the engine starts or stops drawing the lanes (`laneEngineDrawsLanes`) */
export function laneEngineOnDrawing(name: string, listener: () => void) {
    drawingListeners.set(name, listener);
}

function drawingChanged() {
    if (drawing === laneEngineDrawsLanes()) return;
    drawing = !drawing;
    for (const listener of drawingListeners.values()) listener();
}

/** The canvas's counts and timings */
export const laneEngineCanvasStats = (): LaneEngineCanvasStats => ({ ...stats });

/** iD's stretch of its layers while a gesture lasts, until it redraws them: x and y in pixels, and the scale */
function stretch(element: HTMLElement): [number, number, number] {
    const style = element.style.transform;
    const translate = /translate(?:3d)?\(\s*([-+\d.e]+)px,\s*([-+\d.e]+)px/.exec(style);
    const scale = /scale\(\s*([-+\d.e]+)/.exec(style);
    return [translate ? Number(translate[1]) : 0, translate ? Number(translate[2]) : 0, scale ? Number(scale[1]) : 1];
}

/** what the map shows now: iD's projection and the map's size */
function viewOf(context: coreContext) {
    const t = context.projection.transform();
    const [width, height] = context.map().dimensions();
    return { k: t.k, x: t.x, y: t.y, width, height, pixelRatio: window.devicePixelRatio || 1 };
}

/** the view last sent to the worker, to a quarter of a tile */
let sentView = '';

/** Tells the worker what the map shows, once it has moved by about a quarter of a tile, so it sends those tiles first */
function sendView(view: LineView) {
    const box: ViewBox = [-view.x / view.k, (view.y - view.height) / view.k, (view.width - view.x) / view.k, view.y / view.k];
    const tier = tierAt(zoomOf(view.k));
    const place = [...box.map(edge => Math.round(edge / TILE_SIZE * 4)), tier].join();
    if (place === sentView) return;
    sentView = place;
    laneEngineConnection()?.send({ kind: 'view', box, tier });
}

/** whether iD's map is at its low zoom, as iD's map works it out for its surface's `low-zoom` class: at or below zoom
 *  17 near the poles' side of 60° and 18.5 at the equator, in between in proportion */
function isLowZoom(context: coreContext): boolean {
    const lat = Math.min(60, Math.abs(context.map().center()[1]));
    return context.map().zoom() <= 18.5 - 1.5 * lat / 60;
}

/** the renderer iD's fill patterns were loaded for */
let patternsFor: LineRenderer | null = null;

/**
 * Loads iD's fill patterns for a renderer once iD has drawn them (with its map, after the canvas may have started):
 * their pictures to the renderer, then their names to the engine, which numbers each area's pattern by them
 */
function loadPatterns(made: LineRenderer) {
    if (patternsFor === made) return;
    const patterns = mapPatterns();
    if (!patterns.length) return;
    patternsFor = made;
    patternAtlas(patterns)
        .then(atlas => {
            if (renderer !== made) return;
            made.setPatterns(atlas);
            laneEngineConnection()?.send({ kind: 'patterns', names: mapPatternNames(patterns) });
        })
        .catch(error => console.warn(`Lane Studio's engine: iD's patterns did not load: ${error}`));
}

/** iD's pins, cones and icons for the renderer, drawn as they are numbered */
let sprites: { renderer: LineRenderer; atlas: Sprites } | null = null;

/**
 * Draws the sprites numbered since the last frame (icons of nodes the engine has just been sent; an icon whose sheet
 * hasn't loaded is tried again), then hands the atlas to the renderer and draws the map again
 */
function loadSprites(made: LineRenderer, pixelRatio: number) {
    if (sprites?.renderer !== made || sprites.atlas.pixelRatio !== pixelRatio) sprites = { renderer: made, atlas: new Sprites(pixelRatio) };
    const atlas = sprites.atlas;
    if (!atlas.pending) return;
    atlas.update()
        .then(drawn => {
            if (renderer !== made || sprites?.atlas !== atlas) return;
            if (drawn) {
                made.setSprites(drawn);
                schedule();
            } else if (atlas.pending) {
                // (iD's sprite sheets still loading: try again shortly)
                setTimeout(schedule, 500);
            }
        })
        .catch(error => console.warn(`Lane Studio's engine: iD's icons did not draw: ${error}`));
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

    loadPatterns(renderer);
    loadSprites(renderer, pixelRatio);
    applyCompare(context, width);
    // iD's areas are the canvas's in the lane layer: iD's own are kept for picking but not shown (except left of
    // Compare's divider, which shows today's drawing)
    const showsMap = stats.layer === 'lanes' && compareAt === null;
    context.container().classed(MAP_CLASS, showsMap);
    pickFor(context, showsMap);
    const start = performance.now();
    const fill = context.map().activeAreaFill() as AreaFill;
    const view = viewOf(context);
    sendView(view);
    const style: LineStyle = {
        ...STYLE, shade, fill, mapOnly, labels, fade: surfaceFade(laneSettings(context).surfaceOpacity(), defaultSurfaceOpacity), hiddenRules: hiddenRules(context.features().hidden()), lowZoom: isLowZoom(context),
        labelPointer: labelPointer(context)
    };
    const drawn = attempt(renderer, made => made.draw(view, style));
    if (!drawn) return;
    const ms = performance.now() - start;
    // tiles the cache let go and the view needs again
    if (drawn.wanted.length) {
        laneEngineConnection()?.send({ kind: 'tiles', keys: drawn.wanted });
        stats.refetched += drawn.wanted.length;
    }
    Object.assign(stats, renderer.held(), {
        drawnTiles: drawn.tiles, drawnSegments: drawn.segments, drawnTriangles: drawn.triangles, frames: stats.frames + 1,
        lastFrameMs: ms, slowestFrameMs: Math.max(stats.slowestFrameMs ?? 0, ms)
    });
    if (editSentAt !== undefined) {
        stats.lastEditToFrameMs = performance.now() - editSentAt;
        editSentAt = undefined;
    }
    // labels fading in or out: draw again next frame until they are done (asked for once, however many times the map was
    // drawn in this one: each asking for another, a map drawn as the pointer moves would be drawn more and more)
    if (drawn.fading && !fadeFrame) {
        fadeFrame = requestAnimationFrame(() => {
            fadeFrame = 0;
            schedule();
        });
    } else if (drawn.waiting && !waitTimer) {
        waitTimer = window.setTimeout(() => {
            waitTimer = 0;
            schedule();
        }, ICON_RETRY_MS);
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
    attempt(renderer, made => reply.tiles.forEach(tile => made.setTile(tile)));
    if (!renderer) return;
    Object.assign(stats, renderer.held(), { meshMs: reply.meshMs });
    if (sentAt !== undefined) editSentAt = sentAt;
    schedule();
}

function stop() {
    const link = laneEngineConnection();
    if (stats.on && link) {
        link.send({ kind: 'layer', layer: null });
        link.onTiles = null;
    }
    contextRef?.map().on(`move.${NAMESPACE}`, null).on(`drawn.${NAMESPACE}`, null);
    contextRef?.container().on(`pointermove.${NAMESPACE}`, null);
    contextRef?.on(`enter.${NAMESPACE}`, null);
    if (contextRef) laneSettings(contextRef).on(`change.${NAMESPACE}`, null);
    contextRef?.container().classed(MAP_CLASS, false);
    if (contextRef) pickFor(contextRef, false);
    if (compareAt !== null && contextRef) {
        compareAt = null;
        divider?.remove();
        divider = null;
        applyCompare(contextRef, 0);
    }
    window.clearTimeout(restartTimer);
    failures = [];
    dropRenderer();
    stats = fresh();
}

function dropRenderer() {
    const was = renderer;
    renderer = null;
    was?.destroy();
    canvas?.remove();
    canvas = null;
}

/** Does something with the renderer; one that throws is of no more use, so a new one is started */
function attempt<T>(made: LineRenderer, act: (made: LineRenderer) => T): T | null {
    try {
        return act(made);
    } catch (error) {
        failed(made, `drawing stopped: ${error}`);
        return null;
    }
}

/** A renderer's GPU stopped drawing: its picture, which no longer moves with the map, goes, and a new one is started */
function failed(made: LineRenderer, why: string) {
    if (renderer !== made) return;
    console.warn(`Lane Studio's engine: ${why}`);
    dropRenderer();
    startAgain();
}

/** Starts a renderer in place of the one that failed, or after too many failures leaves the lanes to today's drawing */
function startAgain() {
    failures.push(performance.now());
    const next = restartAfter(failures, asked);
    if (!next) {
        const error = 'the GPU keeps failing';
        laneEngineLayer(null)
            .then(() => { stats.error = error; })
            .catch(() => {});
        console.warn(`Lane Studio's engine: ${error}`);
        return;
    }
    const mine = generation;
    restartTimer = window.setTimeout(async () => {
        const started = await startRenderer(next.prefer);
        if (mine !== generation) {
            started?.made.destroy();  // turned off or on again meanwhile
        } else if (started) {
            stats.restarts++;
            useRenderer(started);
        } else {
            startAgain();
        }
    }, next.wait);
}

interface Started { element: HTMLCanvasElement; made: LineRenderer }

/** A new canvas and its renderer, by `prefer` or the best the browser has; null where none starts (`stats.error` says why, if it is known) */
async function startRenderer(prefer: GpuBackend | undefined): Promise<Started | null> {
    const element = document.createElement('canvas');
    element.className = NAMESPACE;
    Object.assign(element.style, { position: 'absolute', left: '0', top: '0', zIndex: '3', pointerEvents: 'none', transformOrigin: '0 0' });
    let made: LineRenderer | null = null;
    const onFailed = (why: string) => { if (made) failed(made, why); };
    try {
        const budget = budgetBytes();
        if (prefer !== 'webgl2') made = await webGpuLines(element, budget, onFailed).catch(() => null);
        if (!made && prefer !== 'webgpu') made = webGl2Lines(element, budget, onFailed);
    } catch (error) {
        stats.error = `the GPU did not start: ${error}`;
    }
    return made && { element, made };
}

/** Draws with a renderer from now on: the engine sends it every tile, those in view first */
function useRenderer({ element, made }: Started) {
    canvas = element;
    renderer = made;
    stats.backend = made.backend;
    stats.error = null;
    sentView = '';
    if (contextRef) sendView(viewOf(contextRef));
    laneEngineConnection()?.send({ kind: 'layer', layer: stats.layer });
    schedule();
}

/**
 * Shows a layer on the canvas, or (with null) hides it. `prefer` picks WebGPU or WebGL2 rather than the best the
 * browser has. Resolves with the canvas's stats once it is drawing (or has failed to start).
 */
export async function laneEngineLayer(layer: EngineLayer | null, prefer?: GpuBackend): Promise<LaneEngineCanvasStats> {
    const on = layer !== null;
    const mine = ++generation;
    stop();
    const context = contextRef;
    const link = laneEngineConnection();
    wanted = link && context ? layer : null;
    drawingChanged();
    if (!on || !context) return laneEngineCanvasStats();
    if (!link) {
        stats.error = 'the engine is not running';
        return laneEngineCanvasStats();
    }

    asked = prefer;
    const started = await startRenderer(prefer);
    if (mine !== generation) {
        started?.made.destroy();  // turned off or on again meanwhile
        return laneEngineCanvasStats();
    }
    if (!started) {
        stats.error ??= prefer ? `this browser has no ${prefer}` : 'this browser has neither WebGPU nor WebGL2';
        console.warn(`Lane Studio's engine: ${stats.error}`);
        wanted = null;
        drawingChanged();
        return laneEngineCanvasStats();
    }

    Object.assign(stats, { on: true, layer });
    link.onTiles = receive;
    // an area's icon is drawn once its picture has loaded
    onLabelPicture(schedule);
    useRenderer(started);
    context.map().on(`move.${NAMESPACE}`, schedule).on(`drawn.${NAMESPACE}`, schedule);
    // outside browse mode, labels near the pointer are hidden: drawn again as it moves, at most every 100 ms as iD does
    context.container().on(`pointermove.${NAMESPACE}`, () => {
        if (context.mode()?.id === 'browse' || pointerTimer) return;
        pointerTimer = window.setTimeout(() => { pointerTimer = 0; schedule(); }, 100);
    });
    context.on(`enter.${NAMESPACE}`, schedule);
    laneSettings(context).on(`change.${NAMESPACE}`, schedule);
    schedule();
    return laneEngineCanvasStats();
}

/** The tile cache's budget: `engine_budget` in the address, in MB, or the plan's 300 MB */
function budgetBytes(): number {
    const mb = Number(utilStringQs(window.location.hash).engine_budget);
    return Number.isFinite(mb) && mb > 0 ? mb * 1024 * 1024 : DEFAULT_BUDGET_BYTES;
}

/** Shows or hides the engine's copy of the ways */
export const laneEngineLines = (on: boolean, prefer?: GpuBackend) => laneEngineLayer(on ? 'lines' : null, prefer);

/** Shows or hides the lane layer */
export const laneEngineLanes = (on: boolean, prefer?: GpuBackend) => laneEngineLayer(on ? 'lanes' : null, prefer);

/** Shades guessed lanes in amber, or stops */
export function laneEngineShade(on: boolean) {
    shade = on;
    schedule();
}

export const laneEngineShading = () => shade;

/** Draws iD's map alone on the canvas, leaving the lane layer's own drawing out, or both again */
export function laneEngineMapOnly(on: boolean) {
    mapOnly = on;
    laneEngineConnection()?.send({ kind: 'plain', plain: on });
    schedule();
}

/** Draws iD's labels on the canvas, or leaves them out */
export function laneEngineLabels(on: boolean) {
    labels = on;
    schedule();
}

/** Clips today's drawing (iD's SVG, Lane Studio's lanes in it) to the left of the divider and the canvas to its right */
function applyCompare(context: coreContext, width: number) {
    const svg = context.surface()?.node() as SVGSVGElement | null;
    if (compareAt === null) {
        if (svg) svg.style.clipPath = '';
        if (canvas) canvas.style.clipPath = '';
        return;
    }
    const x = Math.round(compareAt * width);
    if (svg) svg.style.clipPath = `inset(0 ${width - x}px 0 0)`;
    if (canvas) canvas.style.clipPath = `inset(0 0 0 ${x}px)`;
    if (divider) divider.style.left = `${x}px`;
}

/**
 * Compare: a divider across the map, today's drawing on its left and the engine's lane layer on its right; drag it
 * (or use the arrow keys on it) to swipe between them. Turns the lane layer on if it isn't.
 */
export async function laneEngineCompare(on: boolean): Promise<void> {
    const context = contextRef;
    if (!context) return;
    divider?.remove();
    divider = null;
    compareAt = null;
    if (on) {
        if (stats.layer !== 'lanes') await laneEngineLanes(true);
        const map = context.container().select<HTMLElement>('.main-map').node();
        if (!map) return;
        compareAt = 0.5;
        drawingChanged();
        const handle = document.createElement('div');
        handle.className = 'lanes-compare-divider';
        handle.tabIndex = 0;
        handle.setAttribute('role', 'separator');
        handle.setAttribute('aria-orientation', 'vertical');
        handle.setAttribute('aria-label', t('_lanes.why.compare_divider'));
        const move = (fraction: number) => {
            compareAt = Math.min(1, Math.max(0, fraction));
            handle.setAttribute('aria-valuenow', String(Math.round(compareAt * 100)));
            schedule();
        };
        handle.addEventListener('pointerdown', down => {
            down.preventDefault();
            down.stopPropagation();
            handle.setPointerCapture(down.pointerId);
            const box = map.getBoundingClientRect();
            const drag = (event: PointerEvent) => move((event.clientX - box.left) / box.width);
            const up = () => {
                handle.removeEventListener('pointermove', drag);
                handle.removeEventListener('pointerup', up);
            };
            handle.addEventListener('pointermove', drag);
            handle.addEventListener('pointerup', up);
        });
        handle.addEventListener('keydown', event => {
            const step = event.shiftKey ? 0.1 : 0.02;
            if (event.key === 'ArrowLeft') move((compareAt ?? 0.5) - step);
            else if (event.key === 'ArrowRight') move((compareAt ?? 0.5) + step);
            else return;
            event.preventDefault();
            event.stopPropagation();
        });
        map.appendChild(handle);
        divider = handle;
        move(visibleMiddle(context, map));
    }
    schedule();
    if (!on) {
        applyCompare(context, context.map().dimensions()[0]);
        drawingChanged();
    }
}

export const laneEngineComparing = () => compareAt !== null;

/** the middle of the map left uncovered by an open pane (the Why pane, say), as a share of the map's width */
function visibleMiddle(context: coreContext, map: HTMLElement): number {
    const box = map.getBoundingClientRect();
    if (!box.width) return 0.5;
    const pane = context.container().select<HTMLElement>('.map-pane.shown').node()?.getBoundingClientRect();
    const right = pane && pane.width && pane.left > box.left ? Math.min(box.right, pane.left) : box.right;
    return (right - box.left) / 2 / box.width;
}

/**
 * Where the pointer is, outside browse mode, and whose labels go near it (iD's `filterLabels`): any feature's, but in
 * select mode only a selected line's (to reach its midpoints), and never a selected point's or area's
 */
function labelPointer(context: coreContext): LabelPointer | null {
    const mode = context.mode();
    const mouse = context.map().mouse();
    if (!mode || mode.id === 'browse' || !mouse) return null;
    const graph = context.graph();
    const selected: string[] = (mode as { selectedIDs?: () => string[] }).selectedIDs?.() ?? [];
    const isLine = (id: string) => (graph.hasEntity(id as OsmEntity['id'])?.geometry(graph) as string | undefined) === 'line';
    return {
        x: mouse[0],
        y: mouse[1],
        hides: id => !(mode.id === 'select' && !(selected.includes(id) && isLine(id))) && !(selected.includes(id) && !isLine(id))
    };
}

/** the modes in which iD's area fills take clicks (css/70_fills.css) */
const FILL_MODES = new Set(['browse', 'select', 'select-data', 'select-error', 'select-note']);

/** how iD's pick step sees the map, the pointer and the settings that decide what takes it */
function pickContext(context: coreContext): PickContext {
    const container = context.container();
    return {
        projection: loc => context.projection(loc) as [number, number],
        transform: () => context.projection.transform(),
        mouse: event => context.map().mouse(event) as [number, number] | null,
        dimensions: () => context.map().dimensions() as [number, number],
        clipExtent: () => context.projection.clipExtent() as [[number, number], [number, number]],
        pointer: () => container.attr('pointer') || 'mouse',
        fill: () => context.map().activeAreaFill() as AreaFill,
        fillsClickable: () => FILL_MODES.has(context.mode()?.id),
        // (a mode's pick acts on lanes, so iD's touch targets step aside: css-lanes/20_lanes_layer.css)
        touchAllowed: () => !container.classed('lanes-applying'),
        // (Lane Studio leaves places' fills out)
        // (where lanes are drawn, the areas the lane layer fills are selected anywhere on them)
        fillAllowed: (entity, classes) => !classes.split(' ').includes('tag-place') &&
            (context.surface().classed('lanes-visible') && isDrawnSurface(entity.tags) ? 'whole' : true),
        drawn: ([x, y]) => laneEngineDatum(context, x, y),
        pictured: ([x, y]) => laneEnginePicture(context, x, y)
    };
}

/**
 * Turns iD's pick step on while the canvas shows iD's map (svg/pick.ts): iD's drawing files its targets and fills, and
 * its behaviours ask it what is under the pointer. iD's map is drawn again in full to file them all.
 */
function pickFor(context: coreContext, on: boolean) {
    if (on === svgPick.enabled && on === svgPick.active && (!on || svgPick.drawless === !keepSvg)) return;
    if (!on) {
        const drawless = svgPick.drawless;
        svgPick.activate(false);
        svgPick.enable(null);
        svgPick.setDrawless(false);
        // (iD's SVG made again in full: today's drawing, or Compare's left of its divider)
        if (drawless) context.map().pan([0, 0]);
        return;
    }
    svgPick.enable(pickContext(context));
    svgPick.activate(true);
    // iD makes no SVG for what the canvas draws, only its highlights (svg/pick.ts `drawless`)
    svgPick.setDrawless(!keepSvg);
    // (iD's touch targets are drawn afresh, so the pick step stacks them as the SVG does)
    context.surface().selectAll('.layer-touch:not(.markers) *').remove();
    context.map().pan([0, 0]);
}

/**
 * Keeps iD's own SVG of the map under the canvas (hidden, as the golden screenshots compare it), or makes none of it
 * but the hover's and selection's highlights (the default)
 */
export function laneEngineKeepSvg(on: boolean) {
    keepSvg = on;
    if (contextRef && svgPick.active) {
        svgPick.setDrawless(!on);
        contextRef.surface().selectAll('.layer-touch:not(.markers) *').remove();
        contextRef.map().pan([0, 0]);
    }
}

/** What iD's pick step finds at a point of the map (CSS pixels from its top left): the datum and its classes */
export function laneEngineMapPick(x: number, y: number) {
    if (!contextRef || !svgPick.enabled) return null;
    return svgPick.at([x, y]);
}

/** The lane under a point of the map (CSS pixels from its top left), as the lane layer last drew it */
export function laneEnginePick(x: number, y: number): PickedLane | null {
    const picked = laneEnginePickDrawn(x, y);
    return picked?.kind === 'lane' ? { way: picked.way, ref: picked.ref, from: picked.from, to: picked.to } : null;
}

/** What the lane layer last drew under a point of the map: a lane, a shoulder, or a turning head or mini-roundabout's node */
export function laneEnginePickDrawn(x: number, y: number): Picked | null {
    return renderer && contextRef && stats.layer === 'lanes' ? renderer.pick(viewOf(contextRef), x, y) : null;
}

/** What the pick step finds on the lane layer (`PickContext.drawn`): the feature a click selects, and what is there */
export interface DrawnDatum { properties: { entity: OsmEntity }; drawn: Picked }

/** What the lane layer draws under a point of the map, once lanes are drawn at this zoom, as the pick step's datum */
function laneEngineDatum(context: coreContext, x: number, y: number): DrawnDatum | null {
    // (a mode's pick that acts on a lane takes only the lanes, as its touch targets step aside)
    if (!context.surface().classed('lanes-visible')) return null;
    const drawn = laneEnginePickDrawn(x, y);
    if (!drawn || (drawn.kind !== 'lane' && context.container().classed('lanes-applying'))) return null;
    const entity = context.hasEntity((drawn.kind === 'node' ? drawn.node : drawn.way) as OsmEntity['id']);
    return entity ? { properties: { entity }, drawn } : null;
}

/** The node whose picture is under a point of the map: one of its own acts as iD's pin, one on a road as what is drawn there */
function laneEnginePicture(context: coreContext, x: number, y: number): PickResult | null {
    if (!PICTURE_MODES.has(context.mode()?.id) || context.container().classed('lanes-applying')) return null;
    const drawn = laneEnginePickDrawn(x, y);
    if (drawn?.kind !== 'node' || !drawn.picture) return null;
    const entity = context.hasEntity(drawn.node as OsmEntity['id']);
    if (!entity) return null;
    const datum: DrawnDatum = { properties: { entity }, drawn };
    return entity.geometry(context.graph()) === 'point'
        ? { datum: entity, classes: `node point target ${entity.id}`, rank: 'touch', group: 'points' }
        : { datum, classes: '', rank: 'drawn', group: 'drawn' };
}

/** the modes a click on a picture selects in: while drawing or dragging, what lies under it is meant */
const PICTURE_MODES = new Set(['browse', 'select', 'select-data']);

/** The layer the address asks for: the lane layer unless it names the other or `engine=off` */
export function layerFromAddress(hash: string): EngineLayer | null {
    const { engine } = utilStringQs(hash);
    return engine === 'off' ? null : engine === 'lines' ? 'lines' : 'lanes';
}

/** Sets the canvas up for this context, and shows the lane layer, or what the address asks for in its place */
export function laneEngineCanvas(context: coreContext) {
    contextRef = context;
    // (an engine that can't load leaves the lanes to today's drawing)
    laneEngineOnFailed(() => laneEngineLayer(null));
    const layer = layerFromAddress(window.location.hash);
    if (!layer) return;
    const gpu = utilStringQs(window.location.hash).engine_gpu;
    const prefer = gpu === 'webgl2' || gpu === 'webgpu' ? gpu : undefined;
    laneEngineLayer(layer, prefer).catch(error => console.warn(`Lane Studio's engine: ${error}`));
}
