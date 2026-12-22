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
import { actionChangeLanes } from '../actions/change_lanes';
import { laneEndOf } from '../core/lane_connectivity';
import { laneEngineDisconnectPlan, laneEngineJunctionAt, laneEngineRestrictPlan } from '../engine/bridge';
import { laneEngineCanvasStats } from '../engine/canvas';
import type { ConnectPlan, JunctionHandles } from '../engine/protocol';
import { type LaneDirection, laneOneway, laneValue, setLaneValue } from '../model';
import { readSign } from '../model/destination_sign';
import {
    type ConnectSubTool, compassPoint, connectSubTool, describePlan, junctionTurns, setConnectSubTool
} from './connect_on_map';
import { choiceButtons, fieldNote } from './lane_fields';
import { signBuilder, signLooks } from './sign_builder';
import { drawSign } from './sign_preview';

type Div = d3.Selection<HTMLDivElement>;

export { compassPoint };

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

/** the direction along its way of a road's lanes driving into the junction (as the engine's connect plans write them) */
export function approachDirection(arm: JunctionHandles['arms'][number]): LaneDirection {
    return arm.shared ? 'both_ways' : arm.forward ? 'backward' : 'forward';
}

/**
 * Takes turn arrows off the lanes going `direction` along a way: those `drop` picks; a lane left with none gets
 * `none` when `none` is set, else no value (and `turn:lanes` goes when no lane has one)
 */
export function actionDropArrows(wayID: WayId, direction: LaneDirection, drop: (arrow: string) => boolean, none: boolean): Action {
    return actionChangeLanes(wayID, model => model.lanes[direction].reduce((m, _lane, index) => {
        const ref = { direction, index };
        const now = laneValue(m, ref, 'turn:lanes');
        if (!now) return m;
        const left = now.split(';').filter(v => !drop(v.trim()));
        const next = left.length ? left.join(';') : none ? 'none' : '';
        return next === now ? m : setLaneValue(m, ref, 'turn:lanes', next);
    }, model));
}

/** the plans' writes, one after another, as one action */
function actionPlans(plans: ConnectPlan[]): Action[] {
    return plans.map(plan => actionConnectPlan(plan)).filter((a): a is Action => !!a);
}

/**
 * No U-turns (Connect's sub tool): a `restriction=no_u_turn` from each road where no restriction bans the U-turn yet,
 * onto itself or (a dual carriageway) its other carriageway, through the junction's node or the ways inside it; and the
 * `reverse` arrows off the roads' lanes into the junction
 */
export async function noUTurnsAction(junction: JunctionHandles): Promise<Action | null> {
    const road = (arm: number) => ({ way: junction.arms[arm].way, node: junction.arms[arm].node, next: junction.arms[arm].next });
    const turns = junctionTurns(junction).filter(x => x.uTurn && !x.banned);
    const plans = (await Promise.all(turns.map(x => laneEngineRestrictPlan(road(x.from), road(x.to)))))
        .filter((p): p is ConnectPlan => p?.kind === 'restriction' && !!p.value);
    const actions = actionPlans(plans);
    for (const arm of new Set(junction.laneEnds.filter(e => !e.leaving).map(e => e.arm))) {
        actions.push(actionDropArrows(`w${junction.arms[arm].way}`, approachDirection(junction.arms[arm]), v => v === 'reverse', true));
    }
    return actions.length ? (graph => actions.reduce((g, a) => a(g), graph)) : null;
}

/**
 * Remove all (Connect's sub tool): every connection and turn tagged at the junction taken away, so the engine guesses
 * them all again: its connectivity relations, its turn restrictions and the turn arrows on its roads' lanes into it
 */
