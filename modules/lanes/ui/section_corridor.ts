import { t } from '../../core/localizer';
import { modeSelect } from '../../modes/select';
import type { WayId } from '../../osm';
import type { osmWay } from '../../osm/way';
import { actionLanesAlongRoad, lanesAlongRoadChanges } from '../actions/copy_lanes';
import { laneEngineRoadOf } from '../engine/bridge';
import { laneEngineCanvasStats } from '../engine/canvas';
import { fieldNote } from './lane_fields';
import { roadSection } from './road_sections';

/**
 * Along the road (rework, plan step 3f, corridor editing): the road the selected way is on, from junction to junction,
 * as the new engine chains it: select it in one click, or set the selected way's lanes along all its ways at once
 * (turn and destination lanes stay with each way). Shown while the engine draws lanes and the road has more than one way.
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
        shows: way => running() && roadFor === way.id && road.length > 1,
        always: way => {
            if (way?.id !== roadFor) fetch(way?.id);
        },
        render: (selection, way: osmWay) => {
            const box = selection.append('div').attr('class', 'lanes-editor lanes-corridor');
            const others = road.map(r => ({ id: r.way as WayId, sameOrientation: !r.reversed }));
            const { changed, refused } = lanesAlongRoadChanges(context.graph(), way.id, others);
            fieldNote(box, t('_lanes.corridor.summary', { n: road.length }));
            const buttons = box.append('div').attr('class', 'lane-buttons');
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
    context.history().on('change.lanes-corridor', () => fetch(roadFor ?? undefined));
    return section;
}
