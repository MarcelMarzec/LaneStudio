import { actionDeleteRelation } from '../../actions/delete_relation';
import { uiSection } from '../../ui/section';
import { t } from '../../core/localizer';
import type { coreGraph } from '../../core/graph';
import type { Action } from '../../core/history';
import type { RelationId, WayId } from '../../osm';
import type { osmRelation } from '../../osm/relation';
import type { osmWay } from '../../osm/way';
import { svgIcon } from '../../svg/icon';
import { utilDisplayLabel } from '../../util/utilDisplayLabel';
import { actionConnectPlan } from '../actions/connect_on_model';
import { laneEngineDisconnectPlan, laneEngineJunctionAt } from '../engine/bridge';
import { laneEngineCanvasStats } from '../engine/canvas';
import type { JunctionHandles } from '../engine/protocol';
import { describePlan, laneEndOf } from './connect_on_map';
import { fieldNote } from './lane_fields';

type Div = d3.Selection<HTMLDivElement>;

/** where a road comes from, as one of the eight compass points (its direction out of the junction, `out`) */
export function compassPoint(out: number): string {
    const bearing = ((90 - out) % 360 + 360) % 360;
    return ['north', 'north_east', 'east', 'south_east', 'south', 'south_west', 'west', 'north_west'][Math.round(bearing / 45) % 8];
}

/**
 * The `type=connectivity` relations through a junction: a via node of the junction, or via ways inside it (both ends
 * on its nodes)
 */
export function junctionConnectivity(graph: coreGraph, nodes: string[]): osmRelation[] {
    const inside = new Set(nodes);
    const found = new Map<string, osmRelation>();
    for (const nodeID of nodes) {
        const node = graph.hasEntity(nodeID as `n${number}`);
        if (!node) continue;
        const ways = graph.parentWays(node);
        for (const parent of [node, ...ways]) {
            for (const relation of graph.parentRelations(parent) as osmRelation[]) {
                if (relation.tags.type !== 'connectivity') continue;
                const via = relation.members.filter(m => m.role === 'via');
                const throughHere = via.some(m => m.type === 'node' ? inside.has(m.id) : (() => {
                    const way = graph.hasEntity(m.id as WayId) as osmWay | undefined;
                    return !!way && inside.has(way.first()) && inside.has(way.last());
                })());
                if (throughHere) found.set(relation.id, relation);
            }
        }
    }
    return [...found.values()];
}

/** Takes away every connectivity relation through the junction, so its lanes go back to what the tags say */
export function actionResetJunction(ids: RelationId[]): Action {
    return graph => ids.reduce((g, id) => (g.hasEntity(id) ? actionDeleteRelation(id)(g) : g), graph);
}

/**
 * The junction panel (plan step 3e), on a junction node while the new engine draws lanes: each road in and the lanes
 * its lanes lead into, as the engine has them (guessed ones marked), each with iD's bin to take it away; and Reset to
 * the tags, which removes the connectivity relations through the junction. Connect on the map adds connections.
 */
