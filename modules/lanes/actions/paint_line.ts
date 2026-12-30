import { actionChangeTags } from '../../actions/change_tags';
import { t } from '../../core/localizer';
import type { Action } from '../../core/history';
import type { osmWay } from '../../osm/way';
import type { WayId } from '../../osm';
import { dividerAt, parseLanes, setDivider } from '../model';
import type { LaneRef } from '../model/types';
import { withCentreLine } from '../model/street_features';
import { actionChangeLanes } from './change_lanes';

/** The lines Paint puts between two lanes: `one_side` is solid for the traffic on the side clicked, and dashed for the rest */
export const linePaints = ['dashed', 'solid', 'one_side'] as const;
export type LinePaint = typeof linePaints[number];

/**
 * A line painted between two lanes, `left` and `right` of it looking along the way: who may change lanes across it
 * (`change:lanes`), or on the centre line who may overtake (`overtaking`). `clicked` is the side of the click. With its
 * undo annotation, or null where it is painted so already or its tag is read-only.
 */
export function actionPaintLine(graph: iD.Graph, wayID: WayId, left: LaneRef, right: LaneRef, clicked: 'left' | 'right', paint: LinePaint):
    { action: Action; annotation: string } | null {
    const way = graph.entity(wayID) as osmWay;
    if (left.direction !== right.direction) {
        const { direction } = clicked === 'left' ? left : right;
        const line = paint === 'dashed' ? 'dashed' : paint === 'solid' ? 'no_both' : direction === 'forward' ? 'no_forward' : 'no_backward';
        // (dashed is what is drawn with nothing tagged too: a road that never said so is given it)
        const tags = withCentreLine(way.tags, line);
        const same = Object.keys({ ...tags, ...way.tags }).every(key => tags[key] === way.tags[key]);
        return same ? null : { action: actionChangeTags(wayID, tags), annotation: t('_lanes.annotation.overtaking') };
    }
    const model = parseLanes(way.tags);
    if (model.keys['change:lanes']?.readonly) return null;
    // a backward lane's driver has the way's right on their left
    const backward = left.direction === 'backward';
    const index = backward ? right.index : left.index;
    const divider = {
        leftToRight: paint === 'dashed' || (paint === 'one_side' && (clicked === 'left') === backward),
        rightToLeft: paint === 'dashed' || (paint === 'one_side' && (clicked === 'left') !== backward)
    };
    const was = dividerAt(model, left.direction, index);
    if (was && was.leftToRight === divider.leftToRight && was.rightToLeft === divider.rightToLeft) return null;
    return { action: actionChangeLanes(wayID, m => setDivider(m, left.direction, index, divider)), annotation: t('_lanes.annotation.change') };
}
