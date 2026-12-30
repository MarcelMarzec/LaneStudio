/*
 * The engine's worker: runs Lane Studio's engine (this folder, Rust built as WebAssembly) off the main thread and applies
 * each batch of changes bridge.ts sends. Built on its own as dist/lane_engine_worker.js, a module worker, which loads
 * dist/lane_engine_bg.wasm beside it.
 *
 * While the canvas shows a layer (the ways' lines, or the lane layer), the tiles each batch changed are sent back with
 * what they draw, and any tile the canvas asks for again: the tiles in view at once, the rest after them, a few at a time
 * (`TileQueue`), so a change to every tile (a mode's colours) shows without waiting for places out of view.
 */
import init, { Engine, engineVersion, openingHoursState, regionRules, tileOrigin } from './pkg/lane_engine.js';
import type { ConnectPlan, EngineLayer, JunctionHandles, EngineReply, EngineRequest, EngineRoute, EngineTile, HoursState, LaneGraphCheck, LaneRoutes, LaneTier, RouteLines } from '../modules/lanes/engine/protocol';
import { applyBatch } from '../modules/lanes/engine/encode';
import { AREA_RUNS, AREA_WORDS, LINE_GROUPS, LINE_WORDS, MAP_LABEL_WORDS, POINT_GROUPS, POINT_WORDS, type MapLabels } from '../modules/lanes/engine/protocol';
import { TileQueue } from '../modules/lanes/engine/tile_queue';

const scope = globalThis as unknown as {
    postMessage(message: EngineReply, transfer?: Transferable[]): void;
    onmessage: ((event: MessageEvent<EngineRequest>) => void) | null;
};

// the page passes Lane Studio's version, so a new version's engine is fetched rather than an old one from the cache
const version = new URL(import.meta.url).searchParams.get('v');
const wasm = new URL(`lane_engine_bg.wasm${version ? `?v=${version}` : ''}`, import.meta.url);

const ready = init({ module_or_path: wasm }).then(() => {
    scope.postMessage({ kind: 'ready', version: engineVersion() });
    return new Engine();
});
ready.catch(error => scope.postMessage({ kind: 'error', message: `the engine did not load: ${error}` }));

let layer: EngineLayer | null = null;

/** the tiles changed and not sent yet */
const queue = new TileQueue(tileOrigin);
/** tiles out of view are meshed for this long, then sent, so an edit or a question never waits much longer */
const GROUP_MS = 40;
let sending = false;

/** grows a box (min x, min y, max x, max y) around points: x and y every `stride` numbers */
function grow(box: number[], data: ArrayLike<number>, stride: number) {
    for (let i = 0; i + 1 < data.length; i += stride) {
        box[0] = Math.min(box[0], data[i]);
        box[1] = Math.min(box[1], data[i + 1]);
        box[2] = Math.max(box[2], data[i]);
        box[3] = Math.max(box[3], data[i + 1]);
    }
}

/** grows a box around the points of iD's areas' pieces (`AREA_WORDS` numbers each, three points first) */
function growPieces(box: number[], pieces: ArrayLike<number>) {
    for (let i = 0; i + 5 < pieces.length; i += AREA_WORDS) {
        grow(box, [pieces[i], pieces[i + 1], pieces[i + 2], pieces[i + 3], pieces[i + 4], pieces[i + 5]], 2);
    }
}

/** grows a box around the ends of iD's lines' segments (`LINE_WORDS` numbers each, two points first) */
function growSegments(box: number[], segments: ArrayLike<number>) {
    for (let i = 0; i + 3 < segments.length; i += LINE_WORDS) grow(box, [segments[i], segments[i + 1], segments[i + 2], segments[i + 3]], 2);
}

/** a tile's labels of iD's map, or none */
function labelsOf(engine: Engine, key: number): MapLabels | undefined {
    const all = engine.mapLabels(key);
    const text = engine.mapLabelText();
    const [n, m] = [all[all.length - 2], all[all.length - 1]];
    if (!n) return undefined;
    const end = n * MAP_LABEL_WORDS;
    const [words, ids] = text.split('\u0002');
    return { records: all.slice(0, end), coords: all.slice(end, end + 2 * m), text: words.split('\u0001'), ids: ids.split('\u0001') };
}

