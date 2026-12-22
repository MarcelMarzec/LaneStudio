import { actionChangeTags } from '../../actions/change_tags';
import { t } from '../../core/localizer';
import type { coreGraph } from '../../core/graph';
import { geoExtent } from '../../geo';
import type { Vec2 } from '../../geo/vector';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import type { EntityId, OsmEntity, WayId } from '../../osm';
import { actionDrawBays } from '../actions/draw_bays';
import { alongLine, bayRoom, roadEdgeLine, sideOf } from '../geometry/bay_room';
import { bayAngles, bayRow, countUp, regionBaySize, ringsOverlap, rowStrip, type BayAngle, type BayRow, type BaySize } from '../geometry/bays';
import { metricFrame, type MetricFrame } from '../geometry/frame';
import { nearestOnSegment } from '../geometry/shapes';
import { capacityKinds, carParkOutline, countSpaces, inCarPark, isCarPark, isParkingSpace, withCapacity } from '../model/car_park';
import { flash } from './apply';
import { mapCountry } from './region_signs';
import { applyButton, checkChoice, numberChoice, pickChoice, textChoice } from './shape_fields';
import { pixels, type Gesture, type GestureTools, type Pointer } from './shape_mode';
import type { Sketch } from './sketch';

type Selection = d3.Selection<any>;

/*
 * Parking spaces (rework step 8d): Row of spaces, Fill with spaces, Mark spaces and Count into capacity. Each space is
 * an area of its own inside the car park's, which stays as it is (wiki: Tag:amenity=parking_space).
 */

const hint = (key: string, replacements: Record<string, string | number> = {}) => t(`_lanes.shape.hint.${key}`, replacements);
const label = (key: string) => t(`_lanes.shape.spaces.${key}`);

/** how the next row is drawn: kept from the last one */
interface RowOptions {
    angle: BayAngle;
    /** as typed or dragged, in place of the region's */
    size?: BaySize;
    leanBack: boolean;
    /** both sides of an aisle */
    both: boolean;
    count?: number;
    /** the first space's painted number */
    first?: string;
    reversed: boolean;
    capacity: boolean;
}
const options: RowOptions = { angle: 90, leanBack: false, both: false, reversed: false, capacity: false };

const sizeNow = (context: iD.Context) => options.size ?? regionBaySize(mapCountry(context), options.angle);

/** What the history has in a place's surroundings */
function around(context: iD.Context, locs: Vec2[], metres: number): OsmEntity[] {
    const box = locs.reduce((e, loc) => e.extend(geoExtent(loc, loc)), geoExtent());
    return context.history().intersects(box.padByMeters(metres)) as OsmEntity[];
}

/** The car park a place is in, the smallest where one is in another */
function carParkAt(context: iD.Context, loc: Vec2): OsmEntity | null {
    const graph = context.graph();
    return around(context, [loc], 1).filter(e => isCarPark(e) && inCarPark(loc, e, graph))
        .sort((a, b) => a.extent(graph).area() - b.extent(graph).area())[0] ?? null;
}

/** The spaces in a car park, as `countSpaces` has them, after an edit */
const countIn = (context: iD.Context, park: OsmEntity, graph: coreGraph, more: WayId[] = []) => {
    const extent = park.extent(graph) as unknown as Vec2[];
    const near = around(context, [extent[0], extent[1]], 1).filter(isParkingSpace).map(e => graph.hasEntity(e.id)).filter((e): e is OsmEntity => !!e);
    const known = new Set<string>(near.map(e => e.id));
    return countSpaces(park, graph, [...near, ...more.filter(id => !known.has(id)).map(id => graph.entity(id))]);
};

/** Adds spaces, and counts them into their car park where asked, in one step; the new ways' ids */
function addSpaces(context: iD.Context, rings: Vec2[][], annotation: string): WayId[] {
    const graph = context.graph();
    // (rows side by side or back to back share corners)
    const corners = around(context, rings.flat(), 1).filter(e => e.type === 'way' && isParkingSpace(e))
        .flatMap(way => graph.childNodes(way as osmWay)) as osmNode[];
    const drawn = actionDrawBays(rings, options, [...new Set(corners)]);
    const middle: Vec2 = [(rings[0][0][0] + rings[0][2][0]) / 2, (rings[0][0][1] + rings[0][2][1]) / 2];
    const park = options.capacity ? carParkAt(context, middle) : null;
    context.perform(g => {
        g = drawn.action(g);
        return park ? actionChangeTags(park.id, withCapacity(g.entity(park.id).tags, countIn(context, park, g, drawn.ids)))(g) : g;
    }, annotation);
    // the next row's numbers go on from these
    if (options.first) options.first = countUp(options.first, rings.length) ?? undefined;
    return drawn.ids;
}

