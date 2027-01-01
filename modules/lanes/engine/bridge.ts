/*
 * Keeps the engine's copy of the map in step with iD's: every node and way iD loads or edits is sent to the engine's
 * worker (engine/worker.ts) in batches (encode.ts). Changes made in one go (an edit, a drag step, a tile of data) are sent
 * together, after the code making them has finished. While something is drawn or dragged the engine is sent one batch at a
 * time: what changes while it works on one goes together in the next, so it always draws the latest and never falls
 * behind the pointer.
 *
 * Phase 0 of the rework: the engine only keeps the copy and reports what changed. `LaneStudio.engine.stats()` shows
 * its counts and how long an edit takes to reach the engine and come back. The canvas (canvas.ts) can draw the
 * engine's lines, which come back from the worker tile by tile through `laneEngineConnection()`. Relations go too, for
 * junctions' turn restrictions and connectivity. Once changes stop for a moment, the lane graph's checks are asked
 * for (step 3d), for the Lane graph rule in Issues (validations/lane_graph.ts).
 */
import { utilStringQs } from '../../util';
import type { coreContext } from '../../core/context';
import type { coreDifference } from '../../core/difference';
import type { coreGraph } from '../../core/graph';
import type { OsmEntity } from '../../osm';
import type { osmWay } from '../../osm/way';
import { laneStudioVersion } from '../version';
import { isLaneRoad } from '../core/roads';
import { lanePlace } from '../core/drive_side';
import { labelLanguageCodes } from '../core/label_language';
import { laneSettings } from '../core/lane_settings';
import { onPickedLevel, pickedLevel } from '../core/map_filter';
import { localizer, t } from '../../core/localizer';

import { batchBuffers, encodeBatch } from './encode';
import { spriteNumber } from './sprites';
import { prefs } from '../../core/preferences';
import { osmAreaKeys } from '../../osm/tags';
import { presetManager } from '../../presets';
import type {
    ConnectPlan, ConnectWant, EngineReply, EngineRequest, EngineRoute, HoursState, JunctionHandles, LaneEnd, LaneGraphCheck, LaneReason, LaneRoutes, RegionRules,
    RoadEnd, RouteLines, TurnRule, WayEdges, WayPiece
} from './protocol';

/**
 * The icon iD's map shows in the middle of an area (`svgLabels`), as a sprite: none for what isn't an area, or whose
 * preset is a building, land use or natural feature
 */
function areaIcon(entity: OsmEntity, graph: coreGraph): number {
    if (!Object.keys(entity.tags).length || entity.geometry(graph) !== 'area') return 0;
    const preset = presetManager.match(entity, graph);
    if (!preset?.icon || ['building', 'landuse', 'natural'].some(s => preset.id.includes(s))) return 0;
    return spriteNumber(preset.icon);
}

/**
 * iD's style rules for paths on the map, as the browser loaded them (iD's style sheets, then Lane Studio's): the
 * engine draws iD's areas by them (step 7a), so iD's look needs no copy of its own
 */
export function mapStyleRules(sheets: Iterable<CSSStyleSheet> = Array.from(document.styleSheets)): string {
    const out: string[] = [];
    const read = (rules: CSSRuleList) => {
        for (const rule of Array.from(rules)) {
            if (rule instanceof CSSStyleRule) {
                if (/\bpath\b/.test(rule.selectorText)) out.push(`${rule.selectorText}{${rule.style.cssText}}`);
            } else if (rule instanceof CSSMediaRule && window.matchMedia(rule.conditionText).matches) {
                read(rule.cssRules);
            }
        }
    };
    for (const sheet of sheets) {
        try {
            read(sheet.cssRules);
        } catch {
            // (another site's sheet can't be read, and holds none of iD's map styles)
        }
    }
    return out.join('\n');
}

/** iD's area keys from its presets, a line per key: the key, then the values that are not areas, tab separated */
export function mapAreaKeys(keys: Record<string, Record<string, unknown>> = osmAreaKeys): string {
    return Object.entries(keys).map(([key, values]) => [key, ...Object.keys(values)].join('\t')).join('\n');
}

