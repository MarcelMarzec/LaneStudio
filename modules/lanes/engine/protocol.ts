/* The messages between Lane Studio and the engine's worker (engine/worker.ts). */
import type { EngineBatch } from './encode';
import type { ViewBox } from './tile_queue';

/** what the canvas shows: the engine's copy of every way as a line (phase 0), or the lane layer (step 2d) */
export type EngineLayer = 'lines' | 'lanes';

/**
 * to the worker: a batch of changes, which layer's tiles to send for the canvas (canvas.ts; none when it is off), or
 * tiles to send again that the canvas's cache let go, and what the map shows
 */
export type EngineRequest =
    /**
     * (`colours`: the changed roads' colours while a mode colours the lanes, as in `colours` below; `edit`: made by hand,
     * maybe one of many as something is drawn or dragged, so what shows now is sent at once and the rest after them)
     */
    | { kind: 'batch'; seq: number; batch: EngineBatch; colours?: Float64Array; edit?: boolean }
    | { kind: 'layer'; layer: EngineLayer | null }
    | { kind: 'tiles'; keys: number[] }
    /** what the map shows now, and the zoom tier it is drawn at, so the tiles in view are sent before the others */
    | { kind: 'view'; box: ViewBox; tier: number | null }
    /** iD's look for its own map: its style rules for paths (CSS) and its area keys (a line per key, then the values that are not areas, tab separated) */
    | { kind: 'style'; css: string; areaKeys: string }
    /**
     * how iD's labels read names: the `name:<code>` keys to try before `name`, and iD's words for a feature known by its
     * network and number, its number alone or its network alone (with `{network}` and `{ref}`)
     */
    | { kind: 'names'; languages: string[]; networkRef: string; ref: string; network: string }
    /** what the Layers pane hides of iD's map beyond iD's filters: land use (car parks kept), nature, the lanes' own */
    | { kind: 'hide'; landuse: boolean; natural: boolean; originals: boolean; gone: boolean; level: number | null }
    /** the networks whose lines and supports are hidden with iD's map features: its power features, and telecom with its others */
    | { kind: 'networks'; power: boolean; telecom: boolean }
    /**
     * a mode's colours over the lanes (Speed, Limits, Access; plan step 8b), on with every road's (`lane_colours.rs`
     * says how they are laid out) or off
     */
    | { kind: 'colours'; colours: Float64Array | null }
    /** the names of iD's fill patterns, a line each, in the order the renderer holds their pictures */
    | { kind: 'patterns'; names: string }
    /** iD's map alone, its ground and buildings in iD's look too (`LaneStudio.engine.mapOnly`), or as surfaces */
    | { kind: 'plain'; plain: boolean }
    /** why a lane is drawn as it is (`ref` as `forward:0`) */
    | { kind: 'why'; id: number; way: number; ref: string }
    /** what the lane graph's checks find (engine/crates/lane_engine/src/graph.rs) */
    | { kind: 'checks' }
    /** what dropping one lane onto another at a junction would write (engine/crates/lane_engine/src/connect.rs) */
    | { kind: 'connect'; id: number; from: LaneEnd; to: LaneEnd; want: ConnectWant }
    /** what taking away the connection from one lane into another would write */
    | { kind: 'disconnect'; id: number; from: LaneEnd; to: LaneEnd }
    /** what allowing the turn from one road into another, banning it or making it the only one would write (Turn restrictions) */
    | { kind: 'restrict'; id: number; from: RoadEnd; to: RoadEnd; rule: TurnRule }
    /** the ways of the roads, junction to junction, that a way is on */
    | { kind: 'road'; id: number; way: number }
    | { kind: 'edges'; id: number; way: number }
    | { kind: 'outline'; id: number; way: number }
    /** ways' pieces as the lane layer lays them, for what the page draws over the lanes */
    | { kind: 'pieces'; id: number; ways: number[] }
    /**
     * the routes drawn as lines (plan step 9f): `route=*` values whose routes are a line per number (`grouped`) or each
     * a line of its own (`single`), and routes drawn whatever their kind (`also`)
     */
    | { kind: 'routeLines'; id: number; grouped: string[]; single: string[]; also: number[] }
    /** the junction a node is in, for the lane connector's nodes, rings and connections */
    | { kind: 'junction'; id: number; node: number }
    /** every junction and join of ways in a box (west, south, east, north), for the lane connections in view */
    | { kind: 'junctions'; id: number; box: [number, number, number, number] }
    /** a country's region profile as read, for the Region rules section (plan step 4c) */
    | { kind: 'rules'; id: number; country: string }
    /** whether opening hours are open at a local time, with the public holidays given (`YYYY-MM-DD`), plan step 8f */
    | { kind: 'hours'; id: number; value: string; at: string; holidays: string[] }
    /** the quickest route between two points (`[lon, lat]`) for a mode, leaving at a time (empty: the map's), plan 6 */
    | { kind: 'route'; id: number; from: [number, number]; to: [number, number]; mode: string; departure: string; avoid: string }
    /**
     * where a lane leads for a mode, and where its traffic comes from: the lane `index` of its direction, on the piece of
     * its way whose nodes from `at` on it is
     */
    | { kind: 'laneRoutes'; id: number; way: number; at: number; direction: string; index: number; mode: string }
    /** the quickest times between every pair of points, for the Route tool's Best order */
    | { kind: 'routeTimes'; id: number; points: [number, number][]; mode: string; departure: string; avoid: string }
    /** the time the map shows, for conditional values (`YYYY-MM-DDTHH:MM`, local; empty for none; plan step 5e) */
    | { kind: 'time'; at: string }
    /** how many times its width every lane is drawn (the Preferences pane's Lane width) */
    | { kind: 'laneWidth'; scale: number };

