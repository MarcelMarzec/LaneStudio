import { t } from '../../core/localizer';
import type { Vec2 } from '../../geo/vector';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import type { EntityId, WayId } from '../../osm';
import { actionAddDocks, dockKeys, dockPlaces, wallOf, type DockKey, type Wall } from '../actions/add_docks';
import { actionArrange, arranged, arrangeProblem } from '../actions/arrange_features';
import { actionDuplicateRow, countedKeys } from '../actions/duplicate_row';
import { copyStep, middleOf, type LineUp, type Spread } from '../geometry/arrange';
import { alongLine } from '../geometry/bay_room';
import { countUp } from '../geometry/bays';
import { add, len, metricFrame, pointAlong, scale } from '../geometry/frame';
import { applyButton, checkChoice, numberChoice, pickChoice, textChoice } from './shape_fields';
import { NEAR_PX, onWay, pixels, type Gesture, type GestureTools, type Pointer } from './shape_mode';
import type { Sketch } from './sketch';
import { shownLength } from './shapes_draw';

/*
 * Several alike at once (rework step 8d): loading docks along a wall, copies in a row, and features lined up and
 * evenly spread.
 */

const hint = (key: string, replacements: Record<string, string | number> = {}) => t(`_lanes.shape.hint.${key}`, replacements);

/** Docks side by side are about this far apart, in metres, to start with */
const DOCK_M = 4;
/** what the last wall's docks were tagged with, for the next */
const dockTags: Partial<Record<DockKey, string>> = {};
let dockOne = false;

/** Docks along a wall: a building's side clicked (or a stretch of it dragged), then how many and what they are like */
export function docksGesture({ context, done, changed }: GestureTools): Gesture {
    let over: { way: WayId; index: number } | null = null;
    /** the wall picked, and the stretch of it the docks are on, numbered from its start */
    let wall: Wall | null = null;
    let stretch: [number, number] = [0, 0];
    let count = 1;
    let first: string | undefined;

    const isBuilding = (way: osmWay) => way.isClosed() && !!way.tags.building && way.tags.building !== 'no';
    const find = (p: Pointer): typeof over => {
        const graph = context.graph();
        const near = context.history().intersects(context.map().extent()).filter((e): e is osmWay => e.type === 'way' && isBuilding(e as osmWay));
        let best = NEAR_PX;
        let found: typeof over = null;
        for (const way of near) {
            if (!graph.hasEntity(way.id)) continue;
            const at = onWay(context, way, p.px);
            if (at && at.distance < best) [best, found] = [at.distance, { way: way.id, index: at.index }];
        }
        return found;
    };
    const wallUnder = (at: typeof over) => (at && context.hasEntity(at.way) ? wallOf(context.graph(), context.entity(at.way) as osmWay, at.index) : null);
    const onWall = (w: Wall, p: Pointer) => alongLine(w.points, w.frame.toMetres(context.projection.invert(p.px) as Vec2));
    const locAt = (w: Wall, along: number) => w.frame.toLoc(pointAlong(w.points, along).point);
    const places = () => (dockOne ? [(stretch[0] + stretch[1]) / 2] : dockPlaces(...stretch, count));
    const choose = (w: Wall, a: number, b: number) => {
        wall = w;
        stretch = [a, b];
        count = Math.max(1, Math.floor(Math.abs(b - a) / DOCK_M));
        first ??= '1';
    };
    const setCount = (n: number) => {
        count = Math.min(200, Math.max(1, Math.round(n)));
        changed();
    };
    const finish = () => {
        if (!wall || !wall.nodes.every(id => context.hasEntity(id))) return;
        const tags = Object.fromEntries(Object.entries(dockTags).filter(([, value]) => value));
        const added = actionAddDocks(context.graph(), wall, { places: places(), tags, first, capacity: dockOne ? count : undefined });
        context.perform(added.action, t('_lanes.annotation.docks', { n: count }));
        done(added.ids);
    };
    let pressed: { wall: Wall; from: number; p: Pointer } | null = null;
    const label = (key: string) => t(`_lanes.shape.docks.${key}`);
    return {
        hint: () => (wall ? hint('docks', { n: count, length: shownLength(Math.abs(stretch[1] - stretch[0]) / count) }) : hint('docks_wall')),
        sketch(): Sketch[] {
            const w = wall ?? wallUnder(over);
            if (!w) return [];
            const line: Sketch = { line: wall ? [locAt(w, stretch[0]), locAt(w, stretch[1])] : w.points.map(w.frame.toLoc) };
            if (!wall) return [line];
            return [line, ...places().flatMap((along, i): Sketch[] => [
                { dot: locAt(w, along), look: 'target' },
                ...(dockOne ? [{ label: `× ${count}`, at: locAt(w, along) }] : first && countUp(first, i) ? [{ label: countUp(first, i)!, at: locAt(w, along) }] : [])
            ])];
        },
        move(p) {
            over = find(p);
        },
        grab(p) {
            const w = wallUnder(find(p));
            if (!w) return false;
            pressed = { wall: w, from: onWall(w, p), p };
            // the whole side, numbered from the end nearest the click
            choose(w, ...(pressed.from < w.length / 2 ? [0, w.length] : [w.length, 0]) as [number, number]);
            return true;
        },
        drag(p) {
            if (pressed && Math.hypot(p.px[0] - pressed.p.px[0], p.px[1] - pressed.p.px[1]) > 5) choose(pressed.wall, pressed.from, onWall(pressed.wall, p));
        },
        drop() {
            pressed = null;
        },
        key(key) {
            if (!wall) return false;
            if (key === 'Enter') finish();
            else if (key === '[' || key === ']') setCount(count + (key === ']' ? 1 : -1));
            else return false;
            return true;
        },
        wheel(towards) {
            if (!wall) return false;
            setCount(count + towards);
            return true;
        },
        letGo() {
            const started = !!wall;
            wall = null;
            return started;
        },
        fields(body) {
            if (wall) {
                numberChoice(context, body, 'docks-count', label('count'), count, n => setCount(n ?? 1));
                numberChoice(context, body, 'docks-spacing', label('spacing'), Math.round(Math.abs(stretch[1] - stretch[0]) / count * 10) / 10,
                    m => m && setCount(Math.abs(stretch[1] - stretch[0]) / m));
                textChoice(context, body, 'docks-first', label('first'), first, text => {
                    first = text.trim();
                    changed();
                });
                checkChoice(body, label('one'), dockOne, on => {
                    dockOne = on;
                    changed();
                });
            }
            for (const key of dockKeys) {
                textChoice(context, body, `docks-${key.replace(':', '-')}`, label(key.replace(':', '_')), dockTags[key], text => {
                    dockTags[key] = text.trim() || undefined;
                    changed();
                }, key === 'door' ? { key, suggestions: ['overhead', 'sliding', 'folding', 'hinged', 'no'].map(value => ({ value })) } : {});
            }
            applyButton(body, label('add'), finish, !wall);
        }
    };
}