/** a reply carrying tiles' lines */
export type EngineTilesReply = Extract<EngineReply, { kind: 'tiles' }>;

/** The worker, as the canvas uses it */
export interface LaneEngineConnection {
    send(request: EngineRequest): void;
    /** called with each reply carrying tiles; `editSentAt` is when the edit they follow was sent, if they follow one */
    onTiles: ((reply: EngineTilesReply, editSentAt: number | undefined) => void) | null;
}

let connection: LaneEngineConnection | null = null;

/** The engine's worker, once Lane Studio has started it (null if the browser couldn't) */
export const laneEngineConnection = () => connection;

// questions asked of the worker, answered in turn
type WhyAnswer = (reasons: LaneReason[] | null) => void;
const asked = new Map<number, WhyAnswer>();
type ConnectAnswer = (plan: ConnectPlan | null) => void;
const askedConnect = new Map<number, ConnectAnswer>();
let askedId = 0;

/**
 * What dropping lane `from` onto lane `to` at a junction would write, as the engine works it out (null without it), or
 * saying that by a lane change or as a relation (`want`)
 */
export function laneEngineConnectPlan(from: LaneEnd, to: LaneEnd, want: ConnectWant = 'lead'): Promise<ConnectPlan | null> {
    if (!connection) return Promise.resolve(null);
    const id = ++askedId;
    connection.send({ kind: 'connect', id, from, to, want });
    return new Promise(resolve => {
        askedConnect.set(id, resolve);
    });
}

/** What taking away the connection from lane `from` into lane `to` would write, as the engine works it out */
export function laneEngineDisconnectPlan(from: LaneEnd, to: LaneEnd): Promise<ConnectPlan | null> {
    if (!connection) return Promise.resolve(null);
    const id = ++askedId;
    connection.send({ kind: 'disconnect', id, from, to });
    return new Promise(resolve => {
        askedConnect.set(id, resolve);
    });
}

/** What making the turn from road `from` into road `to` allowed, banned or the only one would write (Turn restrictions) */
export function laneEngineRestrictPlan(from: RoadEnd, to: RoadEnd, rule: TurnRule = 'toggle'): Promise<ConnectPlan | null> {
    if (!connection) return Promise.resolve(null);
    const id = ++askedId;
    connection.send({ kind: 'restrict', id, from, to, rule });
    return new Promise(resolve => {
        askedConnect.set(id, resolve);
    });
}

type JunctionAnswer = (junction: JunctionHandles | null) => void;
const askedJunction = new Map<number, JunctionAnswer>();

type JunctionsAnswer = (junctions: JunctionHandles[]) => void;
const askedJunctions = new Map<number, JunctionsAnswer>();

/** Every junction and join of ways in a box (west, south, east, north), as the lane connector draws one */
export function laneEngineJunctionsIn(box: [number, number, number, number]): Promise<JunctionHandles[]> {
    if (!connection) return Promise.resolve([]);
    const id = ++askedId;
    connection.send({ kind: 'junctions', id, box });
    return new Promise(resolve => {
        askedJunctions.set(id, resolve);
    });
}

/** The junction a node (`n123`) is in, as the lane connector draws it, or null when it is in none */
export function laneEngineJunctionAt(node: string): Promise<JunctionHandles | null> {
    return laneEngineCrossingAt(node).then(junction => (junction?.join ? null : junction));
}

/** The same, or the join of two ways there (`join`), where a relation can say how the lanes lead */
export function laneEngineCrossingAt(node: string): Promise<JunctionHandles | null> {
    if (!connection) return Promise.resolve(null);
    const id = ++askedId;
    connection.send({ kind: 'junction', id, node: Number(node.slice(1)) });
    return new Promise(resolve => {
        askedJunction.set(id, resolve);
    });
}

type RoadAnswer = (ways: { way: string; reversed: boolean }[]) => void;
const askedRoad = new Map<number, RoadAnswer>();