/** The choices rows and filled car parks share */
function sizeFields(context: iD.Context, body: Selection, changed: () => void) {
    const set = (change: Partial<RowOptions>) => {
        Object.assign(options, change);
        changed();
    };
    pickChoice(body, 'spaces-angle', label('angle'), bayAngles.map(angle => ({
        value: String(angle) as `${BayAngle}`, label: angle ? `${angle}°` : label('parallel')
    })), `${options.angle}`, value => set({ angle: Number(value) as BayAngle, size: undefined }));
    const size = sizeNow(context);
    const round = (n: number) => Math.round(n * 100) / 100;
    numberChoice(context, body, 'spaces-width', label('width'), round(size.width), width => set({ size: width && width >= 1 ? { ...size, width } : undefined }));
    numberChoice(context, body, 'spaces-length', label('length'), round(size.length), length => set({ size: length && length >= 1 ? { ...size, length } : undefined }));
    if (options.angle === 60 || options.angle === 45) checkChoice(body, label('lean_back'), options.leanBack, leanBack => set({ leanBack }));
}

function numberFields(context: iD.Context, body: Selection, changed: () => void, inPark: boolean) {
    textChoice(context, body, 'spaces-first', label('first'), options.first, text => {
        options.first = text.trim() || undefined;
        changed();
    });
    if (options.first) {
        checkChoice(body, label('reversed'), options.reversed, on => {
            options.reversed = on;
            changed();
        });
    }
    if (inPark) {
        checkChoice(body, label('capacity'), options.capacity, on => {
            options.capacity = on;
            changed();
        });
    }
}

const isRoad = (entity: OsmEntity | undefined): entity is osmWay => entity?.type === 'way' && !!entity.tags.highway && !(entity as osmWay).isArea() && (entity as osmWay).nodes.length > 1;

/** the spaces of a row beside an aisle or along a line, in OSM's coordinates */
function rowRings(context: iD.Context, line: Vec2[], sides: ('left' | 'right')[], frame: MetricFrame, lineOn: (side: 'left' | 'right') => Vec2[],
    layer: string, park: OsmEntity | null, count?: number): Vec2[][] {
    const graph = context.graph();
    const rows = sides.map((side): { line: Vec2[]; row: BayRow } => ({
        line: lineOn(side), row: { size: sizeNow(context), angle: options.angle, side, leanBack: options.leanBack, count }
    }));
    const strips = rows.flatMap(({ line: on, row }) => rowStrip(on, row));
    const outline = park && carParkOutline(park, graph);
    const room = bayRoom(around(context, line, 25), graph, frame, strips, layer, outline && {
        outer: outline.outer.map(frame.toMetres), holes: outline.holes.map(hole => hole.map(frame.toMetres))
    });
    const placed: Vec2[][] = [];
    for (const { line: on, row } of rows) placed.push(...bayRow(on, row, ring => room(ring) && !placed.some(other => ringsOverlap(ring, other))));
    return placed.map(ring => ring.map(frame.toLoc));
}