/** how many copies, and whether they count up: kept from the last row */
let copies = 1;
let counting = false;

/** Duplicate in a row: copies of the selection along the way the pointer is dragged, a gap or edge to edge */
export function duplicateGesture({ context, ids, done, changed }: GestureTools): Gesture {
    const graph = context.graph();
    const lines = ids.flatMap(id => {
        const entity = graph.entity(id);
        const ways = entity.type === 'way' ? [entity as osmWay] : entity.type === 'relation'
            ? entity.members.map(m => graph.hasEntity(m.id)).filter((e): e is osmWay => e?.type === 'way') : [];
        return entity.type === 'node' ? [[(entity as osmNode).loc as Vec2]] : ways.map(way => graph.childNodes(way).map(node => node.loc as Vec2));
    });
    const frame = metricFrame(lines[0][0]);
    const shapes = lines.map(line => line.map(frame.toMetres));
    // (its one outline, or a box round them all)
    const middle = middleOf(shapes.flat());
    const shape = shapes.length === 1 ? shapes[0] : shapes.flat();
    let step: Vec2 | null = null;
    let typed: number | undefined;

    const now = (): Vec2 | null => (step && typed ? scale(step, typed / Math.max(0.01, len(step))) : step);
    const setCount = (n: number) => {
        copies = Math.min(200, Math.max(1, Math.round(n)));
        changed();
    };
    const finish = () => {
        const by = now();
        if (!by || len(by) < 0.1 || !ids.every(id => context.hasEntity(id))) return;
        const made = actionDuplicateRow(context.graph(), ids, { count: copies, step: by, countUp: counting });
        context.perform(made.action, t('_lanes.annotation.duplicate', { n: copies }));
        done([...ids, ...made.ids]);
    };
    const countable = ids.some(id => countedKeys.some(key => {
        const value = context.entity(id).tags[key];
        return value && countUp(value, 1);
    }));
    const label = (key: string) => t(`_lanes.shape.duplicate.${key}`);
    return {
        hint: () => hint('duplicate', { n: copies }),
        sketch(): Sketch[] {
            const by = now();
            if (!by) return [];
            const moved = (i: number) => shapes.map((points): Sketch => {
                const locs = points.map(p => frame.toLoc(add(p, scale(by, i))));
                return locs.length > 1 ? { line: locs, look: 'fill' } : { dot: locs[0], look: 'target' };
            });
            return [
                ...Array.from({ length: copies }, (_, i) => moved(i + 1)).flat(),
                { line: [frame.toLoc(middle), frame.toLoc(add(middle, scale(by, copies)))], look: 'guide' },
                { label: `${copies} × ${shownLength(len(by))}`, at: frame.toLoc(add(middle, by)) }
            ];
        },
        move(p) {
            const to = frame.toMetres(context.projection.invert(p.px) as Vec2);
            const near = NEAR_PX * len(to) / Math.max(1, pixels(context, frame.toLoc([0, 0]), p.loc));
            step = copyStep(shape, [to[0] - middle[0], to[1] - middle[1]], Math.min(near, 2), p.free);
        },
        click(p) {
            this.move!(p);
            finish();
        },
        key(key) {
            if (key === 'Enter') finish();
            else if (key === '[' || key === ']') setCount(copies + (key === ']' ? 1 : -1));
            else return false;
            return true;
        },
        wheel(towards) {
            setCount(copies + towards);
            return true;
        },
        fields(body) {
            numberChoice(context, body, 'copies-count', label('count'), copies, n => setCount(n ?? 1));
            numberChoice(context, body, 'copies-step', label('step'), typed, m => {
                typed = m && m > 0 ? m : undefined;
                changed();
            });
            if (countable) {
                checkChoice(body, label('count_up'), counting, on => {
                    counting = on;
                    changed();
                });
            }
        }
    };
}

