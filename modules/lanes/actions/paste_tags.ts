import { actionChangeTags } from '../../actions/change_tags';
import type { coreGraph } from '../../core/graph';
import { osmWay, type EntityId } from '../../osm';
import { isLaneRoad } from '../core/roads';

/** What says which way a road runs and what is beside it: a road pasted onto keeps its own */
const OWN = /^(oneway|cycleway|parking)(:|$)/;

/** A feature's tags with those copied put onto it; a road keeps its own oneway, cycleway and parking tags */
export function withPastedTags(tags: Tags, copied: Tags, road: boolean): Tags {
    const next = { ...tags };
    for (const [key, value] of Object.entries(copied)) {
        if (!road || !OWN.test(key)) next[key] = value;
    }
    return next;
}

/** Puts tags copied from one feature onto others, as one action */
export function actionPasteTags(ids: EntityId[], copied: Tags) {
    return (graph: coreGraph) => ids.reduce((g, id) => {
        const entity = g.entity(id);
        const road = entity instanceof osmWay && isLaneRoad(entity) && !!copied.highway;
        return actionChangeTags(id, withPastedTags(entity.tags, copied, road))(g);
    }, graph);
}