/**
 * The ways of the roads (junction to junction) that a way (`w123`) is on, as the engine chains them, each with whether
 * it runs the other way from that way (none without the engine)
 */
export function laneEngineRoadOf(way: string): Promise<{ way: string; reversed: boolean }[]> {
    if (!connection) return Promise.resolve([]);
    const id = ++askedId;
    connection.send({ kind: 'road', id, way: Number(way.slice(1)) });
    return new Promise(resolve => {
        askedRoad.set(id, resolve);
    });
}

type EdgesAnswer = (edges: WayEdges | null) => void;
const askedEdges = new Map<number, EdgesAnswer>();

/** A way's lane edges half way along it, as the lane layer draws them (null without the engine, or for no lanes) */
export function laneEngineWayEdges(way: string): Promise<WayEdges | null> {
    if (!connection) return Promise.resolve(null);
    const id = ++askedId;
    connection.send({ kind: 'edges', id, way: Number(way.slice(1)) });
    return new Promise(resolve => {
        askedEdges.set(id, resolve);
    });
}

type OutlineAnswer = (rings: [number, number][][]) => void;
const askedOutline = new Map<number, OutlineAnswer>();

/**
 * A way's carriageway outline as the lane layer lays it (plan step 5f, Trace road area): a closed ring of `[lon, lat]`
 * per stretch between junctions, round its outer lane edges (none without the engine, or for a way with no lanes)
 */
export function laneEngineWayOutline(way: string): Promise<[number, number][][]> {
    if (!connection) return Promise.resolve([]);
    const id = ++askedId;
    connection.send({ kind: 'outline', id, way: Number(way.slice(1)) });
    return new Promise(resolve => {
        askedOutline.set(id, resolve);
    });
}

type PiecesAnswer = (pieces: [string, WayPiece[]][] | null) => void;
const askedPieces = new Map<number, PiecesAnswer>();

/** Ways' pieces as the lane layer lays them, those with none left out (null without the engine); `pieces.ts` keeps them */
export function laneEngineWayPieces(ways: string[]): Promise<[string, WayPiece[]][] | null> {
    if (!connection) return Promise.resolve(null);
    const id = ++askedId;
    connection.send({ kind: 'pieces', id, ways: ways.map(way => Number(way.slice(1))) });
    return new Promise(resolve => {
        askedPieces.set(id, resolve);
    });
}

type RouteLinesAnswer = (lines: RouteLines) => void;
const askedRouteLines = new Map<number, RouteLinesAnswer>();

/** The routes loaded drawn as lines (plan step 9f; `EngineRequest`'s `routeLines`): null without the engine */
export function laneEngineRouteLines(grouped: string[], single: string[], also: number[]): Promise<RouteLines | null> {
    if (!connection) return Promise.resolve(null);
    const id = ++askedId;
    connection.send({ kind: 'routeLines', id, grouped, single, also });
    return new Promise(resolve => {
        askedRouteLines.set(id, resolve);
    });
}

const appliedListeners = new Map<string,() => void>();

/** Calls `listener` (one per `name`) each time the engine has taken in changes: an edit, or data loaded or let go */
export function laneEngineOnApplied(name: string, listener: (() => void) | null) {
    if (listener) appliedListeners.set(name, listener);
    else appliedListeners.delete(name);
}

let failedListener: (() => void) | null = null;

/** Calls `listener` if the engine fails before it has loaded: its canvas has nothing to draw then */
export function laneEngineOnFailed(listener: (() => void) | null) {
    failedListener = listener;
}

type RouteAnswer = (route: EngineRoute | null) => void;
const askedRoute = new Map<number, RouteAnswer>();

/**
 * The quickest route from one point to another (`[lon, lat]`) by the engine's router (plan phase 6) for `mode` (`car`,
 * `motorcycle`, `van`, `lorry`, `bus`, `bicycle`, `foot`), leaving at `departure` (`YYYY-MM-DDTHH:MM`, empty for the
 * map's time): null without the engine, or where there is no route
 */