/**
 * a road at a junction: its way, the junction node the way reaches and the way's next node out (which tells apart the
 * two roads of a way running on through the node; 0 for whichever comes first)
 */
export interface RoadEnd { way: number; node: number; next: number }

/** a lane at a junction: its road, its place from the left (driving in or out) */
export interface LaneEnd extends RoadEnd { lane: number }

/**
 * what to write of one lane and another: that it leads there, that it does by changing lane (`(n)` in the tag, which only
 * a relation can say), or how the two roads' lanes lead now, as a relation to edit from there
 */
export type ConnectWant = 'lead' | 'change' | 'declare';

/**
 * What a drop writes: nothing (`already`), each lane's arrows on the approach's lanes going `direction` (`arrows`), a
 * `type=connectivity` relation, new or one there is (`connectivity`), or nothing because the turn can't be made
 * (`refused`: `u_turn`, `banned`, `unreachable` or `no_lane`)
 */
export type ConnectPlan =
    | { kind: 'already' }
    | { kind: 'arrows'; way: number; direction: 'forward' | 'backward' | 'both_ways'; arrows: string[][] }
    | {
        kind: 'connectivity'; relation?: number; from: number; viaNode?: number; viaWays: number[]; to: number; value: string;
        /** where the from and the to way reach the junction, and the next node out along each */
        ends: [[node: number, next: number], [node: number, next: number]];
    }
    /**
     * a `type=restriction` relation banning the turn or making it the only one (`value` its `restriction=*`), or the one
     * there is (`relation`), its value changed or deleted (`value` empty)
     */
    | {
        kind: 'restriction'; relation?: number; from: number; viaNode?: number; viaWays: number[]; to: number; value: string;
        ends: [[node: number, next: number], [node: number, next: number]];
    }
    | { kind: 'refused'; reason: ConnectRefusal };

/**
 * why a drop (or a removal) can't be made: a U-turn, a banned turn, roads that don't lead there, no such lane; the
 * lane doesn't lead there, it is the lane's only turn, or the only lane into that road
 */
export type ConnectRefusal = 'u_turn' | 'banned' | 'unreachable' | 'no_lane' | 'not_connected' | 'only_turn' | 'last_lane';

/** what a turn is to be by a turn restriction; `toggle`: allowed if it is banned, else banned */
export type TurnRule = 'toggle' | 'allow' | 'ban' | 'only';