export function uiSectionJunction(context: iD.Context) {
    let _entityIDs: string[] = [];
    let junction: JunctionHandles | null = null;
    let junctionFor: string | null = null;
    let asked = 0;

    const nodeID = () => (_entityIDs.length === 1 && _entityIDs[0].startsWith('n') ? _entityIDs[0] : null);
    const running = () => laneEngineCanvasStats().layer === 'lanes';
    const roadName = (way: number) => {
        const entity = context.hasEntity(`w${way}` as WayId);
        return entity ? utilDisplayLabel(entity, context.graph()) || t('_lanes.connect_map.unnamed') : `w${way}`;
    };

    function fetch() {
        const node = running() ? nodeID() : null;
        if (!node) {
            junction = null;
            junctionFor = null;
            return;
        }
        const id = ++asked;
        // (after any batch the last change queued)
        setTimeout(() => {
            laneEngineJunctionAt(node).then(answer => {
                if (id !== asked) return;
                const changed = JSON.stringify(answer) !== JSON.stringify(junction) || junctionFor !== node;
                junction = answer;
                junctionFor = node;
                // (before the editor first draws the section there is nothing to draw again)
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

    const section = (uiSection('lanes-junction', context) as any)
        .label(() => t('_lanes.junction_panel.title'))
        .shouldDisplay(() => !!junction && junctionFor === nodeID() && running())
        .disclosureContent(render);

    function render(selection: Div) {
        selection.selectAll('*').remove();
        const j = junction;
        if (!j) return;
        const box = selection.append('div').attr('class', 'lanes-editor lanes-junction-panel');
        fieldNote(box, t('_lanes.junction_panel.summary', { roads: j.arms.length, links: j.connectors.length }));
        const byArm = new Map<number, JunctionHandles['connectors']>();
        for (const c of j.connectors) byArm.set(c.from[0], [...(byArm.get(c.from[0]) ?? []), c]);
        for (const [arm, links] of [...byArm].sort((a, b) => a[0] - b[0])) {
            const group = box.append('div').attr('class', 'lanes-junction-arm');
            group.append('h4').text(t('_lanes.junction_panel.from', {
                road: roadName(j.arms[arm].way), side: t(`_lanes.junction_panel.side.${compassPoint(j.arms[arm].out)}`)
            }));
            const list = group.append('ul').attr('class', 'lanes-junction-links');
            for (const c of links.sort((a, b) => a.from[1] - b.from[1] || a.to[0] - b.to[0] || a.to[1] - b.to[1])) {
                const row = list.append('li').classed('guessed', c.guessed).classed('flagged', c.flagged);
                row.append('span').text(t('_lanes.junction_panel.link', {
                    from: c.from[1] + 1, to: c.to[1] + 1, road: roadName(j.arms[c.to[0]].way),
                    side: t(`_lanes.junction_panel.side.${compassPoint(j.arms[c.to[0]].out)}`)
                }) + (c.guessed ? ` ${t('_lanes.junction_panel.guessed')}` : ''));
                row.append('button')
                    .attr('type', 'button')
                    .attr('class', 'lanes-junction-remove')
                    .attr('title', t('_lanes.junction_panel.remove'))
                    .attr('aria-label', t('_lanes.junction_panel.remove'))
                    .call(svgIcon('#iD-operation-delete'))
                    .on('click', async () => {
                        const plan = await laneEngineDisconnectPlan(
                            laneEndOf(j, { arm: c.from[0], lane: c.from[1] }), laneEndOf(j, { arm: c.to[0], lane: c.to[1] }));
                        const action = plan && actionConnectPlan(plan);
                        if (action) context.perform(action, t('_lanes.connect_map.annotation_remove'));
                        else (context.ui() as any).flash.iconName('#iD-icon-no').label(() => describePlan(context.graph(), plan))();
                    });
            }
        }
        const relations = junctionConnectivity(context.graph(), j.nodes.map(n => `n${n}`));
        const reset = box.append('div').attr('class', 'lane-buttons').append('button')
            .attr('type', 'button')
            .attr('class', 'button-secondary')
            .attr('disabled', relations.length ? null : true)
            .attr('title', t('_lanes.junction_panel.reset_tip'))
            .text(t('_lanes.junction_panel.reset', { n: relations.length }))
            .on('click', () => context.perform(actionResetJunction(relations.map(r => r.id)), t('_lanes.annotation.reset_junction')));
        reset.classed('lanes-junction-reset', true);
        fieldNote(box, t('_lanes.junction_panel.hint'));
    }

    section.entityIDs = function(val?: string[]) {
        if (!arguments.length) return _entityIDs;
        _entityIDs = val ?? [];
        fetch();
        return section;
    };
    context.history().on('change.lanes-junction-panel', () => fetch());
    return section;
}