/** the given tiles of the layer shown, with their corners and the box around what they draw */
function tiles(engine: Engine, keys: ArrayLike<number>): EngineTile[] {
    const tierCount = Engine.laneTierZooms().length;
    return Array.from(keys, key => {
        const [x, y] = tileOrigin(key);
        const box = [Infinity, Infinity, -Infinity, -Infinity];
        if (layer === 'lanes') {
            const tiers: LaneTier[] = [];
            for (let tier = 0; tier < tierCount; tier++) {
                engine.meshLaneTile(key, tier);
                const over = engine.meshOver(), [under, underLines] = engine.meshUnder();
                const fills = engine.meshFills();
                const labels = engine.meshLabels();
                const text = engine.meshLabelText();
                tiers.push({ fills, lines: engine.meshLines(), picks: engine.meshPicks(), labels, labelText: text ? text.split('\u0001') : [], under, underLines, over });
                grow(box, fills, 4);
            }
            // iD's areas and lines, the same at every zoom
            const piecesAndRuns = engine.mapTile(key);
            const map = piecesAndRuns.subarray(0, piecesAndRuns.length - AREA_RUNS).slice();
            const mapRuns = Array.from(piecesAndRuns.subarray(piecesAndRuns.length - AREA_RUNS));
            growPieces(box, map);
            const linesAndGroups = engine.mapLines(key);
            const mapLines = linesAndGroups.subarray(0, linesAndGroups.length - LINE_GROUPS).slice();
            const lineGroups = Array.from(linesAndGroups.subarray(linesAndGroups.length - LINE_GROUPS));
            growSegments(box, mapLines);
            const pointsAndGroups = engine.mapPoints(key);
            const mapPoints = pointsAndGroups.subarray(0, pointsAndGroups.length - POINT_GROUPS).slice();
            const pointGroups = Array.from(pointsAndGroups.subarray(pointsAndGroups.length - POINT_GROUPS));
            grow(box, mapPoints, POINT_WORDS);
            const mapLabels = labelsOf(engine, key);
            const noLanes = !tiers[tierCount - 1]?.fills.length;
            const noMap = !map.length && !mapLines.length && !mapPoints.length && !mapLabels;
            return {
                key, origin: [x, y], bounds: box as EngineTile['bounds'], segments: new Float32Array(), tiers: noLanes && noMap ? [] : tiers,
                ...(map.length ? { map, mapRuns } : {}),
                ...(mapLines.length ? { mapLines, lineGroups } : {}),
                ...(mapPoints.length ? { mapPoints, pointGroups } : {}),
                ...(mapLabels ? { mapLabels } : {})
            };
        }
        const segments = engine.tileLines(key);
        grow(box, segments, 2);
        return { key, origin: [x, y], bounds: box as EngineTile['bounds'], segments };
    });
}

function sendTiles(engine: Engine, keys: ArrayLike<number>, seq?: number) {
    if (!keys.length) return;
    queue.remove(keys);
    const start = performance.now();
    const meshed = tiles(engine, keys);
    postTiles(meshed, performance.now() - start, seq);
}

function postTiles(meshed: EngineTile[], meshMs: number, seq?: number) {
    if (!meshed.length) return;
    const buffers: Transferable[] = [];
    for (const tile of meshed) {
        buffers.push(tile.segments.buffer);
        for (const tier of tile.tiers ?? []) buffers.push(tier.fills.buffer, tier.lines.buffer, tier.picks.buffer, tier.labels.buffer);
        if (tile.map) buffers.push(tile.map.buffer);
        if (tile.mapLines) buffers.push(tile.mapLines.buffer);
        if (tile.mapPoints) buffers.push(tile.mapPoints.buffer);
        if (tile.mapLabels) buffers.push(tile.mapLabels.records.buffer, tile.mapLabels.coords.buffer);
    }
    scope.postMessage({ kind: 'tiles', seq, tiles: meshed, meshMs }, buffers);
}

/** Sends the tiles that changed: those in view now (`seq`: the batch they follow), the rest once nothing else waits */
function sendChanged(engine: Engine, keys: ArrayLike<number>, seq?: number) {
    queue.add(keys);
    sendTiles(engine, queue.takeInView(), seq);
    sendRest(engine);
}

function sendRest(engine: Engine) {
    if (sending || !queue.size) return;
    sending = true;
    // (a task of its own each time, so the requests that came meanwhile are handled first)
    setTimeout(() => {
        sending = false;
        try {
            // the map may have moved since
            sendTiles(engine, queue.takeInView());
            const start = performance.now();
            const group: EngineTile[] = [];
            while (performance.now() - start < GROUP_MS) {
                const key = queue.takeNext();
                if (key === undefined) break;
                group.push(...tiles(engine, [key]));
            }
            postTiles(group, performance.now() - start);
        } catch (error) {
            queue.clear();
            scope.postMessage({ kind: 'error', message: String(error) });
        }
        sendRest(engine);
    });
}