export function actionRemoveAllAtJunction(graph: coreGraph, junction: JunctionHandles): Action {
    const relations = [
        ...junctionConnectivity(graph, junction.nodes.map(n => `n${n}`)).map(r => r.id),
        ...new Set(junction.restrictions.map(r => `r${r[2]}` as RelationId))
    ];
    const arms = [...new Set(junction.laneEnds.filter(e => !e.leaving).map(e => e.arm))];
    return g => arms.reduce((next, arm) => actionDropArrows(`w${junction.arms[arm].way}`,
        approachDirection(junction.arms[arm]), () => true, false)(next), actionResetJunction(relations)(g));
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
    let signOpen: string | null = null;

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
        // Connect's sub tools: what the map shows and edits at this junction
        const tools: { value: ConnectSubTool; label: string; tip: string }[] = (['lanes', 'turns', 'via'] as const)
            .filter(v => v !== 'via' || j.nodes.length > 1)
            .map(v => ({ value: v, label: t(`_lanes.junction_panel.tool.${v}`), tip: t(`_lanes.junction_panel.tool.${v}_tip`) }));
        const current = tools.some(x => x.value === connectSubTool()) ? connectSubTool() : 'lanes';
        if (current !== connectSubTool()) setConnectSubTool(current);
        choiceButtons(box, tools, current, value => {
            setConnectSubTool(value);
            section.reRender();
        }).classed('lanes-connect-tools', true);
        if (current !== 'lanes') {
            renderTurns(box, j, current);
        } else {
            renderLinks(box, j);
        }
        renderButtons(box, j);
        renderSigns(box, j);
    }

    /** What the direction signs say for each road out of the junction, and the sign builder for the one opened */
    function renderSigns(box: Div, j: JunctionHandles) {
        const out = [...new Set(j.laneEnds.filter(e => e.leaving).map(e => e.arm))].sort((a, b) => a - b);
        if (!out.length) return;
        const openSign = (which: string | null) => {
            signOpen = which;
            section.reRender();
        };
        const group = box.append('div').attr('class', 'lanes-junction-arm lanes-junction-signs');
        group.append('h4').text(t('_lanes.sign_builder.junction'));
        const list = group.append('ul').attr('class', 'lanes-junction-links');
        for (const arm of out) {
            const id = `w${j.arms[arm].way}` as WayId;
            const way = context.hasEntity(id) as osmWay | undefined;
            if (!way) continue;
            const direction = j.arms[arm].forward ? 'forward' : 'backward';
            const row = list.append('li');
            row.append('span').text(t('_lanes.junction_panel.turn_into', { road: roadName(j.arms[arm].way), side: t(`_lanes.junction_panel.side.${compassPoint(j.arms[arm].out)}`) }));
            const open = signOpen === `${id}-${direction}`;
            row.append('button').attr('type', 'button').attr('class', 'button-secondary lanes-junction-toggle')
                .attr('aria-expanded', open).text(t(open ? '_lanes.sign_builder.close' : '_lanes.sign_builder.edit'))
                .on('click', () => openSign(open ? null : `${id}-${direction}`));
            if (open) signBuilder(context, list.append('li').attr('class', 'lanes-junction-sign'), id, { direction });
            else {
                const sign = readSign(way.tags, { direction: laneOneway(way.tags) && way.tags[`destination:${direction}`] === undefined ? undefined : direction });
                if (Object.keys(sign).length) drawSign(list.append('li').attr('class', 'lanes-junction-sign'), sign, signLooks(way, context.graph()));
            }
        }
    }

    /** Turn restrictions and Via ways: each road's turns, allowed or banned, with a button to ban or allow each */
    function renderTurns(box: Div, j: JunctionHandles, tool: ConnectSubTool) {
        const side = (arm: number) => t(`_lanes.junction_panel.side.${compassPoint(j.arms[arm].out)}`);
        const turns = junctionTurns(j).filter(x => tool !== 'via' || x.via);
        fieldNote(box, t('_lanes.junction_panel.turns_summary', { turns: turns.length, banned: turns.filter(x => x.banned).length }));
        for (const from of [...new Set(turns.map(x => x.from))]) {
            const group = box.append('div').attr('class', 'lanes-junction-arm');
            group.append('h4').text(t('_lanes.junction_panel.from', { road: roadName(j.arms[from].way), side: side(from) }));
            const list = group.append('ul').attr('class', 'lanes-junction-links');
            for (const turn of turns.filter(x => x.from === from)) {
                const row = list.append('li').classed('banned', turn.banned);
                const into = t('_lanes.junction_panel.turn_into', { road: roadName(j.arms[turn.to].way), side: side(turn.to) });
                const state = turn.banned
                    ? t('_lanes.junction_panel.turn_banned', { tag: turn.value ? `restriction=${turn.value}` : t('_lanes.junction_panel.turn_only') })
                    : t(turn.uTurn ? '_lanes.junction_panel.turn_u_turn' : '_lanes.junction_panel.turn_allowed');
                row.append('span').text(`${into}: ${state}`);
                row.append('button')
                    .attr('type', 'button')
                    .attr('class', 'button-secondary lanes-junction-toggle')
                    .text(t(turn.banned ? '_lanes.junction_panel.allow' : '_lanes.junction_panel.ban'))
                    .on('click', async () => {
                        const road = (arm: number) => ({ way: j.arms[arm].way, node: j.arms[arm].node, next: j.arms[arm].next });
                        const plan = await laneEngineRestrictPlan(road(turn.from), road(turn.to));
                        const action = plan && actionConnectPlan(plan);
                        if (action) {
                            context.perform(action, t(plan.kind === 'restriction' && !plan.value
                                ? '_lanes.connect_map.annotation_allow' : '_lanes.connect_map.annotation_ban'));
                        } else {
                            (context.ui() as any).flash.iconName('#iD-icon-no').label(() => describePlan(context.graph(), plan))();
                        }
                    });
            }
        }
    }

    function renderLinks(box: Div, j: JunctionHandles) {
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
    }

    /** No U-turns, Reset to the tags, Remove all */
    function renderButtons(box: Div, j: JunctionHandles) {
        const relations = junctionConnectivity(context.graph(), j.nodes.map(n => `n${n}`));
        const row = box.append('div').attr('class', 'lane-buttons');
        const reset = row.append('button')
            .attr('type', 'button')
            .attr('class', 'button-secondary')
            .attr('disabled', relations.length ? null : true)
            .attr('title', t('_lanes.junction_panel.reset_tip'))
            .text(t('_lanes.junction_panel.reset', { n: relations.length }))
            .on('click', () => context.perform(actionResetJunction(relations.map(r => r.id)), t('_lanes.annotation.reset_junction')));
        reset.classed('lanes-junction-reset', true);
        const buttons = row;
        const uTurns = junctionTurns(j).filter(x => x.uTurn && !x.banned).length;
        buttons.insert('button', ':first-child')
            .attr('type', 'button')
            .attr('class', 'button-secondary lanes-junction-no-u-turns')
            .attr('disabled', uTurns ? null : true)
            .attr('title', t('_lanes.junction_panel.no_u_turns_tip'))
            .text(t('_lanes.junction_panel.no_u_turns', { n: uTurns }))
            .on('click', async () => {
                const action = await noUTurnsAction(j);
                if (action) context.perform(action, t('_lanes.annotation.no_u_turns'));
            });
        const tagged = relations.length + new Set(j.restrictions.map(r => r[2])).size;
        buttons.append('button')
            .attr('type', 'button')
            .attr('class', 'button-secondary lanes-junction-remove-all')
            .attr('title', t('_lanes.junction_panel.remove_all_tip'))
            .attr('disabled', tagged || j.connectors.some(c => !c.guessed) ? null : true)
            .text(t('_lanes.junction_panel.remove_all'))
            .on('click', () => context.perform(actionRemoveAllAtJunction(context.graph(), j), t('_lanes.annotation.remove_all_junction')));
        fieldNote(box, t(connectSubTool() === 'lanes' ? '_lanes.junction_panel.hint' : '_lanes.junction_panel.turns_hint'));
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