/** A junction, or a join of two ways, as the lane connector draws it (engine `junctionAt`): points as `[lon, lat]` */
export interface JunctionHandles {
    /** two ways of a road joining, where lanes are gained and lost: not a junction */
    join?: boolean;
    nodes: number[];
    /** its roads: `out` is the road's direction leaving the junction, in degrees anticlockwise from east */
    arms: {
        way: number; node: number; next: number; forward: boolean; shared: boolean; out: number;
        /** its lanes driving in and driving out, from the driver's left (`forward:0`), one used both ways last */
        in: string[];
        leaving: string[];
    }[];
    /** each lane's end at the junction's edge: approach lanes (`leaving` false) and exit lanes, by place from the left */
    laneEnds: { arm: number; lane: number; leaving: boolean; point: [number, number] }[];
    /** each connection: from an approach lane into an exit lane, as `[arm, lane]` */
    connectors: {
        from: [number, number]; to: [number, number]; guessed: boolean; flagged: boolean; line: [number, number][];
        /** the connectivity relation that says so, and whether it says by a lane change */
        relation?: number;
        optional?: boolean;
    }[];
    /** the exits no lane of an approach can lead into, and why: `[approach arm, exit arm, reason]` */
    refused: [number, number, ConnectRefusal][];
    /** the turn restrictions from one road into another through the junction: `[from arm, to arm, relation, value]` */
    restrictions: [number, number, number, string][];
    /**
     * the connectivity relations its lanes follow: `[from arm, to arm, relation, value]`, `value` the `connectivity=*` that
     * says what is worked out without it
     */
    relations: [number, number, number, string][];
    /** its surface as the lane layer paves it, a ring for each node with one */
    surface: [number, number][][];
}

/**
 * one thing the lane graph shows is wrong: an arrow pointing to no road (`arrow_nowhere`), a lane leading nowhere at a
 * junction (`lane_nowhere`) or that nothing leads into (`lane_from_nowhere`), or a connectivity relation the junction
 * can't follow (`connectivity_syntax`, `connectivity_from_lane`, `connectivity_to_lane`, `connectivity_banned`); and a way
 * the fit moved off its carriageway's middle, where a placement tag would say so (`placement_suggest`)
 */
export interface LaneGraphCheck {
    code: string;
    /** the lane's way, its direction (`forward`, `backward`, `both_ways`) and place from the left */
    way?: number;
    direction?: string;
    index?: number;
    /** the junction node */
    node?: number;
    arrow?: string;
    relation?: number;
    /** `placement_suggest`: the placement tag that puts the way line where the fit moved it */
    key?: string;
    value?: string;
    /** `area_narrow`, `area_drift`: where the carriageway area first disagrees with the way, `[lon, lat]` */
    loc?: [number, number];
}

/** one reason a lane is drawn as it is (engine/crates/lane_engine/src/why.rs) */
export interface LaneReason {
    topic: 'lanes' | 'direction' | 'width' | 'turns' | 'position' | 'tag';
    text: string;
    /** the tag it was read from, as key=value (several separated by commas) */
    tag: string | null;
    guess: boolean;
}

/** A lane layer tile's mesh for one zoom tier (engine/crates/lane_engine/src/mesh.rs) */
export interface LaneTier {
    /** triangles: x, y, the colour's four bytes and 1 for a guessed lane (else 0), for each vertex */
    fills: Float32Array;
    /** how many of the fills' vertices and of the lines' segments are drawn before every tile's roads: what is under them */
    under?: number;
    underLines?: number;
    /** the first vertex of the fills drawn after every tile's other fills: paint over the roads' ends, markings */
    over: number;
    /**
     * the painted lines (between lanes by the region's rules, stop lines, connectors), `PAINT_WORDS` a segment: x1,
     * y1, x2, y2, width, mark, gap and how far along its line it starts (all in the tile's radians), and its colour's
     * four bytes; a gap of 0 is continuous, a width of 0 a one-pixel hairline
     */
    lines: Float32Array;
    /** what a click finds, as mesh.rs's PICK_NUMBERS lays it out (gpu.ts `pickDrawn` reads it) */
    picks: Float64Array;
    /**
     * labels, `LABEL_WORDS` each: x, y (the tile's radians), angle (radians anticlockwise from east), kind (0 a lane's
     * label, 1 a road number shield), the zoom it shows from, priority, and the text and background colours' four
     * bytes each
     */
    labels: Float32Array;
    /** each label's words, in the same order */
    labelText: string[];
}

