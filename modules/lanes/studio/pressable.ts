import { t } from '../../core/localizer';
import { modeBrowse } from '../../modes/browse';
import type { OsmEntity, WayId } from '../../osm';
import { svgEventDatum, svgPick } from '../../svg/pick';
import { isDrag } from '../core/mode_routing';
import { isLaneRoad } from '../core/roads';
import { flash } from './apply';
import { membersTaken } from './members_mode';
import { laneStudio } from './studio';

/*
 * What can be pressed on the map: a mode or tool that works on some features alone (roads for Speed, stops for Transit,
 * junctions for Connect) takes only those. The pick step (svg/pick.ts) then finds nothing else, so nothing else lights
 * up, is selected or is dragged; the pointer is a hand over what can be pressed, and a press on anything else says what
 * to press.
 */

export interface Pressable {
    /** whether a click takes this feature */
    takes: (entity: OsmEntity) => boolean;
    /** what to press, said when something else is (`_lanes.studio.press.<hint>`) */
    hint: string;
    /** what may stay selected as the mode starts, where that is more than it takes */
    keeps?: (entity: OsmEntity) => boolean;
}

/** Roads, whose lanes and tags the lane modes write */
export const roadsPressable: Pressable = { takes: isLaneRoad, hint: 'road' };

/** roads, and the points on them whose tags these values are of too */
export const roadsAnd = (hint: string, node: (tags: Tags) => boolean): Pressable =>
    ({ hint, takes: entity => isLaneRoad(entity) || (entity.type === 'node' && node(entity.tags)) });

/** What a click takes now, or null where it takes everything (iD's own modes and tools, and the shape tools, which say what they want) */
export function pressableNow(context: iD.Context): Pressable | null {
    const mode = context.mode()?.id;
    if (mode === 'lanes-apply') return roadsPressable;
    if (mode === 'lanes-members') return membersTaken(context);
    if (!['browse', 'select', 'select-data', 'select-note', 'select-error'].includes(mode ?? '')) return null;
    return laneStudio(context).current().pressable ?? null;
}

/** Has the map take only what can be pressed in the mode or tool in use, and show it */
export function uiPressable(context: iD.Context) {
    svgPick.only(() => {
        const now = pressableNow(context);
        // (a midpoint is a place on its way: pressing it is no way to pick the way, so it goes with the points left out)
        return now && ((entity: any) => !!entity && entity.type !== 'midpoint' && now.takes(entity as OsmEntity));
    });
    const container = () => context.container();
    let frame = 0;
    let down: [number, number] | null = null;
    /** something was open when the press began: a press away from it closes it, with nothing to say */
    let closes = false;
    const over = (event: PointerEvent | null) => {
        const some = !!pressableNow(context);
        const entity = event && some ? svgEventDatum(event) : null;
        container().classed('lanes-press-some', some).classed('lanes-press-this', !!entity);
    };
    const install = () => context.surface()
        .on('pointermove.lanes-pressable', (event: PointerEvent) => {
            if (event.buttons) return;
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => over(event));
        })
        .on('pointerdown.lanes-pressable', (event: PointerEvent) => {
            down = [event.clientX, event.clientY];
            closes = !!context.selectedIDs().length;
        })
        // (before the mode's own listeners, which may change what can be pressed)
        .on('click.lanes-pressable', (event: MouseEvent) => {
            const now = pressableNow(context);
            if (now && !closes && !isDrag(down, [event.clientX, event.clientY]) && svgPick.blocked(event)) sayWhat(context, now);
        });
    context.on('enter.lanes-pressable', () => {
        if (context.surface()) install();
        over(null);
    });
    laneStudio(context).on('mode.lanes-pressable', () => {
        // what the mode doesn't work on is let go of
        const now = pressableNow(context);
        const keeps = now?.keeps ?? now?.takes;
        const ids = context.mode()?.id === 'select' ? context.selectedIDs() : [];
        const kept = ids.every(id => {
            const entity = context.hasEntity(id as WayId) as OsmEntity | undefined;
            return !entity || !keeps || keeps(entity);
        });
        if (ids.length && !kept) context.enter(modeBrowse(context) as any);
        over(null);
    });
}

function sayWhat(context: iD.Context, now: Pressable) {
    flash(context, t(`_lanes.studio.press.${now.hint}`));
}
