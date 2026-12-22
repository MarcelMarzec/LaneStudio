import { t } from '../../core/localizer';
import { modeSelect } from '../../modes/select';
import type { NodeId, WayId } from '../../osm';
import type { osmNode } from '../../osm/node';
import type { osmWay } from '../../osm/way';
import { isLaneRoad } from '../core/roads';
import { highwayRank } from '../geometry/road_geometry';
import { nextJunction, type RoadStep } from '../osm/next_junction';
import { flash } from './apply';

/** the junction stepped to last, and the road it was reached along, to go on from */
const last = new WeakMap<iD.Context, RoadStep>();

/** J and ⇧J: selects the next or the previous junction along the selected road, and brings it into view */
export function stepJunction(context: iD.Context, back: boolean) {
    const graph = context.graph();
    const [id, ...more] = context.selectedIDs();
    const entity = id && !more.length ? graph.hasEntity(id as NodeId | WayId) : undefined;
    let found: RoadStep | null;
    if (entity?.type === 'way' && isLaneRoad(entity as osmWay)) {
        found = nextJunction(graph, entity.id as WayId, !back);
    } else if (entity?.type === 'node') {
        const step = last.get(context);
        const roads = (graph.parentWays(entity) as osmWay[]).filter(way => isLaneRoad(way));
        // (a junction clicked rather than stepped to: along its main road)
        const road = roads.sort((a, b) => (highwayRank[b.tags.highway ?? ''] ?? 0) - (highwayRank[a.tags.highway ?? ''] ?? 0))[0];
        const along = step?.node === entity.id && graph.hasEntity(step.way) ? step : road && { node: entity.id as NodeId, way: road.id, forward: true };
        if (!along) return flash(context, t('_lanes.studio.select_road'));
        found = nextJunction(graph, along.way, along.forward !== back, entity.id as NodeId);
    } else {
        return flash(context, t('_lanes.studio.select_road'));
    }
    if (!found) return flash(context, t('_lanes.menu.no_junction'));
    // (which way J goes on is kept: ⇧J turns round only for its own step)
    last.set(context, back ? { ...found, forward: !found.forward } : found);
    context.enter(modeSelect(context, [found.node]));
    context.map().centerEase((graph.entity(found.node) as osmNode).loc);
}
