import { t } from '../../core/localizer';
import type { Vec2 } from '../../geo/vector';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import type { EntityId } from '../../osm';
import { actionArrange, arranged, arrangeProblem } from '../actions/arrange_features';
import { actionDuplicateRow, countedKeys } from '../actions/duplicate_row';
import { copyStep, middleOf, type LineUp, type Spread } from '../geometry/arrange';
import { countUp } from '../geometry/bays';
import { add, len, metricFrame, scale } from '../geometry/frame';
import { applyButton, checkChoice, numberChoice, pickChoice } from './shape_fields';
import { NEAR_PX, pixels, type Gesture, type GestureTools } from './shape_mode';
import type { Sketch } from './sketch';
import { shownLength } from './shapes_draw';

/*
 * Several alike at once (rework step 8d): copies in a row, and features lined up and evenly spread.
 */

const hint = (key: string, replacements: Record<string, string | number> = {}) => t(`_lanes.shape.hint.${key}`, replacements);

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
            step = copyStep(shape, [to[0] - middle[0], to[1] - middle[1]], Math.min(near, 2), p.alt);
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