/** A tile's lines, measured from its corner (engine/crates/lane_engine/src/tiles.rs) */
export interface EngineTile {
    /** the zoom 14 tile, as `column * 2^14 + row` */
    key: number;
    /** its north-west corner in iD's Web Mercator */
    origin: [x: number, y: number];
    /** the box around what it draws, from the corner: min x, min y, max x, max y */
    bounds: [number, number, number, number];
    /** the ways' lines: x1, y1, x2, y2 for each segment; none in the lane layer, or when the tile has nothing left */
    segments: Float32Array;
    /** the lane layer: the tile's mesh for each zoom tier (null: as the page has it); none when it has nothing left */
    tiers?: (LaneTier | null)[];
    /** iD's areas, lines, points and labels are as the page has them, and left out here */
    keepMap?: true;
    /** the lane layer: iD's areas, when the tile has any, as pieces (`AREA_WORDS` each), each area's in turn */
    map?: Float32Array;
    /** how many of those pieces each run has: areas in iD's look, the ground, buildings (`AREA_RUNS`) */
    mapRuns?: number[];
    /** the lane layer: iD's lines, when the tile has any, as segments (`LINE_WORDS` each) in iD's drawing order */
    mapLines?: Float32Array;
    /** how many of `mapLines`' segments are in each of their `LINE_GROUPS` groups (iD's layers -10 to 10, casings,
     *  strokes, then markers) */
    lineGroups?: number[];
    /** the lane layer: iD's points and vertices, when the tile has any, as records (`POINT_WORDS` each): its vertices
     *  group, then its points group */
    mapPoints?: Float32Array;
    /** how many of `mapPoints`' records are in each of their `POINT_GROUPS` groups */
    pointGroups?: number[];
    /** the lane layer: iD's labels, when the tile has any (placed on screen each frame: `id_labels.ts`) */
    mapLabels?: MapLabels;
}

/**
 * A tile's labels of iD's map (engine/crates/lane_engine/src/map_labels.rs): a record each (`MAP_LABEL_WORDS`), its
 * lines' points (x, y pairs, the tile's radians) and each label's words
 */
export interface MapLabels {
    records: Float32Array;
    coords: Float32Array;
    text: string[];
    /** each label's feature, by its iD id (iD hides some near the pointer) */
    ids: string[];
}

/**
 * What one label of iD's map holds, in 32-bit words (map_labels.rs, LABEL_WORDS): its kind (0 a line's, 1 an area's,
 * 2 a point's, 3 a vertex's), its place in iD's label stack, its text size, where it is (x, y: a node, an area's
 * centroid), an area's width (radians) or a node's flags (`map_points.rs`), an area's icon sprite, the feature filter
 * rules that hide it, a line's first point and how many, and its flags (1: left out with the lane layer)
 */
export const MAP_LABEL_WORDS = 12;

/** the runs a tile's areas are in (areas.rs, LAYERS): areas in iD's look, the ground, buildings */
export const AREA_RUNS = 3;

/**
 * What one piece of iD's areas holds, in 32-bit words (engine/crates/lane_engine/src/areas.rs, AREA_WORDS): three
 * points x0, y0, x1, y1, x2, y2 (the tile's radians; an edge runs from the first to the second), its kind (0 a fill
 * triangle, 1 an edge, 2 a clear triangle; plus 4 for an area the lane layer fills, plus 8 × its feature filter rules), the fill's or band's four colour bytes and the outline's, the band's and
 * outline's widths in CSS pixels, how far along its line an edge starts (radians), and the outline's dash mark and gap
 * in CSS pixels
 */
export const AREA_WORDS = 14;

/**
 * What one segment of iD's lines holds, in 32-bit words (engine/crates/lane_engine/src/map_lines.rs, LINE_WORDS): its
 * ends x0, y0, x1, y1 (the tile's radians), how far along its line it starts (radians), its ends' caps, its code (who
 * draws it, casing or stroke, feature filter rules), its four colour bytes, its width in CSS pixels and at iD's low
 * zoom, its dash mark and gap in CSS pixels and at iD's low zoom, and the angles of its joins' bisectors at its start and end
 */