export function laneEngineRoute(from: [number, number], to: [number, number], mode: string, departure = '', avoid = ''):
    Promise<EngineRoute | null> {
    if (!connection) return Promise.resolve(null);
    const id = ++askedId;
    connection.send({ kind: 'route', id, from, to, mode, departure, avoid });
    return new Promise(resolve => {
        askedRoute.set(id, resolve);
    });
}

type TimesAnswer = (times: (number | null)[][] | null) => void;
const askedTimes = new Map<number, TimesAnswer>();

/**
 * The quickest times in seconds between every pair of points (`times[i][j]` from i to j, null where there is no route),
 * for the Route tool's Best order; null without the engine
 */
export function laneEngineRouteTimes(points: [number, number][], mode: string, departure = '', avoid = ''):
    Promise<(number | null)[][] | null> {
    if (!connection) return Promise.resolve(null);
    const id = ++askedId;
    connection.send({ kind: 'routeTimes', id, points, mode, departure, avoid });
    return new Promise(resolve => {
        askedTimes.set(id, resolve);
    });
}

type LaneRoutesAnswer = (routes: LaneRoutes | null) => void;
const askedLaneRoutes = new Map<number, LaneRoutesAnswer>();

/**
 * Where lane `index` of a direction of a way (`w123`) leads for `mode`, and where its traffic comes from, on the piece of
 * the way from its node `at` on; null without the engine, or where it has no such lane
 */
export function laneEngineLaneRoutes(way: string, at: number, direction: string, index: number, mode: string): Promise<LaneRoutes | null> {
    if (!connection) return Promise.resolve(null);
    const id = ++askedId;
    connection.send({ kind: 'laneRoutes', id, way: Number(way.slice(1)), at, direction, index, mode });
    return new Promise(resolve => {
        askedLaneRoutes.set(id, resolve);
    });
}

/** Whether the new engine is running (`#engine=lanes`) */
export function laneEngineRunning(): boolean {
    return !!connection;
}

type RulesAnswer = (rules: RegionRules | null) => void;
const askedRules = new Map<number, RulesAnswer>();

type HoursAnswer = (state: HoursState | null) => void;
const askedHours = new Map<number, HoursAnswer>();

/** A time as the engine reads it: `YYYY-MM-DDTHH:MM`, in the page's local time */
export function localTime(date: Date): string {
    const two = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** `engine_time=YYYY-MM-DDTHH:MM` in the address, for showing the map at another time */
function engineTimeFromAddress(): string | undefined {
    const at = utilStringQs(window.location.hash).engine_time;
    return typeof at === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at) ? at : undefined;
}

/** Shows the map's conditional values (bus lanes by the hour…) as at a time; empty for their base tags (plan step 5e) */
export function laneEngineSetTime(at: string) {
    connection?.send({ kind: 'time', at });
}

/** A road's colours for the engine (`lane_colours.rs`): its number, its lane counts, its own colour and its lanes' */
export type WayColourer = (way: osmWay, graph: coreGraph) => number[];

let colourer: WayColourer | null = null;
let sendColours: (() => void) | null = null;

/** Lays a mode's colours over the lanes the engine draws, worked out by `colourOf` now and for each road that changes; none with null */
export function laneEngineSetColours(colourOf: WayColourer | null) {
    if (!colourer && !colourOf) return;
    colourer = colourOf;
    sendColours?.();
}

/** the colours of the lane roads among some features, in one list */
function coloursOf(entities: Iterable<OsmEntity>, graph: coreGraph): Float64Array {
    const out: number[] = [];
    if (colourer) for (const entity of entities) if (isLaneRoad(entity)) out.push(...colourer(entity, graph));
    return Float64Array.from(out);
}

let sendAgain: () => void = () => {};
/** Has the engine read every road again, when what it is told beside the tags (its country and side) has changed */
export const laneEngineSendAgain = () => sendAgain();

/** A country's region profile as the engine reads it (null without the engine); a country with none gets the world's */
export function laneEngineRegionRules(country: string): Promise<RegionRules | null> {
    if (!connection) return Promise.resolve(null);
    const id = ++askedId;
    connection.send({ kind: 'rules', id, country });
    return new Promise(resolve => {
        askedRules.set(id, resolve);
    });
}

