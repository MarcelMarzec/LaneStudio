/*
 * The engine's worker: runs Lane Studio's engine (this folder, Rust built as WebAssembly) off the main thread and applies
 * each batch of changes bridge.ts sends. Built on its own as dist/lane_engine_worker.js, a module worker, which loads
 * dist/lane_engine_bg.wasm beside it.
 *
 * While the canvas shows a layer (the ways' lines, or the lane layer), the tiles each batch changed are sent back with
 * what they draw, and any tile the canvas asks for again: the tiles in view at once, the rest after them, a few at a time
 * (`TileQueue`), so a change to every tile (a mode's colours) shows without waiting for places out of view.
 *
 * An edit may be one of many, as something is drawn or dragged: only what changed of the tiles in view is sent at once,
 * for the zoom tier shown, and the rest of those tiles once the edits have stopped for a moment (`resting`).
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

/** a part of a lane layer tile: the lanes at a zoom tier, or iD's areas, lines, points and labels */
type TilePart = number | 'map';
/** the tier the map is drawn at */
let tierInView = 0;
/** the tiles sent whole since the layer was shown: the page has these, so a part of one can be sent alone */
const whole = new Set<number>();
/** the parts of tiles that edits changed, or may have, still to be sent once the edits stop */
const resting = new Map<number, Set<TilePart>>();
/** how long after the last edit they are sent */
const REST_MS = 300;
let restAt = 0;
let restTimer = false;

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

/** a tile's lanes at a zoom tier, growing the box around them; `keep`: it is being edited, so what an edit leaves alone is kept */
function laneTier(engine: Engine, key: number, tier: number, box: number[], keep = false): LaneTier {
    engine.meshLaneTile(key, tier, keep);
    const over = engine.meshOver(), [under, underLines] = engine.meshUnder();
    const fills = engine.meshFills();
    const labels = engine.meshLabels();
    const text = engine.meshLabelText();
    grow(box, fills, 4);
    return { fills, lines: engine.meshLines(), picks: engine.meshPicks(), labels, labelText: text ? text.split('\u0001') : [], under, underLines, over };
}

/** a tile's areas, lines, points and labels of iD's map, the same at every zoom, growing the box around them */
function mapPart(engine: Engine, key: number, box: number[]): Partial<EngineTile> {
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
    return {
        ...(map.length ? { map, mapRuns } : {}),
        ...(mapLines.length ? { mapLines, lineGroups } : {}),
        ...(mapPoints.length ? { mapPoints, pointGroups } : {}),
        ...(mapLabels ? { mapLabels } : {})
    };
}

/** some parts of a tile of the lane layer, which the page puts with the rest it has (`keep`: see `laneTier`) */
function tileParts(engine: Engine, key: number, parts: Set<TilePart>, keep = false): EngineTile {
    const [x, y] = tileOrigin(key);
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    const tiers = Array.from(Engine.laneTierZooms(), (_, tier) => (parts.has(tier) ? laneTier(engine, key, tier, box, keep) : null));
    const map = parts.has('map') ? mapPart(engine, key, box) : { keepMap: true as const };
    return { key, origin: [x, y], bounds: box as EngineTile['bounds'], segments: new Float32Array(), tiers, ...map };
}

/** the given tiles of the layer shown, whole, with their corners and the box around what they draw */
function tiles(engine: Engine, keys: ArrayLike<number>): EngineTile[] {
    return Array.from(keys, key => {
        const [x, y] = tileOrigin(key);
        const box = [Infinity, Infinity, -Infinity, -Infinity];
        if (layer === 'lanes') {
            whole.add(key);
            resting.delete(key);
            const tiers = Array.from(Engine.laneTierZooms(), (_, tier) => laneTier(engine, key, tier, box));
            const map = mapPart(engine, key, box);
            const empty = !tiers[tiers.length - 1]?.fills.length && !Object.keys(map).length;
            return { key, origin: [x, y], bounds: box as EngineTile['bounds'], segments: new Float32Array(), tiers: empty ? [] : tiers, ...map };
        }
        const segments = engine.tileLines(key);
        grow(box, segments, 2);
        return { key, origin: [x, y], bounds: box as EngineTile['bounds'], segments };
    });
}

/** the tiles of the lane layer changed since this was last asked, in any part */
const changedTiles = (engine: Engine): number[] => [...engine.takeLaneTiles(), ...engine.takeMapTiles()];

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
        for (const tier of tile.tiers ?? []) if (tier) buffers.push(tier.fills.buffer, tier.lines.buffer, tier.picks.buffer, tier.labels.buffer);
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

/**
 * Sends what an edit changed (`lanes` and `map`: the tiles whose lanes, or areas, lines, points or labels, did) and shows
 * now, and leaves the rest of those tiles until the edits stop. A tile the page doesn't have yet is sent as any other is.
 */
