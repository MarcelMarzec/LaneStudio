import { t } from '../../core/localizer';
import type { Vec2 } from '../../geo/vector';
import type { NodeId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { actionAddDocks, atNode, dockPlaces, stretchOf, wallOf, type Wall } from '../actions/add_docks';
import { alongLine } from '../geometry/bay_room';
import { cumulativeLengths, pointAlong } from '../geometry/frame';
import { Counter } from '../model/numbering';
import { flash } from './apply';
import { countFields } from './count_fields';
import { dockSpaceWidth, drawSpaces, sketchSpaces, spacesChoice, spacesFields, spacesHere, withSpaces } from './dock_spaces';
import { applyButton, checkChoice, numberChoice, pickChoice } from './shape_fields';
import { eitherGesture, NEAR_PX, onWay, type Gesture, type GestureTools, type Pointer } from './shape_mode';
import { shownLength } from './shapes_draw';
import type { Sketch } from './sketch';
import { accessValues, tagSet, tagSetFields, vehicleValues } from './tag_set';

/*
 * Loading docks on a building's outline (wiki: Tag:amenity=loading_dock): one where it is clicked, or a row along a wall.
 * A wall is what is between two nodes of the outline, so a node part of the way along splits it: a row can be put on
 * either part, and a drag goes past nodes along the whole straight side. Each can have its parking space in front of it
 * (dock_spaces.ts).
 */

const hint = (key: string, replacements: Record<string, string | number> = {}) => t(`_lanes.shape.hint.${key}`, replacements);
const label = (key: string) => t(`_lanes.shape.docks.${key}`);

/** Docks side by side are about this far apart, in metres, to start with */
const DOCK_M = 4;

/** how the next docks are added, what they are tagged with and their numbers: kept from the last ones */
let adding: 'one' | 'row' = 'one';
let dockOne = false;
export const dockCount = new Counter('ref', '1');
const size = (...values: string[]) => values;
export const dockTags = tagSet('docks', [
    { key: 'operator', usual: true },
    { key: 'door', usual: true, values: ['overhead', 'sliding', 'folding', 'hinged', 'no'] },
    { key: 'dock:height', usual: true, values: size('0', '1.2') },
    { key: 'door:height', values: size('3', '4') }, { key: 'door:width', values: size('2.5', '3') }, { key: 'dock:width', values: size('3', '3.5') },
    { key: 'maxheight', values: size('4', '4.5') }, { key: 'maxwidth', values: size('2.55', '3') },
    { key: 'maxlength', values: size('12', '16.5', '18.75') }, { key: 'maxweight', values: size('7.5', '18', '44') },
    { key: 'hgv', values: vehicleValues }, { key: 'goods', values: vehicleValues }, { key: 'access', values: accessValues }
]);

/** How docks are added when the tool is next used, for the right-click menu */
export const addDocksAs = (how: typeof adding) => {
    adding = how;
};

/** A building's outline: a closed way, or a side of a building that is a multipolygon */
function isOutline(context: iD.Context, way: osmWay): boolean {
    const building = (tags: Tags) => !!tags.building && tags.building !== 'no';
    return (way.isClosed() && building(way.tags))
        || (context.graph().parentRelations(way) as osmRelation[]).some(r => r.isMultipolygon() && building(r.tags));
}

interface OnWall {
    way: osmWay;
    /** the edge the pointer is on, by the index of the node it ends at */
    index: number;
}

/** The wall a pointer is on, of the buildings in view */
function wallNear(context: iD.Context, p: Pointer): OnWall | null {
    const graph = context.graph();
    let best = NEAR_PX;
    let found: OnWall | null = null;
    for (const e of context.history().intersects(context.map().extent())) {
        if (e.type !== 'way' || !graph.hasEntity(e.id) || !isOutline(context, e as osmWay)) continue;
        const at = onWay(context, e as osmWay, p.px);
        if (at && at.distance < best) [best, found] = [at.distance, { way: e as osmWay, index: at.index }];
    }
    return found;
}

const locAt = (wall: Wall, along: number) => wall.frame.toLoc(pointAlong(wall.points, along).point);
/** Where on a wall the pointer is: on a node of it, a few pixels from one */
function alongWall(context: iD.Context, wall: Wall, p: Pointer, settles?: (id: NodeId) => boolean): number {
    const at = (px: Vec2) => wall.frame.toMetres(context.projection.invert(px) as Vec2);
    const [a, b] = [at(p.px), at([p.px[0] + NEAR_PX / 2, p.px[1]])];
    return atNode(wall, alongLine(wall.points, a), Math.hypot(a[0] - b[0], a[1] - b[1]), settles);
}

const isDock = (context: iD.Context, id: NodeId) => context.entity(id).tags.amenity === 'loading_dock';
/** the dock a place on a wall is on already */
const dockAt = (context: iD.Context, wall: Wall, along: number) =>
    wall.nodes.find((id, i) => isDock(context, id) && Math.abs(cumulativeLengths(wall.points)[i] - along) < 0.3);

const there = (context: iD.Context, wall: Wall) => wall.nodes.every(id => context.hasEntity(id));

function fields(context: iD.Context, body: d3.Selection<any>, row: boolean, changed: () => void) {
    countFields(context, body, 'docks', dockCount, changed, { info: 'loading_dock' });
    tagSetFields(context, body, dockTags, changed);
    spacesFields(context, body, row, changed);
}

/** Beside a dock at either end of a wall, a space's width along: where that is near the pointer, their spaces stand side by side */
function besideDock(context: iD.Context, wall: Wall, along: number): number {
    const width = dockSpaceWidth(context);
    const beside = [
        ...(isDock(context, wall.nodes[0]) ? [width] : []), ...(isDock(context, wall.nodes[wall.nodes.length - 1]) ? [wall.length - width] : [])
    ].filter(place => place > 0 && place < wall.length && Math.abs(place - along) < width / 4).sort((a, b) => Math.abs(a - along) - Math.abs(b - along));
    return beside[0] ?? along;
}

/** One dock at each click, numbered on from the last */
function oneDock({ context, changed }: GestureTools): Gesture {
    let over: { way: osmWay; wall: Wall; along: number } | null = null;
    const find = (p: Pointer) => {
        const at = wallNear(context, p);
        const wall = at && stretchOf(context.graph(), at.way, at.index);
        // (not on an entrance: a dock goes beside one)
        const settles = (id: NodeId) => isDock(context, id) || !(context.entity(id) as osmNode).hasInterestingTags();
        if (!at || !wall) return null;
        const along = alongWall(context, wall, p, settles);
        return { way: at.way, wall, along: withSpaces() && !p.alt ? besideDock(context, wall, along) : along };
    };
    const number = () => dockCount.next(context.graph());
    return {
        hint: () => (number() ? hint('dock_one_number', { number: number()! }) : hint('dock_one')),
        sketch(): Sketch[] {
            if (!over || !there(context, over.wall)) return [];
            const { way, wall, along } = over;
            const at = locAt(wall, along);
            return [
                ...sketchSpaces(spacesHere(context, way, wall, [along])),
                { line: wall.points.map(wall.frame.toLoc), look: 'guide' }, { dot: at, look: 'target' },
                { label: number() ?? shownLength(along), at }
            ];
        },
        move(p) {
            over = find(p);
        },
        click(p) {
            const at = find(p);
            if (!at) return flash(context, t('_lanes.shape.no_wall_here'));
            const dock = dockAt(context, at.wall, at.along);
            const here = spacesHere(context, at.way, at.wall, [at.along]);
            // (a dock there already gets its space)
            const spaces = drawSpaces(context, here, dockTags.tags.operator, [dock ? context.entity(dock).tags.ref : number()]);
            if (dock) {
                if (spaces) context.perform(spaces.action, t('_lanes.annotation.spaces', { n: 1 }));
                else flash(context, t('_lanes.shape.dock_here'));
                return;
            }
            const added = actionAddDocks(context.graph(), at.wall, { places: [at.along], tags: dockTags.tags, first: number() });
            context.perform(graph => (spaces ? spaces.action(added.action(graph)) : added.action(graph)), t('_lanes.annotation.docks', { n: 1 }));
            dockCount.take(context.graph(), 1, graph => graph.hasEntity(added.ids[0])?.tags.amenity === 'loading_dock');
            over = null;
        },
        fields(body) {
            spacesChoice(body, false, changed);
            fields(context, body, false, changed);
        }
    };
}

/** A row of docks: a wall clicked, or a stretch of a straight side dragged, then how many */
function rowOfDocks({ context, changed }: GestureTools): Gesture {
    let over: Wall | null = null;
    /** the wall picked, and the stretch of it the docks are on, numbered from its start */
    let wall: Wall | null = null;
    let way: osmWay | null = null;
    let stretch: [number, number] = [0, 0];
    /** how many were asked for; as many as there is room for without it */
    let asked: number | undefined;

    const wallUnder = (p: Pointer, side: typeof stretchOf = stretchOf) => {
        const at = wallNear(context, p);
        return at && side(context.graph(), at.way, at.index);
    };
    const length = () => Math.abs(stretch[1] - stretch[0]);
    const count = () => asked ?? Math.max(1, Math.floor(length() / (withSpaces() ? dockSpaceWidth(context) : DOCK_M) + 0.01));
    const spaces = () => spacesHere(context, way!, wall!, dockPlaces(...stretch, count()), length() / count());
    const places = () => (dockOne ? [(stretch[0] + stretch[1]) / 2] : dockPlaces(...stretch, count()));
    const choose = (w: Wall, a: number, b: number) => {
        wall = w;
        stretch = [a, b];
        asked = undefined;
    };
    const setCount = (n: number) => {
        asked = Math.min(200, Math.max(1, Math.round(n)));
        changed();
    };
    const finish = () => {
        if (!wall || !there(context, wall)) return;
        const graph = context.graph();
        const n = count();
        const given = places().length;
        const bays = drawSpaces(context, spaces(), dockTags.tags.operator, dockOne ? [] : Array.from({ length: n }, (_, i) => dockCount.at(graph, i)));
        const added = actionAddDocks(graph, wall, {
            places: places(), tags: dockTags.tags, first: dockCount.next(graph), step: Number(dockCount.step), capacity: dockOne ? n : undefined
        });
        context.perform(g => (bays ? bays.action(added.action(g)) : added.action(g)), t('_lanes.annotation.docks', { n }));
        dockCount.take(context.graph(), given, now => now.hasEntity(added.ids[0])?.tags.amenity === 'loading_dock');
        // (the next wall is clicked straight away)
        [wall, over] = [null, null];
        changed();
    };
    let pressed: { side: Wall; from: number; p: Pointer } | null = null;
    return {
        hint: () => (wall ? hint('docks', { n: count(), length: shownLength(length() / count()) }) : hint('docks_wall')),
        sketch(): Sketch[] {
            const w = wall ?? over;
            if (!w || !there(context, w)) return [];
            const ends = wall ? stretch : [0, w.length];
            // (the corners between them are on it)
            const reach = cumulativeLengths(w.points);
            const between = reach.filter(s => s > Math.min(...ends) && s < Math.max(...ends));
            const line: Sketch = { line: [Math.min(...ends), ...between, Math.max(...ends)].map(s => locAt(w, s)) };
            if (!wall) return [line, { label: shownLength(w.length), at: locAt(w, w.length / 2) }];
            return [...sketchSpaces(spaces()), line, ...places().flatMap((along, i): Sketch[] => {
                const number = dockOne ? `× ${count()}` : dockCount.at(context.graph(), i);
                return [{ dot: locAt(w, along), look: 'target' }, ...(number ? [{ label: number, at: locAt(w, along) }] : [])];
            })];
        },
        move(p) {
            over = wallUnder(p);
        },
        grab(p) {
            const w = wallUnder(p);
            if (!w) return false;
            const side = wallUnder(p, wallOf)!;
            way = wallNear(context, p)!.way;
            pressed = { side, from: alongWall(context, side, p), p };
            // between the nodes either side of the click, numbered from the one nearest to it
            choose(w, ...(alongLine(w.points, w.frame.toMetres(p.loc)) < w.length / 2 ? [0, w.length] : [w.length, 0]) as [number, number]);
            return true;
        },
        drag(p) {
            if (pressed && Math.hypot(p.px[0] - pressed.p.px[0], p.px[1] - pressed.p.px[1]) > 5) choose(pressed.side, pressed.from, alongWall(context, pressed.side, p));
        },
        drop() {
            pressed = null;
        },
        key(key) {
            if (!wall) return false;
            if (key === 'Enter') finish();
            else if (key === '[' || key === ']') setCount(count() + (key === ']' ? 1 : -1));
            else return false;
            return true;
        },
        wheel(towards) {
            if (!wall) return false;
            setCount(count() + towards);
            return true;
        },
        letGo() {
            const started = !!wall;
            wall = null;
            return started;
        },
        fields(body) {
            spacesChoice(body, true, changed);
            if (wall) {
                numberChoice(context, body, 'docks-count', label('count'), count(), n => setCount(n ?? 1));
                numberChoice(context, body, 'docks-spacing', label('spacing'), Math.round(length() / count() * 10) / 10, m => m && setCount(length() / m));
                checkChoice(body, label('one'), dockOne, on => {
                    dockOne = on;
                    changed();
                });
                applyButton(body, label('add'), finish);
            }
            fields(context, body, true, changed);
        }
    };
}

/** Docks: one at a time, or a row along a wall */
export const docksGesture = (tools: GestureTools): Gesture => eitherGesture(tools, () => adding, { one: oneDock, row: rowOfDocks }, body => {
    pickChoice(body, 'docks-as', t('_lanes.shape.add_as'), (['one', 'row'] as const).map(value => ({ value, label: label(`as.${value}`) })), adding, value => {
        adding = value;
        tools.changed();
    });
});