/** Whether opening hours are open at a local time, by the engine's full reading; null without the engine, or unread */
export function laneEngineHours(value: string, at: string, holidays: string[]): Promise<HoursState | null> {
    if (!connection) return Promise.resolve(null);
    const id = ++askedId;
    connection.send({ kind: 'hours', id, value, at, holidays });
    return new Promise(resolve => {
        askedHours.set(id, resolve);
    });
}

/** Why the engine draws a lane as it does (`ref` as `forward:0`), or null when it draws no such lane */
export function laneEngineWhy(way: string, ref: string): Promise<LaneReason[] | null> {
    if (!connection) return Promise.resolve(null);
    const id = ++askedId;
    connection.send({ kind: 'why', id, way: Number(way.slice(1)), ref });
    return new Promise(resolve => {
        asked.set(id, resolve);
    });
}

/** How long after the last change the lane graph's checks are asked for, so editing never waits on them */
const CHECKS_DELAY_MS = 1000;

// the lane graph's checks (step 3d), by the feature each is on: a way (`w1`) or a relation (`r1`)
let checksById = new Map<string, LaneGraphCheck[]>();
let checksListener: ((ids: string[]) => void) | null = null;

/** The lane graph's checks on a feature, as the engine last found them */
export const laneEngineChecks = (id: string): LaneGraphCheck[] => checksById.get(id) ?? [];

/** Keeps the lane graph's checks the worker found, and tells the listener which features' checks may have changed */
export function laneEngineReceiveChecks(checks: LaneGraphCheck[]) {
    const next = new Map<string, LaneGraphCheck[]>();
    for (const check of checks) {
        const id = check.relation !== undefined ? `r${check.relation}` : `w${check.way}`;
        next.set(id, [...(next.get(id) ?? []), check]);
    }
    const ids = [...new Set([...checksById.keys(), ...next.keys()])];
    checksById = next;
    checksListener?.(ids);
}

/** Calls `listener` with the features whose checks may have changed (before and after) each time new ones arrive */
export function laneEngineOnChecks(listener: ((ids: string[]) => void) | null) {
    checksListener = listener;
}

export interface LaneEngineStats {
    /** the engine has loaded */
    ready: boolean;
    /** the engine's own version */
    version: string | null;
    /** the nodes and ways the engine has */
    nodes: number;
    ways: number;
    /** the roads the engine has built: lane roads chained from junction node to junction node */
    roads: number;
    /** batches the engine has applied */
    batches: number;
    /** milliseconds from an edit in iD to the engine's answer: the last edit's, and the slowest (both include the
     * time iD's own work after the edit holds the page up) */
    lastEditMs: number | null;
    slowestEditMs: number | null;
    /** milliseconds the engine itself took over the last batch, in its worker */
    lastEngineMs: number | null;
    /** milliseconds the lane graph's checks last took, and how many they found */
    checksMs: number | null;
    checks: number;
    /** the ways the last batch changed, with their lengths in metres as the engine measured them */
    lastLengths: Record<string, number>;
    /** why the engine isn't running, if it isn't */
    error: string | null;
}

let current: LaneEngineStats | null = null;

/** The engine's counts and timings, or null before Lane Studio starts it */
export const laneEngineStats = (): LaneEngineStats | null => (current ? { ...current, lastLengths: { ...current.lastLengths } } : null);

/** the ids of every node, way and relation in iD's graph, base and edits alike */
function allIds(graph: coreGraph): string[] {
    const ids: string[] = [];
    for (const id in graph.entities) {
        if ((id[0] === 'n' || id[0] === 'w' || id[0] === 'r') && graph.entities[id as keyof typeof graph.entities]) ids.push(id);
    }
    return ids;
}

