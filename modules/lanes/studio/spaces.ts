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
import { bayAngles, bayRow, regionBaySize, ringsOverlap, rowStrip, type BayAngle, type BayRow, type BaySize } from '../geometry/bays';
import { len, metricFrame, unit, type MetricFrame } from '../geometry/frame';
import { cornersOf, nearestOnSegment } from '../geometry/shapes';
import { placeSpace, spaceRing, type SpaceLine } from '../geometry/space_place';
import { capacityKinds, carParkOutline, countSpaces, inCarPark, isCarPark, isParkingSpace, withCapacity } from '../model/car_park';
import { Counter } from '../model/numbering';
import { kindsOf, markedSpace, spaceKinds, toggledKind, withSpaceKinds } from '../model/space_kinds';
import { flash } from './apply';
import { countFields } from './count_fields';
import { dockTags } from './docks';
import { mapCountry } from './region_signs';
import { applyButton, checkChoice, manyChoice, numberChoice, pickChoice } from './shape_fields';
import { eitherGesture, NEAR_PX, pixels, type Gesture, type GestureTools, type Pointer } from './shape_mode';
import { shownLength } from './shapes_draw';
import type { Sketch } from './sketch';
import { accessValues, surfaceValues, tagSet, tagSetFields, yesNo } from './tag_set';

type Selection = d3.Selection<any>;

/*
 * Parking spaces (rework step 8d): one at a time or a row, Fill with spaces, Mark spaces and docks, and Count into
 * capacity. Each space is an area of its own inside the car park's, which stays as it is (wiki: Tag:amenity=parking_space).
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
    reversed: boolean;
    capacity: boolean;
}
const options: RowOptions = { angle: 90, leanBack: false, both: false, reversed: false, capacity: false };

/** whether the next spaces are added one at a time or as a row, what they are tagged with and their numbers: kept too */
let adding: 'one' | 'row' = 'one';
export const addSpacesAs = (how: typeof adding) => {
    adding = how;
};
export const spaceTags = tagSet('spaces', [
    { key: 'operator', usual: true }, { key: 'access', usual: true, values: accessValues },
    { key: 'surface', values: surfaceValues }, { key: 'lit', values: yesNo }, { key: 'covered', values: yesNo }, { key: 'fee', values: yesNo },
    { key: 'maxstay', values: ['30 minutes', '1 hour', '2 hours', '24 hours'] }, { key: 'capacity', values: ['2', '3', '4'] }, { key: 'layer', values: ['-1', '1'] }
], {}, ['parking_space', 'goods']);
export const spaceCount = new Counter('name');

const sizeNow = (context: iD.Context) => options.size ?? regionBaySize(mapCountry(context), options.angle, kindsOf(spaceTags.tags).includes('hgv'));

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
    const drawn = actionDrawBays(rings, {
        first: spaceCount.next(graph), step: Number(spaceCount.step), numberKey: spaceCount.key, reversed: options.reversed, tags: spaceTags.tags
    }, [...new Set(corners)]);
    const middle: Vec2 = [(rings[0][0][0] + rings[0][2][0]) / 2, (rings[0][0][1] + rings[0][2][1]) / 2];
    const park = options.capacity ? carParkAt(context, middle) : null;
    context.perform(g => {
        g = drawn.action(g);
        return park ? actionChangeTags(park.id, withCapacity(g.entity(park.id).tags, countIn(context, park, g, drawn.ids)))(g) : g;
    }, annotation);
    spaceCount.take(context.graph(), rings.length, now => !!now.hasEntity(drawn.ids[0]));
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

/** What a space is for: any of the kinds, which its tags list (`hgv;delivery`) */
function kindFields(body: Selection, id: string, kinds: readonly string[], pick: (kinds: string[]) => void) {
    manyChoice(body, id, label('kind'), spaceKinds.map(kind => ({
        value: kind, label: label(`kinds.${kind}`), tip: kind === 'goods' ? 'goods=designated' : `parking_space=${kind}`
    })), kinds, kind => pick(toggledKind(kinds, kind)), 'parking_space');
}

