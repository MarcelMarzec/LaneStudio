import { t } from '../../core/localizer';
import { actionChangeTags } from '../../actions/change_tags';
import { validationIssue, validationIssueFix } from '../../core/validation';
import type { CreateValidator, Validator } from '../../core/validation/models';
import type { OsmEntity } from '../../osm';
import { utilDisplayLabel } from '../../util/utilDisplayLabel';
import { laneEngineChecks } from '../engine/bridge';
import type { LaneGraphCheck } from '../engine/protocol';
import { laneOneway } from '../model';

/**
 * The checks of the engine's lane graph (step 3d of the rework, engine/crates/lane_engine/src/graph.rs), on the ways and
 * relations they are about: a lane's arrow that points to no road the lane can take at the junction, a lane that leads
 * nowhere there or that nothing leads into, a connectivity relation whose turn can't be made, and a mapped carriageway
 * area that disagrees with its way (its lanes don't fit, or it drifts away from the way). The engine works them
 * out in its worker once edits stop for a moment, and the rule is run again on those features when they arrive
 * (`revalidateRule`). Broken connectivity values and lane numbers, and arrows at a dead end, are the Lane tags rule's
 * (lane_tags.ts), so they are not repeated here.
 */
export const validationLaneGraph: CreateValidator = () => {
    const type = 'lane_graph';
    const shown = new Set(['arrow_nowhere', 'lane_nowhere', 'lane_from_nowhere', 'connectivity_banned', 'placement_suggest', 'area_narrow', 'area_drift']);

    const laneName = (entity: OsmEntity, check: LaneGraphCheck) => {
        const n = (check.index ?? 0) + 1;
        const oneway = check.direction !== 'both_ways' && !!laneOneway(entity.tags);
        return t(`_lanes.lane_graph.lane_ref.${oneway ? 'oneway' : check.direction ?? 'oneway'}`, { n });
    };

    const validation: Validator = function checkLaneGraph(entity, graph) {
        if (entity.type !== 'way' && entity.type !== 'relation') return [];
        return laneEngineChecks(entity.id).filter(check => shown.has(check.code)).map(check => {
            const node = check.node !== undefined ? graph.hasEntity(`n${check.node}`) : undefined;
            const params = { lane: laneName(entity, check), arrow: check.arrow ?? '', tag: `${check.key}=${check.value}` };
            // a suggested placement, written only when you choose it (and only while the way has none)
            const suggested = check.code === 'placement_suggest' && check.key && check.value !== undefined
                && !Object.keys(entity.tags).some(k => k === 'placement' || k.startsWith('placement:'));
            if (check.code === 'placement_suggest' && !suggested) return null;
            return new validationIssue({
                type,
                subtype: check.code,
                severity: 'warning',
                message: (context) => {
                    const current = context.hasEntity(entity.id);
                    return current
                        ? t.append(`_lanes.lane_graph.${check.code}`, { feature: utilDisplayLabel(current, context.graph()), ...params })
                        : '';
                },
                reference: (selection) => {
                    selection.selectAll('.issue-reference').data([0]).enter()
                        .append('div').attr('class', 'issue-reference')
                        .call(t.append(`_lanes.lane_graph.${check.code}_reference`));
                },
                entityIds: node ? [entity.id, node.id] : [entity.id],
                loc: node?.type === 'node' ? node.loc : check.loc,
                hash: [check.code, check.direction, check.index, check.node, check.arrow, check.key, check.value].join(),
                dynamicFixes: () => !suggested ? [] : [new validationIssueFix({
                    icon: 'iD-icon-apply',
                    title: t.append('_lanes.lane_graph.fix_placement', params),
                    onClick: (context) => {
                        const current = context.hasEntity(entity.id);
                        if (!current) return;
                        context.perform(actionChangeTags(entity.id, { ...current.tags, [check.key!]: check.value! }),
                            t('_lanes.lane_graph.fix_placement', params));
                    }
                })]
            });
        }).filter((issue): issue is validationIssue => !!issue);
    };

    validation.type = type;
    return validation;
};