/** Starts the engine's worker and keeps it in step with iD's history */
export function laneEngine(context: coreContext) {
    const stats: LaneEngineStats = {
        ready: false, version: null, nodes: 0, ways: 0, roads: 0, batches: 0, lastEditMs: null, slowestEditMs: null,
        lastEngineMs: null, checksMs: null, checks: 0, lastLengths: {}, error: null
    };
    current = stats;

    const fail = (message: string) => {
        if (!stats.error) console.warn(`Lane Studio's engine: ${message}`);
        stats.error = message;
        if (!stats.ready) failedListener?.();
    };

    if (typeof Worker === 'undefined') {
        fail('this browser has no web workers');
        return;
    }
    let worker: Worker;
    try {
        const url = new URL(`${context.assetPath()}lane_engine_worker.js?v=${laneStudioVersion}`, window.location.href);
        worker = new Worker(url, { type: 'module' });
    } catch (error) {
        fail(`the worker did not start: ${error}`);
        return;
    }

    // when each batch was sent, and whether it carried an edit; and the last edit, for the canvas's timing
    const sent = new Map<number, { time: number; edit: boolean }>();
    let lastEdit = { seq: 0, time: 0 };
    // the edit the engine is working on, until what it changed on the map has been sent back
    let working: number | null = null;
    // what to send: ids gathered until the code changing the graph has finished, then read from the graph as it is
    const pending = new Set<string>();
    let reset = false;
    let edit = false;
    let scheduled = false;
    let seq = 0;

    const flush = () => {
        // (an edit may have sent what was loaded before it already)
        if (!pending.size && !reset) return;
        const graph = context.graph();
        const present: OsmEntity[] = [];
        const gone: string[] = [];
        for (const id of pending) {
            const entity = graph.hasEntity(id as OsmEntity['id']);
            if (entity) present.push(entity);
            else gone.push(id);
        }
        // where each way is (its side of the road and its country, which picks its region profile), and each tagged
        // node's preset icon, as iD's map shows it
        const batch = encodeBatch(present, gone, reset, way => lanePlace(way, graph), node => spriteNumber(presetManager.match(node, graph)?.icon),
            entity => areaIcon(entity, graph));
        const request: EngineRequest = { kind: 'batch', seq: ++seq, batch, colours: colourer ? coloursOf(present, graph) : undefined, edit };
        if (edit) working = seq;
        const time = performance.now();
        sent.set(seq, { time, edit });
        if (edit) lastEdit = { seq, time };
        worker.postMessage(request, batchBuffers(batch));
        pending.clear();
        reset = false;
        edit = false;
    };

    connection = {
        send: request => {
            // (a question is about the map as it is now: what waits for the engine goes before it)
            if (request.kind !== 'view' && request.kind !== 'tiles') flush();
            worker.postMessage(request);
        },
        onTiles: null
    };
    // the map shows conditional values as they are now (or at `engine_time` in the address), in the page's local time
    laneEngineSetTime(engineTimeFromAddress() ?? localTime(new Date()));
    // the lane graph's checks, asked for once changes have stopped coming for a moment
    let checksTimer: ReturnType<typeof setTimeout> | null = null;
    const askForChecks = () => {
        if (checksTimer) clearTimeout(checksTimer);
        checksTimer = setTimeout(() => {
            checksTimer = null;
            worker.postMessage({ kind: 'checks' } satisfies EngineRequest);
        }, CHECKS_DELAY_MS);
    };
    // (Issues switched to everything's issues: check what is loaded)
    prefs.onChange('validate-what', () => {
        if (prefs('validate-what') === 'all') askForChecks();
    });
    worker.onmessage = (event: MessageEvent<EngineReply>) => {
        const reply = event.data;
        if (reply.kind === 'ready') {
            stats.ready = true;
            stats.version = reply.version;
        } else if (reply.kind === 'applied') {
            const batch = sent.get(reply.seq);
            sent.delete(reply.seq);
            Object.assign(stats, { nodes: reply.nodes, ways: reply.ways, roads: reply.roads, batches: stats.batches + 1, lastEngineMs: reply.engineMs });
            stats.lastLengths = Object.fromEntries(reply.lengths.map(([id, metres]) => [`w${id}`, Math.round(metres * 100) / 100]));
            if (batch?.edit) {
                stats.lastEditMs = performance.now() - batch.time;
                stats.slowestEditMs = Math.max(stats.slowestEditMs ?? 0, stats.lastEditMs);
            }
            // (after an edit, or after new data when Issues shows everything's issues: iD checks only edits by
            // default, and checking every load keeps the worker busy while the map is drawn)
            if (batch?.edit || prefs('validate-what') === 'all') askForChecks();
            for (const listener of appliedListeners.values()) listener();
        } else if (reply.kind === 'drawn') {
            if (reply.seq !== working) return;
            working = null;
            if (edit) flush();
        } else if (reply.kind === 'tiles') {
            connection?.onTiles?.(reply, reply.seq !== undefined && reply.seq === lastEdit.seq ? lastEdit.time : undefined);
        } else if (reply.kind === 'hours') {
            askedHours.get(reply.id)?.(reply.state);
            askedHours.delete(reply.id);
        } else if (reply.kind === 'rules') {
            askedRules.get(reply.id)?.(reply.rules);
            askedRules.delete(reply.id);
        } else if (reply.kind === 'why') {
            asked.get(reply.id)?.(reply.reasons);
            asked.delete(reply.id);
        } else if (reply.kind === 'connect') {
            askedConnect.get(reply.id)?.(reply.plan);
            askedConnect.delete(reply.id);
        } else if (reply.kind === 'road') {
            askedRoad.get(reply.id)?.(reply.ways.map(w => ({ way: `w${w.way}`, reversed: w.reversed })));
            askedRoad.delete(reply.id);
        } else if (reply.kind === 'route') {
            askedRoute.get(reply.id)?.(reply.route);
            askedRoute.delete(reply.id);
        } else if (reply.kind === 'laneRoutes') {
            askedLaneRoutes.get(reply.id)?.(reply.routes);
            askedLaneRoutes.delete(reply.id);
        } else if (reply.kind === 'junctions') {
            askedJunctions.get(reply.id)?.(reply.junctions);
            askedJunctions.delete(reply.id);
        } else if (reply.kind === 'routeTimes') {
            askedTimes.get(reply.id)?.(reply.times);
            askedTimes.delete(reply.id);
        } else if (reply.kind === 'routeLines') {
            askedRouteLines.get(reply.id)?.(reply.lines);
            askedRouteLines.delete(reply.id);
        } else if (reply.kind === 'pieces') {
            askedPieces.get(reply.id)?.(reply.pieces.map(([way, pieces]) => [`w${way}`, pieces]));
            askedPieces.delete(reply.id);
        } else if (reply.kind === 'outline') {
            askedOutline.get(reply.id)?.(reply.rings);
            askedOutline.delete(reply.id);
        } else if (reply.kind === 'edges') {
            askedEdges.get(reply.id)?.(reply.edges);
            askedEdges.delete(reply.id);
        } else if (reply.kind === 'junction') {
            askedJunction.get(reply.id)?.(reply.junction);
            askedJunction.delete(reply.id);
        } else if (reply.kind === 'checks') {
            Object.assign(stats, { checksMs: reply.ms, checks: reply.checks.length });
            laneEngineReceiveChecks(reply.checks);
        } else {
            if (reply.seq !== undefined && reply.seq === working) working = null;
            fail(reply.message);
        }
    };
    worker.onerror = event => fail(event.message || 'the worker failed to load');

    const queue = (ids: Iterable<string>, isEdit: boolean) => {
        for (const id of ids) {
            if (id[0] === 'n' || id[0] === 'w' || id[0] === 'r') pending.add(id);
        }
        edit ||= isEdit;
        // what was edited goes at once; what was loaded in a task of its own, so that the page can draw a frame between
        // reading a tile of data and sending it
        if (!isEdit && !reset) {
            setTimeout(flush);
        } else if (!scheduled) {
            scheduled = true;
            queueMicrotask(() => {
                scheduled = false;
                if (working === null || reset) flush();
            });
        }
    };

    const sendAll = () => {
        reset = true;
        pending.clear();
        queue(allIds(context.graph()), false);
    };
    sendAgain = sendAll;

    const history = context.history();
    // data loaded from OpenStreetMap; a feature edited since keeps its edit, so it is read from the current graph
    history.on('merge.lane-engine', (entities: OsmEntity[]) => queue(entities.map(entity => entity.id), false));
    // data iD let go of, far from the view (core/forget.ts): gone from the graph, so the engine drops it too
    history.on('forget.lane-engine', (ids: string[]) => queue(ids, false));
    history.on('change.lane-engine', (difference?: coreDifference) => {
        if (difference) {
            const ids = [...difference.created(), ...difference.modified(), ...difference.deleted()].map(entity => entity.id);
            queue(ids, true);
        } else {
            // iD's history was reset or restored: start again from the whole graph
            sendAll();
        }
    });

    // whatever iD already holds
    queue(allIds(context.graph()), false);

    // a mode's colours over the lanes: every road's when they change, then each changed road's with its batch
    sendColours = () => {
        const graph = context.graph();
        const roads = colourer ? [...allIds(graph)].flatMap(id => (id[0] === 'w' ? graph.hasEntity(id as OsmEntity['id']) ?? [] : [])) : [];
        worker.postMessage({ kind: 'colours', colours: colourer ? coloursOf(roads, graph) : null } satisfies EngineRequest);
    };
    if (colourer) sendColours();

    // iD's look for its own map, once its presets (which say what is an area) and style sheets are loaded
    // how iD's labels read names: in the language chosen in the Preferences pane, and iD's words for numbered features
    const sendNames = () => {
        const words = (key: string) => t(`inspector.display_name.${key}`, { network: '{network}', ref: '{ref}' });
        worker.postMessage({
            kind: 'names', languages: labelLanguageCodes(), networkRef: words('network_ref'), ref: words('ref'), network: words('network')
        } satisfies EngineRequest);
    };
    laneSettings(context).on('change.lane-engine-names', sendNames);
    // what the Layers pane and the level picker hide of iD's map beyond iD's filters
    const sendHide = () => {
        const settings = laneSettings(context);
        worker.postMessage({
            kind: 'hide', landuse: settings.hideLanduse(), natural: settings.hideNatural(), originals: settings.hideOriginals(),
            gone: !settings.showGone(), level: pickedLevel()
        } satisfies EngineRequest);
    };
    // the Lane width setting: every road is built again, so while its slider is dragged only where it rests is sent
    let sentWidth = 1;
    let widthTimer = 0;
    const sendLaneWidth = () => {
        const scale = laneSettings(context).laneWidth();
        if (scale === sentWidth) return;
        sentWidth = scale;
        worker.postMessage({ kind: 'laneWidth', scale } satisfies EngineRequest);
    };
    laneSettings(context).on('change.lane-engine-width', () => {
        window.clearTimeout(widthTimer);
        widthTimer = window.setTimeout(sendLaneWidth, 150);
    });
    sendLaneWidth();
    laneSettings(context).on('change.lane-engine-hide', sendHide);
    onPickedLevel(sendHide, 'lane-engine-hide');
    sendHide();
    // the lane layer draws the power and telecom networks itself, so iD's own switches for them reach it too
    const sendNetworks = () => {
        const hidden: string[] = context.features().hidden();
        worker.postMessage({ kind: 'networks', power: hidden.includes('power'), telecom: hidden.includes('others') } satisfies EngineRequest);
    };
    context.features().on('change.lane-engine-networks', sendNetworks);
    sendNetworks();
    presetManager.ensureLoaded()
        .then(() => {
            worker.postMessage({ kind: 'style', css: mapStyleRules(), areaKeys: mapAreaKeys() } satisfies EngineRequest);
            // (iD's words for numbered features once its strings are loaded, which may be after its presets)
            return localizer.ensureLoaded().then(sendNames);
        })
        .catch(error => fail(`iD's presets did not load: ${error}`));
}