/** Row of spaces: along an aisle or road (its edge, on the pointer's side), or along a line drawn, such as a kerb; Shift drags their length */
export function rowGesture({ context, ids, changed }: GestureTools): Gesture {
    let from: Pointer | null = null;
    /** what the row runs along: a stretch of a road, or a line */
    let base: { road: WayId; part?: [number, number] } | { line: Vec2[] } | null = null;
    let at: Vec2 | null = null;
    const selected = ids.length === 1 ? context.hasEntity(ids[0]) as OsmEntity | undefined : undefined;
    if (isRoad(selected)) base = { road: selected.id };

    const roadsAt = (p: Pointer): WayId[] => {
        const graph = context.graph();
        const node = p.node && graph.hasEntity(p.node) as osmNode | undefined;
        const ways = [p.way && graph.hasEntity(p.way), ...(node ? graph.parentWays(node) : [])] as (OsmEntity | undefined)[];
        return ways.filter(isRoad).map(way => way.id);
    };
    const points = (road: osmWay, frame: MetricFrame) => road.nodes.map(id => frame.toMetres((context.entity(id) as osmNode).loc as Vec2));
    /** the row's line from where it was started to a place: on along the road both are on, else straight */
    const baseTo = (p: Pointer): NonNullable<typeof base> => {
        const road = !p.alt && !from!.alt ? roadsAt(from!).find(id => roadsAt(p).includes(id)) : undefined;
        if (!road) return { line: [from!.loc, p.loc] };
        const frame = metricFrame(from!.loc);
        const line = points(context.entity(road) as osmWay, frame);
        const [a, b] = [alongLine(line, [0, 0]), alongLine(line, frame.toMetres(p.loc))];
        return { road, part: [Math.min(a, b), Math.max(a, b)] };
    };
    const guide = (): Vec2[] => {
        if (!base) return [];
        if ('line' in base) return base.line;
        const road = context.hasEntity(base.road) as osmWay | undefined;
        return isRoad(road) ? context.graph().childNodes(road).map(node => node.loc as Vec2) : [];
    };

    let last: { key: string; graph: coreGraph; rings: Vec2[][] } | null = null;
    const rings = (): Vec2[][] => {
        const line = guide();
        if (!base || line.length < 2 || !at) return [];
        const frame = metricFrame(line[0]);
        const side = sideOf(line.map(frame.toMetres), frame.toMetres(at));
        const road = 'road' in base ? base : null;
        const sides: ('left' | 'right')[] = road && options.both ? ['left', 'right'] : [side];
        const key = JSON.stringify([line, sides, options, road?.part, sizeNow(context)]);
        const graph = context.graph();
        if (last?.key === key && last.graph === graph) return last.rings;
        const found = rowRings(context, line, sides, frame,
            on => (road ? roadEdgeLine(graph.entity(road.road) as osmWay, graph, frame, on, road.part) : line.map(frame.toMetres)),
            road ? graph.entity(road.road).tags.layer ?? '0' : '0', null, options.count);
        last = { key, graph, rings: found };
        return found;
    };
    const finish = () => {
        const made = rings();
        if (!made.length) {
            flash(context, t('_lanes.shape.no_room'));
            return;
        }
        addSpaces(context, made, t('_lanes.annotation.spaces', { n: made.length }));
        options.count = undefined;
        // an aisle stays, for its other side; a line is done with
        if (base && 'line' in base) base = null;
        from = null;
    };
    const setCount = (n: number | undefined) => {
        options.count = n && Math.min(500, Math.max(1, Math.round(n)));
        changed();
    };
    return {
        guided: () => (base ? undefined : from ? [from.loc] : []),
        hint: () => (base ? hint('row_side', { n: rings().length }) : hint(from ? 'row_to' : 'row_from')),
        sketch(): Sketch[] {
            if (!base) return from && at ? [{ line: [from.loc, at] }, { dot: from.loc }] : [];
            const made = rings();
            const line = guide();
            return [
                { line, look: 'guide' }, ...made.map((ring): Sketch => ({ line: ring, closed: true, look: 'fill' })),
                ...(at ? [{ label: t('_lanes.shape.spaces.count_shown', { n: made.length }), at }] : [])
            ];
        },
        move(p) {
            at = context.projection.invert(p.px) as Vec2;
            // (the length dragged: how far the pointer is from the line)
            if (!base || !p.shift) return;
            const line = guide();
            const frame = metricFrame(line[0]);
            const metres = line.map(frame.toMetres);
            const deep = Math.min(...metres.slice(1).map((b, i) => nearestOnSegment(frame.toMetres(at!), metres[i], b).distance));
            if (deep < 1 || deep > 30) return;
            const size = sizeNow(context);
            options.size = options.angle ? { ...size, length: Math.round(deep * 10) / 10 } : { ...size, width: Math.round(deep * 10) / 10 };
        },
        click(p) {
            this.move!(p);
            if (base) finish();
            else if (!from) from = p;
            else if (pixels(context, from.loc, p.loc) > 5) base = baseTo(p);
        },
        key(key) {
            if (key === 'Enter' && base) finish();
            else if ((key === '[' || key === ']') && base) setCount((options.count ?? rings().length) + (key === ']' ? 1 : -1));
            else return false;
            return true;
        },
        wheel(towards) {
            if (!base) return false;
            setCount((options.count ?? rings().length) + towards);
            return true;
        },
        letGo() {
            const started = !!from || !!base;
            from = null;
            base = null;
            options.count = undefined;
            return started;
        },
        fields(body) {
            sizeFields(context, body, changed);
            if (base && 'road' in base) {
                checkChoice(body, label('both'), options.both, on => {
                    options.both = on;
                    changed();
                });
            }
            if (base) numberChoice(context, body, 'spaces-count', label('count'), options.count ?? rings().length, setCount);
            const line = guide();
            numberFields(context, body, changed, !!line.length && !!carParkAt(context, line[Math.floor((line.length - 1) / 2)]));
        }
    };
}