// requests are handled in the order they came: each waits for the same promise, and its callbacks run in turn
scope.onmessage = event => {
    const request = event.data;
    ready.then(engine => {
        if (request.kind === 'layer') {
            layer = request.layer;
            // changes from before are in the tiles sent now
            engine.takeLaneTiles();
            queue.clear();
            if (layer) sendChanged(engine, layer === 'lanes' ? engine.allLaneTiles() : engine.allTiles());
            return;
        }
        if (request.kind === 'view') {
            queue.view = request.box;
            sendTiles(engine, queue.takeInView());
            return;
        }
        if (request.kind === 'style') {
            engine.setMapStyle(request.css, request.areaKeys);
            const changed = engine.takeLaneTiles();
            if (layer === 'lanes') sendChanged(engine, changed);
            return;
        }
        if (request.kind === 'names') {
            engine.setLabelNames(request.languages.join('\n'), request.networkRef, request.ref, request.network);
            const changed = engine.takeLaneTiles();
            if (layer === 'lanes') sendChanged(engine, changed);
            return;
        }
        if (request.kind === 'hide') {
            engine.setMapHide(request.landuse, request.natural, request.originals, request.gone, request.level ?? NaN);
            const changed = engine.takeLaneTiles();
            if (layer === 'lanes') sendChanged(engine, changed);
            return;
        }
        if (request.kind === 'colours') {
            engine.startLaneColours(!!request.colours);
            if (request.colours) engine.setLaneColours(request.colours);
            const changed = engine.takeLaneTiles();
            if (layer === 'lanes') sendChanged(engine, changed);
            return;
        }
        if (request.kind === 'patterns') {
            engine.setMapPatterns(request.names);
            const changed = engine.takeLaneTiles();
            if (layer === 'lanes') sendChanged(engine, changed);
            return;
        }
        if (request.kind === 'plain') {
            engine.setMapPlain(request.plain);
            const changed = engine.takeLaneTiles();
            if (layer === 'lanes') sendChanged(engine, changed);
            return;
        }
        if (request.kind === 'tiles') {
            if (layer) sendTiles(engine, request.keys);
            return;
        }
        if (request.kind === 'time' || request.kind === 'laneWidth') {
            if (request.kind === 'time') engine.setTime(request.at);
            else engine.setLaneWidth(request.scale);
            const dirty = engine.takeDirty();
            engine.updateTiles(dirty);
            engine.updateRoads(dirty);
            const changedLanes = engine.takeLaneTiles();
            if (layer === 'lanes') sendChanged(engine, changedLanes);
            return;
        }
        if (request.kind === 'hours') {
            let state: HoursState | null = null;
            try {
                state = JSON.parse(openingHoursState(request.value, request.at, request.holidays)) as HoursState;
            } catch {
                /* the crate can't read it: the editor says it can't tell */
            }
            scope.postMessage({ kind: 'hours', id: request.id, state });
            return;
        }
        if (request.kind === 'rules') {
            scope.postMessage({ kind: 'rules', id: request.id, rules: JSON.parse(regionRules(request.country)) });
            return;
        }
        if (request.kind === 'why') {
            const [direction, index] = request.ref.split(':');
            scope.postMessage({ kind: 'why', id: request.id, reasons: JSON.parse(engine.laneWhy(request.way, direction, Number(index))) });
            return;
        }
        if (request.kind === 'connect') {
            const { from, to } = request;
            const plan = JSON.parse(engine.connectPlan(from.way, from.node, from.next, from.lane, to.way, to.node, to.next, to.lane, request.want)) as ConnectPlan;
            scope.postMessage({ kind: 'connect', id: request.id, plan });
            return;
        }
        if (request.kind === 'disconnect') {
            const { from, to } = request;
            const plan = JSON.parse(engine.disconnectPlan(from.way, from.node, from.next, from.lane, to.way, to.node, to.next, to.lane)) as ConnectPlan;
            scope.postMessage({ kind: 'connect', id: request.id, plan });
            return;
        }
        if (request.kind === 'restrict') {
            const { from, to, rule } = request;
            const plan = JSON.parse(engine.restrictPlan(from.way, from.node, from.next, to.way, to.node, to.next, rule)) as ConnectPlan;
            scope.postMessage({ kind: 'connect', id: request.id, plan });
            return;
        }
        if (request.kind === 'edges') {
            scope.postMessage({ kind: 'edges', id: request.id, edges: JSON.parse(engine.wayEdges(request.way)) });
            return;
        }
        if (request.kind === 'route') {
            const { from, to, mode, departure, avoid } = request;
            const route = JSON.parse(engine.route(from[0], from[1], to[0], to[1], mode, departure, avoid)) as EngineRoute | null;
            scope.postMessage({ kind: 'route', id: request.id, route });
            return;
        }
        if (request.kind === 'laneRoutes') {
            const { way, at, direction, index, mode } = request;
            const routes = JSON.parse(engine.laneRoutes(way, at, direction, index, mode)) as LaneRoutes | null;
            scope.postMessage({ kind: 'laneRoutes', id: request.id, routes });
            return;
        }
        if (request.kind === 'routeTimes') {
            const { points, mode, departure, avoid } = request;
            const times = JSON.parse(engine.routeTimes(JSON.stringify(points), mode, departure, avoid)) as (number | null)[][] | null;
            scope.postMessage({ kind: 'routeTimes', id: request.id, times });
            return;
        }
        if (request.kind === 'routeLines') {
            const { grouped, single, also } = request;
            const lines = JSON.parse(engine.routeLines(grouped.join('|'), single.join('|'), Float64Array.from(also))) as RouteLines;
            scope.postMessage({ kind: 'routeLines', id: request.id, lines });
            return;
        }
        if (request.kind === 'outline') {
            scope.postMessage({ kind: 'outline', id: request.id, rings: JSON.parse(engine.wayOutline(request.way)) });
            return;
        }
        if (request.kind === 'pieces') {
            scope.postMessage({ kind: 'pieces', id: request.id, pieces: JSON.parse(engine.wayPieces(Float64Array.from(request.ways))) });
            return;
        }
        if (request.kind === 'road') {
            scope.postMessage({ kind: 'road', id: request.id, ways: JSON.parse(engine.roadOf(request.way)) });
            return;
        }
        if (request.kind === 'junction') {
            const junction = JSON.parse(engine.junctionAt(request.node)) as JunctionHandles | null;
            scope.postMessage({ kind: 'junction', id: request.id, junction });
            return;
        }
        if (request.kind === 'junctions') {
            const junctions = JSON.parse(engine.junctionsIn(...request.box)) as JunctionHandles[];
            scope.postMessage({ kind: 'junctions', id: request.id, junctions });
            return;
        }
        if (request.kind === 'checks') {
            const start = performance.now();
            const graph = JSON.parse(engine.laneGraph()) as { checks: LaneGraphCheck[] };
            // (and where the fit suggests a placement)
            const placements = (JSON.parse(engine.placementSuggestions()) as { way: number; key: string; value: string }[])
                .map(p => ({ code: 'placement_suggest', ...p }));
            // (and where a mapped carriageway area disagrees with its way)
            const areas = JSON.parse(engine.areaChecks()) as LaneGraphCheck[];
            scope.postMessage({ kind: 'checks', checks: [...graph.checks, ...placements, ...areas], ms: performance.now() - start });
            return;
        }
        const { seq, batch } = request;
        const start = performance.now();
        applyBatch(engine, batch);
        const dirty = engine.takeDirty();
        // the tiles are kept up to date whether or not the lines are shown, so turning them on needs no catching up
        const changed = engine.updateTiles(dirty);
        // the roads, their reference lines and lanes, rebuilt where the batch changed them
        engine.updateRoads(dirty);
        if (request.colours) engine.setLaneColours(request.colours);
        const changedLanes = engine.takeLaneTiles();
        const lengths = dirty.length <= 50 ? Array.from(dirty, (id): [number, number] => [id, engine.wayLength(id)]) : [];
        scope.postMessage({
            kind: 'applied', seq, nodes: engine.nodeCount(), ways: engine.wayCount(), roads: engine.roadCount(), dirty: dirty.length, lengths,
            engineMs: performance.now() - start
        });
        if (layer) sendChanged(engine, layer === 'lanes' ? changedLanes : changed, seq);
    }).catch(error => scope.postMessage({ kind: 'error', seq: request.kind === 'batch' ? request.seq : undefined, message: String(error) }));
};