function sendEdited(engine: Engine, lanes: ArrayLike<number>, map: ArrayLike<number>, seq: number) {
    const inView = queue.inView([...new Set([...Array.from(lanes), ...Array.from(map)])]);
    const [laneKeys, mapKeys] = [new Set(Array.from(lanes)), new Set(Array.from(map))];
    const start = performance.now();
    const sent: EngineTile[] = [];
    for (const key of inView) {
        if (!whole.has(key) || queue.has(key)) continue;
        const now = new Set<TilePart>();
        if (laneKeys.has(key)) now.add(tierInView);
        if (mapKeys.has(key)) now.add('map');
        // (all of the tile is sent again in the end, a part at a time: what is meshed from more than its own changes with it)
        const later = resting.get(key) ?? new Set<TilePart>();
        for (const part of [...Array.from(Engine.laneTierZooms(), (_, tier) => tier), 'map' as const]) later.add(part);
        for (const part of now) later.delete(part);
        resting.set(key, later);
        sent.push(tileParts(engine, key, now, true));
        laneKeys.delete(key);
        mapKeys.delete(key);
    }
    postTiles(sent, performance.now() - start, seq);
    restAt = performance.now() + REST_MS;
    sendRested(engine);
    if (laneKeys.size || mapKeys.size) sendChanged(engine, [...laneKeys, ...mapKeys], seq);
}

/** Sends the parts edits left, one at a time, once there has been no edit for a moment */
function sendRested(engine: Engine) {
    if (restTimer || !resting.size) return;
    restTimer = true;
    setTimeout(() => {
        restTimer = false;
        try {
            const [next] = resting;
            if (next && performance.now() >= restAt) {
                const [key, parts] = next;
                const [part] = parts;
                parts.delete(part);
                if (!parts.size) resting.delete(key);
                const start = performance.now();
                if (part !== undefined && layer === 'lanes') postTiles([tileParts(engine, key, new Set([part]))], performance.now() - start);
            }
        } catch (error) {
            resting.clear();
            scope.postMessage({ kind: 'error', message: String(error) });
        }
        sendRested(engine);
    }, Math.max(0, restAt - performance.now()));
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
            changedTiles(engine);
            queue.clear();
            whole.clear();
            resting.clear();
            if (layer) sendChanged(engine, layer === 'lanes' ? engine.allLaneTiles() : engine.allTiles());
            return;
        }
        if (request.kind === 'view') {
            queue.view = request.box;
            if (request.tier !== null) tierInView = request.tier;
            sendTiles(engine, queue.takeInView());
            return;
        }
        if (request.kind === 'style') {
            engine.setMapStyle(request.css, request.areaKeys);
            const changed = changedTiles(engine);
            if (layer === 'lanes') sendChanged(engine, changed);
            return;
        }
        if (request.kind === 'names') {
            engine.setLabelNames(request.languages.join('\n'), request.networkRef, request.ref, request.network);
            const changed = changedTiles(engine);
            if (layer === 'lanes') sendChanged(engine, changed);
            return;
        }
        if (request.kind === 'hide') {
            engine.setMapHide(request.landuse, request.natural, request.originals, request.gone, request.level ?? NaN);
            const changed = changedTiles(engine);
            if (layer === 'lanes') sendChanged(engine, changed);
            return;
        }
        if (request.kind === 'colours') {
            engine.startLaneColours(!!request.colours);
            if (request.colours) engine.setLaneColours(request.colours);
            const changed = changedTiles(engine);
            if (layer === 'lanes') sendChanged(engine, changed);
            return;
        }
        if (request.kind === 'patterns') {
            engine.setMapPatterns(request.names);
            const changed = changedTiles(engine);
            if (layer === 'lanes') sendChanged(engine, changed);
            return;
        }
        if (request.kind === 'plain') {
            engine.setMapPlain(request.plain);
            const changed = changedTiles(engine);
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
            const changedLanes = changedTiles(engine);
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
        const [lanes, map] = [engine.takeLaneTiles(), engine.takeMapTiles()];
        const lengths = dirty.length <= 50 ? Array.from(dirty, (id): [number, number] => [id, engine.wayLength(id)]) : [];
        scope.postMessage({
            kind: 'applied', seq, nodes: engine.nodeCount(), ways: engine.wayCount(), roads: engine.roadCount(), dirty: dirty.length, lengths,
            engineMs: performance.now() - start
        });
        if (layer === 'lanes' && request.edit) sendEdited(engine, lanes, map, seq);
        else if (layer) sendChanged(engine, layer === 'lanes' ? [...lanes, ...map] : changed, seq);
        scope.postMessage({ kind: 'drawn', seq });
    }).catch(error => scope.postMessage({ kind: 'error', seq: request.kind === 'batch' ? request.seq : undefined, message: String(error) }));
};