/** The roads in a car park its rows of spaces run along: its aisles, else its other service roads */
function aislesOf(context: iD.Context, park: OsmEntity): osmWay[] {
    const graph = context.graph();
    const extent = park.extent(graph) as unknown as Vec2[];
    const roads = around(context, [extent[0], extent[1]], 1).filter(isRoad)
        .filter(way => way.tags.highway === 'service' && way.tags.service !== 'driveway' && (way.tags.layer ?? '0') === (park.tags.layer ?? '0'))
        .filter(way => {
            const locs = graph.childNodes(way).map(node => node.loc as Vec2);
            return locs.some((loc, i) => inCarPark(loc, park, graph) || (i > 0 && inCarPark([(loc[0] + locs[i - 1][0]) / 2, (loc[1] + locs[i - 1][1]) / 2], park, graph)));
        });
    const aisles = roads.filter(way => way.tags.service === 'parking_aisle');
    return aisles.length ? aisles : roads;
}

const selectedPark = (context: iD.Context): OsmEntity | null => {
    const ids = context.selectedIDs();
    const entity = ids.length === 1 ? context.hasEntity(ids[0]) as OsmEntity | undefined : undefined;
    return entity && isCarPark(entity) ? entity : null;
};

/** Fill with spaces: a whole car park, both sides of every aisle in it */
export function fillGesture({ context, ids, done, changed }: GestureTools): Gesture {
    const park = () => context.hasEntity(ids[0]) as OsmEntity;
    let last: { key: string; graph: coreGraph; rings: Vec2[][] } | null = null;
    const rings = (): Vec2[][] => {
        const graph = context.graph();
        const key = JSON.stringify([options, sizeNow(context)]);
        if (last?.key === key && last.graph === graph) return last.rings;
        const frame = metricFrame((graph.childNodes(aislesOf(context, park())[0])[0] as osmNode).loc as Vec2);
        const placed: Vec2[][] = [];
        for (const aisle of aislesOf(context, park())) {
            const line = graph.childNodes(aisle).map(node => node.loc as Vec2);
            const row = rowRings(context, line, ['left', 'right'], frame, side => roadEdgeLine(aisle, graph, frame, side), park().tags.layer ?? '0', park());
            const metres = placed.map(ring => ring.map(frame.toMetres));
            placed.push(...row.filter(ring => !metres.some(other => ringsOverlap(ring.map(frame.toMetres), other))));
        }
        last = { key, graph, rings: placed };
        return placed;
    };
    const finish = () => {
        const made = rings();
        if (!made.length) flash(context, t('_lanes.shape.no_room'));
        else done(addSpaces(context, made, t('_lanes.annotation.spaces', { n: made.length })) && ids);
    };
    const ready = () => !!park() && aislesOf(context, park()).length > 0;
    return {
        hint: () => hint('fill', { n: ready() ? rings().length : 0 }),
        sketch: () => (ready() ? rings().map((ring): Sketch => ({ line: ring, closed: true, look: 'fill' })) : []),
        key(key) {
            if (key !== 'Enter' || !ready()) return false;
            finish();
            return true;
        },
        fields(body) {
            sizeFields(context, body, changed);
            numberFields(context, body, changed, true);
            applyButton(body, label('fill'), finish, !ready() || !rings().length);
        }
    };
}

/** Why the selection can't be filled with spaces, in words, or null */
export function fillNeeds(context: iD.Context): string | null {
    const park = selectedPark(context);
    if (!park) return t('_lanes.shape.needs_car_park');
    return aislesOf(context, park).length ? null : t('_lanes.shape.needs_aisles');
}