export const LINE_WORDS = 16;
/** iD's 21 layers (-10 to 10), each its casings, its strokes, then its one-way and sided markers */
export const LINE_GROUPS = 63;
/** the groups of iD's lines under its areas: layers -10 to -1 (iD's `covered`) */
export const LINE_COVERED_GROUPS = 30;

/**
 * What one record of iD's points and vertices holds, in 32-bit words (engine/crates/lane_engine/src/map_points.rs,
 * POINT_WORDS): where its node is x, y (the tile's radians), its kind (0 a vertex, 1 a pin, 2 a direction cone), its
 * sprite (its icon; a cone's picture), a cone's angle in degrees, its node's flags, the feature filter rules that hide
 * it, and its pin's colour (red × 65536 + green × 256 + blue)
 */
export const POINT_WORDS = 8;
/** a tile's vertices, then its points */
export const POINT_GROUPS = 2;

/** Whether opening hours are open, the comment of the rule that says so, and when that next changes */
export interface HoursState {
    state: 'open' | 'closed' | 'unknown';
    comment: string;
    nextChange?: string;
}

/** from the worker */
export type EngineReply =
    | { kind: 'ready'; version: string }
    | {
        kind: 'applied';
        seq: number;
        /** the engine's counts after the batch */
        nodes: number;
        ways: number;
        /** lane roads chained from junction node to junction node, each with its reference line */
        roads: number;
        /** how many ways the batch changed */
        dirty: number;
        /** the changed ways' lengths in metres, as the engine measures them, for batches of up to 50 ways */
        lengths: [id: number, metres: number][];
        /** time spent in the engine */
        engineMs: number;
    }
    /** tiles of the layer shown that changed (all of them when it is turned on), those in view first, and those asked for again */
    | { kind: 'tiles'; seq?: number; tiles: EngineTile[]; meshMs: number }
    /** a batch is applied and what shows of it sent (its tiles come before this) */
    | { kind: 'drawn'; seq: number }
    | { kind: 'why'; id: number; reasons: LaneReason[] | null }
    | { kind: 'checks'; checks: LaneGraphCheck[]; ms: number }
    | { kind: 'connect'; id: number; plan: ConnectPlan }
    | { kind: 'junction'; id: number; junction: JunctionHandles | null }
    | { kind: 'junctions'; id: number; junctions: JunctionHandles[] }
    /** `reversed`: the way runs the other way from the one asked about */
    | { kind: 'road'; id: number; ways: { way: number; reversed: boolean }[] }
    | { kind: 'edges'; id: number; edges: WayEdges | null }
    | { kind: 'outline'; id: number; rings: [number, number][][] }
    /** (a way with no lanes drawn is left out) */
    | { kind: 'pieces'; id: number; pieces: [way: number, pieces: WayPiece[]][] }
    | { kind: 'routeLines'; id: number; lines: RouteLines }
    | { kind: 'rules'; id: number; rules: RegionRules }
    | { kind: 'hours'; id: number; state: HoursState | null }
    | { kind: 'route'; id: number; route: EngineRoute | null }
    | { kind: 'laneRoutes'; id: number; routes: LaneRoutes | null }
    | { kind: 'routeTimes'; id: number; times: (number | null)[][] | null }
    | { kind: 'error'; seq?: number; message: string };

/**
 * A stretch of a way as the lane layer lays it (engine/crates/lane_engine/src/roads.rs, `way_pieces`), everything in the
 * way's own order and left to right looking along it: the places in the way's nodes it runs between, its lanes
 * (`forward:0`), the lines along their edges (one more than the lanes, `[lon, lat]`), and each side's strips from the
 * kerb out, with their outer lines
 */
export interface WayPiece {
    from: number;
    to: number;
    refs: string[];
    edges: [number, number][][];
    left: RoadsideStrip[];
    right: RoadsideStrip[];
}

/** a strip beside the road: `sidewalk`, `verge`, `shoulder`, `parking`… */
export interface RoadsideStrip { kind: string; outer: [number, number][] }

