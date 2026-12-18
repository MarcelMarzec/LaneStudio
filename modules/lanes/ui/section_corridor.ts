import { t } from '../../core/localizer';
import { modeSelect } from '../../modes/select';
import type { WayId } from '../../osm';
import type { osmWay } from '../../osm/way';
import { actionLanesAlongRoad, lanesAlongRoadChanges } from '../actions/copy_lanes';
import { actionTraceRoadArea } from '../actions/trace_road_area';
import { laneEngineRoadOf, laneEngineWayOutline } from '../engine/bridge';
import { laneEngineCanvasStats } from '../engine/canvas';
import { fieldNote } from './lane_fields';
import { roadSection } from './road_sections';

/**
 * Along the road (rework, plan step 3f, corridor editing): the road the selected way is on, from junction to junction,
 * as the new engine chains it: select it in one click, or set the selected way's lanes along all its ways at once
 * (turn and destination lanes stay with each way); and Trace road area (step 5f): the way's carriageway as the engine
 * lays it, added as an `area:highway` area to check against the imagery. Shown while the engine draws the way's lanes.
 */
export function uiSectionCorridor(context: iD.Context) {
    let road: { way: string; reversed: boolean }[] = [];
    let roadFor: string | null = null;
    let asked = 0;

    const running = () => laneEngineCanvasStats().layer === 'lanes';

    function fetch(wayID: string | undefined) {
        if (!wayID || !running()) {
            road = [];
            roadFor = null;
            return;
        }
        const id = ++asked;
        // (after any batch the last change queued)
        setTimeout(() => {
            laneEngineRoadOf(wayID).then(ways => {
                if (id !== asked) return;
                const changed = roadFor !== wayID || JSON.stringify(ways) !== JSON.stringify(road);
                road = ways;
                roadFor = wayID;
                if (changed) {
                    try {
                        section.reRender();
                    } catch {
                        /* not drawn yet */
                    }
                }
            });
        }, 0);
    }

    const section = roadSection(context, {
        id: 'lanes-corridor',
        label: () => t('_lanes.corridor.title'),
        shows: way => running() && roadFor === way.id && road.length > 0,
        always: way => {
            if (way?.id !== roadFor) fetch(way?.id);
        },
        render: (selection, way: osmWay) => {
            const box = selection.append('div').attr('class', 'lanes-editor lanes-corridor');
            const buttons = box.append('div').attr('class', 'lane-buttons');
            buttons.append('button')
                .attr('type', 'button')
                .attr('class', 'button-secondary')
                .attr('title', t('_lanes.corridor.trace_tip'))
                .text(t('_lanes.corridor.trace'))
                .on('click', () => traceArea(way));
            if (road.length < 2) return;
            const others = road.map(r => ({ id: r.way as WayId, sameOrientation: !r.reversed }));
            const { changed, refused } = lanesAlongRoadChanges(context.graph(), way.id, others);
            fieldNote(box, t('_lanes.corridor.summary', { n: road.length }));
            buttons.append('button')
                .attr('type', 'button')
                .attr('class', 'button-secondary')
                .text(t('_lanes.corridor.select'))
                .on('click', () => context.enter(modeSelect(context, road.map(r => r.way))));
            buttons.append('button')
                .attr('type', 'button')
                .attr('class', 'button-secondary')
                .attr('disabled', changed.length ? null : true)
                .attr('title', t('_lanes.corridor.same_tip'))
                .text(t('_lanes.corridor.same', { n: changed.length }))
                .on('click', () => context.perform(actionLanesAlongRoad(way.id, others), t('_lanes.annotation.lanes_along_road')));
            if (!changed.length) fieldNote(box, t('_lanes.corridor.all_same'));
            if (refused.length) fieldNote(box, t('_lanes.corridor.refused', { n: refused.length }), 'lanes-suggestion');
        }
    });
    /** Adds the way's carriageway as an area:highway area and selects it, for the mapper to check */
    function traceArea(way: osmWay) {
        const highway = way.tags.highway;
        if (!highway) return;
        laneEngineWayOutline(way.id).then(rings => {
            if (!rings.length || context.graph().hasEntity(way.id) !== way) return;
            const { action, wayIDs } = actionTraceRoadArea(rings, highway);
            context.perform(action, t('_lanes.annotation.trace_road_area'));
            context.enter(modeSelect(context, wayIDs));
        });
    }

    context.history().on('change.lanes-corridor', () => fetch(roadFor ?? undefined));
    return section;
}