/** Why the selection can't be copied, in words, or null: roads and railways are drawn, not copied */
export function duplicateNeeds(context: iD.Context): string | null {
    const ids = context.selectedIDs() as EntityId[];
    if (!ids.length) return t('_lanes.studio.select_feature');
    const graph = context.graph();
    const loaded = ids.every(id => graph.entity(id).type !== 'relation'
        || (graph.entity(id) as unknown as { members: { id: EntityId }[] }).members.every(m => graph.hasEntity(m.id)));
    const road = ids.some(id => graph.entity(id).type !== 'node' && (graph.entity(id).tags.highway || graph.entity(id).tags.railway));
    return road ? t('_lanes.shape.not_roads') : loaded ? null : t('_lanes.studio.does_not_fit');
}

let lineUp: LineUp = 'middle';
let spread: Spread = 'gaps';

/** Align and space: the selected features in line with the first, evenly spread between the ones at the ends */
export function alignGesture({ context, ids, done, changed }: GestureTools): Gesture {
    const there = () => ids.every(id => context.hasEntity(id));
    const finish = () => {
        const action = there() ? actionArrange(context.graph(), ids, lineUp, spread) : null;
        if (action) context.perform(action, t('_lanes.annotation.align', { n: ids.length }));
        done(ids);
    };
    const label = (key: string) => t(`_lanes.shape.align.${key}`);
    return {
        hint: () => hint('align', { n: ids.length }),
        sketch: () => (there() ? arranged(context.graph(), ids, lineUp, spread).map(({ line }): Sketch => (line.length > 1 ? { line, look: 'fill' } : { dot: line[0], look: 'target' })) : []),
        key(key) {
            if (key !== 'Enter') return false;
            finish();
            return true;
        },
        fields(body) {
            pickChoice(body, 'align-by', label('line_up'), (['left', 'middle', 'right', 'none'] as LineUp[]).map(value => ({ value, label: label(`by.${value}`) })), lineUp, value => {
                lineUp = value;
                changed();
            });
            pickChoice(body, 'align-spread', label('spread'), (['gaps', 'middles', 'none'] as Spread[]).map(value => ({ value, label: label(`spreads.${value}`) })), spread, value => {
                spread = value;
                changed();
            });
            applyButton(body, label('apply'), finish);
        }
    };
}

/** Why the selection can't be lined up, in words, or null */
export function alignNeeds(context: iD.Context): string | null {
    const problem = arrangeProblem(context.graph(), context.selectedIDs() as EntityId[]);
    return problem && t({ few: '_lanes.shape.needs_two', road: '_lanes.shape.not_roads', joined: '_lanes.shape.joined' }[problem]);
}