/** An end of a stretch: its place in `segments`, and whether it is its last point's (`true`) or its first's */
export type SegmentEnd = [segment: number, last: boolean];

/**
 * Routes as lines side by side (plan step 9f; engine/crates/lane_engine/src/route_lines.rs). A line is a place in
 * `lines`; a stretch has the same lines all along it, ordered so that they cross as little as possible
 */
export interface RouteLines {
    /** the route relations of each line: both directions and every variant */
    lines: number[][];
    /** the stretches: their points (`[lon, lat]`), and the lines on each from left to right with the routes using it */
    segments: { points: [number, number][]; lines: [line: number, routes: number[]][] }[];
    /** where lines go on from one stretch to another */
    joins: [from: SegmentEnd, to: SegmentEnd, lines: number[]][];
    /** the stops: how many metres along a stretch each is, and the lines that call there */
    calls: [segment: number, metres: number, lines: number[]][];
    /** where each line starts and ends */
    termini: [line: number, at: SegmentEnd][];
}

/** A lane of a guidance step's approach, left to right driving in (engine/crates/lane_engine/src/guidance.rs) */
export interface GuideLane { index: number; arrows: string; destination: string; leadsOn: boolean; use: boolean }

/**
 * Guidance at a junction on a route (plan step 6e): the turn (`turn:lanes` words, or `arrive`), the road turned onto
 * and where it leads, the approach's lanes, and the ways out the route couldn't take with the tag or relation why
 */
export interface RouteStep {
    node: number;
    at: [number, number];
    metres: number;
    seconds: number;
    turn: string;
    fromWay: number;
    way: number;
    road: string;
    destination: string;
    lanes: GuideLane[];
    refused: { way: number; why: string }[];
}

/**
 * A route as the engine's router finds it (`route`, plan phase 6): `path` its points, `lanes` the lanes driven and
 * `lanePath` the route drawn along them, easing across in an S-bend at each lane change (both null where the lane
 * graph doesn't lead the whole way)
 */
export interface EngineRoute {
    metres: number;
    seconds: number;
    ways: number[];
    path: [number, number][];
    lanes: { way: number; ref: string; link: string | null }[] | null;
    lanePath: [number, number][] | null;
    steps: RouteStep[];
}

/** a turn a route from a lane makes: its junction node, the road it leads onto and, off a roundabout, which exit */
export interface LaneTurn {
    node: number;
    way: number;
    /** `through`, `slight_left`, `left`, `sharp_left`, … or `reverse` */
    turn: string;
    exit?: number;
}

/**
 * Where a lane leads for a mode, and where its traffic comes from (engine/crates/lane_engine/src/lane_routes.rs), every
 * line `[lon, lat]` along the lanes driven
 */
export interface LaneRoutes {
    /** `end`: why it stops there: far enough, the road ends, or every way on is closed to the mode */
    routes: { turns: LaneTurn[]; metres: number; end: 'limit' | 'dead_end' | 'blocked'; line: [number, number][] }[];
    /** the lanes that lead into it, each up to where it starts */
    incoming: { way: number; line: [number, number][] }[];
    /** the ways on that are closed to the mode, and why: a stub from the junction node */
    blocked: { node: number; from: number; way: number; why: string; line: [number, number][] }[];
}

/**
 * A country's region profile as the engine reads it (`regionRules`, engine/crates/lane_engine/src/tags/profile.rs): the
 * files it is read from (`world`, then a family, then the country's), the countries the last covers, and every
 * section's keys as read over its family's, `[source]` giving each part's source and `[sign]` its sign table
 */
export interface RegionRules {
    layers: string[];
    countries: string[];
    sections: Record<string, Record<string, string | number>>;
}

/**
 * A way's lane edges as the lane layer draws them, half way along it and at its first and last node (Width on the model,
 * plan step 3f): metres from the way line, right positive looking along the way, left to right; the lanes in that order
 * (`forward:0`), and the fit's move across the road
 */
export interface WayEdges {
    edges: number[];
    start: number[];
    end: number[];
    refs: string[];
    fitted: number;
}
