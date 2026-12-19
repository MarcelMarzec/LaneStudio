import { t } from '../../core/localizer';
import type { Action } from '../../core/history';
import type { osmWay } from '../../osm/way';
import type { WayId } from '../../osm';
import type { PaintValue } from '../core/lane_tools';
import { formatTurn, parseLanes, parseTurn, setLaneKind, setLaneValue } from '../model';
import type { LaneRef } from '../model/types';
import { actionChangeLanes } from './change_lanes';

/**
 * The Paint tool's value on one lane, with its undo annotation, or null where the key is read-only on the way (the
 * lanes layer's lanes, and the new engine's on the model)
 */
export function actionPaintLane(graph: iD.Graph, wayID: WayId, ref: LaneRef, paint: PaintValue): { action: Action; annotation: string } | null {
    const way = graph.entity(wayID) as osmWay;
    const key = paint.key === 'kind' ? null : paint.key;
    if (key && parseLanes(way.tags).keys[key]?.readonly) return null;
    return {
        action: actionChangeLanes(wayID, m => (key
            ? setLaneValue(m, ref, key, key === 'turn:lanes' ? formatTurn(parseTurn(paint.value)) : paint.value)
            : setLaneKind(m, [ref], paint.value))),
        annotation: t(`_lanes.annotation.${key === 'turn:lanes' ? 'turn' : key ? 'value' : 'kind'}`)
    };
}