/** What the next spaces are tagged with: what they are for, then the rest */
function tagFields(context: iD.Context, body: Selection, changed: () => void) {
    kindFields(body, 'spaces-kind', kindsOf(spaceTags.tags), kinds => {
        // (an HGV's space is as long as an HGV: the size follows, unless one was typed)
        spaceTags.tags = withSpaceKinds(spaceTags.tags, kinds);
        changed();
    });
    tagSetFields(context, body, spaceTags, changed);
}

function numberFields(context: iD.Context, body: Selection, changed: () => void, inPark: boolean, row = true) {
    countFields(context, body, 'spaces', spaceCount, changed, { keys: true });
    if (row && spaceCount.next(context.graph())) {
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

/** The numbers a row's spaces get, to check against those painted before it is added */
function numbersOn(context: iD.Context, rings: Vec2[][]): Sketch[] {
    return rings.flatMap((ring, i): Sketch[] => {
        const number = spaceCount.at(context.graph(), options.reversed ? rings.length - 1 - i : i);
        return number ? [{ label: number, at: [(ring[0][0] + ring[2][0]) / 2, (ring[0][1] + ring[2][1]) / 2] }] : [];
    });
}

/** What the spaces a parking area is cut into are tagged with, by where they are in the row (Terrace) */
export const spaceTagsIn = (context: iD.Context, i: number): Tags => {
    const number = spaceCount.at(context.graph(), i);
    return { ...spaceTags.tags, amenity: 'parking_space', ...(number ? { [spaceCount.key]: number } : {}) };
};
/** How wide the next spaces are, in metres */
export const spaceWidth = (context: iD.Context) => sizeNow(context).width;
/** The choices of what spaces are tagged with and their numbers, for Terrace */
export function spaceFields(context: iD.Context, body: Selection, changed: () => void) {
    tagFields(context, body, changed);
    countFields(context, body, 'spaces', spaceCount, changed, { keys: true });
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
function rowGesture({ context, ids, changed }: GestureTools): Gesture {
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
                { line, look: 'guide' }, ...made.map((ring): Sketch => ({ line: ring, closed: true, look: 'fill' })), ...numbersOn(context, made),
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
            tagFields(context, body, changed);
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

/** One space at each click: beside the spaces there, against a road, a wall or the car park's edge, or as it is turned */
function oneSpace({ context, changed }: GestureTools): Gesture {
    let at: Pointer | null = null;
    let turn = 0;
    /** Shift and a drag: from the middle of its front to its back */
    let from: Vec2 | null = null;
    let last: { key: string; graph: coreGraph; ring: Vec2[] } | null = null;
    const where = (p: Pointer) => context.projection.invert(p.px) as Vec2;

    /** what is near a place, in metres from it: the spaces, and the lines a space stands against */
    const surroundings = (loc: Vec2, frame: MetricFrame): { spaces: Vec2[][]; lines: SpaceLine[] } => {
        const graph = context.graph();
        const spaces: Vec2[][] = [];
        const lines: SpaceLine[] = [];
        for (const e of around(context, [loc], 40)) {
            if (e.type !== 'way' || !graph.hasEntity(e.id)) continue;
            const way = e as osmWay;
            if (isRoad(e)) {
                for (const side of ['left', 'right'] as const) lines.push({ line: roadEdgeLine(way, graph, frame, side), side });
                continue;
            }
            if (!way.isClosed()) continue;
            const ring = graph.childNodes(way).slice(0, -1).map(node => frame.toMetres(node.loc as Vec2));
            if (isParkingSpace(way)) spaces.push(cornersOf(ring).map(i => ring[i]));
            else if (way.tags.building || isCarPark(way)) lines.push({ line: [...ring, ring[0]] });
        }
        return { spaces, lines };
    };
    const ring = (): Vec2[] | null => {
        if (!at) return null;
        const loc = where(at);
        const graph = context.graph();
        const key = JSON.stringify([from, loc, at.alt, turn, options, sizeNow(context)]);
        if (last?.key === key && last.graph === graph) return last.ring;
        const frame = metricFrame(from ?? loc);
        const size = sizeNow(context);
        const pulled = frame.toMetres(loc);
        const found = from && len(pulled) >= 1 ? spaceRing([0, 0], unit(pulled), { ...size, length: len(pulled) }) : null;
        const { spaces, lines } = surroundings(loc, frame);
        const made = (found ?? placeSpace(pulled, { size, angle: options.angle, leanBack: options.leanBack, turn }, spaces, lines, at.alt)).map(frame.toLoc);
        last = { key, graph, ring: made };
        return made;
    };
    const taken = (made: Vec2[]) => {
        const frame = metricFrame(made[0]);
        const metres = made.map(frame.toMetres);
        return surroundings(made[0], frame).spaces.some(space => ringsOverlap(metres, space));
    };
    const add = () => {
        const made = ring();
        if (!made) return;
        if (taken(made)) flash(context, t('_lanes.shape.space_here'));
        else addSpaces(context, [made], t('_lanes.annotation.spaces', { n: 1 }));
    };
    const number = () => spaceCount.next(context.graph());
    return {
        hint: () => (number() ? hint('space_number', { number: number()! }) : hint('space')),
        sketch(): Sketch[] {
            const made = ring();
            if (!made) return [];
            const middle: Vec2 = [(made[0][0] + made[2][0]) / 2, (made[0][1] + made[2][1]) / 2];
            const size = [1, 2].map(i => shownLength(len(metricFrame(made[i - 1]).toMetres(made[i])))).join(' × ');
            return [{ line: made, closed: true, look: 'fill' }, { label: number() ?? size, at: middle }];
        },
        move(p) {
            at = p;
        },
        click(p) {
            at = p;
            add();
        },
        grab(p) {
            if (!p.shift) return false;
            at = p;
            from = where(p);
            return true;
        },
        drag(p) {
            at = p;
        },
        drop(p) {
            at = p;
            const made = ring();
            // (the next ones are as long as the one drawn)
            if (from && made && len(metricFrame(from).toMetres(where(p))) >= 1) {
                add();
                options.size = { width: sizeNow(context).width, length: Math.round(len(metricFrame(from).toMetres(where(p))) * 10) / 10 };
            }
            from = null;
            changed();
        },
        key(key) {
            if (key !== '[' && key !== ']') return false;
            turn = (turn + (key === ']' ? -15 : 15)) % 180;
            return true;
        },
        letGo() {
            const started = !!turn || !!from;
            turn = 0;
            from = null;
            return started;
        },
        fields(body) {
            tagFields(context, body, changed);
            sizeFields(context, body, changed);
            numberFields(context, body, changed, !!at && !!carParkAt(context, where(at)), false);
        }
    };
}

/** Parking spaces: one at a time, or a row; along the road selected, if one is */
export function spacesGesture(tools: GestureTools): Gesture {
    const { context, ids } = tools;
    let now = ids.length === 1 && isRoad(context.hasEntity(ids[0]) as OsmEntity | undefined) ? 'row' : adding;
    return eitherGesture(tools, () => now, { one: oneSpace, row: rowGesture }, body => {
        pickChoice(body, 'spaces-as', t('_lanes.shape.add_as'), (['one', 'row'] as const).map(value => ({ value, label: label(`as.${value}`) })), now, value => {
            now = value;
            adding = value;
            tools.changed();
        });
    });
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
        sketch: () => (ready() ? [...rings().map((ring): Sketch => ({ line: ring, closed: true, look: 'fill' })), ...numbersOn(context, rings())] : []),
        key(key) {
            if (key !== 'Enter' || !ready()) return false;
            finish();
            return true;
        },
        fields(body) {
            tagFields(context, body, changed);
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

/** What a click with Mark spaces and docks sets */
const marks = ['kind', 'number', 'tags'] as const;
let marking: typeof marks[number] = 'kind';
let markKinds: string[] = ['disabled'];
const markCount = new Counter('name');

/** Mark spaces and docks: each one clicked becomes what is picked, or gets the next number, or an operator and other tags */
export function markGesture({ context, changed }: GestureTools): Gesture {
    let over: EntityId | null = null;
    const isDock = (entity: OsmEntity) => entity.type === 'node' && entity.tags.amenity === 'loading_dock';
    const find = (p: Pointer): EntityId | null => {
        const graph = context.graph();
        const loc = context.projection.invert(p.px) as Vec2;
        // (a space or dock mapped as a point, the nearest within a few pixels)
        const [px] = around(context, [loc], 10).filter(e => e.type === 'node' && graph.hasEntity(e.id) && (isDock(e) || isParkingSpace(e)))
            .map(e => ({ id: e.id, off: pixels(context, (e as osmNode).loc as Vec2, loc) })).filter(({ off }) => off < NEAR_PX).sort((a, b) => a.off - b.off);
        if (px) return px.id;
        const frame = metricFrame(loc);
        const spaces = around(context, [loc], 1).filter(e => e.type === 'way' && isParkingSpace(e) && (e as osmWay).isClosed()) as osmWay[];
        const rings = spaces.map(way => ({ id: way.id, ring: graph.childNodes(way).slice(0, -1).map(node => frame.toMetres(node.loc as Vec2)) }));
        const dot: Vec2[] = [[-0.01, -0.01], [0.01, -0.01], [0, 0.01]];
        return rings.find(({ ring }) => ringsOverlap(dot, ring))?.id ?? null;
    };
    const kindWords = () => markKinds.map(kind => label(`kinds.${kind}`)).join(', ') || label('kinds.normal');
    /** what a click makes of a feature's tags, or why it can't, in words */
    const marked = (entity: OsmEntity): Tags | string => {
        if (marking === 'kind') return isDock(entity) ? t('_lanes.shape.no_space_here') : markedSpace(entity.tags, markKinds);
        if (marking === 'tags') {
            const given = isDock(entity) ? dockTags.tags : withSpaceKinds(spaceTags.tags, []);
            return Object.keys(given).length ? { ...entity.tags, ...given } : t('_lanes.shape.needs_tags');
        }
        const number = markCount.next(context.graph());
        // (a dock's number is always its ref)
        return number ? { ...entity.tags, [isDock(entity) ? 'ref' : markCount.key]: number } : t('_lanes.shape.needs_number');
    };
    return {
        hint: () => (marking === 'number' ? hint('mark_number', { number: markCount.next(context.graph()) ?? '…' })
            : marking === 'tags' ? hint('mark_tags') : hint('mark', { kind: kindWords() })),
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
            if (!id) return flash(context, t('_lanes.shape.no_space_here'));
            const entity = context.entity(id) as OsmEntity;
            const tags = marked(entity);
            if (typeof tags === 'string') return flash(context, tags);
            context.perform(actionChangeTags(id, tags), t('_lanes.annotation.mark_space'));
            if (marking !== 'number') return;
            const key = isDock(entity) ? 'ref' : markCount.key;
            markCount.take(context.graph(), 1, graph => graph.hasEntity(id)?.tags[key] === tags[key]);
        },
        fields(body) {
            pickChoice(body, 'mark-sets', label('click_sets'), marks.map(value => ({ value, label: label(`sets.${value}`) })), marking, value => {
                marking = value;
                changed();
            });
            if (marking === 'kind') {
                kindFields(body, 'mark-kind', markKinds, kinds => {
                    markKinds = kinds;
                    changed();
                });
            } else if (marking === 'number') {
                countFields(context, body, 'mark', markCount, changed, { keys: true });
            } else {
                body.append('h4').text(label('spaces'));
                tagSetFields(context, body, spaceTags, changed);
                body.append('h4').text(label('docks'));
                tagSetFields(context, body, dockTags, changed);
            }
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
