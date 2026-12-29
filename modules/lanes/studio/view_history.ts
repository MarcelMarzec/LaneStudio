import { t } from '../../core/localizer';
import type { geoExtent } from '../../geo/extent';
import { flash } from './apply';

/*
 * Going back to where the map was (⌥Z): each time it jumps somewhere else (a search, the to-do list, an issue, Z), the
 * view it left is kept. Panning along a road isn't a jump, so one press undoes the whole of a detour.
 */

interface View {
    center: [number, number];
    zoom: number;
    extent: geoExtent;
}
interface History {
    /** the views left, the last one last */
    left: View[];
    /** the view the map last came to rest at */
    now: View | null;
    timer: number;
}

/** views kept */
const MOST = 30;
/** how long the map is still before it has come to rest, in ms */
const REST_MS = 400;
/** zoomed this many levels at once is a jump too */
const LEVELS = 2;

const histories = new WeakMap<iD.Context, History>();

const viewNow = (context: iD.Context): View => {
    const map = context.map();
    return { center: map.center() as [number, number], zoom: map.zoom(), extent: map.extent() as geoExtent };
};

/** Whether going from one view to another leaves the first behind */
export const isJump = (from: Pick<View, 'zoom' | 'extent'>, to: Pick<View, 'zoom' | 'extent'>): boolean =>
    Math.abs(from.zoom - to.zoom) >= LEVELS || !from.extent.intersects(to.extent);

function rest(context: iD.Context, history: History) {
    clearTimeout(history.timer);
    history.timer = 0;
    const view = viewNow(context);
    if (history.now && isJump(history.now, view)) history.left = [...history.left, history.now].slice(-MOST);
    history.now = view;
}

/** Keeps the views the map jumps away from */
export function laneViewHistory(context: iD.Context) {
    const history: History = { left: [], now: null, timer: 0 };
    histories.set(context, history);
    context.map().on('move.lanes-view-history', () => {
        clearTimeout(history.timer);
        history.timer = window.setTimeout(() => rest(context, history), REST_MS);
    });
}

export const canGoBack = (context: iD.Context): boolean => !!histories.get(context)?.left.length;

/** Goes back to the view before the last jump */
export function viewBack(context: iD.Context) {
    const history = histories.get(context);
    // (a jump made a moment ago counts)
    if (history?.timer) rest(context, history);
    const view = history?.left.pop();
    if (!history || !view) return flash(context, t('_lanes.studio.no_earlier_view'));
    history.now = view;
    context.map().centerZoomEase(view.center, view.zoom);
}