/** The kinds Mark spaces sets (wiki: Key:parking_space); `normal` takes the tag away */
const markKinds = ['disabled', 'parent', 'charging', 'delivery', 'motorcycle', 'staff', 'normal', 'number'] as const;
type MarkKind = typeof markKinds[number];
let marking: MarkKind = 'disabled';
let markNumber: string | undefined;

/** A space's tags marked as a kind, or unmarked where it is that kind already */
export function withSpaceKind(tags: Tags, kind: Exclude<MarkKind, 'number'>): Tags {
    const next = { ...tags };
    if (kind === 'normal' || next.parking_space === kind) delete next.parking_space;
    else next.parking_space = kind;
    return next;
}

/** Mark spaces: each space clicked becomes disabled, parent, charging…, or gets the next painted number */
export function markGesture({ context, changed }: GestureTools): Gesture {
    let over: EntityId | null = null;
    const find = (p: Pointer): EntityId | null => {
        const graph = context.graph();
        const loc = context.projection.invert(p.px) as Vec2;
        const frame = metricFrame(loc);
        const spaces = around(context, [loc], 1).filter(e => e.type === 'way' && isParkingSpace(e) && (e as osmWay).isClosed()) as osmWay[];
        const rings = spaces.map(way => ({ id: way.id, ring: graph.childNodes(way).slice(0, -1).map(node => frame.toMetres(node.loc as Vec2)) }));
        const dot: Vec2[] = [[-0.01, -0.01], [0.01, -0.01], [0, 0.01]];
        return p.node && isParkingSpace(context.entity(p.node)) ? p.node : rings.find(({ ring }) => ringsOverlap(dot, ring))?.id ?? null;
    };
    return {
        hint: () => (marking === 'number' ? hint('mark_number', { number: markNumber ?? '…' }) : hint('mark', { kind: label(`kinds.${marking}`) })),
        sketch(): Sketch[] {
            const space = over && context.hasEntity(over) as OsmEntity | undefined;
            if (!space) return [];
            return space.type === 'way' ? [{ line: context.graph().childNodes(space as osmWay).map(node => node.loc as Vec2), look: 'fill' }]
                : [{ dot: (space as osmNode).loc as Vec2, look: 'target' }];
        },
        move(p) {
            over = find(p);
        },
        click(p) {
            const id = find(p);
            if (!id) {
                flash(context, t('_lanes.shape.no_space_here'));
                return;
            }
            const { tags } = context.entity(id);
            if (marking !== 'number') {
                context.perform(actionChangeTags(id, withSpaceKind(tags, marking)), t('_lanes.annotation.mark_space'));
                return;
            }
            if (!markNumber) {
                flash(context, t('_lanes.shape.needs_number'));
                return;
            }
            context.perform(actionChangeTags(id, { ...tags, name: markNumber }), t('_lanes.annotation.mark_space'));
            markNumber = countUp(markNumber, 1) ?? undefined;
        },
        fields(body) {
            pickChoice(body, 'mark-kind', label('mark_as'), markKinds.map(kind => ({
                value: kind, label: label(`kinds.${kind}`), tip: kind === 'number' ? 'name=*' : kind === 'normal' ? undefined : `parking_space=${kind}`
            })), marking, kind => {
                marking = kind;
                changed();
            });
            if (marking !== 'number') return;
            textChoice(context, body, 'mark-number', label('next_number'), markNumber, text => {
                markNumber = text.trim() || undefined;
                changed();
            });
        }
    };
}

/** Count into capacity: the selected car park's mapped spaces, all of them and by kind */
export function countCapacity(context: iD.Context) {
    const park = selectedPark(context);
    if (!park) return;
    const count = countIn(context, park, context.graph());
    context.perform(actionChangeTags(park.id, withCapacity(park.tags, count)), t('_lanes.annotation.capacity', { n: count.total }));
}

/** Why there is nothing to count, in words, or null */
export function capacityNeeds(context: iD.Context): string | null {
    const park = selectedPark(context);
    if (!park) return t('_lanes.shape.needs_car_park');
    const count = countIn(context, park, context.graph());
    if (!count.total) return t('_lanes.shape.no_spaces');
    const next = withCapacity(park.tags, count);
    return ['capacity', ...capacityKinds.map(kind => `capacity:${kind}`)].every(key => next[key] === park.tags[key]) ? t('_lanes.shape.capacity_right', { n: count.total }) : null;
}
